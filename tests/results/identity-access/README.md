# İlk kategori için kanıt dizini

29 Aralık 2026, Team 01, Pack A. İlk test kodu `dc06366`, genişletilmiş ölçüm `999e8ec`, son uygulama değişikliği `f729c72`. Kullanılan Docker Compose projesi `campusops-team01`. Bütün uygulama istekleri yerel proxy üzerinden gitti. Geçici tablo, önizleme ve veritabanı okumaları yerel servislerde çalıştı.

[Kategori raporu](../../../report/identity-access.md) · [PDF](../../../report/identity-access.pdf) · [Vaka takibi](../../../notes/case-register.md)

## Before Fix · Düzeltme öncesi kanıtlar

**Yeni ölçüm.** [Orijinal ZIP denemesi](before-fix/remeasure/README.md) ayrı bir Docker ortamında yapıldı. Aynı üyeye ait iki bağımsız oturumu ve üç ayrı sahip çıktısını kapsıyor. Aşağıdaki tarihsel kayıtlar bu çalıştırmadan önce toplanmıştı.

[Arşiv alıntıları](before-fix/excerpts.txt) ilk sürümün çalıştırma kaydıyla başlar. Her blokta incelenen uygulama sürümü ile kanıt dosyasının Git'e eklendiği sürüm ayrı gösterilir. Uygulama sürümleri için [test günlüğü](../../../notes/manual-test-log.md) ve Git geçmişi birlikte kullanıldı. Git tek başına hangi konteynerin hangi anda çalıştığını kanıtlamaz.

| Dönem | Normal işlem ve kontrol | Durum kanıtı | Ölçülmemiş sonuç |
|---|---|---|---|
| Oturum değişikliği öncesi, 63b2e65 | Üyenin notu saklandı. Anonim istek satır oluşturmadı. | [Oturum ve not sayıları](before-fix/excerpts.txt#L6-L15) | İki istemci ve yeniden giriş |
| Kayıt değişikliği öncesi, 5fcb3f2 | Üye not ekledi. Anonim istek satır oluşturmadı. Dışa aktarma tamamlandı. | [Temel test ve PostgreSQL](before-fix/excerpts.txt#L17-L32) | Aynı özel kaydın iki kullanıcıya ait JSON dosyalarındaki görünürlüğü |
| İç not ve çıkış değişikliği öncesi, b3cffd8 | Aynı kayıtta görevli ve üye için farklı form görünürlüğü vardı. Her ikisi çıkış yaptı. | [Chrome ve PostgreSQL](before-fix/excerpts.txt#L34-L42) · [Görevli](before-fix/owner.png) · [Üye](before-fix/member.png) | İç not görünürlüğü ve çıkış sonrası Geri işlemi |

İlk ekranlar 29 Aralık 2026 saat 00.49'da (UTC+03) kaydedildi. Ekranlardaki tek not normal bir nottur. [İki dışa aktarma sonucu](before-fix/excerpts.txt#L43-L48) aynı sürüme aittir. Kayıt yetkisi düzeltmesi o sırada yürürlükteydi.

Git geçmişi bulunan yerel kopyada depo kökünden `node tests/verify-before-fix.mjs` çalıştırılabilir. Komut üç değişikliğin üst sürümlerini, altı günlük dosyasının Git'teki içeriğini ve yerel kopyalarını denetleyip kaynak satırlarını yazdırır. Önceki uygulama sürümlerini çalıştırmaz. Teslim ZIP'inde Git geçmişi bulunmadığı için alıntılar ve ham günlükler de saklandı.

## Güncel sürümde erişimin etkisi

29 Aralık 2026 saat 13.13-13.15 (UTC+03). [Başlangıç](impact/smoke.txt) 16/16 ve [regresyon](impact/regression.txt#L92-L99) 20/20 geçti. Önceki ölçümlerin günlükleri korundu.

- [Oturum satırları ve denetim olayları](impact/regression.txt#L26-L38) kullanıcı, kurum ve giriş referansı üzerinden eşleşti. Aynı üyenin üç girişinden biri yeniden girişti. İki açık çıkış ayrıca doğrulandı.
- [Altı çıktı](impact/regression.txt#L51-L66) aynı kaydın paylaşılan, özel ve yeniden paylaşılan durumlarını gösteriyor. Her çıktı ayrı bir tamamlanmış işle ilişkilendirildi. Sırasıyla üye için 1, 0, 1 ve sahibi için 1, 1, 1 eşleşme bulundu.
- [Chrome günlüğü](impact/browser.txt) · [Görevli](impact/owner.png) · [Üye](impact/member.png). Bu ekranlar iç not kontrolünde kullanılan A-ASSET-110 kaydına ait. Dışa aktarma testi ayrı bir geçici kayıt oluşturdu.
- [Son sıfırlama](impact/reset.txt) sonrasında sırasıyla 0 oturum, 12 kayıt, 1 denetim olayı, 14 not, 3 dosya ve 0 iş sayıldı. Bu sayımlar ilk çalıştırma öncesi değerlerle eşleşti.

Bu ölçüm aynı uygulamada izin değişikliğini sınadı. İlk sürümdeki güvenlik etkisi için ayrı kanıt gerekiyor.

## Hangi ölçüm nerede?

[ZIP ve Git sürümleri](pack-review.md) hangi belgelerin başlangıç paketinden geldiğini ve ilk işlev testinin sınırlarını gösteriyor.

| Konu | İlk kayıt | Yeni ölçüm | Kanıt sınırı |
|---|---|---|---|
| Üye girişi, anonim not, üyenin kendi notu ve çıkış | [63b2e65](../../../evidence/drafts/identity/before.txt) | [PostgreSQL 77-80](regression.txt#L77-L80) | Dört gözlem iki sürümde de aynı |
| İki oturum, üyelik ve iptal | [İlk ölçümün kapsamı](../../../notes/identity.md) | [Geçici ve gerçek tablolar 20-32](regression.txt#L20-L32) | Başlangıçta iki istemci sınanmadı |
| Paylaşılan kayıt ve özel kayıt | [5fcb3f2](../../../evidence/drafts/record-access/before.txt) | [Karar tablosu 33-43](regression.txt#L33-L43), [satırlar ve çıktılar 44-55](regression.txt#L44-L55) | Önceden yalnızca temel işlevler ölçüldü |
| İç not ve çıkış | [b3cffd8](../../../evidence/drafts/record-ui/before.txt) | [API ve işleyici 46-49](regression.txt#L46-L49), [Chrome](browser.txt), [görevli](owner.png), [üye](member.png) | İlk tarayıcı ölçümünde iç not ve çıkış sonrası gezinme yok |
| Tüm testler ve sıfırlama | [Ders testleri](smoke.txt) | [Regresyon özeti](regression.txt#L81-L88), [sıfırlama](reset.txt) | 20 test tüm yerel paketi kapsar. Chrome ayrıca çalıştırıldı. |

[Karşılaştırma](comparison.txt) sadece iki sürümde de bulunan gözlemleri içerir. Tarayıcı için aynı sürüm, ortam ve kayıt doğrulanır. Yeni eklenen iç not ve geri dönüş kontrolleri ile işlev testi süreleri karşılaştırma dışında kalır. Önceki sürüm etkisi için [EVIDENCE NEEDED].

## Düzeltme sonrası arşiv ve tekrar ölçümü

29 Aralık 2026 günü saat 13.00-13.01 (UTC+03) arasında yerel ortamda `f8337e4` üzerindeki uygulama ve testler tekrar çalıştırıldı. Uygulama ağacı `f729c72`, çalıştırılan beş test dosyası ve tarayıcı testi `dc06366` ile aynıydı. İlk çalıştırmanın dosyaları korundu.

| Gözlem | Kaynak | Karşılaştırmanın sınırı |
|---|---|---|
| İki istemcinin altı oturum aşaması | [5fcb3f2 sonrası](../../../evidence/drafts/identity/regression.txt) | Oturum düzeltmesinden sonraki sonuçlar eşleşti. |
| İki JSON çıktısı ve on izin satırı | [b3cffd8 sonrası](../../../evidence/drafts/record-access/regression.txt) | Kayıt düzeltmesi zaten uygulanmıştı. Sonradan eklenen iç not izni altı ortak işlemin dışında tutuldu. |
| 16 temel kontrol ve 20 regresyon testi | [Tekrar günlüğü](repeat/smoke.txt), [regresyon](repeat/regression.txt) | 37 gözlem eşleşti. Bunlar 6 üyelik koşulu, 6 oturum aşaması, 10 izin satırı, 11 kayıt ve not gözlemi ile 4 üye akışı ölçümüdür. |
| İki tarayıcı oturumu ve son durum | [Chrome](repeat/browser.txt), [sıfırlama](repeat/reset.txt) | Tarayıcı günlükleri eşleşti. Ekran görüntüleri ilk çalıştırmaya aittir. |

[Otomatik karşılaştırma](comparison.txt#L31-L53) süreleri, oturuma özgü değerleri ve ayrı rapor filtresi vakasının değişken denetim kimliklerini kıyaslamaz. Bu sonuçlar aynı davranışın tekrarlandığını doğrular.

## Yeniden üretme

[Kurulum ve komutlar](../../../README.md) bölümündeki sırayla önce `bash tests/smoke.sh`, ardından beş Node test dosyası ve son sıfırlamadan önce `node tests/browser/record-ui.mjs` çalıştırılır. Yeni ölçümleri ayrı bir dizine kaydedin. `bash tests/smoke.sh --reset-only` takımın test verilerini başlangıca döndürür. [Sıfırlama kaydı](reset.txt) son üç servis satırını ve şu salt okunur sorgunun sonucu için eklenen sütun başlıklarını içerir.

```sql
SELECT (SELECT count(*) FROM sessions),
       (SELECT count(*) FROM domain_records),
       (SELECT count(*) FROM audit_logs);
```

Depo kökünde `node tests/compare-identity-evidence.mjs` mevcut arşivi çevrimdışı karşılaştırır. Uygulamayı çalıştırmaz. Ders testi günlüğünde yerel yapılandırma yolları depo köküne göre kısaltıldı. PDF'yi yeniden üretmek için Python 3.9+, ReportLab ve Segoe UI veya DejaVu Sans ile `python report/render-identity.py` çalıştırılır.
