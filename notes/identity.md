# Kimlik, erişim ve oturum

**Team 01 · Pack A · Resmî vaka numarası atanmadı**

Bir üye iki ayrı tarayıcıda oturum açtıysa, ilk tarayıcıdan çıkış yaptığında
diğerinde çalışabilmeli. Buna karşılık ilk tarayıcıdaki girişe ait çerez ve
erişim belirteci (JWT) birlikte geçerliliğini kaybetmeli. Bu çalışmada aynı
üyeyle iki ayrı tarayıcı oturumunu HTTP istekleriyle taklit ettik.

## Uygulama neyi kontrol ediyor?

1. **Kimlik.** Parolayla her başarılı girişte sunucu yeni bir oturum kimliği,
   yeni bir CSRF değeri ve imzalı bir JWT üretir. JWT ile çerez aynı oturum
   satırına bağlıdır. JWT içinde çerezin değeri yer almaz.
2. **Erişim.** Korunan bir istekte sunucu, hesap etkin mi, kullanıcının rolü
   ve bağlı olduğu kurum oturum kaydıyla aynı mı diye bakar. Değişiklik varsa
   o oturumla işlem yapılmaz. Bu kontrol tek tek ekipman kayıtlarına kimin
   erişebileceğini belirlemez.
3. **Oturum.** Aynı tarayıcıda tekrar giriş yapıldığında PostgreSQL önceki
   oturumu kapatıp yeni satırı tek işlemde oluşturur. Çıkış, ilgili satıra
   iptal zamanı yazar. Bir sonraki istekte hem çerez hem giriş JWT'si için bu
   satırın geçerliliği kontrol edilir.

## Nasıl ölçtük?

[İlk ölçüm](../evidence/drafts/identity/before.txt) normal üye girişini, not
eklemeyi ve çıkışı kapsıyor. Anonim istek not oluşturmadı. Üye kendi kaydına
bir not ekledi ve çıkıştan sonra not korundu. Bu ölçüm yeni iki oturum
testinin eski sürümde nasıl davranacağını göstermiyor.

[Oturum testi](../tests/identity.test.mjs) her aşamada çerez ve giriş JWT'sini
ayrı ayrı kontrol ediyor. Aşağıdaki değerler kontrol öncesindeki PostgreSQL
sayılarına göre değişimi gösteriyor. Üç başarılı giriş olduğu için sonunda
üç iptal edilmiş satır görülür.

| Adım | Etkin oturum | İptal edilmiş oturum |
|---|---:|---:|
| Başlangıç | 0 | 0 |
| A tarayıcısında giriş | 1 | 0 |
| B tarayıcısında giriş | 2 | 0 |
| A tarayıcısında yeniden giriş | 2 | 1 |
| A tarayıcısından çıkış | 1 | 2 |
| B tarayıcısından çıkış | 0 | 3 |

[Geçici tablo testi](../tests/fixtures/identity-policy.cjs) API'nin derlenmiş
kimlik ve erişim denetimi kodunu çalıştırır. PostgreSQL bağlantısına özel
tablolar ve kurgusal bir üye kullanır. Her adım tek bir koşulu değiştirir.
Test sonunda işlem geri alınır. Takımın mevcut kullanıcıları değiştirilmez.

## Kod ve sınırlar

- Başlangıç sürümü `63b2e65`. [Kimlik denetimi](../application/services/api/src/auth.ts)
  içinde `activeSession` geçerlilik kurallarını, `verifyAccessToken` imza ve
  belirteç bilgilerini, `tokenIdentity` hesap eşleşmesini kontrol eder.
- Parola girişinde üretilen JWT'ler artık ilgili oturumun veritabanı kaydını
  gerektirir. Güncellemeden önce alınan giriş JWT'leri için yeniden giriş gerekir.
  OAuth üzerinden verilen bağımsız erişim izinlerinin yaşam döngüsü bu testin
  kapsamı dışındadır.
- Kontroller yerel Pack A ortamına aittir. Resmî F numarası, önceki sürüme
  ait her olumsuz kontrol ve güvenlik etkisi henüz doğrulanmadı. Bu nedenle
  çalışmayı üç tamamlanmış vaka olarak saymıyoruz.

[Başlangıç testleri](../evidence/drafts/identity/smoke.txt) ·
[Regresyon sonuçları](../evidence/drafts/identity/regression.txt) ·
[Karar kaydı](../ai-provenance/decisions.md)
