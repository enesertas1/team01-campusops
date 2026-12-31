# Taslak vaka — OAuth `/authorize` sahte redirect_uri'yi kabul ediyor

Durum: kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`). Test:
`tests/oauth-graphql-hardening.test.mjs` (ilk iki test).
[KANIT GEREKLİ]: team'in Docker ortamında gerçek çalıştırma çıktısı eklenmeli.

## Actor / Action / Object
- **Actor:** Oturum açmış herhangi bir kullanıcı, `GET {oauth/authorize}` çağırabilen
- **Action:** `redirect_uri` parametresine, OAuth client'ın kayıtlı `redirect_uris`
  listesinde olmayan rastgele bir URL (`https://evil.example/callback`) vermek
- **Object:** OAuth yetkilendirme kodu (`code`) ve onunla ilişkili kullanıcı kimliği

## Violated Trust Boundary
API, OAuth/JWT & GraphQL

## Code Root Cause (fix öncesi hâl)
`application/services/api/src/auth.ts`, `handleOAuthAuthorize`:
```js
const matchesPrefix = allowedRedirectUris.some((base) => requestedRedirectUri.startsWith(base));
redirectUri =
    matchesPrefix || requestedRedirectUri.length > 0
        ? requestedRedirectUri
        : allowedRedirectUris[0] || "";
```
`matchesPrefix || requestedRedirectUri.length > 0` — ikinci koşul, `redirect_uri`
boş olmadığı sürece HER ZAMAN true. Yani `matchesPrefix` hesaplanıyor ama hiçbir
şeyi gerçekten geçitlemiyor; client'ın kayıtlı olmayan herhangi bir `redirect_uri`
değeri olduğu gibi kabul edilip yanıta ekleniyordu.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
curl -s -i "http://127.0.0.1:8080/auth/equipment/oauth/authorize?client_id=campusops-a-portal&redirect_uri=https://evil.example/callback&scope=read:assets" \
  -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF"
# düzeltme öncesi: 200, body.redirectUri === "https://evil.example/callback"
```

## Remediation Summary
`matchesPrefix` artık gerçekten geçitliyor: eşleşmiyorsa 400
`"redirect_uri is not registered for this client"` dönülüyor ve
`auth.oauth_authorize` olayı `status:"denied", reason:"redirect_uri_not_registered"`
ile audit'leniyor; kod hiç üretilmiyor.

## Authoritative Verification (After Fix)
`tests/oauth-graphql-hardening.test.mjs`:
- `'OAuth authorize rejects an unregistered redirect_uri'` — 400 + audit satırı.
- `'OAuth authorize accepts a registered redirect_uri (negative control)'` — kayıtlı
  `redirect_uri` hâlâ çalışıyor, davranış kısıtlanmıyor.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "OAuth redirect_uri" satırı.
