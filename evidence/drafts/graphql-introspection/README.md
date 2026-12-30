# Taslak vaka — GraphQL introspection kimlik doğrulaması olmadan tüm şemayı sızdırıyor

Durum: kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`). Test:
`tests/oauth-graphql-hardening.test.mjs` (son 3 test).
[KANIT GEREKLİ]: team'in Docker ortamında gerçek çalıştırma çıktısı eklenmeli.

## Actor / Action / Object
- **Actor:** Herhangi bir ağ istemcisi — kimlik doğrulaması GEREKMİYOR
- **Action:** `POST {graphql}` adresine `{ __schema { ... } }` introspection sorgusu göndermek
- **Object:** Tüm GraphQL şeması — tip adları, alanlar, mutasyonlar (`addRecordNote`,
  `transitionRecord` dahil) — saldırı yüzeyi keşfi için kullanılabilir

## Violated Trust Boundary
API, OAuth/JWT & GraphQL

## Code Root Cause (fix öncesi hâl)
`application/services/api/src/routes/graphql.ts`:
- `router.post(graphqlPath, ...)` üzerinde `requireAuth` middleware'i yok;
  `attachAuth` zaten kimliği reddetmiyor, sadece varsa ekliyor.
- `graphql({ schema, source: query, rootValue, contextValue, variableValues,
  operationName })` çağrısına hiçbir `validationRules` verilmiyordu — yani
  GraphQL'in yerleşik introspection özelliği (`__schema`, `__type`) hiçbir
  şekilde kapatılmamıştı.
- Dosyada zaten `GraphqlQueryAnalysis`/`GraphqlQueryRejection` arayüzleri ve
  `INTROSPECTION_DISABLED`/`MAX_DEPTH_EXCEEDED`/`MAX_ALIASES_EXCEEDED` kodları
  tanımlıydı ama hiçbiri hiçbir yerde kullanılmıyordu — ölü kod, planlanmış ama
  hiç uygulanmamış bir kontrol.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
curl -s -X POST http://127.0.0.1:8080/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ __schema { queryType { fields { name } } } } "}'
# düzeltme öncesi: 200 + tam şema dökümü, hiçbir Cookie/Authorization header'ı olmadan
```

## Remediation Summary
`graphql()` çağrısına `validationRules: [NoSchemaIntrospectionCustomRule]`
eklendi (resmi `graphql` paketinin introspection'ı tamamen kapatan doğrulama
kuralı). Introspection içeren her sorgu artık execution'a hiç girmeden
validation aşamasında reddediliyor (`errors` dizisinde "introspection" mesajı,
`data` alanı yok). `packInfo` gibi bilinçli olarak herkese açık alanlar ve
kimliği doğrulanmış normal sorgular etkilenmiyor.

## Authoritative Verification (After Fix)
`tests/oauth-graphql-hardening.test.mjs`:
- `'GraphQL introspection is rejected even without authentication'` — `errors`
  dizisi dolu, `data` tanımsız.
- `'GraphQL public packInfo query still works unauthenticated (negative control)'`
  — kasıtlı herkese açık alan hâlâ çalışıyor.
- `'GraphQL authenticated record query still works (negative control)'` — normal
  kimlik doğrulanmış sorgular etkilenmiyor.

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "GraphQL introspection" satırı.
