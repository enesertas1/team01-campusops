# Before Fix · Orijinal Pack A ile yeniden ölçüm

29 Aralık 2026, 13.24-13.27 UTC+03. Bu çalışma ilk geliştirme sırasında tutulan [arşiv kayıtlarından](../excerpts.txt) ayrı bir ölçümdür. [Raporun 8. sayfası](../../../../../report/identity-access.pdf) sonuçları özetler.

## Ortam

- [ZIP kimliği ve içerik kontrolü](archive.txt). Üst klasör kaldırıldığında 103 dosya `original-pack` etiketiyle bayt düzeyinde eşleşti. Deney sonunda açılan dizindeki 103 dosya tekrar ZIP ile karşılaştırıldı, değişiklik bulunmadı.
- Docker Compose projesi `campusops-team01-before`, adres `http://127.0.0.1:18081`. Mevcut 8080 projesinden ayrı ağ ve veritabanı kullanıldı. Docker'ın derleme önbelleği kullanıldı. Eski bağımlılıkların ilk kurulduğu günkü sürümleri ayrıca doğrulanmadı.
- [Bash yardımcısı](../../../../pack-a-wrapper.sh) Git Bash dosya yollarını çevirir ve veri yükleyici için ayrı bir imaj etiketi kullanır. ZIP içindeki betikleri değiştirmez.

## Gözlemler

| Deneme | Kaynak ve sonuç |
|---|---|
| 13.24 · Başlangıç | [Sıfırlama kaydı](resets.txt) sonrasında [16/16 işlev testi](smoke.txt) geçti. Sıfırlamadan hemen sonra ilk sayımı almak için test komutuna `--no-reset` verildi. |
| Kalıcı durum | [Salt okunur SQL](../../../../before-fix-state.sql) ile [üç sayım](postgres.json) alındı. `start` testten önce, `after` 16 testten hemen sonra, `clean` bütün denemelerin sonundaki sıfırlama sonrasıdır. Başlangıç ve temizlikte 12 ölçümün tamamı eşleşti. |
| 13.25 · Aynı kullanıcı | [Tarayıcı kontrolü](../../../../browser/pack-a-baseline.mjs) ikinci sıfırlamadan sonra tek üyenin kendi A-ASSET-101 kaydını kullandı. [Chrome günlüğü](browser.txt) ve [B ekranı](browser.png) normal notun korunduğunu gösteriyor. Ekrandaki iki notun biri başlangıç verisidir. PostgreSQL sayımı sadece test işaretli notu kapsar. |
| 13.26 · Kayıt sahibi | [Kayıt sahibi testi](../../../../pack-a-owner-baseline.mjs) görevlinin yeni oluşturduğu tek kaydı izledi. [Üç ayrı dosyada](owner.txt) kendi kaydına ait eşleşme sayısı 1, 1 ve 1 oldu. [Güncel sürümdeki sahip ölçümü](../../impact/regression.txt#L58-L65) de aynı sonucu verdi. |
| 13.27 · Kapanış | Üçüncü sıfırlamanın ardından geçici konteynerler ve ağ kapatıldı. Mevcut 8080 projesi açık kaldı. |

## Yorum sınırı

İki Chrome oturumu bağımsız ve geçerli oturumlardı. Birinin kapanması diğerini etkilemedi. Eski oturumun yeniden kullanılabilirliği bu ölçümde sınanmadı. Kayıt sahibi sadece kendi verisini kontrol etti. Başka kullanıcıların özel kaydı veya iç notu görüp göremediğine ilişkin önceki sürüm etkisi [EVIDENCE NEEDED].

## Ölçüm sırası

Depo dışına açılan Team 01 ZIP'inin `application` klasöründe, `COMPOSE_PROJECT_NAME=campusops-team01-before` ve `CAMPUSOPS_PORT=18081` ile çalışıldı. Yardımcı ve test dosyaları düzeltilmiş deponun `tests` dizininden çağrıldı. Chrome ve Playwright kurulu ortam kullanıldı. Sıfırlama bu geçici projenin test verilerini yeniler.

1. `docker compose up -d --build --wait --pull never` ve `pack-a-wrapper.sh reset`.
2. İlk SQL sayımı, `pack-a-wrapper.sh smoke`, ikinci SQL sayımı.
3. `pack-a-wrapper.sh reset`, `node …/browser/pack-a-baseline.mjs` ve ekran görüntüsü dosya yolu.
4. `node …/pack-a-owner-baseline.mjs`, `pack-a-wrapper.sh reset` ve son SQL sayımı.
5. Başlangıç değerleri ile eşleşme sonrası `docker compose -p campusops-team01-before down`.

Günlükteki kişisel makine yolları depo köküne göre kısaltıldı. Sıfırlama kaydına yalnızca ağ adı ve başarı satırları alındı.
