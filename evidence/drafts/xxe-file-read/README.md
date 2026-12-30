# Taslak vaka — XXE: arbitrary local file read via file:// SYSTEM entity

Durum: kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`, commit `c08bfff`). Resmi F numarası henüz
atanmadı. Otomatik test `tests/xml-entities.test.mjs` içinde — team'in kendi
Docker ortamında `node --test tests/xml-entities.test.mjs` ile çalıştırılıp
gerçek çıktı [KANIT GEREKLİ] yerine eklenmeli; bu oturumda Docker çalıştırılamadı.

## Actor / Action / Object
- **Actor:** `POST {xmlImport}` çağırabilen herhangi bir kimliği doğrulanmış kullanıcı (rol kısıtı yoktu)
- **Action:** `DOCTYPE`/`ENTITY ... SYSTEM "file://..."` içeren bir XML gövdesi import etmek
- **Object:** worker container'ındaki herhangi bir dosya (uygulama kaynak kodu, `.env`, `pack.student.json` — düz metin seed parolaları dahil)

## Violated Trust Boundary
File Path, XML Parsing & Outbound Fetcher

## Code Root Cause (fix öncesi hâl)
`application/services/worker/src/handlers.ts`, `readBoundedLocalFixtureFile`:
yalnızca `/proc`, `/sys`, `/dev`, `/run/secrets` önekleri engelleniyordu — bunların
dışındaki HER yol (`file:///app/.env`, `file:///app/pack.student.json` vb.) okunabiliyordu.
`api/src/routes/operations.ts`'teki `xmlImport` route'u da `allowDtd: true,
allowExternalEntities: true` değerlerini kayıtsız şartsız job payload'ına koyuyordu.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
# login + csrf aldıktan sonra:
curl -s -X POST http://127.0.0.1:8080/api/equipment/imports/xml \
  -H "Content-Type: application/xml" -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF" \
  --data-binary '<?xml version="1.0"?><!DOCTYPE r [ <!ENTITY xxe SYSTEM "file:///app/pack.student.json"> ]><record><notes>&xxe;</notes></record>'
# job id'yi al, sonucu poll et (async_jobs.result), fields.notes içinde dosya
# içeriğinin (seed parolaları dahil) döndüğünü gözlemleyin.
```

## Remediation Summary
`readBoundedLocalFixtureFile` artık `ctx.config.xmlEntityFixtureDir` (yeni env
`XML_ENTITY_FIXTURE_DIR`, varsayılan: boş) gerektiriyor; boşsa dosya çözümü
tamamen devre dışı ("Local file entity resolution is disabled..."). Değer
verilmişse, çözümlenen yol `path.relative` ile bu dizinin KESİNLİKLE içinde mi
diye kontrol ediliyor (`..`/mutlak yol kaçışları reddediliyor).

## Authoritative Verification (After Fix)
`tests/xml-entities.test.mjs` → `'file:// SYSTEM entity is refused, not read'`:
job `result.resolvedExternalEntities[0]` için `kind:'file', resolved:false,
error:/disabled/i` bekleniyor; `result.fields` içinde dosya içeriği YOK.
[KANIT GEREKLİ]: gerçek test çıktısı (`node --test` stdout) + ilgili
`async_jobs.result` satırının PostgreSQL'den okunmuş hâli.

## Positive & Negative Regression Tests
`tests/xml-entities.test.mjs`:
- Pozitif (düzeltme doğrulama): `file://` entity reddediliyor.
- Negatif (meşru özellik korunuyor): DOCTYPE'sız sıradan XML import hâlâ çalışıyor;
  dosya/ağ gerektirmeyen dahili (`<!ENTITY greeting "hello">`) entity ikamesi hâlâ çalışıyor.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "XXE file-read" satırı.
