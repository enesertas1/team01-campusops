# Taslak vaka — Proxy cache ignores cookie-based session identity

Durum: kod düzeltmesi uygulandı ve commit edildi (`security/f0x-untouched-boundaries`,
commit `a31e615`). Resmi F numarası henüz atanmadı. [KANIT GEREKLİ]: aşağıdaki komutlar
takımın yerel Docker ortamında çalıştırılıp çıktı buraya eklenmeden doğrulanmış sayılmaz.

## Actor / Action / Object
- **Actor:** aynı veya farklı tenant'tan, farklı oturum çerezine (`campusops_session`) sahip bir kullanıcı
- **Action:** `GET` ile oturuma özel bir sayfa/veri isteği (ör. `{clientView}` veya `{objectDetail}`)
- **Object:** proxy önbelleğinde tutulan, başka bir oturuma ait yanıt gövdesi

## Violated Trust Boundary
Client Rendering & HTTP Routing/Cache — uygulama girişleri çerez tabanlı oturum
(`campusops_session` + ayrı CSRF token) kullanıyor (`tests/report-filter.test.mjs`
login akışı, bearer `Authorization` değil), ama proxy'nin önbellek katmanı yalnızca
`Authorization` başlığını kontrol ediyordu.

## Code Root Cause (fix öncesi hâl)
`application/services/proxy/src/index.ts`, `canServeFromCache(reqHeaders)`:
```ts
if (reqHeaders["authorization"]) return false;
// cookie header'a hiç bakılmıyordu
```
`makeCacheKey` de yalnızca `pathname+query+accept-encoding` kullanıyordu — oturuma
özgü bir anahtar bileşeni yoktu.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
# Kullanıcı A ile giriş yap, oturuma özel bir sayfayı iste (proxy'nin cache'lemesi için
# yeterli sayıda / aynı path'e tekrar istek at), ardından Kullanıcı B'nin çerezi OLMADAN
# ya da hiç çerez olmadan AYNI path'e istek at. Düzeltme öncesi: B, A'nın önbellekteki
# yanıtını (kişisel veri içerebilir) görebiliyordu.
```

## Remediation Summary
`canServeFromCache` artık `cookie` başlığı taşıyan HERHANGİ bir isteği de (authorization
gibi) önbellekten asla sunmuyor / asla önbelleğe yazmıyor:
```ts
if (reqHeaders["authorization"] || hasHeaderValue(reqHeaders["cookie"])) return false;
```
Bu, uygulamanın normal (çerezsiz, statik) önbellekleme senaryolarını bozmaz; yalnızca
oturumlu istekleri önbellek dışı bırakır (defense-in-depth).

## Authoritative Verification (After Fix) — [KANIT GEREKLİ]
Aynı PoC'yi tekrar çalıştırıp proxy loglarında/yanıt başlıklarında (`X-Cache` vb. varsa)
çerezli isteklerin artık `MISS`/`BYPASS` olarak işaretlendiğini, B kullanıcısının A'nın
verisini görmediğini doğrulayın.

## Positive & Negative Regression Tests
Ayrı bir otomatik test bu oturumda yazılmadı (zaman kısıtı). Önerilen:
`tests/proxy-cache.test.mjs` — çerezli iki ayrı istek arasında yanıt gövdesinin
karışmadığını, çerezsiz statik bir kaynağın (varsa) hâlâ önbellekten sunulduğunu
(negatif kontrol — özellik kaybı yok) doğrulayan bir test.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "Proxy cache" satırı.
