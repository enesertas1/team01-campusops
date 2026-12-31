import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

// The agent must not run a workflow action without an allowed role and an approval.
// Direct workflow transitions are covered by F08-workflow-transition.test.mjs.
const member = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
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
