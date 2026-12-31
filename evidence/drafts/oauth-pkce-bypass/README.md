# Taslak vaka — OAuth token exchange PKCE code_verifier'ı hiç doğrulamıyor

Durum: kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`). Test:
`tests/oauth-graphql-hardening.test.mjs` (5-7. testler).
[KANIT GEREKLİ]: team'in Docker ortamında gerçek çalıştırma çıktısı eklenmeli.

## Actor / Action / Object
- **Actor:** Bir OAuth authorization code'u ele geçirmiş/gözlemlemiş herhangi bir taraf
  (örn. loglardan, tarayıcı geçmişinden ya da redirect_uri yanlış yapılandırmasından)
- **Action:** `POST {oauth/callback}` çağrısında doğru olmayan ya da hiç
  `code_verifier` göndermeden kodu değiştirmek
- **Object:** Code'u ilk talep eden kullanıcı adına verilen access token (JWT)

## Violated Trust Boundary
API, OAuth/JWT & GraphQL

## Code Root Cause (fix öncesi hâl)
`application/services/api/src/auth.ts`, `handleOAuthCallback`:
```js
const codeVerifier = getStringParam(req, "code_verifier", "codeVerifier");
...
// code_verifier bundan sonra dosyanın hiçbir yerinde kullanılmıyor
```
`/authorize` adımında toplanan `code_challenge`/`code_challenge_method`
(`StoredOAuthCode` içinde saklanıyor) token exchange sırasında **hiçbir zaman**
`code_verifier` ile karşılaştırılmıyordu. PKCE (RFC 7636), tam olarak
authorization code'un araya girilip (interception) başka biri tarafından
exchange edilmesini önlemek için var — burada bu koruma sadece görünüşte
uygulanıyor, gerçekte hiçbir şeyi engellemiyordu.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
# 1) code_challenge ile bir code al
curl -s "http://127.0.0.1:8080/auth/equipment/oauth/authorize?client_id=campusops-a-portal&redirect_uri=http://127.0.0.1:8080/auth/equipment/oauth/callback&scope=read:assets&code_challenge=<S256-challenge>&code_challenge_method=S256" \
  -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF"
# 2) tamamen yanlış/hiç verilmemiş bir code_verifier ile değiştir
curl -s -i -X POST http://127.0.0.1:8080/auth/equipment/oauth/callback \
  -H 'Content-Type: application/json' \
  -d '{"code":"<yukarıdaki code>","client_id":"campusops-a-portal","code_verifier":"yanlis-deger"}'
# düzeltme öncesi: 200 + geçerli accessToken döner (PKCE hiçbir engel oluşturmuyor)
```

## Remediation Summary
`stored.codeChallenge` set edilmişse, gelen `code_verifier` (`S256` için
`base64url(sha256(verifier))`, `plain` için doğrudan) `stored.codeChallenge`
ile karşılaştırılıyor; uyuşmazsa 400 `"Invalid code_verifier"` dönülüyor ve
`auth.oauth_token_exchange` olayı `status:"denied", reason:"pkce_verification_failed"`
ile audit'leniyor. PKCE kullanmayan (code_challenge göndermemiş) client'lar için
davranış değişmiyor — geriye dönük uyumluluk korunuyor.

## Authoritative Verification (After Fix)
`tests/oauth-graphql-hardening.test.mjs`:
- `'OAuth token exchange rejects a PKCE code_verifier that does not match the code_challenge'` — 400.
- `'OAuth token exchange succeeds with the correct PKCE code_verifier (negative control)'` — 200 + accessToken.
- `'OAuth token exchange still works for a non-PKCE authorization code (backward-compat control)'` — 200 + accessToken.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "OAuth PKCE" satırı.
