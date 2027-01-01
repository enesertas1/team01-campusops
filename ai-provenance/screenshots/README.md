# Gemini ile zafiyet açıklama oturumu — ekran görüntüleri

Bu klasördeki 7 ekran görüntüsü, bu branch'te (`security/f0x-untouched-boundaries`)
bulunup düzeltilen 13 güvenlik bulgusunun Gemini'ye anlattırılıp "neden açık /
saldırgan ne yapar / nasıl çözülür" formatında özetlendiği sohbetin kaydıdır.
Sırayla:

1. `gemini-sohbet-01-giris-ve-xxe.png` — giriş istemi ve XXE ile dosya okuma
2. `gemini-sohbet-02-ssrf-oauth.png` — XXE/SSRF devamı ve OAuth redirect_uri
3. `gemini-sohbet-03-pkce-graphql.png` — PKCE eksikliği ve GraphQL introspection
4. `gemini-sohbet-04-workflow-quota.png` — workflow adım atlama ve quota idempotency
5. `gemini-sohbet-05-proxy-cache-xss.png` — proxy cache ve stored XSS
6. `gemini-sohbet-06-ai-tool-policy.png` — agent tool-policy
7. `gemini-sohbet-07-prompt-injection.png` — prompt-injection koruması

Bu görüntüler ikincil/öğretici materyaldir; her bulgunun asıl kanıtı
`evidence/drafts/` altındaki ilgili klasörlerde, kod ve test çıktılarıyla birlikte yer alır.
