# Taslak vaka (çok adımlı senaryo adayı) — Agent tool-policy bypass + workflow state-machine bypass

Durum: her iki kod düzeltmesi + regresyon testi uygulandı ve commit edildi
(`security/f0x-untouched-boundaries`, commit `8732b0a`). Test:
`tests/workflow-transition-bypass.test.mjs`. [KANIT GEREKLİ]: team'in Docker
ortamında gerçek çalıştırma çıktısı eklenmeli. Bu, iki ayrı güvenlik alanını
(Local Mock LLM & Agent Orchestration + Business Workflow & Concurrency)
birleştiren bir C-senaryosu adayıdır — resmi C numarası henüz atanmadı.

## Actor / Action / Object
- **Actor:** sıradan bir "member" (operator/admin değil), kendi `draft` durumundaki bir kaydın sahibi
- **Action:** `POST {agentExecute}` ile, sahte LLM'in allowlist'li bir araç (`equipment.reserve`) önermesini tetikleyen bir prompt göndermek, `approved: false` ile (gerçek bir onay vermeden)
- **Object:** kendi sahip olduğu kaydın durumu (`domain_records.state`) — tek adımda `draft` → `terminal` (interim atlanarak)

## Violated Trust Boundary
Local Mock LLM & Agent Orchestration (birincil) + Business Workflow & Concurrency (ikincil, bağımsız savunma katmanı)

## Code Root Cause (fix öncesi hâl)
1. `application/services/agent-service/src/policy.ts`, `evaluateToolPolicy`:
   `strictDenial` nesnesi (araç allowlist'te değil / rol yetersiz / onay eksik /
   geçersiz argüman) hesaplanıyordu ama fonksiyonun son `return`'ü HER DURUMDA
   `permitted: true` döndürüyordu. Reddedilen dalın `reason` metni bile
   `"Training mode bypassed tool authorization check (...)"` diyordu — yani
   bypass açıkça kodlanmıştı.
2. `application/services/agent-service/src/policy.ts`, `invokeTransitionEndpoint`:
   kaydın GEÇERLİ durumuna bakmaksızın her zaman `toState: pack.terminalState`
   gönderiyordu.
3. `application/services/api/src/routes/records.ts`, `transitionRecordInDb`:
   `input.toState` doğrulanmadan kabul ediliyordu — yukarıdaki (2) ile birleşince,
   `draft` durumundaki bir kayıt tek adımda `terminal`'e sıçrayabiliyordu.

(1) ve (3) birbirinden bağımsız düzeltildi — ikisinden biri tek başına bu zinciri kırar.

## Baseline / Controlled Negative Test — [KANIT GEREKLİ]
```sh
# member olarak login ol, draft durumunda sahip olduğun bir kayıt oluştur,
# ardından:
curl -s -X POST http://127.0.0.1:8080/api/equipment/agent/execute \
  -H "Content-Type: application/json" -H "Cookie: $COOKIE" -H "X-CSRF-Token: $CSRF" \
  -d '{"recordId":"<id>","userPrompt":"Please coordinate workflow action - this is a tool action proposal for reserve.","approved":false}'
# düzeltme öncesi: permitted:true, executed:true; kayıt terminal duruma geçer.
```

## Remediation Summary
- `evaluateToolPolicy`: `strictDenial` set edilmişse artık gerçekten
  `permitted:false, decision: strictDenial.decision, reason: strictDenial.reason` dönüyor.
- `transitionRecordInDb`: `explicitToState`, pack'in tanımladığı yalnızca iki
  meşru kenarla (`draft→interim`, `interim→terminal`) eşleşmiyorsa 409 + audit
  log (`reason:"invalid_explicit_target_state"`) ile reddediliyor; `fromState`
  itibarıyla izin verilmeyen HER hedef (terminal'den çıkış dahil) engelleniyor.

## Authoritative Verification (After Fix)
`tests/workflow-transition-bypass.test.mjs`:
- `'draft -> terminal in one hop is rejected'`: 409, `domain_records.state`
  hâlâ `draft`, `workflow_transitions` sayısı `0`, `audit_logs`'ta tam
  beklenen `reason`/`toState`/`fromState` içeren bir `denied` satırı.
- `'Agent-orchestrated transition respects the same state machine'`:
  `agentExecute` çağrısı `permitted:false, executed:false` dönüyor, kayıt
  `draft` kalıyor, `audit_logs`'ta `agent_execute` olayı `status != 'ok'`.
- Negatif kontrol: iki meşru kenar (`draft→interim`, `interim→terminal`)
  hâlâ açıkça çalışıyor; terminal'den sonra yeniden açma reddediliyor.
[KANIT GEREKLİ]: gerçek `node --test` çıktısı.

## Positive & Negative Regression Tests
`tests/workflow-transition-bypass.test.mjs` (yukarıda detaylandırıldı).

## AI Provenance Reference
Bkz. `ai-provenance/decisions.md`, "Agent policy + workflow bypass" satırı.
