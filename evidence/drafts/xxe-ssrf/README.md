# Taslak vaka — XXE: SSRF via inverted internal/blocked-host allowlist

Durum: kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`, commit `c08bfff`). Test: `tests/xml-entities.test.mjs`.
[KANIT GEREKLİ]: team'in Docker ortamında gerçek çalıştırma çıktısı eklenmeli.

## Actor / Action / Object
- **Actor:** `POST {xmlImport}` çağırabilen kimliği doğrulanmış herhangi bir kullanıcı
- **Action:** `ENTITY ... SYSTEM "http://<internal-host-veya-metadata-IP>"` içeren XML import etmek
- **Object:** Docker ağındaki iç servisler (`internal-service`, `collector.campusops.internal`, vb.) ve `169.254.169.254` gibi link-local/metadata adresleri

## Violated Trust Boundary
File Path, XML Parsing & Outbound Fetcher

## Code Root Cause (fix öncesi hâl)
`application/services/worker/src/handlers.ts`, `isAllowedTrainingEntityHost`:
mantık TERSTİ — iç hostname'ler ve "blocked" IP aralıkları için `true` (izinli)
döndürüyordu, geri kalan (gerçek dış hostlar) için `false`. Yani SSRF korumasının
tam tersi bir davranış sergiliyordu: iç ağa erişim serbest, dışa erişim engelliydi.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
curl -s -X POST http://127.0.0.1:8080/api/equipment/imports/xml \
  -H "Content-Type: application/xml" -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF" \
  --data-binary '<?xml version="1.0"?><!DOCTYPE r [ <!ENTITY xxe SYSTEM "http://internal-service:3005/directory"> ]><record><notes>&xxe;</notes></record>'
# job sonucunu poll edin; fields.notes içinde internal-service'in yanıtının
# (örn. kullanıcı dizini) göründüğünü gözlemleyin.
```

## Remediation Summary
`isAllowedTrainingEntityHost` kaldırıldı; yerine `isOutboundHostAllowed`/
`isHostPortAllowlisted` eklendi (bkz. `evidence/drafts/outbound-fetch-ssrf/README.md`
— aynı iki fonksiyon her iki uç nokta için de ortak kullanılıyor). İç/özel/
link-local hedefler koşulsuz reddediliyor; geri kalanı için açık `FETCH_ALLOWED_HOSTS`
girdisi gerekiyor (varsayılan boş = hepsi reddedilir).

## Authoritative Verification (After Fix)
`tests/xml-entities.test.mjs` → `'http:// SYSTEM entity to an internal/blocked
destination is refused'`: `result.resolvedExternalEntities[0].resolved === false`.
Ayrıca `tests/outbound-fetch-ssrf.test.mjs`'teki worker-seviyesi birim testleri
(`tests/fixtures/outbound-policy.cjs`) aynı `isOutboundHostAllowed` fonksiyonunu
iç hostname'ler, loopback, link-local metadata aralığı ve RFC1918 aralıkları için
wildcard allowlist altında bile `false` döndürdüğünü doğruluyor.
[KANIT GEREKLİ]: gerçek `node --test` çıktısı.

## Positive & Negative Regression Tests
`tests/xml-entities.test.mjs` + `tests/outbound-fetch-ssrf.test.mjs`
(`fixtures/outbound-policy.cjs` birim testleri, "wildcard still denies ..." vakaları).
Negatif kontrol: `'explicitly allowlisted external host is allowed'` — meşru,
operatör tarafından açıkça izin verilmiş bir dış host hâlâ erişilebilir.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "XXE SSRF" satırı.
