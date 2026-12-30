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

## Üçüncü AI oturumu (aynı branch, Ege hariç kalan boşluklar)

İstek: ekip, proje genelinde test edilmesi gerekenlerin bitip bitmediğini
sordu. `notes/case-register.md`'nin üst tablosu hâlâ 0/18 gösteriyordu;
kategori bazında yapılan analizde İş akışı ve eşzamanlılık, İstemci tarafında
gösterim/önbellek ve Yerel model ve ajan yönetimi kategorilerinin her birinde
gerekenin yalnızca 1/2'sinin tamamlandığı görüldü. Ekip, Ege'nin sorumlu
olduğu alanlara (kimlik/erişim/oturum, kayıt erişimi, SBOM/rapor filtresi)
dokunulmadan kalan üç boşluğun doldurulmasını istedi.

Statik kod incelemesiyle üç bağımsız bulgu tespit edildi: (1) quota
rezervasyon uç noktasında (`reservePath`) istemci tarafından sağlanan
`requestKey` hiçbir zaman mükerrerlik için kontrol edilmiyordu - aynı
anahtarla tekrar eden bir istek quota'yı her seferinde ikinci kez
düşürüyordu; (2) `RecordDetailPage.tsx` kayıt/not içeriğini
`dangerouslySetInnerHTML` ile hiçbir sanitizasyon olmadan render ediyordu -
herhangi bir not yazarı, o kaydı görüntüleyen herkesin (operator/admin dahil)
tarayıcısında kod çalıştırabiliyordu; (3) agent-service'te zaten tam olarak
uygulanmış bir prompt-injection izolasyon mekanizması
(`formatIsolatedRecordContext`/`sanitizeUntrustedDelimiter`) vardı, ama
`/summarize` ucunda bu özellik `const contextIsolated = false;` ile sabit
olarak kapatılmıştı ve `/execute` ucunda hiç mevcut değildi - bir nota
gömülü enjeksiyon sinyali, hiçbir gerçek çağıran niyeti olmadan modelin
özetini manipüle edebiliyordu. Üçü için de kod düzeltmesi uygulandı; ilk
ikisi için API seviyesinde otomatik regresyon testleri
(`tests/quota-reserve-idempotency.test.mjs`,
`tests/agent-prompt-isolation.test.mjs`), üçüncüsü (frontend/XSS) için bu
repoda tarayıcı test altyapısı bulunmadığından statik bir kaynak-kodu
regresyon kontrolü (`tests/record-notes-xss-static.test.mjs`) yazıldı - canlı
kanıt (tarayıcı ekran görüntüsü) takımdan bekleniyor. Docker bu AI oturumunda
da çalıştırılamadığı için diğer tüm canlı kanıtlar da takımın kendi ortamında
üretilmeli. `notes/case-register.md`'nin üst özet tablosu ve Ege'nin
alanlarına ait bölümler bu oturumda da değiştirilmedi.
