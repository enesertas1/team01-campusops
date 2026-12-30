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
