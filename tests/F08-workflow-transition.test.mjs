import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { localClient, pack, readState } from './local.mjs';

const member = pack.users.find(u => u.userId === 'A-EQ-T1-MEMBER');
const custodian = pack.users.find(u => u.userId === 'A-EQ-T1-CUSTODIAN');
const { interimState, terminalState } = pack;

test('Workflow transitions follow the approved role and order', async t => {
  const request = localClient();
  const sessions = [];
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
    const { csrfToken: csrf } = await res.json();
    assert.ok(cookie && csrf);
    sessions.push({ cookie, csrf });
    return sessions.at(-1);
  }
  // Each check uses its own new shared draft record owned by the member.
  async function newDraft(session) {
    const res = await request(pack.routes.objectList, {
      ...session, body: { title: 'F08 test ' + randomUUID(), visibility: 'tenant' }
    });
    assert.equal(res.status, 201);
    const id = (await res.json()).record.record_id;
    assert.deepEqual(dbState(id), { state: 'draft', transitions: 0, denied: 0 });
    return id;
  }
  const dbState = id => readState(`SELECT json_build_object(
    'state', r.state,
    'transitions', (SELECT count(*) FROM workflow_transitions w WHERE w.record_id = r.record_id),
    'denied', (SELECT count(*) FROM audit_logs a WHERE a.target_id = r.record_id
      AND a.event_type = 'record.transition' AND a.status = 'denied'))
    FROM domain_records r WHERE r.record_id = :'id'`, { id });
  const move = async (session, id, toState) =>
    (await request(pack.routes.transition.replace(':id', encodeURIComponent(id)), { ...session, body: { toState } })).status;
  const report = (label, status, state) =>
    t.diagnostic(label + ' | HTTP ' + status + ' | PostgreSQL ' + JSON.stringify(state));

  try {
    const asMember = await signIn(member);
    const asCustodian = await signIn(custodian);

    await t.test('positive: the owner submits and revises, a custodian approves', async () => {
      const id = await newDraft(asMember);
      assert.equal(await move(asMember, id, interimState), 200);
      assert.equal(dbState(id).state, interimState);
      assert.equal(await move(asMember, id, 'draft'), 200);
      assert.equal(dbState(id).state, 'draft');
      assert.equal(await move(asMember, id, interimState), 200);
      const status = await move(asCustodian, id, terminalState);
      const state = dbState(id);
      report('owner submits, custodian approves to ' + terminalState, status, state);
      assert.equal(status, 200);
      assert.deepEqual(state, { state: terminalState, transitions: 4, denied: 0 });
    });

    await t.test('negative: a member cannot approve their own record', async () => {
      const id = await newDraft(asMember);
      assert.equal(await move(asMember, id, interimState), 200);
      const status = await move(asMember, id, terminalState);
      const state = dbState(id);
      report('member ' + interimState + ' -> ' + terminalState, status, state);
      assert.deepEqual(state, { state: interimState, transitions: 1, denied: 1 });
      assert.equal(status, 403);
    });

    await t.test('negative: a member cannot approve through GraphQL', async () => {
      const id = await newDraft(asMember);
      assert.equal(await move(asMember, id, interimState), 200);
      const res = await request(pack.routes.graphql, { ...asMember, body: {
        query: 'mutation($id:String!,$to:String){ transitionRecord(recordId:$id,toState:$to){ recordId state } }',
        variables: { id, to: terminalState }
      }});
      const state = dbState(id);
      report('member GraphQL ' + interimState + ' -> ' + terminalState, res.status, state);
      assert.deepEqual(state, { state: interimState, transitions: 1, denied: 1 });
      assert.ok((await res.json()).errors?.length);
    });

    await t.test('negative: a custodian cannot skip the ' + interimState + ' step', async () => {
      const id = await newDraft(asMember);
      const status = await move(asCustodian, id, terminalState);
      const state = dbState(id);
      report('custodian draft -> ' + terminalState, status, state);
      assert.deepEqual(state, { state: 'draft', transitions: 0, denied: 1 });
      assert.equal(status, 409);
    });

    await t.test('negative: a ' + terminalState + ' record cannot be reopened', async () => {
      const id = await newDraft(asMember);
      assert.equal(await move(asCustodian, id, interimState), 200);
      assert.equal(await move(asCustodian, id, terminalState), 200);
      const status = await move(asCustodian, id, 'draft');
      const state = dbState(id);
      report('custodian ' + terminalState + ' -> draft', status, state);
      assert.deepEqual(state, { state: terminalState, transitions: 2, denied: 1 });
      assert.equal(status, 409);
    });

    await t.test('negative: a new record cannot start in ' + terminalState, async () => {
      const title = 'F08 test ' + randomUUID();
      const res = await request(pack.routes.objectList, { ...asMember, body: { title, state: terminalState } });
      const rows = readState(`SELECT count(*) FROM domain_records WHERE title = :'title'`, { title });
      report('member creates a record as ' + terminalState, res.status, { rowsCreated: rows });
      assert.equal(rows, 0);
      assert.equal(res.status, 400);
    });
  } finally {
    for (const session of sessions) await request('/auth/logout', { ...session, body: {} });
  }
});
