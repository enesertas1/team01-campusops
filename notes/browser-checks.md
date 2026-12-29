# Tarayıcıda kayıt ve oturum kontrolü

29 Aralık 2026 · Team 01 · Pack A · Yerel Chrome

Aynı kurumdan iki kişi aynı paylaşılan ekipmanı açtı. Görevli aynı zamanda
kaydın sahibi. Bu iki ekran tek başına sahiplik ile rolün etkisini ayırmıyor.
[SQL karar testi](../tests/record-access.test.mjs) bunları ayrıca karşılaştırıyor.

| A-ASSET-110 | [Görevli ekranı](../evidence/drafts/record-ui/owner.png) | [Üye ekranı](../evidence/drafts/record-ui/member.png) |
|---|---|---|
| Durum değiştirme | Form açık | Yetki açıklaması görünüyor |
| Rezervasyon ve normal not | Açık | Açık |
| Notlar | 1 normal ve 1 iç not | 1 normal not |
| İç not kutusu | Var | Yok |
| Çıkış, Geri, eski kayıt adresi | Giriş ekranı | Giriş ekranı |

[İlk tarayıcı ölçümü](../evidence/drafts/record-ui/before.txt) `b3cffd8` üzerinde
formları, sayfa yenilemeyi ve oturum sayılarını kapsadı. İç not erişimi ve
çıkıştan sonra sayfaya geri dönüş o ölçümde sınanmadı.

## Uygulanan kurallar

**Oturum kapanınca** [uygulama](../application/services/web/src/App.tsx)
özel sayfaları kapatıyor. Önceden bu sayfaların yolları oturum durumundan
bağımsız tanımlanıyordu. Tarayıcı testinde iki kullanıcı için de eski kayıt
başlığı ve not alanı DOM'dan kalktı. PostgreSQL'de her hesabın etkin oturum
sayısı girişle 0'dan 1'e çıktı, çıkışla 0'a döndü.

**İç not** için ekip varsayımımız, kayda erişimi bulunan görevli ve yöneticilerin
okuyup yazabilmesi. Üye kaydın sahibi olsa bile iç not yetkisi almıyor.
Özel kayıtların sahiplik kuralı geçerli. Paket bu rol dağılımını belirtmiyor.

Önceden not sorguları kayıt ve kurumla sınırlandırılıyor, not ekleme kararı
tüm notlara ortak uygulanıyordu. [Veritabanı](../application/db/schema.sql)
artık iç not işlemi için rolü de denetliyor. [REST](../application/services/api/src/routes/records.ts)
ve [GraphQL](../application/services/api/src/routes/graphql.ts) aynı okuma işlevini kullanıyor.
[Form](../application/services/web/src/pages/RecordDetailPage.tsx) kutuyu göstermek için
sunucunun verdiği izni kullanıyor.

## Kanıtlar ve sınırlar

- [Tarayıcı testi](../tests/browser/record-ui.mjs) her kullanıcıya ayrı bir Chrome oturumu açtı.
  Görevlinin eklediği benzersiz iç not için veritabanında tek satır vardı.
  [Tarayıcı günlüğü](../evidence/drafts/record-ui/browser.txt) sayfa yenileme ve çıkış kontrollerini de içeriyor.
- [Servis testi](../tests/record-access.test.mjs) ayrı bir geçici kayıt kullandı.
  Bir normal not ve bir iç not yazıldı. Üyenin iç not isteği reddedilince PostgreSQL'de
  aynı iki satır kaldı. [Sonuçlar](../evidence/drafts/record-ui/regression.txt) iki API'nin
  döndürdüğü not sayılarını ve yerel asistanın saklanan girdisini kapsıyor.
  [Önizleme testi](../tests/fixtures/note-preview.cjs) derlenmiş worker işlevini
  salt okunur bağlantıyla çağırdı. Kuyruk teslimini sınamadı.
- [Ders testleri](../evidence/drafts/record-ui/smoke.txt) 16/16 geçti.
  Makineye özgü paket yolları depo köküne göre kısaltıldı.

Bu çalışma mevcut sürümün davranışını gösteriyor. Önceki sürümün güvenlik
etkisi ve Pack A vaka numarası için ek kanıt gerekiyor.
