# Manual Test Log

Zaman damgalı gözlemler (tarih · kim · ne denendi · sonuç · kanıt dosyası).

### 2026-12-29 00:13 UTC+03 | Codex | Yerel başlangıç kontrolleri

Team 01 Pack A, Docker Compose projesi `campusops-team01`, Node.js 24.14.0.
Otomatik çalıştırma kayıtları aşağıdadır. Bu kayıtlar öğrenci tarafından yapılan manuel inceleme yerine geçmez.

- `bash tests/smoke.sh` ile veriler yenilendi ve [16 kontrol geçti](../evidence/baseline/smoke-after-build.txt). Yapılandırma yolu depo köküne göre kısaltıldı.
- [Ek testler](../evidence/baseline/regression-after-build.txt) 10 derleme ve ortam kontrolünü, bir üst testi ve dört oturum alt testini kapsıyor. Başarısız test yok.
- Test sonunda veritabanında işaretli bir üye notu kaldı. Etkin oturum sayısı tekrar sıfıra indi.

### 2026-12-29 00:18–00:21 UTC+03 | Codex | Rapor filtresi (eski iç etiket F01)

- Yerel dalın `f834325` sürümünde [normal arama](../evidence/drafts/report-filter/baseline.txt) ve [iki kontrol](../evidence/drafts/report-filter/negative-before.txt) çalıştırıldı. Kayıt kimlikleri yanıt değerleriyle eşleştirildi.
- API ve web yeniden derlendi. `bash tests/smoke.sh` yerel verileri yeniledi ve [16 kontrol geçti](../evidence/drafts/report-filter/smoke.txt).
- [14 istek ve denetim kaydı](../evidence/drafts/report-filter/after.txt) aynı üyenin kendi kaydı üzerinden doğrulandı. [Regresyon çıktısı](../evidence/drafts/report-filter/regression.txt) ham kimlik bilgilerini içermez.

### 2026-12-29 00:30–00:35 UTC+03 | Codex | Kimlik ve oturum

- `63b2e65` sürümündeki [ilk ölçüm](../evidence/drafts/identity/before.txt) normal üye ve anonim not kontrollerini kapsadı.
- Yerel API yeniden derlendi. [Başlangıç testleri](../evidence/drafts/identity/smoke.txt) 16/16, [regresyon testleri](../evidence/drafts/identity/regression.txt) 18/18 geçti.
- İki tarayıcı oturumu HTTP istemcisiyle taklit edildi. Üyelik değişikliklerinde geçici tablolar kullanıldı. Son sıfırlama sonrası PostgreSQL'de 0 oturum, 12 ekipman kaydı ve 1 denetim kaydı vardı.

### 2026-12-29 00:40–00:45 UTC+03 | Codex | Kayıt bazlı yetkilendirme

- `5fcb3f2` üzerinde [başlangıç ölçümü](../evidence/drafts/record-access/before.txt) yapıldı.
- API, web, worker ve agent-service yeniden derlendi. Yerel şema güncellendi. [Ders testleri](../evidence/drafts/record-access/smoke.txt) 16/16, [regresyon](../evidence/drafts/record-access/regression.txt) 20/20 geçti.
- Son sıfırlama sonrasında PostgreSQL'de 0 oturum, 12 ekipman kaydı, 1 denetim kaydı vardı.

### 2026-12-29 00:47–00:55 UTC+03 | Codex | Chrome ve iç notlar

- [İlk kayıt](../evidence/drafts/record-ui/before.txt) sonrasında API, web, worker ve agent-service yeniden derlendi.
- [Ders testleri](../evidence/drafts/record-ui/smoke.txt) 16/16 ve [regresyon](../evidence/drafts/record-ui/regression.txt) 20/20 geçti. [Chrome kontrolü](browser-checks.md) iki ayrı hesapta tamamlandı.
- Son sıfırlamada PostgreSQL'de 0 oturum, 12 ekipman kaydı ve 1 denetim kaydı vardı.

### 2026-12-29 01:00–01:01 UTC+03 | Codex | İlk kategori kanıtları

- `dc06366` sürümünde geçici tablolardaki beş koşul ile kullanıcı durumunu ve reddedilen işlemler sonrası kayıt değerlerini doğruladık. Uygulama kodu `f729c72` ile aynı kaldı.
- [Ders testleri](../tests/results/identity-access/smoke.txt) 16/16, [regresyon](../tests/results/identity-access/regression.txt) 20/20 geçti. [Chrome](../tests/results/identity-access/browser.txt) iki hesabı doğruladı. [Sıfırlama](../tests/results/identity-access/reset.txt) sonrası sayımlar 0 oturum, 12 kayıt ve 1 denetim olayı gösterdi.
- [Karşılaştırma](../tests/results/identity-access/comparison.txt) dört üye akışı gözlemi, 16 temel işlev ve altı ortak tarayıcı gözlemini kapsadı.

### 2026-12-29 13:00–13:01 UTC+03 | Codex | İlk kategori tekrar ölçümü

- Mevcut on servisi Team 01 ortamında başlattık. Uygulama ve test kodu önceki çalıştırmayla aynıydı. Sıfırlama öncesinde 0 oturum, 12 kayıt ve 1 denetim olayı vardı.
- [Temel kontroller](../tests/results/identity-access/repeat/smoke.txt) 16/16, [regresyon](../tests/results/identity-access/repeat/regression.txt) 20/20 geçti. [Chrome](../tests/results/identity-access/repeat/browser.txt) iki hesapta aynı sonucu verdi. [Son sayımlar](../tests/results/identity-access/repeat/reset.txt) başlangıçla eşleşti.
- [Arşiv karşılaştırması](../tests/results/identity-access/comparison.txt) düzeltme sonrası sürümlerdeki oturum ve çıktı sonuçlarını da kapsıyor. Yeni çalıştırmanın 37 gözlemi önceki çalıştırmayla eşleşti. Eski sürümlerdeki güvenlik etkisi açık kaldı.

### 2026-12-29 13:13–13:15 UTC+03 | Codex | Görünürlük ve denetim olayları

- [Başlangıç](../tests/results/identity-access/impact/smoke.txt) 16/16, [regresyon](../tests/results/identity-access/impact/regression.txt) 20/20, [Chrome](../tests/results/identity-access/impact/browser.txt) iki hesapta geçti. Test sürümü `999e8ec` ve uygulama sürümü `f729c72`.
- Paylaşılan, özel ve yeniden paylaşılan kayıt için altı dosya ve ilgili işler PostgreSQL'de doğrulandı. [Sıfırlama](../tests/results/identity-access/impact/reset.txt) sonrası altı tablo sayımı ilk ölçümle eşleşti.

### 2026-12-29 13:18–13:21 UTC+03 | Codex | Düzeltme öncesi arşiv kontrolü

- [Çevrimdışı denetim](../tests/verify-before-fix.mjs) üç düzeltmenin önceki sürümlerini ve altı günlük dosyasını Git ile karşılaştırdı. [Alıntılar](../tests/results/identity-access/before-fix/excerpts.txt) özgün satır numaralarını içerir.
- 00.49 tarihli ilk [görevli](../tests/results/identity-access/before-fix/owner.png) ve [üye](../tests/results/identity-access/before-fix/member.png) görüntüleri arşive alındı. İlk Chrome günlüğü ile kaydedilmiş tarayıcı günlüğü eşleşti. Uygulama sürümleri yeniden çalıştırılmadı.

### 2026-12-29 13:24–13:27 UTC+03 | Codex | Orijinal ZIP ölçümü

- [Ölçüm](../tests/results/identity-access/before-fix/remeasure/README.md) ayrı Team 01 projesinde yapıldı. 16/16 temel kontrol, aynı üyenin iki Chrome oturumu ve görevlinin kendi kaydı için üç dosya doğrulandı.
- Sıfırlama sonrası 12 PostgreSQL ölçümü başlangıçla eşleşti. Geçici proje kapatıldı. Mevcut 8080 projesinin on servisi çalışmaya devam ediyordu.

