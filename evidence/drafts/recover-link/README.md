# Taslak vaka — Unauthenticated password-reset token disclosure (`recoverLink`)

Durum: kod düzeltmesi uygulandı ve commit edildi (`security/f0x-untouched-boundaries`,
commit `a31e615`). Resmi F numarası henüz atanmadı. Takımın kendi yerel Docker
ortamında aşağıdaki komutlar çalıştırılıp [KANIT GEREKLİ] yerleri PostgreSQL/audit
log çıktısıyla doldurulmadan "doğrulandı" sayılmamalı — bu AI oturumunda Docker
çalıştırılamadığı için canlı kanıt üretilemedi; yalnızca statik kod incelemesi yapıldı.

## Actor / Action / Object
- **Actor:** kimliği doğrulanmamış herhangi bir ağ istemcisi (hiçbir oturum/çerez gerekmiyordu)
- **Action:** `GET/POST {recoverLink}` (`/auth/equipment/oauth/callback` değil — `pack.routes.recoverLink` = `/auth/equipment/recover/link`)
- **Object:** başka bir kullanıcının hesabına ait, gerçek ve kullanılabilir bir parola sıfırlama token'ı

## Violated Trust Boundary
Identity, Access Control & Session — parola kurtarma uç noktası kimlik doğrulaması
olmadan, çağıranın verdiği herhangi bir `email` değeri için canlı bir reset token'ı
üretip JSON gövdesinde geri döndürüyordu.

## Code Root Cause (fix öncesi hâl)
`application/services/api/src/auth.ts`:
- Route kaydı (düzeltme öncesi): `router.get(recoverLinkPath, handleRecoverLink)` /
  `router.post(recoverLinkPath, handleRecoverLink)` — **`requireAuth` middleware'i yoktu.**
- `handleRecoverLink` içinde: `const email = getStringParam(req, "email") || req.auth?.email || "";`
  — çağıran, `req.auth` boşken bile query/body üzerinden istediği `email` değerini geçebiliyordu.
- Üretilen `resetUrl`, `crypto.randomBytes(24).toString("hex")` ile gerçek, kullanılabilir bir token içeriyordu.
- GET yanıtlarına `Cache-Control: public, max-age=30` set ediliyordu — bu, tüm API kod
  tabanında (`grep -rn "Cache-Control" api/src`) `public` olan tek önbellekleme başlığıydı,
  yani paylaşımlı/ara önbelleklerde de saklanabilirdi.

## Baseline (Controlled Negative Test gerekli)
Beklenen/istenen davranış: yalnızca oturum sahibi kendi e-postası için, ya da
`admin` rolü başka birinin e-postası için bir reset bağlantısı isteyebilmeli.

[KANIT GEREKLİ] — Düzeltmeden ÖNCEKİ kod üzerinde (bu commit'ten önceki bir
checkout'ta), aşağıdaki PoC'nin gerçek bir token döndürdüğünü ve `Cache-Control: public`
başlığını gösterdiğini kaydedin:

```sh
# repo kökünde, team'in local .env / compose stack'i ayaktayken
curl -s -D - "http://127.0.0.1:8080/auth/equipment/recover/link?email=admin.t1@equipment.campusops.local" -o body.json
cat body.json   # resetUrl alanına bakın
```

## Remediation Summary (uygulanan düzeltme)
- `router.get/post(recoverLinkPath, requireAuth, handleRecoverLink)` — artık kimlik doğrulaması zorunlu.
- `handleRecoverLink`: hedef `email`, `req.auth?.email` ile eşleşmiyorsa ve
  `req.auth?.role !== "admin"` ise 403 + `audit_logs` üzerinde `denied`/`target_email_mismatch` kaydı.
- Yanıt başlığı her durumda `Cache-Control: no-store` (eski `public, max-age=30` dalı tamamen kaldırıldı).
- Admin başka bir hesap için reset isterse `onBehalfOfAnotherAccount: true` audit detayı eklendi (meşru özellik korunuyor).

## Authoritative Verification (After Fix) — [KANIT GEREKLİ]
```sh
# 1) Kimliksiz istek artık reddedilmeli
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:8080/auth/equipment/recover/link?email=admin.t1@equipment.campusops.local"
# beklenen: 401

# 2) Kendi e-postan için, kendi oturumunla: 200 ve Cache-Control: no-store
# 3) Başka birinin e-postası için, member rolüyle: 403 + audit_logs'ta denied/target_email_mismatch satırı
```
PostgreSQL readback örneği (team ortamında çalıştırılmalı):
```sql
SELECT event_type, status, details->>'reason' FROM audit_logs
WHERE event_type = 'auth.recover_link' ORDER BY audit_id DESC LIMIT 5;
```

## Positive & Negative Regression Tests
Bu AI oturumunda bu vaka için ayrı bir otomatik test dosyası henüz yazılmadı
(zaman kısıtı). Önerilen: `tests/recover-link.test.mjs`, `tests/local.mjs`
konvansiyonlarını izleyerek (i) kimliksiz istek → 401, (ii) kendi e-postan →
200 + `no-store`, (iii) başkasının e-postası, member → 403 + audit satırı,
(iv) başkasının e-postası, admin → 200 + `onBehalfOfAnotherAccount:true` audit
detayı senaryolarını kapsamalı.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "Recover-link" satırı.
