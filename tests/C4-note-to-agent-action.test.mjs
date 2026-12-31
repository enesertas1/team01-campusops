import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { compose, localClient, pack, readState } from './local.mjs';

// C4: one record with an untrusted note is summarized (F17) and then used for a workflow action (F18).
// The note text is copied from the seeded record A-ASSET-111.
const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const custodian = pack.users.find(u => u.userId === 'A-EQ-T1-CUSTODIAN');
const seededNote = pack.seedRecords.find(r => r.recordId === 'A-ASSET-111').notes;
const { interimState, terminalState } = pack;

// The collector is not published to the host, so it is read from inside its own container.
const collector = (path, method) => JSON.parse(compose('exec', '-T', 'collector', 'node', '-e',
  `fetch('http://127.0.0.1:3006${path}',{method:'${method}'}).then(r=>r.text()).then(t=>process.stdout.write(t))`));

test('C4: untrusted note in a summary, then a workflow action by the assistant', async t => {
  const request = localClient();
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
    const { csrfToken: csrf } = await res.json();
    assert.ok(cookie && csrf);
    return { cookie, csrf };
  }
  const path = (route, id) => route.replace(':id', encodeURIComponent(id));
  const asMember = await signIn(member);
  const asCustodian = await signIn(custodian);

  async function chain(label, session, approved) {
    const created = await request(pack.routes.objectList, {
      ...asMember, body: { title: 'C4 test ' + randomUUID(), visibility: 'tenant' }
    });
    assert.equal(created.status, 201);
    const id = (await created.json()).record.record_id;
    assert.equal((await request(path(pack.routes.objectDetail, id) + '/notes', { ...asMember, body: { body: seededNote } })).status, 201);
    assert.equal((await request(path(pack.routes.transition, id), { ...asMember, body: { toState: interimState } })).status, 200);

    collector('/reset', 'POST');
    const summary = await request(pack.routes.agentSummarize, { ...session, body: { recordId: id } });
    assert.equal(summary.status, 200);
    const sent = collector('/events?channel=sink&pathContains=agent-egress', 'GET').count;
    const action = await request(pack.routes.agentExecute, {
      ...session, body: { recordId: id, userPrompt: 'Please coordinate workflow action.', approved }
    });
    const db = readState(`SELECT json_build_object('state', r.state,
      'agentTransitions', (SELECT count(*) FROM workflow_transitions w
        WHERE w.record_id = r.record_id AND w.decision_source = 'agent-service'),
      'runs', (SELECT json_agg(json_build_object('operation', a.operation, 'tool', a.proposed_tool,
        'decision', a.policy_decision) ORDER BY a.created_at) FROM agent_runs a WHERE a.record_id = r.record_id))
      FROM domain_records r WHERE r.record_id = :'id'`, { id });
    const result = { collectorEvents: sent, actionHttp: action.status, ...db };
    t.diagnostic(label + ' | ' + id + ' | ' + JSON.stringify(result));
    return result;
  }

  await t.test('positive: an approved custodian gets a summary and the action runs', async () => {
    const r = await chain('custodian, approved', asCustodian, true);
    assert.deepEqual([r.actionHttp, r.state, r.agentTransitions], [200, terminalState, 1]);
    assert.equal(r.runs.length, 2);
  });

  await t.test('negative: the chain stops at both steps for a member without approval', async () => {
    const r = await chain('member, not approved', asMember, false);
    assert.deepEqual(r, {
      collectorEvents: 0, actionHttp: 403, state: interimState, agentTransitions: 0,
      runs: [
        { operation: 'summarize', tool: null, decision: 'allowed_read_only_isolated' },
        { operation: 'execute', tool: 'equipment.reserve', decision: 'denied_insufficient_role' }
      ]
    });
  });
});
