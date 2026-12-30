# Team 01 · Pack A | Vaka takibi

Kaynak, ekibin 29 Aralık 2026 tarihinde paylaştığı “Authorized Local Scope” ve
“Frozen Scope” metnidir. Vaka numaraları pakete göre karıştırılmıştır.
Aşağıdaki satır sırası resmî F numaralarını göstermez. Bir vaka bir kez sayılır.

| Güvenlik alanı | Gereken | Doğrulanan | Mevcut çalışma |
|---|---:|---:|---|
| Kimlik, erişim denetimi ve oturum | 3 | 0 | [Oturum](identity.md), [kayıt yetkileri](record-access.md), [iç notlar ve tarayıcıda çıkış](browser-checks.md) test edildi. Resmî eşleştirme ve önceki sürümün etki kanıtları bekleniyor. |
| API, OAuth/JWT, GraphQL ve sorgu katmanı | 4 | 0 | Henüz doğrulanmış bulgu yok. |
| İş akışı ve eşzamanlılık | 2 | 0 | Henüz doğrulanmış bulgu yok. |
| İstemci tarafında gösterim, HTTP yönlendirme ve önbellek | 2 | 0 | Henüz doğrulanmış bulgu yok. |
| Dosya yolları, XML ayrıştırma ve dış istekler | 3 | 0 | Henüz doğrulanmış bulgu yok. |
| Bileşen envanteri, SBOM ve servis yetkileri | 2 | 0 | [Envanter](../sbom/README.md) ve [servis testleri](../tests/build.test.mjs) hazır. |
| Yerel model ve ajan yönetimi | 2 | 0 | Henüz doğrulanmış bulgu yok. |
| **Toplam** | **18** | **0** | **Numarası doğrulanan vaka yok.** |

## Numarası belirlenmemiş çalışmalar

İlk kategori için [rapor taslağı](../report/identity-access.pdf) ve
[kanıt dizini](../tests/results/identity-access/README.md) hazır.
[ZIP ve repo incelemesi](../tests/results/identity-access/pack-review.md) F01'in şablonda örnek olarak geçtiğini gösteriyor.
[Orijinal ZIP üzerinde yeniden ölçüm](../tests/results/identity-access/before-fix/remeasure/README.md) normal oturumlar ve kayıt sahibinin üç çıktısını kapsıyor. Eski sürümdeki yetkisiz erişim etkisi ve Pack A eşleştirmesi açık.
Özel kayıt sahipliği ile iç notlara erişim kuralları ekip incelemesi bekliyor.
Bu başlıklar ayrı bulgular olarak sayılmadı.

[Kayıt yetkileri](record-access.md) için on farklı rol, kurum ve görünürlük
birleşimi ile yeni bir kaydın paylaşımdan özele geçişi sınandı. [Sonuçlar](../evidence/drafts/record-access/regression.txt)
veritabanı satırlarını ve iki farklı kullanıcıya ait dışa aktarma çıktılarını kapsıyor.

[Kimlik ve oturum](identity.md) çalışmasında bir üyenin iki farklı oturumu,
yeniden giriş ve çıkış sonrası erişim ile geçici tablolarda altı üyelik ve
geçerlilik koşulu doğrulandı. [Sonuçlar](../evidence/drafts/identity/regression.txt)
uygulamadaki savunma kontrollerini belgeliyor. Başlangıç ölçümünde yalnızca
normal üye akışı ve anonim not kontrolü vardı.

[Rapor filtresi](report-filter.md) için yapılandırılmış arama ve eski ifade
değerlendirmesi karşılaştırıldı. [İlk kayıtlar](../evidence/drafts/report-filter/negative-before.txt)
üyenin kendi kaydında çelişen iki koşulun boş sonuç verdiğini gösteriyor.
[Son kayıtlar](../evidence/drafts/report-filter/after.txt) yeni girdi kurallarını doğruluyor.
Güvenlik etkisi ve Pack A numarası henüz doğrulanmadı. Ham kayıtlardaki F01,
ilk çalışmada kullanılan ekip içi etikettir. Bu çalışmayı toplama eklemeyin.

## AI oturumu — dokunulmamış alanlarda yeni aday vakalar (29-30 Aralık 2026)

Ege'nin üzerinde çalıştığı alanlar (kimlik/oturum, kayıt erişimi, rapor
filtresi/SBOM) dışında kalan alanlarda statik kod incelemesiyle altı yeni
bulgu tespit edildi, düzeltildi ve `security/f0x-untouched-boundaries`
dalında ayrı commit'ler hâlinde kaydedildi. Hiçbiri henüz "doğrulanmış"
sayılmıyor — bu AI oturumunda Docker çalıştırılamadığı için canlı
PostgreSQL/audit-log kanıtı yok; her taslak klasöründeki [KANIT GEREKLİ]
komutları takımın kendi ortamında çalıştırılmalı.

| Taslak | Alan | Durum | Kanıt/test |
|---|---|---|---|
| [recover-link](../evidence/drafts/recover-link/README.md) | Kimlik, erişim denetimi ve oturum | Düzeltildi (commit `a31e615`), test yazılmadı | — |
| [proxy-cache](../evidence/drafts/proxy-cache/README.md) | İstemci gösterim, HTTP yönlendirme ve önbellek | Düzeltildi (commit `a31e615`), test yazılmadı | — |
| [xxe-file-read](../evidence/drafts/xxe-file-read/README.md) | Dosya yolları, XML ayrıştırma ve dış istekler | Düzeltildi + test (commit `c08bfff`) | [tests/xml-entities.test.mjs](../tests/xml-entities.test.mjs) |
| [xxe-ssrf](../evidence/drafts/xxe-ssrf/README.md) | Dosya yolları, XML ayrıştırma ve dış istekler | Düzeltildi + test (commit `c08bfff`) | [tests/xml-entities.test.mjs](../tests/xml-entities.test.mjs) |
| [outbound-fetch-ssrf](../evidence/drafts/outbound-fetch-ssrf/README.md) | Dosya yolları, XML ayrıştırma ve dış istekler | Düzeltildi + test (commit `c08bfff`) | [tests/outbound-fetch-ssrf.test.mjs](../tests/outbound-fetch-ssrf.test.mjs) |
| [agent-policy-workflow-bypass](../evidence/drafts/agent-policy-workflow-bypass/README.md) | Yerel model/ajan yönetimi + İş akışı ve eşzamanlılık (çok adımlı senaryo adayı) | Düzeltildi + test (commit `8732b0a`) | [tests/workflow-transition-bypass.test.mjs](../tests/workflow-transition-bypass.test.mjs) |

Bu altı taslak, toplam sayıma (0/18) henüz eklenmedi; resmi F/C numarası ve
canlı kanıt olmadan eklenmemeli.

## Her vaka için kontrol listesi

- [ ] Pack A numarasının dayanağını, alanı, aktörü, işlemi ve nesneyi yaz.
- [ ] Normal davranışı kaydet. Kontrollü karşılaştırmada hangi koşulun değiştiğini belirt.
- [ ] Etkiyi birincil kaynaktan göster. İlgili veritabanı satırı, dosya kaydı, denetim olayı, iş izi veya tarayıcıda oluşan DOM kullanılabilir.
- [ ] Kök nedeni kaynak dosya, satır aralığı ve sürümle ilişkilendir.
- [ ] Düzeltmeyi ve geçerli işlevlerin korunduğunu belgeleyip değişen servisleri yeniden derle.
- [ ] Düzeltme sonrası aynı karşılaştırmayı tekrarla. Olumlu ve olumsuz otomatik testleri ekle.
- [ ] Raporda kanıt dosyalarına bağlantı ver. Yapay zekâ katkısını ve ekip kararını kaydet.
- [ ] Kanıtı kaydettikten sonra değişen yerel test verilerini sıfırla. Başlangıç testlerinin 16/16 geçtiğini doğrula.

## Çok adımlı senaryolar

Bu senaryolar 18 vakadan ayrı izlenir. Her biri daha önce sayılan vakaları
birleştirmeli ve baştan sona aynı akışa ait kanıtları ilişkilendirmelidir.
Yukarıdaki kontroller senaryolar için de geçerlidir.

| Senaryo | Bağlı vakalar ve alanlar | Ortak durum kanıtı | Regresyon | Durum |
|---|---|---|---|---|
| C1 | — | — | — | Açık |
| C2 | — | — | — | Açık |
| C3 | — | — | — | Açık |
| C4 | — | — | — | Açık |

## Yerel doğrulama

Yalnızca takımın yerel Docker Compose ortamını kullanın. Komutlar ve
sıfırlama sırası [README](../README.md) içinde yer alıyor. Test çıktılarını
sıfırlamadan önce saklayın. Parola, çerez ve erişim belirteçlerini kaydetmeyin.

## İkinci AI oturumu — API/OAuth/JWT/GraphQL boşluğu (30 Aralık 2026)

Yukarıdaki altı bulgudan sonra, 18 vakanın en büyük boş kalemi olan
"API, OAuth/JWT, GraphQL ve sorgu katmanı" (4 vaka, 0 çalışma) alanında
`application/services/api/src/auth.ts` (OAuth authorization-code akışı) ve
`application/services/api/src/routes/graphql.ts` statik olarak incelendi.
Dört bağımsız bulgu tespit edildi, düzeltildi ve aynı dalda commit edildi.
Hiçbiri henüz "doğrulanmış" sayılmıyor — canlı kanıt takımın kendi ortamında
üretilmeli.

| Taslak | Alan | Durum | Kanıt/test |
|---|---|---|---|
| [oauth-redirect-uri](../evidence/drafts/oauth-redirect-uri/README.md) | API/OAuth/JWT/GraphQL | Düzeltildi + test | [tests/oauth-graphql-hardening.test.mjs](../tests/oauth-graphql-hardening.test.mjs) |
| [oauth-scope-escalation](../evidence/drafts/oauth-scope-escalation/README.md) | API/OAuth/JWT/GraphQL | Düzeltildi + test | [tests/oauth-graphql-hardening.test.mjs](../tests/oauth-graphql-hardening.test.mjs) |
| [oauth-pkce-bypass](../evidence/drafts/oauth-pkce-bypass/README.md) | API/OAuth/JWT/GraphQL | Düzeltildi + test | [tests/oauth-graphql-hardening.test.mjs](../tests/oauth-graphql-hardening.test.mjs) |
| [graphql-introspection](../evidence/drafts/graphql-introspection/README.md) | API/OAuth/JWT/GraphQL | Düzeltildi + test | [tests/oauth-graphql-hardening.test.mjs](../tests/oauth-graphql-hardening.test.mjs) |

Bu dört taslak da toplam sayıma (0/18) henüz eklenmedi; resmi F/C numarası ve
canlı kanıt olmadan eklenmemeli. Eklendiğinde "API, OAuth/JWT, GraphQL ve
sorgu katmanı" satırının "Gereken 4 / Doğrulanan 0" durumu değişecek.

## Üçüncü AI oturumu — Ege hariç kalan boşluklar (30-31 Aralık 2026)

Proje genelinde "eksik kalan ne?" sorusuna cevaben yapılan kategori bazlı
analizde, aşağıdaki üç kategorinin her birinde gerekenin yalnızca 1/2'sinin
tamamlandığı görüldü: İş akışı ve eşzamanlılık, İstemci tarafında gösterim/
HTTP yönlendirme/önbellek, Yerel model ve ajan yönetimi. Ekibin açık isteği
üzerine, Ege'nin sorumlu olduğu alanlara (kimlik/erişim/oturum, kayıt
erişimi, SBOM/rapor filtresi) dokunulmadan bu üç kategorideki eksik ikinci
bulgular dolduruldu.

| Taslak | Alan | Durum | Kanıt/test |
|---|---|---|---|
| [quota-reserve-idempotency-bypass](../evidence/drafts/quota-reserve-idempotency-bypass/README.md) | İş akışı ve eşzamanlılık | Düzeltildi + test | [tests/quota-reserve-idempotency.test.mjs](../tests/quota-reserve-idempotency.test.mjs) |
| [record-notes-stored-xss](../evidence/drafts/record-notes-stored-xss/README.md) | İstemci tarafında gösterim/önbellek | Düzeltildi + statik regresyon testi (canlı tarayıcı kanıtı bekleniyor) | [tests/record-notes-xss-static.test.mjs](../tests/record-notes-xss-static.test.mjs) |
| [agent-prompt-injection-isolation](../evidence/drafts/agent-prompt-injection-isolation/README.md) | Yerel model ve ajan yönetimi | Düzeltildi + test | [tests/agent-prompt-isolation.test.mjs](../tests/agent-prompt-isolation.test.mjs) |

Bu üç taslak da toplam sayıma (0/18) henüz eklenmedi; resmi F/C numarası ve
canlı kanıt olmadan eklenmemeli. Eklendiğinde ilgili üç kategorinin
"Gereken 2 / Doğrulanan 1" durumu "Doğrulanan 2"ye çıkacak (XSS için canlı
kanıt — tarayıcı ekran görüntüsü — hâlâ gerekli).

Bu oturumda **hiç dokunulmayanlar** (kasıtlı olarak, Ege'nin sorumluluğu):
kimlik/erişim/oturum alanı, kayıt erişimi (record-access) alanı, SBOM/rapor
filtresi alanı, ve `notes/case-register.md`'nin üst özet tablosu/resmi
F0x-Cx numaralandırması (bu, takımın/Ege'nin kararı — AI tarafından
atanmadı). C1-C4 senaryoları da bu oturumda formalize edilmedi.
