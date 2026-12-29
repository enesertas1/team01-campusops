# Pack A belgeleri ve ilk kayıt

29 Aralık 2026 · Team 01 · Kaynak incelemesi

## Kaynaklar

`SE4462_CampusOps_Team01_PackA (1).zip` arşivinin bütünlük kontrolü geçti. Üst klasör adını çıkardıktan sonra 103 dosyanın her birinin yolunu ve içeriğini iki Git sürümüyle karşılaştırdık. [original-pack](https://github.com/enesertas1/team01-campusops/tree/d72c8fce4dd05a8cf33b5a52f14b0f451f3a0b04) ve [kontrol anındaki main](https://github.com/enesertas1/team01-campusops/tree/afc9118745d438a73fd9398960db4d8eea96b6e7) sürümlerinde 103 dosyanın tamamı bayt düzeyinde eşleşti. Bu iki sürüm arasında yalnızca takımın README.md dosyası değişti. GitHub'da başka dal, ek etiket, issue veya PR görünmedi.

| Kaynak | Ne gösteriyor? |
|---|---|
| [STUDENT_README.md](../../../STUDENT_README.md) satır 4, bölümler 4 ve 5 | 18 vaka ve 4 senaryo, yerel ortam sınırı, çalışma anındaki etki kanıtı ve teslim dizinleri |
| [report-template.md](../../../report-template.md) bölümler 2 ve 4 | F01 örnek satırı ile boş başlık ve kanıt alanları. Her bulgu için önceki ve sonraki durum ayrı isteniyor. |
| [AGENTS.md](../../../AGENTS.md) maddeler 1-6 | Teknik iddiaların dayanağı, eksik kanıt işareti, gerçek etki, testler ve yapay zekâ karar kayıtları |
| [Paket tanımı](../../../application/pack.student.json) | A paketi, roller, örnek kayıtlar, kayıt etiketleri ve yollar. Vaka numarası ile başlık eşleştiren alan bulunmadı. |

Bu üç Markdown dosyası ZIP'in içinde yer alıyor. Arşivdeki F01-F18 ve C1-C4 numaraları kapsam ve şablon örneklerinde geçiyor. Numaralı kanıt dizinleri repoda boş yer tutucularla başlıyor. Belgelerden belirli bir kontrolün F01 olduğu veya ilk kategorinin F01-F03 sırasını izlediği sonucu çıkarılamıyor. Ayrı bir resmî eşleştirme dosyası sunulmasının zorunlu olduğuna dair bir hüküm de bulunmadı.

## İlk kayıttan çıkarılabilecek sonuç

Takımın [ilk test günlüğü](../../../evidence/baseline/test-before-fixes.txt) `original-pack` etiketinde mevcut. Bu çalıştırmada sıfırlama atlanmış. [Ders testi](../../../application/tools/test.sh) ilk sürümle aynı. [Otomatik karşılaştırma](../../compare-identity-evidence.mjs) süreleri ayırıp 16 başarılı kontrolün adını, sırasını ve sonucunu [güncel günlükle](smoke.txt) karşılaştırıyor. [Sonuç](comparison.txt#L54) 16/16 eşleşme.

Bu kayıt temel işlevlerin iki çalıştırmada da çalıştığını gösterir. Eski sürümde iki oturumun birbirinden bağımsızlığı, özel kayıtların iki farklı kullanıcıya ait çıktılardaki görünürlüğü veya iç notların rol bazında ayrımı için karşılaştırmalı durum kanıtı sunmaz. Bunların güncel ölçümleri [kanıt dizininde](README.md) yer alır.
