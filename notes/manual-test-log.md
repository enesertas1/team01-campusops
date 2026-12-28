# Manual Test Log

Zaman damgalı gözlemler (tarih · kim · ne denendi · sonuç · kanıt dosyası).

### 2026-12-29 00:13 UTC+03 | Codex | Yerel başlangıç kontrolleri

Team 01 Pack A, Docker Compose projesi `campusops-team01`, Node.js 24.14.0.
Otomatik çalıştırma kayıtları aşağıdadır. Bu kayıtlar öğrenci tarafından yapılan manuel inceleme yerine geçmez.

- `bash tests/smoke.sh` ile veriler yenilendi ve [16 kontrol geçti](../evidence/baseline/smoke-after-build.txt). Yapılandırma yolu depo köküne göre kısaltıldı.
- [Ek testler](../evidence/baseline/regression-after-build.txt) 10 derleme ve ortam kontrolünü, bir üst testi ve dört oturum alt testini kapsıyor. Başarısız test yok.
- Test sonunda veritabanında işaretli bir üye notu kaldı. Etkin oturum sayısı tekrar sıfıra indi.

