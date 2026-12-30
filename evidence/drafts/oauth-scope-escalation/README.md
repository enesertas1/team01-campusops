# Taslak vaka — OAuth `/authorize` istenen scope'u allowlist'e karşı doğrulamıyor

Durum: kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`). Test:
`tests/oauth-graphql-hardening.test.mjs` (3. ve 4. testler).
[KANIT GEREKLİ]: team'in Docker ortamında gerçek çalıştırma çıktısı eklenmeli.

## Actor / Action / Object
- **Actor:** Oturum açmış herhangi bir kullanıcı, `GET {oauth/authorize}` çağırabilen
- **Action:** `scope` parametresine, OAuth client'ın `allowed_scopes` listesinde
  olmayan bir değer (örn. `admin:all`) vermek
- **Object:** Verilen OAuth code/token'ın taşıdığı yetki kapsamı (`scope` claim'i)

## Violated Trust Boundary
API, OAuth/JWT & GraphQL

## Code Root Cause (fix öncesi hâl)
`application/services/api/src/auth.ts`, `handleOAuthAuthorize`:
```js
const allowedScopes = parseStringArray(client.allowed_scopes);
const scope = requestedScope || allowedScopes.join(" ") || "read";
```
İstek gövdesinden/sorgusundan gelen `scope` hiçbir doğrulamadan geçmeden doğrudan
kabul ediliyor ve kod/token'a gömülüyordu. `oauth_clients.allowed_scopes` sütunu
veritabanında var ve seed'de dolduruluyor ama hiçbir yerde okunup karşılaştırılmıyordu.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
curl -s -i "http://127.0.0.1:8080/auth/equipment/oauth/authorize?client_id=campusops-a-portal&redirect_uri=http://127.0.0.1:8080/auth/equipment/oauth/callback&scope=admin:all" \
  -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF"
# düzeltme öncesi: 200, body.scope === "admin:all" (client'ın allowed_scopes'unda
# hiç olmayan bir değer)
```

## Remediation Summary
İstenen scope boşluklara göre ayrılıp her biri `client.allowed_scopes` içinde mi
diye kontrol ediliyor; izin verilmeyen herhangi biri varsa 400
`"Requested scope exceeds what is allowed for this client: ..."` dönülüyor ve
`auth.oauth_authorize` olayı `status:"denied", reason:"scope_not_allowed"` ile
audit'leniyor.

## Authoritative Verification (After Fix)
`tests/oauth-graphql-hardening.test.mjs`:
- `'OAuth authorize rejects a scope outside the client allowlist'` — 400 + audit satırı.
- `'OAuth authorize accepts an allowed scope (negative control)'` — izinli scope
  hâlâ sorunsuz çalışıyor.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "OAuth scope" satırı.
