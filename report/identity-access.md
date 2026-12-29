# Kimlik, erişim ve oturum

Team 01, Pack A ekipman uygulamasında aynı kullanıcının iki oturumunu ve iki kişinin aynı kayıt üzerindeki izinlerini sınadı. Sonuçlar 29 Aralık 2026 tarihli yerel çalıştırmaya aittir. Aşağıdaki başlıklar test alanlarıdır. Resmî vaka sayısına eklenmemiştir.

## Yerel doğrulama

| Ölçüm | Sonuç | Kanıt |
|---|---|---|
| Temel işlevler | 16/16 geçti | [tests/results/identity-access/smoke.txt](../tests/results/identity-access/smoke.txt) |
| Tüm regresyon paketi | 20/20 geçti | [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) |
| Chrome | İki hesap geçti | [tests/results/identity-access/browser.txt](../tests/results/identity-access/browser.txt) |
| Son sıfırlama | 0 oturum, 12 kayıt, 1 denetim olayı | [tests/results/identity-access/reset.txt](../tests/results/identity-access/reset.txt) |

## Önceki sürümlerle karşılaştırma

İlk ekip günlüğünde sıfırlama atlanmıştı. Bu nedenle o günlük için yalnızca 16 işlev kontrolünün sırasını ve sonucunu karşılaştırdık. Sonraki sürümlerde de her iki tarafta kayıtlı gözlemleri kullandık.

| Başlangıç | Ortak ölçüm | Sonuç |
|---|---|---|
| original-pack | İlk ekip günlüğündeki işlev kontrolleri | 16/16 eşleşti |
| 63b2e65 | Üye oturumu, normal not ve anonim istek | 4/4 eşleşti |
| 5fcb3f2 | Temel uygulama kontrolleri | 16/16 eşleşti |
| b3cffd8 | Formlar, yenileme ve oturum sayıları | 6/6 eşleşti |

[tests/compare-identity-evidence.mjs](../tests/compare-identity-evidence.mjs) · [tests/results/identity-access/comparison.txt](../tests/results/identity-access/comparison.txt) (1-30, 54)

## Teslim durumu

ZIP'teki 103 dosya, original-pack ve main (afc9118) sürümlerindeki karşılıklarıyla birebir eşleşti. F01 şablonda örnek olarak geçiyor. [tests/results/identity-access/pack-review.md](../tests/results/identity-access/pack-review.md)

> [EVIDENCE NEEDED] İlk kategori için üç vaka bekleniyor. Pack A numaraları ile bu çalışmaların birebir eşleşmesi ve önceki sürümlerdeki olumsuz işlemlerin gerçek etkisi henüz belgelenmedi. İç notlar ve çıkış ekranı mevcut kontrolleri destekliyor.

Uygulama sürümü f729c72. İlk ölçüm dc06366, genişletilmiş testler 999e8ec. Sayfa 7 arşiv kayıtlarını, sayfa 8 orijinal ZIP ile yapılan yeni ölçümü gösteriyor. [ai-provenance/decisions.md](../ai-provenance/decisions.md)

# Oturumun geçerliliği

Bir üye iki ayrı istemcide oturum açıyor. A istemcisinde yeniden giriş veya çıkış yapıldığında B oturumu çalışmaya devam etmeli. A'nın önceki oturumuna ait çerez ve parola girişinde verilen JWT geçerliliğini birlikte kaybetmeli.

## İlk ölçüm ve oturum sınırı

63b2e65 sürümünde anonim not isteği veritabanına satır eklemedi. Üye girişinde etkin oturum sayısı bir arttı. Üyenin kendi kaydına yazdığı tek not çıkıştan sonra korundu. Aynı test son sürümde de geçti. [tests/session.test.mjs](../tests/session.test.mjs) · [tests/results/identity-access/comparison.txt](../tests/results/identity-access/comparison.txt) (1-5)

## PostgreSQL oturum sayıları

İki istemci HTTP istekleriyle temsil edildi. Sayılar testten önceki duruma göre değişimdir. A'da yeniden giriş, ilk oturumu kapattığı için üç başarılı giriş sonunda üç iptal kaydı bulunuyor.

| İşlem | Etkin | İptal edilmiş |
|---|---|---|
| Başlangıç | 0 | 0 |
| A ile giriş | 1 | 0 |
| B ile giriş | 2 | 0 |
| A ile yeniden giriş | 2 | 1 |
| A ile çıkış | 1 | 2 |
| B ile çıkış | 0 | 3 |

[tests/identity.test.mjs](../tests/identity.test.mjs) · [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (26-32)

## Olumsuz testler ve üyelik durumu

Geçici PostgreSQL tablolarında geçerli üyelik kabul edildi. Hesabın kapatılması, rol veya kurum değişikliği, sürenin dolması ve iptal ayrı ayrı sınandı. Her seferinde tek koşul değişti ve uygulama kullanıcıyı oturum açmış saymadı. [tests/fixtures/identity-policy.cjs](../tests/fixtures/identity-policy.cjs) · [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (20-25)

## Kod değişikliği ve sınır

application/services/api/src/auth.ts içinde 63b2e65 sürümündeki giriş ve çıkış yolları 455 ve 582. satırlarda başlıyordu. f729c72 sürümünde sunucu hem çerez hem de giriş JWT'si için etkin oturumu doğruluyor (179-267). Yeniden giriş önceki satırı iptal edip yeni satır açıyor (351-390). Çıkış ilgili satırı iptal ediyor (422-430). [tests/identity.test.mjs](../tests/identity.test.mjs)

> [EVIDENCE NEEDED] Sayfa 8'de orijinal ZIP üzerinde iki bağımsız oturum ölçüldü. Yeniden giriş ve değişen üyelik koşulları eski sürümde ölçülmedi. OAuth izinleri bu testin dışında.

# Kayıt bazlı yetkilendirme

Bir görevli yeni bir ekipman kaydı oluşturuyor. Aynı kurumdan bir üye paylaşılan kayda not ekleyip bir birim ayırtabiliyor. Kayıt sahibi görünürlüğü özel yaptığında yalnızca kendisinin erişebilmesi, ekibin kullandığı çalışma kuralı. [tests/record-access.test.mjs](../tests/record-access.test.mjs)

## Görünürlük ve kontrollü işlem karşılaştırması

5fcb3f2 sürümündeki temel kontroller güncel sürümle eşleşti. Güncel testte aynı üye, aynı kayda erişirken yalnızca kaydın görünürlüğü değişti. Üye önce not yazıp rezervasyon yaptı. Kayıt özel olduktan sonra iki işlem de reddedildi. Başlık ve draft durumu korundu.

| PostgreSQL ölçümü | Kota | Not | Kota hareketi | Durum geçişi |
|---|---|---|---|---|
| Oluşturma | 2 | 0 | 0 | 0 |
| İki not ve bir rezervasyon | 1 | 2 | 1 | 0 |
| Düzenleme ve geçiş reddi | 1 | 2 | 1 | 0 |
| Sahibi kaydı özel yaptı | 1 | 2 | 1 | 0 |
| Üyenin not ve rezervasyon reddi | 1 | 2 | 1 | 0 |

[tests/results/identity-access/comparison.txt](../tests/results/identity-access/comparison.txt) (6-22) · [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (44-55)

## Kayıt başka bir çıktıda görünüyor mu?

Test, görünürlük değiştikten sonra oluşturulan iki JSON dosyasını PostgreSQL artifacts tablosundan okudu. Sahibin dokuz kaydından biri test kaydıydı. Üyenin sekiz kaydında test kaydı yoktu. Her iki çıktıda da kurum ve özel kayıt sahipliği koşullarının dışında kalan satır sayısı sıfırdı. [tests/record-access.test.mjs](../tests/record-access.test.mjs) · [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (53-55)

## Kod değişikliği ve sınır

5fcb3f2 sürümünde liste, ayrıntı ve güncelleme ayrı işlem yollarındaydı (application/services/api/src/routes/records.ts, 565, 946, 990). f729c72 sürümünde application/db/schema.sql (213-232) kurum, sahiplik, görünürlük ve işlem kararını birleştiriyor. Dışa aktarım da işi başlatan kişi için bu kuralı uyguluyor (application/services/worker/src/handlers.ts, 167). [tests/record-access.test.mjs](../tests/record-access.test.mjs)

> [EVIDENCE NEEDED] İlk sürümün normal işlev testlerinde aynı özel kayıt için iki kullanıcıya ait çıktıların karşılaştırması yok. Önceden indirilmiş dosyalar sınanmadı.

# İç notlar ve çıkış ekranı

Ekip varsayımına göre kaydı okuyabilen görevli ve yönetici iç not ekleyip okuyabilir. Normal üye, kayıt sahibi olsa bile bu yetkiyi almaz. Bu ayrımın ekip tarafından onaylanması gerekiyor. [tests/record-access.test.mjs](../tests/record-access.test.mjs)

## Aynı kayıt, iki farklı görünüm

Chrome'da A-ASSET-110 kaydını önce sahibi olan görevli, sonra aynı kurumdan bir üye açtı. Sayfa yenilendiğinde görevlinin yazdığı iç not için veritabanında hâlâ tek satır vardı. Üyenin ekranında o not yer almadı.

| Tarayıcı gözlemi | Görevli | Üye |
|---|---|---|
| Durum değiştirme formu | Görünüyor | Yetki açıklaması |
| Rezervasyon ve normal not | Açık | Açık |
| İç not ve işaret kutusu | Görünüyor | Görünmüyor |
| Çıkış, Geri ve eski kayıt adresi | Giriş ekranı | Giriş ekranı |

[tests/browser/record-ui.mjs](../tests/browser/record-ui.mjs) · [tests/results/identity-access/browser.txt](../tests/results/identity-access/browser.txt) (1-9)

[tests/results/identity-access/owner.png](../tests/results/identity-access/owner.png) · [tests/results/identity-access/member.png](../tests/results/identity-access/member.png)

## Aynı yetkinin sunucuda sınanması

Üye normal not, görevli iç not ekledi. Üyenin iç not ekleme isteği reddedildi. PostgreSQL'de aynı iki satır kaldı. REST ve GraphQL görevliye iki, üyeye bir not döndürdü. Yerel asistanın saklanan girdisi ve önizlemenin iki biçimi yalnızca normal notu içerdi. Önizleme doğrudan worker işlevinde sınandı. [tests/fixtures/note-preview.cjs](../tests/fixtures/note-preview.cjs) · [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (45-49)

## Kod değişikliği ve sınır

b3cffd8 sürümünde uygulama not türünü yetki kararına katmıyordu (application/services/api/src/routes/records.ts, 370-374 ve 861-863). f729c72 sürümünde okuma ve yazma sırasında not türü de denetleniyor (362-383). application/services/web/src/App.tsx içinde oturum kapanınca korunan sayfalar kaldırılıyor (268-273). [tests/record-access.test.mjs](../tests/record-access.test.mjs) · [tests/browser/record-ui.mjs](../tests/browser/record-ui.mjs)

> [EVIDENCE NEEDED] İlk Chrome ölçümü iç notu veya çıkış sonrası geri dönüşü sınamadı. Görevli aynı zamanda kayıt sahibi. Rolü sahiplikten ayıran ölçüm, yapay satırlarla yapılan karar testinde bulunuyor. [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (33-43)

# Kanıtların kapsamı

Rapor şablonunun 4. bölümünde her bulgu için önceki davranış, kontrollü olumsuz test, kalıcı durum, kök neden, düzeltme ve regresyon sonuçları isteniyor. Aşağıdaki tablo hangi sorunun hangi sayfada yanıtlandığını gösteriyor. Satırlar ekibin çalışma başlıklarıdır.

| Sayfa ve sınır | Doğrulanan davranış | İlk sürümde eksik ölçüm |
|---|---|---|
| 2 · Oturum | Üyenin A oturumu kapanınca B çalışıyor. | Önceki girişin yeniden giriş ve çıkış sonrasındaki durumu |
| 3 · Kayıt | Üye özel kayda yazamıyor. Kayıt üyenin yeni çıktısında yok. | Aynı kaydın iki kullanıcının saklanan çıktılarına yansıması |
| 4 · İç not ve ekran | Üye normal notu görüyor. Çıkış sonrası kayıt ekranı kapanıyor. | İç not için rol karşılaştırması ve çıkış sonrası tarayıcı görünümü |

[tests/identity.test.mjs](../tests/identity.test.mjs) · [tests/record-access.test.mjs](../tests/record-access.test.mjs) · [tests/browser/record-ui.mjs](../tests/browser/record-ui.mjs)

## Eski kayıtlar hangi tarihe ait?

29 Aralık günü 5fcb3f2 sürümünde oturum düzeltmesi zaten vardı. Bu sürümdeki altı oturum ölçümü güncel sonuçlarla eşleşti. b3cffd8 sürümünde kayıt yetkileri uygulanmıştı. Bu sürümde iki dışa aktarma sonucu ve altı ortak işlem için on izin satırı güncel sonuçlarla eşleşti. Yeni iç not izni bu karşılaştırmaya katılmadı.

[tests/results/identity-access/comparison.txt](../tests/results/identity-access/comparison.txt) (31-51)

## Bağımsız tekrar

Saat 13.00'te aynı uygulama ve test koduyla ikinci kez çalıştırılan pakette 16 temel kontrol ve 20 regresyon testi geçti. Önceki çalıştırmayla 37 durum gözlemi ve Chrome günlüğü eşleşti. Sıfırlama sonrasında 0 oturum, 12 ekipman kaydı ve 1 denetim olayı vardı.

[tests/results/identity-access/comparison.txt](../tests/results/identity-access/comparison.txt) (52-53) · [tests/results/identity-access/README.md](../tests/results/identity-access/README.md)

> [EVIDENCE NEEDED] İlk ölçümde anonim not reddedildi. Bu gözlem başka kontrollerin geçmişteki etkisini açıklamıyor. İlgili eski sürümlerdeki etki ve Pack A eşleştirmesi belgelendikten sonra her doğrulanan vaka için ayrı kök neden ve kanıt kaydı açılabilir.

Ekip kararları ve yapay zekâ katkısı · [ai-provenance/decisions.md](../ai-provenance/decisions.md) · [ai-provenance/prompts.md](../ai-provenance/prompts.md)

# Görünürlük değişince erişim

Aynı ekipman kaydının sahibi ve bir üye, oturumlarını değiştirmeden üç aşamaya katıldı. Sahibi kaydı özel yaptı ve sonra tekrar paylaştı. Her aşamada iki yeni JSON çıktısı üretildi. Test, altı ayrı tamamlanmış işi PostgreSQL'deki dosya kayıtlarıyla eşleştirdi.

## Yeni çıktılardaki test kaydı

| Görünürlük | Sahibin çıktısı | Üyenin çıktısı |
|---|---|---|
| Paylaşılan | 9 kayıt içinde 1 kez | 9 kayıt içinde 1 kez |
| Özel | 9 kayıt içinde 1 kez | 8 kayıt içinde yok |
| Yeniden paylaşılan | 9 kayıt içinde 1 kez | 9 kayıt içinde 1 kez |

Üyenin çıktısındaki değişim yalnızca kayıt özelken görüldü. Sahibin erişimi sürdü. REST, GraphQL, rapor ve denetim özeti de üç aşamadaki beklenen görünürlüğü doğruladı. Daha önce oluşturulmuş dosyaların geri alınması bu testin dışında.

[tests/record-access.test.mjs](../tests/record-access.test.mjs) · [tests/results/identity-access/impact/regression.txt](../tests/results/identity-access/impact/regression.txt) (51-66)

## Kayıt ve oturum bütünlüğü

Üyenin özel kayda not ekleme ve rezervasyon işlemleri reddedildi. PostgreSQL'de kota 1, not sayısı 2, kota hareketi 1 ve durum geçişi 0 olarak kaldı. Normal not ile iç not için birer satır vardı. Chrome'da görevli iç notu gördü, üye görmedi.

[tests/results/identity-access/impact/regression.txt](../tests/results/identity-access/impact/regression.txt) (52-66) · [tests/results/identity-access/impact/browser.txt](../tests/results/identity-access/impact/browser.txt)

Ayrı oturum testinde üç giriş, üç oturum satırındaki giriş referanslarıyla eşleşti. Yeniden giriş önceki oturumu kapattı. İki kullanıcı çıkışı iki iptal satırındaki denetim kaydıyla eşleşti. Sonunda testten kalan etkin oturum yoktu.

[tests/identity.test.mjs](../tests/identity.test.mjs) · [tests/results/identity-access/impact/regression.txt](../tests/results/identity-access/impact/regression.txt) (26-38)

## Test sonucu

Başlangıç kontrolleri 16/16, regresyon paketi 20/20 geçti. Son sıfırlamada başlangıçtaki altı tablo sayımı yeniden elde edildi. [tests/results/identity-access/impact/smoke.txt](../tests/results/identity-access/impact/smoke.txt) · [tests/results/identity-access/impact/reset.txt](../tests/results/identity-access/impact/reset.txt)

> [EVIDENCE NEEDED] Karşılaştırma güncel uygulamada yalnızca kayıt görünürlüğünü değiştirdi. İlk sürümde bu işlemlerin yetkisiz erişime neden olup olmadığı bu ölçümden anlaşılamaz.

# Before Fix · Arşiv kayıtları

Her kontrol için ilgili değişiklikten hemen önceki sürümü esas aldık. İlk ekip günlüğünde 16 işlev testi geçti. Bu çalıştırmada sıfırlama atlandığı için sonraki veritabanı sayımlarını ilk çalıştırmaya mal etmedik.

| Kontrol | Önceki sürüm | Değişiklik | Kanıt satırları |
|---|---|---|---|
| Oturum | 63b2e65 | 5fcb3f2 | 6-15 |
| Kayıt yetkisi | 5fcb3f2 | b3cffd8 | 17-32 |
| İç not ve çıkış ekranı | b3cffd8 | f729c72 | 34-48 |

[tests/results/identity-access/before-fix/excerpts.txt](../tests/results/identity-access/before-fix/excerpts.txt) · [tests/verify-before-fix.mjs](../tests/verify-before-fix.mjs)

## Oturum ve anonim not kontrolü

Oturum açmadan yapılan not isteğinden önce ve sonra PostgreSQL'de işaretli not sayısı sıfırdı. Üye giriş yaptığında etkin oturum sayısı 0'dan 1'e çıktı. Kendi kaydına eklediği tek not doğru yazar ve kurumla saklandı. Çıkışta etkin oturum sayısı sıfıra döndü, not korundu. Anonim not denemesi bu sürümde zaten engelleniyordu.

## Kayıt yetkisi ve dışa aktarma

Liste ve ayrıntı açıldı. Üye kendi kaydına bir not ekledi. Ayrı anonim denemede satır oluşmadı. Dışa aktarma işi 15 saniye içinde tamamlandı. Günlük dosyanın içeriğini göstermiyor. Sahip ve üye için ilk iki JSON ölçümü b3cffd8 sürümünde, kayıt yetkisi değiştikten sonra alındı.

## İç not ve çıkış ekranı

İki hesap aynı paylaşılan A-ASSET-110 kaydını açtı. Görevli durum formunu, üye yetki açıklamasını gördü. Sayfa yenilenince sonuç değişmedi. Her iki hesapta da etkin oturum sayısı 0, 1 ve 0 olarak ölçüldü. Ekranlarda bir normal not görünüyor. İç notun kimlere gösterildiği bu denemede ölçülmedi.

[tests/results/identity-access/before-fix/owner.png](../tests/results/identity-access/before-fix/owner.png) · [tests/results/identity-access/before-fix/member.png](../tests/results/identity-access/before-fix/member.png)

> [EVIDENCE NEEDED] Önceki oturumun yeniden girişten sonraki durumu, düzeltme öncesi iki kullanıcıya ait özel kayıt çıktıları, iç not erişimi ve çıkış sonrası geri dönüş için tarihsel durum kaydı yok. Bu kayıtlardan yetkisiz erişim gerçekleştiği sonucu çıkarılamaz.

# Before Fix · Orijinal ZIP ölçümü

29 Aralık 2026, 13.24-13.27 (UTC+03). Orijinal Pack A arşivini ayrı bir dizine açtık. 103 dosya original-pack (d72c8fc) ile eşleşti. Testleri campusops-team01-before projesinde, 127.0.0.1:18081 üzerinde ayrı bir veritabanıyla çalıştırdık.

[tests/results/identity-access/before-fix/remeasure/archive.txt](../tests/results/identity-access/before-fix/remeasure/archive.txt)

## Başlangıç işlevleri ve kalıcı durum

Önce paketin sıfırlama betiği çalıştı. Ardından 16 kontrolün tamamı geçti. İlk iki sütundaki sayılar bu kontrollerin hemen öncesinde ve sonrasında PostgreSQL'den okundu. Son sütun bütün denemeler bitince yapılan sıfırlamaya ait.

| PostgreSQL | Önce | Sonra | Son sıfırlama |
|---|---|---|---|
| Etkin / iptal edilmiş oturum | 0 / 0 | 0 / 1 | 0 / 0 |
| Ekipman / not | 12 / 14 | 12 / 15 | 12 / 14 |
| Kota hareketi / durum geçişi | 12 / 10 | 13 / 11 | 12 / 10 |
| Tamamlanmış iş / dosya | 0 / 3 | 2 / 4 | 0 / 3 |
| Denetim olayı / asistan çalıştırması | 1 / 0 | 13 / 1 | 1 / 0 |

[tests/results/identity-access/before-fix/remeasure/smoke.txt](../tests/results/identity-access/before-fix/remeasure/smoke.txt) · [tests/results/identity-access/before-fix/remeasure/postgres.json](../tests/results/identity-access/before-fix/remeasure/postgres.json)

## Aynı üye, iki Chrome oturumu

Yeni bir sıfırlamanın ardından üye iki bağımsız oturumda kendi A-ASSET-101 kaydını açtı. A'da normal bir not ekleyip çıkış yaptı. B'de sayfayı yenilediğinde not görünüyordu. Etkin oturum sayısı sırasıyla 0, 1, 2, 1 ve 0 oldu. Son durumda iki kapalı oturum ve doğru üyeye ait tek deneme notu vardı.

[tests/results/identity-access/before-fix/remeasure/browser.txt](../tests/results/identity-access/before-fix/remeasure/browser.txt) · [tests/results/identity-access/before-fix/remeasure/browser.png](../tests/results/identity-access/before-fix/remeasure/browser.png)

## Kayıt sahibinin dışa aktarma sonuçları

Görevli, oluşturduğu kaydı paylaşılan, özel ve tekrar paylaşılan duruma getirdi. Üç tamamlanmış işin her birinde kaydın kimliği ve başlığı sahibin JSON çıktısında tam bir kez eşleşti. Sayfa 6'daki güncel sahip sonuçları da 1, 1 ve 1.

[tests/results/identity-access/before-fix/remeasure/owner.txt](../tests/results/identity-access/before-fix/remeasure/owner.txt) · [tests/results/identity-access/impact/regression.txt](../tests/results/identity-access/impact/regression.txt) (58-65)

> [EVIDENCE NEEDED] Bu ölçüm normal kullanıcı ve sahip işlemlerini doğrular. Eski sürümde başka bir kullanıcının özel kayda veya iç nota eriştiğini ya da iptal edilmiş bir oturumun çalıştığını kanıtlamaz.
