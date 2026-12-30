# Taslak vaka — Quota reservation idempotency-key bypass (double-spend on retry)

Durum: kod düzeltmesi + regresyon testi uygulandı, commit bekleniyor
(`security/f0x-untouched-boundaries`). Test:
`tests/quota-reserve-idempotency.test.mjs`. [KANIT GEREKLİ]: team'in Docker
ortamında gerçek çalıştırma çıktısı eklenmeli.

## Actor / Action / Object
- **Actor:** `POST {reserve}` çağırabilen, kaydın sahibi olan veya
  operator/admin rolündeki kimliği doğrulanmış herhangi bir kullanıcı
- **Action:** Aynı `requestKey` değeriyle `POST .../reserve` isteğini tekrar
  göndermek (ör. ağ zaman aşımı, yanıt kaybı, istemci tarafı otomatik retry)
- **Object:** `domain_records.quota_remaining` ve `quota_ledgers` tablosu

## Violated Trust Boundary
Business Workflow & Concurrency

## Code Root Cause (fix öncesi hâl)
- `application/services/api/src/routes/records.ts`, `reservePath` handler:
  `requestKey` gövdeden okunup doğrudan `quota_ledgers.request_key`
  kolonuna yazılıyordu (ayrıca REST ve GraphQL serileştirmesinde dışa
  veriliyordu — yani açıkça bir idempotency-key alanı olarak tasarlanmış),
  ama hiçbir yerde var olan bir eşleşme için kontrol edilmiyordu.
- `application/db/schema.sql`: `quota_ledgers.request_key` üzerinde UNIQUE
  kısıt veya unique index yok — sadece `record_id`/`tenant_id` üzerinde
  unique olmayan indeksler var. Veritabanı seviyesinde de çakışmayı
  engelleyen hiçbir şey yoktu.
- Sonuç: aynı `requestKey` ile gönderilen her tekrar istek, ayrı bir
  `quota_remaining -= amount` güncellemesi ve ayrı bir ledger satırı
  üretiyordu — klasik "retry → double-spend" senaryosu.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
COOKIE=... CSRF=...
RK="client-retry-$(uuidgen)"
curl -s -X POST http://127.0.0.1:8080/api/equipment/assets/$RECORD_ID/reserve \
  -H "Content-Type: application/json" -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF" \
  -d "{\"amount\":3,\"requestKey\":\"$RK\"}"
# aynı isteği bir kez daha, aynı requestKey ile gönder:
curl -s -X POST http://127.0.0.1:8080/api/equipment/assets/$RECORD_ID/reserve \
  -H "Content-Type: application/json" -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF" \
  -d "{\"amount\":3,\"requestKey\":\"$RK\"}"
# düzeltme öncesi: quotaRemaining iki kez 3 birim düşer (ör. 10 -> 7 -> 4),
# quota_ledgers'ta aynı requestKey için iki satır oluşur.
```

## Remediation Summary
`api/src/routes/records.ts`, `reservePath`: `requestKey` doluysa, asıl
rezervasyon sorgusundan ÖNCE aynı `record_id` + `tenant_id` + `actor_user_id`
+ `request_key` için var olan bir `quota_ledgers` satırı aranıyor. Bulunursa
hiçbir yeni UPDATE/INSERT yapılmadan o satır ve kaydın mevcut hâli
`replayed: true` ile birlikte döndürülüyor (orijinal başarılı yanıtla aynı
şekil). `requestKey` boşsa davranış tamamen değişmeden kalıyor (her istek
normal şekilde quota düşürür) — özellik yalnızca istemci açıkça bir
idempotency key gönderdiğinde devreye giriyor.

## Authoritative Verification (After Fix)
`tests/quota-reserve-idempotency.test.mjs`, `'Quota reservation requestKey
idempotency bypass'`: aynı `requestKey` ile üç kez gönderilen istekte
`quotaRemaining` yalnızca ilk çağrıda düşüyor, sonraki iki çağrı
`replayed:true` + aynı `ledgerId` döndürüyor ve `quota_ledgers` tablosunda
tek satır kalıyor. [KANIT GEREKLİ]: gerçek `node --test` çıktısı + ilgili
`domain_records`/`quota_ledgers` sorgu sonuçları.

## Positive & Negative Regression Tests
Aynı test dosyasındaki negatif kontrol: farklı bir `requestKey` veya
`requestKey` hiç gönderilmeden yapılan art arda çağrılar hâlâ her seferinde
normal şekilde quota düşürüyor — düzeltme yalnızca gerçek bir tekrar
(aynı anahtar) durumunu engelliyor, meşru ardışık rezervasyonları değil.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "Quota reserve idempotency bypass" satırı.
