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

Sadece her iki sürümde de kaydedilen gözlemler karşılaştırıldı. Sonuçlar mevcut işlevlerin sürdüğünü gösteriyor. İlk ölçümler farklı geliştirme aşamalarından geliyor.

| Başlangıç | Ortak ölçüm | Sonuç |
|---|---|---|
| 63b2e65 | Üye oturumu, normal not ve anonim istek | 4/4 eşleşti |
| 5fcb3f2 | Temel uygulama kontrolleri | 16/16 eşleşti |
| b3cffd8 | Formlar, yenileme ve oturum sayıları | 6/6 eşleşti |

[tests/compare-identity-evidence.mjs](../tests/compare-identity-evidence.mjs) · [tests/results/identity-access/comparison.txt](../tests/results/identity-access/comparison.txt) (1-30)

## Teslim durumu

> [EVIDENCE NEEDED] İlk kategori için üç vaka bekleniyor. Pack A numaraları ile bu çalışmaların birebir eşleşmesi ve önceki sürümlerdeki olumsuz işlemlerin gerçek etkisi henüz belgelenmedi. İç notlar ve çıkış ekranı mevcut kontrolleri destekliyor.

Uygulama sürümü f729c72, ölçüm sürümü dc06366. Ekip onayı bekleyen izin varsayımları ve yapay zekâ katkıları [ai-provenance/decisions.md](../ai-provenance/decisions.md) dosyasında kayıtlı.

# Oturumun geçerliliği

Bir üye iki ayrı istemcide oturum açıyor. A istemcisinde yeniden giriş veya çıkış yapıldığında B oturumu çalışmaya devam etmeli. A'nın önceki oturumuna ait çerez ve parola girişinde verilen JWT geçerliliğini birlikte kaybetmeli.

## Başlangıç ve karşılaştırma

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

## Üyelik değişince

Geçici PostgreSQL tablolarında geçerli üyelik kabul edildi. Hesabın kapatılması, rol veya kurum değişikliği, sürenin dolması ve iptal ayrı ayrı sınandı. Her seferinde tek koşul değişti ve uygulama kullanıcıyı oturum açmış saymadı. [tests/fixtures/identity-policy.cjs](../tests/fixtures/identity-policy.cjs) · [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (20-25)

## Kod değişikliği ve sınır

application/services/api/src/auth.ts dosyasında giriş ve çıkış yolları 63b2e65 sürümünde 455 ve 582. satırlarda başlıyordu. f729c72 sürümünde çerez ve giriş JWT'si aynı etkin oturumla doğrulanıyor (179-267). Yenileme ve iptal aynı oturum kaydını esas alıyor (351-390, 422-430). [tests/identity.test.mjs](../tests/identity.test.mjs)

> [EVIDENCE NEEDED] İlk ölçümde iki istemcide yeniden giriş ve değişen üyelik koşulları kayda alınmadı. Bağımsız OAuth izinleri bu testin dışında.

# Kayıt bazlı yetkilendirme

Bir görevli yeni bir ekipman kaydı oluşturuyor. Aynı kurumdan bir üye paylaşılan kayda not ekleyip bir birim ayırtabiliyor. Kayıt sahibi görünürlüğü özel yaptığında yalnızca kendisinin erişebilmesi, ekibin kullandığı çalışma kuralı. [tests/record-access.test.mjs](../tests/record-access.test.mjs)

## İşlem öncesi ve sonrası

5fcb3f2 sürümündeki temel kontroller güncel sürümle eşleşti. Aşağıdaki satırlar güncel sürümdeki tek bir geçici kayda ait. Reddedilen işlemlerden sonra başlık korundu ve iş akışının durumu draft olarak kaldı.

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

## Sunucuda ayrı kontrol

Geçici kayıt üzerinde iki yazma kabul edildi, üçüncüsü reddedildi. PostgreSQL'de bir normal ve bir iç not vardı. REST ve GraphQL görevliye iki, üyeye bir not döndürdü. Yerel asistanın saklanan girdisi ve önizlemenin iki biçimi yalnızca normal notu içerdi. Önizleme doğrudan worker işlevinde sınandı. [tests/fixtures/note-preview.cjs](../tests/fixtures/note-preview.cjs) · [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (45-49)

## Kod değişikliği ve sınır

b3cffd8 sürümünde not ekleme ve okuma aynı kayıt iznine dayanıyordu (application/services/api/src/routes/records.ts, 370-374 ve 861-863). f729c72 sürümünde not türü de denetleniyor (362-383). application/services/web/src/App.tsx içinde oturum kapanınca korunan sayfalar kaldırılıyor (268-273). [tests/record-access.test.mjs](../tests/record-access.test.mjs) · [tests/browser/record-ui.mjs](../tests/browser/record-ui.mjs)

> [EVIDENCE NEEDED] İlk Chrome ölçümü iç notu veya çıkış sonrası geri dönüşü sınamadı. Görevli aynı zamanda kayıt sahibi. Rolü sahiplikten ayıran ölçüm, yapay satırlarla yapılan karar testinde bulunuyor. [tests/results/identity-access/regression.txt](../tests/results/identity-access/regression.txt) (33-43)
