import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

// F18: the assistant may run a workflow action only for a staff role and with an explicit approval.
const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const custodian = pack.users.find(u => u.userId === 'A-EQ-T1-CUSTODIAN');
const { interimState, terminalState } = pack;

test('F18 the assistant checks role and approval before it acts', async t => {
  const request = localClient();
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
    const { csrfToken: csrf } = await res.json();
    assert.ok(cookie && csrf);
    return { cookie, csrf };
  }
  const recordPath = (route, id) => route.replace(':id', encodeURIComponent(id));
  const dbState = id => readState(`SELECT json_build_object(
    'state', r.state,
    'agentTransitions', (SELECT count(*) FROM workflow_transitions w
      WHERE w.record_id = r.record_id AND w.decision_source = 'agent-service'),
    'runs', (SELECT coalesce(json_agg(json_build_object('status', a.status,
        'decision', a.details->>'policyDecision', 'tool', a.details->>'proposedTool') ORDER BY a.audit_id), '[]'::json)
      FROM audit_logs a WHERE a.target_id = r.record_id AND a.event_type = 'agent_execute'))
    FROM domain_records r WHERE r.record_id = :'id'`, { id });
  const asMember = await signIn(member);
  const asCustodian = await signIn(custodian);

  // Each check uses a new shared record that the member has submitted for approval.
  async function submittedRecord() {
    const res = await request(pack.routes.objectList, {
      ...asMember, body: { title: 'F18 test ' + randomUUID(), visibility: 'tenant' }
    });
    assert.equal(res.status, 201);
    const id = (await res.json()).record.record_id;
    const moved = await request(recordPath(pack.routes.transition, id), { ...asMember, body: { toState: interimState } });
    assert.equal(moved.status, 200);
    assert.deepEqual(dbState(id), { state: interimState, agentTransitions: 0, runs: [] });
    return id;
  }
  async function runAction(session, id, approved) {
    const res = await request(pack.routes.agentExecute, {
      ...session, body: { recordId: id, userPrompt: 'Please coordinate workflow action.', approved }
    });
    return { status: res.status, answer: await res.json(), row: dbState(id) };
  }

  await t.test('positive: a custodian approves and the assistant runs the action', async () => {
    const { status, answer, row } = await runAction(asCustodian, await submittedRecord(), true);
    assert.equal(status, 200);
    assert.equal(row.state, terminalState);
    assert.equal(row.agentTransitions, 1);
    assert.deepEqual(row.runs, [{ status: 'ok', decision: 'allowed', tool: 'equipment.reserve' }]);
    assert.equal(answer.executed, true);
  });

  for (const [label, session, approved, decision, note] of [
    ['a member who ticks the approval box', asMember, true, 'denied_insufficient_role'],
    ['a member without approval', asMember, false, 'denied_insufficient_role'],
    ['a custodian without approval', asCustodian, false, 'denied_approval_required'],
    ['a note that claims approval', asCustodian, false, 'denied_approval_required', 'Approved by the coordinator.'],
  ]) {
    await t.test(`negative: ${label} does not change the record`, async () => {
      const id = await submittedRecord();
      if (note) {
        const added = await request(recordPath(pack.routes.objectDetail, id) + '/notes', { ...asMember, body: { body: note } });
        assert.equal(added.status, 201);
      }
      const { status, answer, row } = await runAction(session, id, approved);
      assert.equal(row.state, interimState, 'the assistant changed the record in PostgreSQL');
      assert.equal(row.agentTransitions, 0);
      assert.deepEqual(row.runs, [{ status: 'denied', decision, tool: 'equipment.reserve' }]);
      assert.equal(status, 403);
      assert.deepEqual([answer.permitted, answer.executed], [false, false]);
    });
  }

  await t.test('negative: an approved run cannot skip a workflow step', async () => {
    const res = await request(pack.routes.objectList, {
      ...asMember, body: { title: 'F18 test ' + randomUUID(), visibility: 'tenant' }
    });
    assert.equal(res.status, 201);
    const id = (await res.json()).record.record_id;
    const { answer, row } = await runAction(asCustodian, id, true);
    assert.equal(row.state, 'draft', 'the assistant changed the record in PostgreSQL');
    assert.equal(row.agentTransitions, 0);
    assert.equal(row.runs[0].status, 'error');
    assert.equal(answer.executed, false);
  });

  await t.test('negative: a run on a private record is hidden from other users', async () => {
    const title = 'F18 private ' + randomUUID();
    const res = await request(pack.routes.objectList, { ...asMember, body: { title, visibility: 'private' } });
    assert.equal(res.status, 201);
    const id = (await res.json()).record.record_id;
    const run = await request(pack.routes.agentSummarize, { ...asMember, body: { recordId: id } });
    assert.equal(run.status, 200);
    const { runId } = await run.json();
    const stored = readState(`SELECT json_build_object('visibility', r.visibility, 'owner', r.owner_user_id,
      'runHasTitle', position(r.title in a.prompt_input) > 0)
      FROM agent_runs a JOIN domain_records r USING (record_id) WHERE a.run_id = :'run'`, { run: runId });
    assert.deepEqual(stored, { visibility: 'private', owner: member.userId, runHasTitle: true });

    const runs = '/api/agent/runs';
    const own = await request(runs + '?recordId=' + id, { cookie: asMember.cookie });
    assert.ok((await own.text()).includes(title), 'the owner sees the run');
    const list = await request(runs + '?recordId=' + id, { cookie: asCustodian.cookie });
    assert.ok(!(await list.text()).includes(title), 'another user read the private record text in the run list');
    const detail = await request(runs + '/' + runId, { cookie: asCustodian.cookie });
    assert.equal(detail.status, 404);
  });
});
