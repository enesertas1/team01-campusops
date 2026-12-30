# AI Prompts

Vaka başına önemli promptlar (Fxx / Cx · tarih · kim · prompt · kullanılan çıktı).


## Bu AI oturumu (branch `security/f0x-untouched-boundaries`)

İstek: "arkadaşımız egenim buldukşarından kanıt kısımlarını tamamlatıyor. biz de
kalanları yapalım" → "hepsini biz yapalım aksın gitsin" → "dök evet ne
bulduysan ne yaptıysan dök. sonra pr açıcaz o repoda." Ege'nin zaten çalıştığı
alanlar (identity/session, record-access, report-filter/SBOM) dışındaki,
dokunulmamış güvenlik alanlarının statik kaynak kodu incelemesi istendi;
Docker bu AI oturumunda çalıştırılamadığı için yalnızca kod okuma/düzenleme ve
sentetik/birim seviyesinde test yazımı yapıldı — canlı PostgreSQL/audit-log
kanıtı takımın kendi ortamında üretilmelidir (her taslak klasöründeki
[KANIT GEREKLİ] işaretleri).

Kapsanan alanlar ve sonuç: recover-link (Identity/Session), proxy cache
(Client Rendering/Cache), XXE dosya okuma + SSRF ve doğrudan outbound-fetch
SSRF (File Path/XML/Outbound Fetcher), agent tool-policy bypass + workflow
explicitToState bypass (Local Mock LLM & Agent Orchestration + Business
Workflow & Concurrency, çok adımlı senaryo adayı). Altısı için de kod
düzeltmesi uygulandı ve ayrı commit'ler hâlinde `security/f0x-untouched-boundaries`
dalına kaydedildi; her biri için otomatik regresyon testi yazıldı (bkz. ilgili
`evidence/drafts/<slug>/README.md`).

## İkinci AI oturumu (aynı branch, API/OAuth/JWT/GraphQL boşluğu)

İstek: ekip, "neler eksik kaldı bu projede?" sorusunun ardından, 18 vakanın en
büyük boş kalemi olan "API, OAuth/JWT, GraphQL ve sorgu katmanı" (4 vaka, 0
çalışma) alanının statik kod incelemesiyle doldurulmasını istedi.

`application/services/api/src/auth.ts` (OAuth authorization-code akışı) ve
`application/services/api/src/routes/graphql.ts` incelendi. Dört bağımsız
bulgu: (1) `redirect_uri` allowlist kontrolü mantık hatası nedeniyle hiçbir
şeyi geçitlemiyordu, (2) istenen `scope` client'ın `allowed_scopes`'una karşı
hiç doğrulanmıyordu, (3) PKCE `code_verifier` token exchange sırasında asla
kontrol edilmiyordu, (4) GraphQL introspection kimlik doğrulaması olmadan tüm
şemayı veriyordu (dosyada zaten tanımlı ama hiç kullanılmayan
`INTROSPECTION_DISABLED` vb. arayüzler, bunun planlanmış ama uygulanmamış bir
kontrol olduğunu gösteriyor). Dördü için de kod düzeltmesi uygulandı ve tek
bir regresyon test dosyasında (`tests/oauth-graphql-hardening.test.mjs`)
pozitif/negatif kontrollerle test edildi. Docker bu AI oturumunda da
çalıştırılamadığı için canlı kanıt yine takımın kendi ortamında üretilmeli.
