import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { compose, localClient, pack, readState } from './local.mjs';

const team = pack.users.filter(u => u.tenantId === 'A-EQ-T1');
const owner = team.find(u => u.role === 'operator');
const member = team.find(u => u.role === 'member');
const admin = team.find(u => u.role === 'admin');
const other = pack.users.find(u => u.tenantId === 'A-EQ-T2' && u.role === 'member');

test('Record policy matrix on synthetic record values', t => {
  const actions = ['read', 'note', 'reserve', 'edit', 'transition', 'visibility'];
  const shared = actions.slice(0, 3);
  const staff = [...actions.slice(0, 5), 'internal_note'];
  const cases = [
    ['private owner', 'private', member, member, actions],
    ['shared owner', 'tenant', member, member, actions],
    ['shared member', 'tenant', owner, member, shared],
    ['shared operator', 'tenant', member, owner, staff],
    ['shared admin', 'tenant', member, admin, staff],
    ['private member', 'private', owner, member, []],
    ['private operator', 'private', member, owner, []],
    ['private admin', 'private', member, admin, []],
    ['different tenant', 'tenant', owner, other, []],
    ['admin outside own tenant', 'tenant', other, admin, []],
  ];
  const rows = cases.map(([label, visibility, creator, actor]) => ({
    label, visibility, owner_user_id: creator.userId, tenant_id: creator.tenantId,
    actor: actor.userId, scope: actor.tenantId,
  }));
  // No stored record is read or changed. Evaluate the installed SQL policy on typed fixture rows.
  const decisions = readState(`SELECT json_object_agg(input->>'label', allowed)
    FROM jsonb_array_elements(:'fixtures'::jsonb) AS f(input)
    CROSS JOIN LATERAL (
      SELECT coalesce(json_agg(action ORDER BY ord) FILTER (WHERE
        campusops_record_allowed(jsonb_populate_record(NULL::domain_records,input),
          input->>'scope', input->>'actor', action)), '[]'::json) AS allowed
      FROM jsonb_array_elements_text(:'actions'::jsonb) WITH ORDINALITY AS x(action,ord)
    ) AS policy`, { fixtures: JSON.stringify(rows), actions: JSON.stringify([...actions, 'internal_note', 'unknown']) });
  for (const [label, , , , expected] of cases) {
    assert.deepEqual(decisions[label], expected, label);
    t.diagnostic(label + ' | allowed: ' + (decisions[label].join(', ') || 'none'));
  }
});

test('Shared to private lifecycle on a newly created test record', async t => {
  const request = localClient();
  const health = await (await request('/proxy/healthz')).json();
  assert.equal(health.packId, pack.packId);
  assert.equal(health.domainSlug, pack.domainSlug);
  const marker = 'Policy test ' + randomUUID();
  const sessions = [];
  async function signIn(user) {
    const res = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie().find(h => h.startsWith('campusops_session='))?.split(';')[0];
    const { csrfToken: csrf } = await res.json();
    assert.ok(cookie && csrf);
    const session = { cookie, csrf };
    sessions.push(session);
    return session;
  }
  try {
    const creator = await signIn(owner);
    const colleague = await signIn(member);
    const created = await request(pack.routes.objectList, {
      ...creator, body: { title: marker, visibility: 'tenant', quotaRemaining: 2 }
    });
    assert.equal(created.status, 201);
    const { record } = await created.json();
    const id = record.record_id;
    assert.equal(record.owner_user_id, owner.userId);
    assert.equal(record.title, marker);
    const route = pattern => pattern.replace(':id', encodeURIComponent(id));
    const detail = route(pack.routes.objectDetail);
    function state() {
      return readState(`SELECT json_build_object(
        'visibility',r.visibility, 'titleMatches',r.title=:'marker', 'state',r.state,
        'quota',r.quota_remaining,
        'notes',(SELECT count(*) FROM record_notes WHERE record_id=r.record_id),
        'ledger',(SELECT count(*) FROM quota_ledgers WHERE record_id=r.record_id),
        'transitions',(SELECT count(*) FROM workflow_transitions WHERE record_id=r.record_id)
      ) FROM domain_records r WHERE record_id=:'id' AND owner_user_id=:'owner'
        AND tenant_id=:'tenant'`, { id, marker, owner: owner.userId, tenant: owner.tenantId });
    }
    async function lists(session, visible) {
      const expected = visible ? [id] : [];
      const rest = await request(pack.routes.objectList + '?q=' + encodeURIComponent(marker), session);
      assert.equal(rest.status, 200);
      assert.deepEqual((await rest.json()).records.map(r => r.record_id), expected);
      const gql = await request(pack.routes.graphql, { ...session, body: {
        query: 'query Search($term:String!, $id:String!) { records(search:$term) { recordId } record(id:$id) { recordId } }',
        variables: { term: marker, id }
      }});
      assert.equal(gql.status, 200);
      const data = await gql.json();
      assert.ok(!data.errors, 'GraphQL search must complete');
      assert.deepEqual(data.data.records.map(r => r.recordId), expected);
      assert.equal(data.data.record?.recordId ?? null, visible ? id : null);
      const report = await request(pack.routes.reportFilter, {
        ...session, body: { field: 'title', search: marker }
      });
      assert.equal(report.status, 200);
      assert.deepEqual((await report.json()).records.map(r => r.record_id), expected);
      const summary = await request(pack.routePrefix + '/audit-summary?q=' + encodeURIComponent(marker), session);
      assert.equal(summary.status, 200);
      assert.deepEqual((await summary.json()).items.map(r => r.record_id), expected);
    }
    const seenJobs = new Set();
    async function checkExport(session, actor, visible, phase) {
      const queued = await request(pack.routes.exports, { ...session, body: { format: 'json' } });
      assert.equal(queued.status, 202);
      const { job } = await queued.json();
      const jobId = job.jobId ?? job.job_id;
      assert.ok(jobId && !seenJobs.has(jobId), 'Each observation must use a new export');
      seenJobs.add(jobId);
      const deadline = Date.now() + 15000;
      let completed = false;
      while (Date.now() < deadline) {
        const poll = await request(pack.routes.exports + '/' + encodeURIComponent(jobId), session);
        assert.equal(poll.status, 200);
        const status = (await poll.json()).job.status;
        assert.notEqual(status, 'failed');
        if (status === 'completed') { completed = true; break; }
        await delay(200);
      }
      assert.ok(completed, 'Export completion timed out');
      const saved = readState(`SELECT json_build_object(
          'matching', count(*) FILTER (WHERE item->>'recordId'=:'id'),
          'outsideScope', count(*) FILTER (WHERE item->>'tenantId' <> :'tenant'
            OR (item->>'visibility' = 'private' AND item->>'ownerUserId' <> :'actor')),
          'total',count(*))
        FROM artifacts a
        JOIN async_jobs j ON j.job_id=:'job' AND j.status='completed'
          AND j.tenant_id=a.tenant_id AND j.created_by_user_id=a.owner_user_id
        CROSS JOIN LATERAL jsonb_array_elements(a.content_text::jsonb->'records') item
        WHERE a.artifact_id = 'ART-EXP-' || :'job' AND a.owner_user_id = :'actor'
          AND a.tenant_id = :'tenant'`, { job: jobId, id, tenant: actor.tenantId, actor: actor.userId });
      assert.ok(saved.total > 0, 'Expected a persisted JSON export with records');
      assert.equal(saved.outsideScope, 0);
      assert.equal(saved.matching, visible ? 1 : 0);
      t.diagnostic(phase + ' | ' + actor.role + ' export in PostgreSQL ' + JSON.stringify(saved));
      return saved;
    }
    async function capturePhase(phase, expectedState, memberCanRead) {
      assert.deepEqual(state(), expectedState);
      await lists(creator, true);
      await lists(colleague, memberCanRead);
      const ownerExport = await checkExport(creator, owner, true, phase);
      const memberExport = await checkExport(colleague, member, memberCanRead, phase);
      assert.deepEqual(state(), expectedState);
      return { ownerExport, memberExport };
    }
    const start = state();
    assert.deepEqual(start, { visibility: 'tenant', titleMatches: true, state: 'draft',
      quota: 2, notes: 0, ledger: 0, transitions: 0 });
    t.diagnostic('Shared | PostgreSQL at creation ' + JSON.stringify(start));
    await lists(colleague, true);
    const sharedDetail = await request(detail, colleague);
    assert.equal(sharedDetail.status, 200);
    assert.equal((await sharedDetail.json()).record.canTransition, false);
    const publicBody = 'Normal ' + randomUUID();
    const internalBody = 'Staff ' + randomUUID();
    const note = await request(detail + '/notes', { ...colleague, body: { body: publicBody } });
    assert.equal(note.status, 201);
    const staffNote = await request(detail + '/notes', {
      ...creator, body: { body: internalBody, is_internal: true }
    });
    assert.equal(staffNote.status, 201);
    const beforeDeniedNote = state();
    assert.deepEqual(beforeDeniedNote, { ...start, notes: 2 });
    const refused = await request(detail + '/notes', {
      ...colleague, body: { body: 'Restricted note', isInternal: true }
    });
    assert.equal(refused.status, 404);
    assert.deepEqual(state(), beforeDeniedNote);
    const stored = readState(`SELECT json_build_object(
      'normal', count(*) FILTER (WHERE NOT is_internal AND body=:'normal' AND author_user_id=:'member'),
      'internal', count(*) FILTER (WHERE is_internal AND body=:'internal' AND author_user_id=:'owner'),
      'total', count(*)) FROM record_notes WHERE record_id=:'id' AND tenant_id=:'tenant'`,
      { id, tenant: owner.tenantId, normal: publicBody, internal: internalBody, owner: owner.userId, member: member.userId });
    assert.deepEqual(stored, { normal: 1, internal: 1, total: 2 });
    t.diagnostic('Notes after two allowed writes and one denial | PostgreSQL ' + JSON.stringify(stored));
    for (const [session, canUseInternal] of [[creator, true], [colleague, false]]) {
      const expected = [{ body: publicBody, isInternal: false }];
      if (canUseInternal) expected.push({ body: internalBody, isInternal: true });
      const payload = await (await request(detail, session)).json();
      assert.equal(payload.record.canUseInternalNotes, canUseInternal);
      assert.deepEqual(payload.notes.map(({ body, isInternal }) => ({ body, isInternal })), expected);
      const gql = await request(pack.routes.graphql, { ...session, body: {
        query: 'query Notes($id:String!) { record(id:$id) { recordNotes { body isInternal } } }',
        variables: { id }
      }});
      const result = await gql.json();
      assert.ok(!result.errors);
      assert.deepEqual(result.data.record.recordNotes, expected);
      t.diagnostic('REST and GraphQL | ' + (canUseInternal ? 'operator' : 'member') + ' visible notes ' + expected.length);
    }
    const response = await request(pack.routes.agentSummarize, { ...creator, body: { recordId: id } });
    assert.equal(response.status, 200);
    const { runId } = await response.json();
    const prompt = readState(`SELECT json_build_object('normal', strpos(prompt_input, :'normal') > 0,
      'internal', strpos(prompt_input, :'internal') > 0) FROM agent_runs
      WHERE run_id=:'run' AND record_id=:'id' AND actor_user_id=:'owner' AND tenant_id=:'tenant'`,
      { run: runId, id, owner: owner.userId, tenant: owner.tenantId, normal: publicBody, internal: internalBody });
    assert.deepEqual(prompt, { normal: true, internal: false });
    const source = readFileSync(new URL('fixtures/note-preview.cjs', import.meta.url), 'utf8');
    const preview = JSON.parse(compose('exec', '-T', 'worker', 'node', '-e', source, id, owner.tenantId,
      owner.userId, publicBody, internalBody));
    assert.deepEqual(preview, { normalInBoth: true, internalInEither: false, count: 1 });
    t.diagnostic('PostgreSQL agent input ' + JSON.stringify(prompt) + ' | compiled worker preview ' + JSON.stringify(preview));
    const booking = await request(route(pack.routes.reserve), { ...colleague, body: { amount: 1 } });
    assert.equal(booking.status, 200);
    const sharedState = state();
    assert.deepEqual(sharedState, { ...start, quota: 1, notes: 2, ledger: 1 });
    t.diagnostic('Shared | colleague can see one record via REST, GraphQL and report. PostgreSQL ' + JSON.stringify(sharedState));

    const edit = await request(detail, { ...colleague, method: 'PATCH', body: { title: 'Test change' } });
    assert.equal(edit.status, 404);
    assert.deepEqual(state(), sharedState);
    const move = await request(route(pack.routes.transition), { ...colleague, body: { toState: pack.interimState } });
    assert.equal(move.status, 404);
    const afterDenial = state();
    assert.deepEqual(afterDenial, sharedState);
    t.diagnostic('Shared | PostgreSQL after denied edit and transition ' + JSON.stringify(afterDenial));

    const shared = await capturePhase('Shared', sharedState, true);
    const update = await request(detail, { ...creator, method: 'PATCH', body: { visibility: 'private' } });
    assert.equal(update.status, 200);
    const privateState = state();
    assert.deepEqual(privateState, { ...sharedState, visibility: 'private' });
    t.diagnostic('Private | PostgreSQL after owner update ' + JSON.stringify(privateState));
    const hidden = await capturePhase('Private', privateState, false);
    assert.deepEqual(hidden.ownerExport, shared.ownerExport);
    assert.equal(hidden.memberExport.total, shared.memberExport.total - 1);
    assert.equal((await request(detail, creator)).status, 200);
    assert.equal((await request(detail, colleague)).status, 404);
    assert.equal((await request(detail + '/notes', { ...colleague, body: { body: 'Test note' } })).status, 404);
    assert.deepEqual(state(), privateState);
    assert.equal((await request(route(pack.routes.reserve), { ...colleague, body: { amount: 1 } })).status, 404);
    assert.deepEqual(state(), privateState);
    t.diagnostic('Private | only creator sees the test record. Denied actions left PostgreSQL unchanged ' + JSON.stringify(privateState));

    // Restore the original sharing setting on this disposable record. Both sessions stay the same.
    const restore = await request(detail, { ...creator, method: 'PATCH', body: { visibility: 'tenant' } });
    assert.equal(restore.status, 200);
    const restored = await capturePhase('Restored', sharedState, true);
    assert.deepEqual(restored, shared);
    assert.equal(seenJobs.size, 6);
    t.diagnostic('Restored | six distinct completed jobs and stored exports verified. PostgreSQL ' + JSON.stringify(state()));
  } finally {
    for (const session of sessions) {
      const res = await request('/auth/logout', { ...session, body: {} });
      assert.equal(res.status, 200);
    }
  }
});
