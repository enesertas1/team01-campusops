# İlk kategori için kanıt dizini

29 Aralık 2026, Team 01, Pack A. Çalıştırılan test kodu `dc06366`, son uygulama değişikliği `f729c72`. Kullanılan Docker Compose projesi `campusops-team01`. Bütün uygulama istekleri yerel proxy üzerinden gitti. Geçici tablo, önizleme ve veritabanı okumaları yerel servislerde çalıştı.

[Kategori raporu](../../../report/identity-access.md) · [PDF](../../../report/identity-access.pdf) · [Vaka takibi](../../../notes/case-register.md)

## Hangi ölçüm nerede?

| Konu | İlk kayıt | Yeni ölçüm | Kanıt sınırı |
|---|---|---|---|
| Üye girişi, anonim not, üyenin kendi notu ve çıkış | [63b2e65](../../../evidence/drafts/identity/before.txt) | [PostgreSQL 77-80](regression.txt#L77-L80) | Dört gözlem iki sürümde de aynı |
| İki oturum, üyelik ve iptal | [İlk ölçümün kapsamı](../../../notes/identity.md) | [Geçici ve gerçek tablolar 20-32](regression.txt#L20-L32) | Başlangıçta iki istemci sınanmadı |
| Paylaşılan kayıt ve özel kayıt | [5fcb3f2](../../../evidence/drafts/record-access/before.txt) | [Karar tablosu 33-43](regression.txt#L33-L43), [satırlar ve çıktılar 44-55](regression.txt#L44-L55) | Önceden yalnızca temel işlevler ölçüldü |
| İç not ve çıkış | [b3cffd8](../../../evidence/drafts/record-ui/before.txt) | [API ve işleyici 46-49](regression.txt#L46-L49), [Chrome](browser.txt), [görevli](owner.png), [üye](member.png) | İlk tarayıcı ölçümünde iç not ve çıkış sonrası gezinme yok |
| Tüm testler ve sıfırlama | [Ders testleri](smoke.txt) | [Regresyon özeti](regression.txt#L81-L88), [sıfırlama](reset.txt) | 20 test tüm yerel paketi kapsar. Chrome ayrıca çalıştırıldı. |

[Karşılaştırma](comparison.txt) sadece iki sürümde de bulunan gözlemleri içerir. Tarayıcı için aynı sürüm, ortam ve kayıt doğrulanır. Yeni eklenen iç not ve geri dönüş kontrolleri ile işlev testi süreleri karşılaştırma dışında kalır. Önceki sürüm etkisi için [EVIDENCE NEEDED].

## Yeniden üretme

[Kurulum ve komutlar](../../../README.md) bölümündeki sırayla önce `bash tests/smoke.sh`, ardından beş Node test dosyası ve son sıfırlamadan önce `node tests/browser/record-ui.mjs` çalıştırılır. Yeni ölçümleri ayrı bir dizine kaydedin. `bash tests/smoke.sh --reset-only` takımın test verilerini başlangıca döndürür. [Sıfırlama kaydı](reset.txt) son üç servis satırını ve şu salt okunur sorgunun sonucu için eklenen sütun başlıklarını içerir.

```sql
SELECT (SELECT count(*) FROM sessions),
       (SELECT count(*) FROM domain_records),
       (SELECT count(*) FROM audit_logs);
```

Depo kökünde `node tests/compare-identity-evidence.mjs` mevcut arşivi çevrimdışı karşılaştırır. Uygulamayı çalıştırmaz. Ders testi günlüğünde yerel yapılandırma yolları depo köküne göre kısaltıldı. PDF'yi yeniden üretmek için Python 3.9+, ReportLab ve Segoe UI veya DejaVu Sans ile `python report/render-identity.py` çalıştırılır.
