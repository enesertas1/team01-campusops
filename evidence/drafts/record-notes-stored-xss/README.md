# Taslak vaka — Stored XSS via unsanitized record notes (dangerouslySetInnerHTML)

Durum: kod düzeltmesi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`). Bu bir frontend (web servisi)
bulgusu olduğu için mevcut `tests/local.mjs` harness'i (API odaklı) ile
otomatik regresyon testi yazılamadı — kaynak kodu üzerinden statik bir
regresyon kontrolü eklendi (`tests/record-notes-xss-static.test.mjs`),
AYRICA canlı tarayıcı kanıtı da alındı (bkz. aşağıdaki "Authoritative
Verification" bölümü ve `screenshot.png`).

## Actor / Action / Object
- **Actor:** Bir kayda not ekleyebilen herhangi bir kimliği doğrulanmış
  kullanıcı (not yazarı ile görüntüleyen aynı kişi olmak zorunda değil —
  `author_user_id` serbestçe farklı olabilir), ayrıca kaydın `notes` alanını
  düzenleyebilen herhangi bir kullanıcı
- **Action:** Not gövdesine (`POST {object}/notes` → `body`) veya kaydın
  `notes` alanına ham HTML/JS olay-işleyicisi içeren bir payload yazmak
- **Object:** O kaydı görüntüleyen HERKESİN tarayıcısı — operator/admin
  dahil, yani düşük yetkili bir kullanıcı yüksek yetkili birinin oturumunda
  kod çalıştırabilir

## Violated Trust Boundary
İstemci tarafında gösterim, HTTP yönlendirme ve önbellek (client-side
rendering)

## Code Root Cause (fix öncesi hâl)
- `application/services/web/src/pages/RecordDetailPage.tsx`: iki ayrı yerde
  kullanıcı tarafından sağlanan metin doğrudan
  `dangerouslySetInnerHTML={{ __html: ... }}` ile render ediliyordu:
  - Kaydın kendi `notes` alanı (`record.notes`)
  - Her bir operasyonel not (`note.body`), `content_format` alanı var olsa
    bile bu alan HTML/düz-metin ayrımı için HİÇ kullanılmıyordu — ne
    client'ta ne de server'da.
- `application/services/api/src/routes/records.ts`, `addRecordNoteInDb`:
  not gövdesi sunucu tarafında da tamamen ham saklanıyor (yalnızca
  `.trim()` uygulanıyor, hiçbir escaping/sanitization yok).
- Script etiketleri `innerHTML` ile çalışmaz, ama olay tabanlı payload'lar
  (`<img src=x onerror=...>`, `<svg onload=...>`, vb.) React'in
  `dangerouslySetInnerHTML`'i aracılığıyla DOM'a enjekte edildiğinde normal
  şekilde çalışır.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
COOKIE=... CSRF=...
curl -s -X POST http://127.0.0.1:8080/api/equipment/assets/$RECORD_ID/notes \
  -H "Content-Type: application/json" -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF" \
  -d '{"body":"<img src=x onerror=\"alert(document.cookie)\">"}'
# ardından web arayüzünde /app/equipment/assets/$RECORD_ID adresini aç.
# düzeltme öncesi: onerror tetiklenir (tarayıcıda bir alert çıkar).
```

## Remediation Summary
`RecordDetailPage.tsx`'teki iki `dangerouslySetInnerHTML` kullanımı da
kaldırıldı; `record.notes` ve `note.body` artık React'in varsayılan
(otomatik escape eden) metin render'ı ile (`{record.notes}` /
`{note.body}`) gösteriliyor. `.note-body` CSS sınıfı zaten
`white-space: pre-wrap` kullandığından satır sonları bilgi kaybı olmadan
korunuyor — görsel bir fark yok, sadece HTML artık yorumlanmıyor.

## Authoritative Verification (After Fix)
Statik regresyon kontrolü: `application/services/web/src/pages/RecordDetailPage.tsx`
dosyasında artık `dangerouslySetInnerHTML` dizgisi GEÇMİYOR (grep ile
doğrulanabilir — `tests/record-notes-xss-static.test.mjs`).

Canlı tarayıcı kanıtı (bu düzeltme sonrası, gerçek Docker stack'e karşı,
`member.t1@equipment.campusops.local` ile A-ASSET-101 kaydına eklenen
`<img src=x onerror="document.title='XSS-FIRED'">` payload'ı ile):
- Not, kayıt sayfasında DÜZ METİN olarak görüntülendi: ekran görüntüsü
  `screenshot.png` (bu klasörde) - not gövdesi `<img src=x onerror=...>`
  olarak kelimesi kelimesine, etiketlenmemiş metin halinde görünüyor.
- `document.title` sayfada hiç değişmedi (hâlâ "Equipment and Room
  Operations · CampusOps") - `onerror` hiç tetiklenmedi.
- Sayfanın kendi DOM'unda doğrulama: `document.querySelectorAll('.note-body img').length === 0`
  - yani not içeriği bir `<img>` DOM elemanına hiç PARSE EDİLMEDİ, baştan
    sona düz metin olarak kaldı.

## Positive & Negative Regression Tests
`tests/record-notes-xss-static.test.mjs`: kaynak dosyasında
`dangerouslySetInnerHTML` olmadığını doğrular (pozitif: düzeltme kodda
mevcut); ayrıca `.note-body` sınıfının `white-space: pre-wrap`
içerdiğini doğrulayarak metin render'ına geçişin mevcut çok satırlı not
görünümünü bozmadığını teyit eder (negatif kontrol / regresyon).

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "Record notes stored XSS" satırı.
