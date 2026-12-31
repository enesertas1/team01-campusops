# Taslak vaka — Unrestricted SSRF via /api/equipment/fetches (dead allowlist code)

Durum: kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`, commit `c08bfff`). Test:
`tests/outbound-fetch-ssrf.test.mjs`. [KANIT GEREKLİ]: team'in Docker
ortamında gerçek çalıştırma çıktısı eklenmeli.

## Actor / Action / Object
- **Actor:** `POST {fetches}` çağırabilen kimliği doğrulanmış herhangi bir kullanıcı
- **Action:** `{ "url": "http://<herhangi-bir-host>" }` gövdesiyle outbound-fetch job'u oluşturmak
- **Object:** Docker ağındaki iç servisler, link-local/metadata adresleri ve (ikincil olarak) rastgele dış hostlar

## Violated Trust Boundary
File Path, XML Parsing & Outbound Fetcher

## Code Root Cause (fix öncesi hâl)
- `application/services/api/src/routes/operations.ts`: `getAllowedFetchHosts(pack)`
  hesaplanıyordu (`allowedHosts` değişkeni) ama HİÇBİR YERDE kullanılmıyordu —
  ölü kod. Hem job payload'ında hem audit detaylarında `enforceAllowlist: false`
  sabit olarak set ediliyordu.
- `application/services/worker/src/handlers.ts`, `handleOutboundFetchJob`:
  protokol kontrolü dışında SIFIR host doğrulaması vardı — doğrudan `fetch()` çağrılıyordu.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
curl -s -X POST http://127.0.0.1:8080/api/equipment/fetches \
  -H "Content-Type: application/json" -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF" \
  -d '{"url":"http://169.254.169.254/latest/meta-data/"}'
# düzeltme öncesi: 202 + job enqueue edilir, worker gerçekten bu adrese istek atar.
```

## Remediation Summary
`api/src/routes/operations.ts`: `allowedHosts`/`requestedHost` hesaplandıktan
hemen sonra, job hiç oluşturulmadan 400 `FETCH_HOST_NOT_ALLOWED` + audit log
(`status:"denied", reason:"host_not_allowlisted"`) dönülüyor. Her iki
`enforceAllowlist: false` → `true` yapıldı. Worker tarafında da
(`handleOutboundFetchJob`) `isOutboundHostAllowed` çağrısı eklendi — API
katmanı atlatılsa bile (ör. doğrudan worker'a job enjekte edilirse) ikinci
bir savunma hattı var.

## Authoritative Verification (After Fix)
`tests/outbound-fetch-ssrf.test.mjs`, `'Outbound fetch host policy (API
fast-fail...)'`: iç hostname, `collector.campusops.internal`, loopback,
`169.254.169.254`, RFC1918 ve "hiçbir şey allowlist'te değilken dış bir host"
hedeflerinin HEPSİ için 400 + `audit_logs`'ta tam olarak bir `denied` satırı
VE `async_jobs` tablosuna hiç satır eklenmediği (`jobCount()` değişmiyor)
doğrulanıyor — yani worker'ın isteği gerçekleştirme şansı hiç olmuyor.
[KANIT GEREKLİ]: gerçek `node --test` çıktısı + ilgili `audit_logs`/`async_jobs` sorgu sonuçları.

## Positive & Negative Regression Tests
`tests/outbound-fetch-ssrf.test.mjs` (API fast-fail testi + worker-seviyesi
`isOutboundHostAllowed`/`isHostPortAllowlisted` birim testleri). Negatif
kontrol: açıkça allowlist'e eklenmiş bir dış host (`FETCH_ALLOWED_HOSTS`
içinde) hâlâ erişilebilir — özellik tamamen kapatılmıyor, varsayılan
davranış "deny-by-default" olarak değişiyor.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "Outbound fetch SSRF" satırı.
