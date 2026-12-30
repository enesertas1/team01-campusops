# Kayıt bazlı yetkilendirme

**Team 01 · Pack A · Çalışma taslağı**

Oturum bir isteği kimin gönderdiğini belirler. Kayıt yetkisi ise o kişinin
belirli bir ekipman kaydı üzerinde hangi işlemi yapabileceğini belirler.
Örneğin bir üyenin paylaşılan bir ekipmanı ayırtabilmesi, ekipmanın başlığını
veya iş akışındaki durumunu değiştirebileceği anlamına gelmez.

## Uygulanan varsayımlar

Başlangıç paketi `private` ve `tenant` görünürlüklerini tanımlar. Aşağıdaki
rol dağılımı yerel uygulama için seçildi. Dersin resmî rol matrisi sunulmadı.

| Kayıt ve kullanıcı | Görüntüle | Not ekle | Ayırt | Düzenle | Durumu değiştir | Görünürlüğü değiştir |
|---|---|---|---|---|---|---|
| Aynı kurumda kayıt sahibi | Evet | Evet | Evet | Evet | Evet | Evet |
| Paylaşılan kayıt, başka üye | Evet | Evet | Evet | Hayır | Hayır | Hayır |
| Paylaşılan kayıt, görevli veya yönetici | Evet | Evet | Evet | Evet | Evet | Hayır |
| Özel kayıt, sahibi dışında herhangi biri | Hayır | Hayır | Hayır | Hayır | Hayır | Hayır |
| Başka kurumdan herhangi biri | Hayır | Hayır | Hayır | Hayır | Hayır | Hayır |

Görevli ve yönetici de bir kaydın sahibi olabilir. Bu durumda ilk satır
geçerlidir. Son onay adımını (`allocated` → `retired`) üye olan sahip
yapamaz, bu adım görevli veya yönetici rolü ister. Hesabın etkin olması ve güncel kurum üyeliğinin doğrulanması gerekir.
Tablodaki not sütunu normal notları kapsar. [İç notlar](browser-checks.md)
için kayda erişimin yanında görevli veya yönetici rolü gerekir.

## Karar nerede veriliyor?

- [PostgreSQL kuralları](../application/db/schema.sql) içindeki
  `campusops_record_allowed` işlevi kurum, sahiplik, görünürlük ve işlem türünü
  birlikte değerlendirir. Tanımlanmamış işlemlere izin vermez.
- [Kayıt API'si](../application/services/api/src/routes/records.ts) liste ve
  ayrıntı sorgularında sonuçları sunucuda sınırlar. Not ekleme, güncelleme
  ve rezervasyon sırasında aynı kuralı uygular. Durum değişikliği önce izin
  verilen satırı kilitler. Kota düşümü ve hareket satırı birlikte kaydedilir.
- [GraphQL](../application/services/api/src/routes/graphql.ts) ve
  [raporlar](../application/services/api/src/routes/operations.ts) aynı okuma
  kuralını kullanır. [Arka plan servisi](../application/services/worker/src/handlers.ts)
  dışa aktarma anında izinleri işi başlatan kullanıcı için yeniden değerlendirir.
  Bir kayda bağlı olmayan toplu çıktı yalnızca sahibine gösterilir.
- [Ajan servisi](../application/services/agent-service/src/db.ts) kaydı kurum
  ve kullanıcı bilgisiyle birlikte yükler. [Kayıt ayrıntısı ekranı](../application/services/web/src/pages/RecordDetailPage.tsx)
  durum değiştirme formu için sunucudan gelen `canTransition` değerini kullanır.
  Formun görünürlüğünden bağımsız olarak API isteği ayrıca denetler.

## Doğrulama

[İlk ölçüm](../evidence/drafts/record-access/before.txt) önceki yerel sürümün
normal işlemlerini kapsar. [Otomatik test](../tests/record-access.test.mjs)
iki ayrı kontrol yapar.

1. **Karar tablosu.** Veritabanı işlevine on yapay sahiplik, kurum ve rol
   birleşimi verilir. Yedi işlem ve tanımlanmamış bir işlem karşılaştırılır.
   Bu bölüm mevcut ekipman kayıtlarını değiştirmez.
2. **Kayıt yaşam döngüsü.** Test bir görevli hesabıyla yeni bir kayıt oluşturur.
   Aynı kurumdan bir üye kayıt paylaşılırken not ekler ve bir birim ayırtır.
   Test başlığın, durumun ve ilişkili satırların beklenen değerlerde kalıp
   kalmadığını PostgreSQL üzerinden ölçer. Sahibi kaydı özel yaptıktan sonra
   iki hesabın liste, ayrıntı, rapor ve dışa aktarma sonuçları karşılaştırılır.

İlk çalıştırmada sahibin JSON dosyasında 9, diğer üyeninkinde 8 kayıt vardı.
Özel test kaydı sahibin dosyasında bir kez, diğer üyenin dosyasında sıfır
kez yer aldı. İki dosyada da kontrol edilen kurum ve sahiplik koşulları
dışında satır bulunmadı. Reddedilen işlemlerden sonra kota 1, not sayısı 1,
kota hareketi sayısı 1 ve durum değişikliği sayısı 0 olarak kaldı.

[Başlangıç kontrolleri](../evidence/drafts/record-access/smoke.txt) ·
[Regresyon ve veritabanı sonuçları](../evidence/drafts/record-access/regression.txt)

[Genişletilen testte](../evidence/drafts/record-ui/regression.txt) bir iç not daha
eklendi. Reddedilen işlemler sonrasında iki not da saklandı. Üye yalnızca normal
notu görebildi. [Tarayıcı sonuçları](browser-checks.md) iki ekranı karşılaştırıyor.

## Sınırlar

Eski sürümün olumsuz senaryoları ve etkisi belgelenmedi. Bu çalışma resmî bir
F numarasıyla eşleştirilmedi. Daha önce indirilmiş
dosyalar görünürlük değişikliğiyle geri alınamaz.
