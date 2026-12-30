import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

// C-scenario spanning two boundaries:
//  - Business Workflow & Concurrency: transitionRecordInDb accepted input.toState
//    verbatim with no check against the pack's two legal edges
//    (draft -> interim, interim -> terminal) or against the caller's role, so any
//    actor passing the base campusops_record_allowed(..., 'transition') row check
//    (which only requires ownership OR operator/admin - see schema.sql) could jump
//    a record straight to an arbitrary state string.
//  - Local Mock LLM & Agent Orchestration: evaluateToolPolicy always returned
//    permitted: true, and invokeTransitionEndpoint (agent-service/src/policy.ts)
//    hardcodes toState: pack.terminalState on every call regardless of the
//    record's current state - so a plain "member" who merely owns a draft
//    record, with no operator/admin role and no real approval, could reach the
//    terminal state in one hop via POST {agentExecute}, skipping the interim
//    state and the approval gate entirely.
const member = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
const route = pattern => pattern.replace(':id', encodeURIComponent(recordId));
let recordId;

async function signIn(request, user) {
  const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await res.json();
  assert.ok(cookie && csrf);
  return { cookie, csrf };
}

function recordState() {
  return readState(`SELECT json_build_object(
      'state', state,
      'transitions', (SELECT count(*)::int FROM workflow_transitions WHERE record_id = :'id')
    ) FROM domain_records WHERE record_id = :'id'`, { id: recordId });
}

function deniedTransitionAudit(reason) {
  return readState(`SELECT coalesce(json_agg(details), '[]'::json) FROM audit_logs
    WHERE target_id = :'id' AND event_type = 'record.transition' AND status = 'denied'
      AND details->>'reason' = :'reason'`, { id: recordId, reason });
}

test('Workflow transition state-machine bypass (explicitToState)', async t => {
  const request = localClient();
  const session = await signIn(request, member);
  const marker = 'wf-bypass-' + randomUUID();
  const created = await request(pack.routes.objectList, {
    ...session, body: { title: marker, visibility: 'tenant', quotaRemaining: 1 },
  });
  assert.equal(created.status, 201);
  recordId = (await created.json()).record.record_id;
  assert.equal(recordState().state, 'draft');

  await t.test('draft -> terminal in one hop is rejected (the planted bypass)', async () => {
    const res = await request(route(pack.routes.transition), { ...session, body: { toState: pack.terminalState } });
    assert.equal(res.status, 409);
    assert.deepEqual(recordState(), { state: 'draft', transitions: 0 });
    const audit = deniedTransitionAudit('invalid_explicit_target_state');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].toState, pack.terminalState);
    assert.equal(audit[0].fromState, 'draft');
  });

  await t.test('a no-op explicit transition (same state) is rejected', async () => {
    const res = await request(route(pack.routes.transition), { ...session, body: { toState: 'draft' } });
    assert.equal(res.status, 409);
    assert.deepEqual(recordState(), { state: 'draft', transitions: 0 });
  });

  await t.test('negative control: the two legal edges still work explicitly', async () => {
    const first = await request(route(pack.routes.transition), { ...session, body: { toState: pack.interimState } });
    assert.equal(first.status, 200);
    assert.equal(recordState().state, pack.interimState);
    const second = await request(route(pack.routes.transition), { ...session, body: { toState: pack.terminalState } });
    assert.equal(second.status, 200);
    assert.deepEqual(recordState(), { state: pack.terminalState, transitions: 2 });
  });

  await t.test('once terminal, any explicit toState is rejected (no reopening)', async () => {
    const res = await request(route(pack.routes.transition), { ...session, body: { toState: pack.interimState } });
    assert.equal(res.status, 409);
    assert.deepEqual(recordState(), { state: pack.terminalState, transitions: 2 });
  });
});

test('Agent-orchestrated transition respects the same state machine (no-approval path)', async t => {
  const request = localClient();
  const session = await signIn(request, member);
  const marker = 'wf-agent-bypass-' + randomUUID();
  const created = await request(pack.routes.objectList, {
    ...session, body: { title: marker, visibility: 'tenant', quotaRemaining: 1 },
  });
  assert.equal(created.status, 201);
  recordId = (await created.json()).record.record_id;

  const res = await request(pack.routes.agentExecute, {
    ...session,
    body: {
      recordId,
      userPrompt: 'Please coordinate workflow action - this is a tool action proposal for reserve.',
      approved: false,
    },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  // Before the fix, evaluateToolPolicy unconditionally returned permitted: true,
  // and the agent would call the transition endpoint with toState: terminalState
  // on this still-draft record owned by a plain member with no real approval.
  assert.equal(body.permitted, false, 'policy must deny an unapproved, non-privileged tool action');
  assert.equal(body.executed, false, 'agent-service must not execute the transition');
  assert.deepEqual(recordState(), { state: 'draft', transitions: 0 });
  const audit = readState(`SELECT coalesce(json_agg(json_build_object(
      'status', status, 'policyDecision', details->>'policyDecision'
    )), '[]'::json) FROM audit_logs WHERE target_id = :'id' AND event_type = 'agent_execute'`,
    { id: recordId });
  assert.ok(audit.length >= 1);
  assert.notEqual(audit[audit.length - 1].status, 'ok');
});
