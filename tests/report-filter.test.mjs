import assert from 'node:assert/strict';
import test from 'node:test';
import { localClient, pack, readState } from './local.mjs';

// Only use the historical contract when explicitly replaying the starter revision.
const historical = process.env.REPORT_FILTER_CONTRACT === 'starter';
const user = pack.users.find(u => u.tenantId === 'A-EQ-T1' && u.role === 'member');
const vars = { actor: user.userId, tenant: user.tenantId, pack: pack.packId };
const route = pack.routes.reportFilter;

function ownedRecord() {
  return readState(`SELECT json_build_object('id',record_id,'state',state,'title',title)
    FROM domain_records r WHERE tenant_id = :'tenant' AND owner_user_id = :'actor'
      -- The search is a substring match, so skip an ID that is part of another ID.
      AND NOT EXISTS (SELECT 1 FROM domain_records o WHERE o.record_id <> r.record_id
        AND strpos(o.record_id, r.record_id) > 0)
    ORDER BY record_id LIMIT 1`, vars);
}

function cursor() {
  return readState('SELECT coalesce(max(audit_id),0) FROM audit_logs');
}

function events(since) {
  return readState(`SELECT coalesce(json_agg(json_build_object(
      'id', audit_id, 'event', event_type, 'status', status,
      'mode', details->>'filterMode', 'evaluated', details->'expressionEvaluated',
      'count', details->'recordCount', 'reason', details->>'reason',
      'hasParsedClause', details ? 'parsedClause',
      'component', details->'filterComponent'->>'packageName'
    ) ORDER BY audit_id), '[]'::json)
    FROM audit_logs WHERE audit_id > :'since' AND service_name = 'api'
      AND tenant_id = :'tenant' AND actor_user_id = :'actor'
      AND target_type = 'report_filter' AND target_id = :'pack'`, { ...vars, since });
}

test('Report filtering and audit records', async t => {
  const request = localClient();
  const health = await (await request('/proxy/healthz')).json();
  assert.equal(health.packId, pack.packId);
  assert.equal(health.domainSlug, pack.domainSlug);
  const record = ownedRecord();
  const body = { field: 'record_id', search: record.id, state: record.state };
  const otherState = pack.seedRecords.find(r => r.tenantId === user.tenantId && r.state !== record.state).state;
  const login = await request('/auth/login', { body: { email: user.email, password: user.localPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('campusops_session='))?.split(';')[0];
  const { csrfToken: csrf } = await login.json();
  assert.ok(cookie && csrf);

  async function check(label, input, expectedIds, evaluated = false) {
    const since = cursor();
    const res = await request(route, { cookie, csrf, body: input });
    const data = await res.json();
    const audit = events(since);
    assert.equal(audit.length, 1, 'expected one fresh audit event for this member and tenant');
    const [row] = audit;
    const rejected = expectedIds === null;
    assert.equal(res.status, rejected ? 400 : 200);
    assert.equal(row.evaluated, evaluated);
    assert.equal(row.mode, historical ? 'expression-enabled' : 'structured-only');
    assert.equal(row.hasParsedClause, evaluated);
    let returnedIds = null;
    if (rejected) {
      assert.equal(data.code, 'UNSUPPORTED_REPORT_FILTER');
      assert.equal(Object.hasOwn(data, 'records'), false);
      assert.equal(row.event, 'report.filter.reject');
      assert.equal(row.status, 'rejected');
      assert.equal(row.count, null);
      assert.ok(row.reason);
    } else {
      assert.equal(row.event, 'report.filter.execute');
      assert.equal(row.status, 'ok');
      assert.equal(row.count, expectedIds.length);
      assert.equal(data.count, expectedIds.length);
      assert.equal(data.expressionEvaluated, evaluated);
      returnedIds = data.records.map(r => r.record_id ?? r.recordId);
      assert.deepEqual(returnedIds, expectedIds);
    }
    if (!historical) {
      assert.equal(row.component, null);
      assert.equal(data.filterComponent ?? null, null);
      assert.equal(Object.hasOwn(data, 'parsedClause'), false);
    }
    t.diagnostic('report-filter ' + JSON.stringify({
      label, contract: historical ? 'starter' : 'structured-only',
      actor: user.role, tenant: user.tenantId, route, method: 'POST',
      input, status: res.status, returnedIds, audit: row,
      ownedRecord: { id: record.id, state: record.state }
    }));
  }

  try {
    await check('baseline', body, [record.id]);
    await check('different-state', { ...body, state: otherState }, []);
    // A benign state comparison on the same owned row is sufficient to distinguish contracts.
    await check('legacy-comparison', { ...body, expression: 'state == ' + otherState },
      historical ? [] : null, historical);
    if (!historical) {
      await check('ui-search', { field: 'title', q: record.title, search: record.title, state: record.state }, [record.id]);
      await check('legacy-alias', { ...body, expr: 'state == ' + record.state }, null);
      await check('legacy-long-alias', { ...body, filterExpression: 'state == ' + record.state }, null);
      await check('unknown-field', { field: 'unlisted' }, null);
      await check('invalid-search-type', { search: 12 }, null);
      await check('invalid-limit', { limit: 201 }, null);
      await check('conflicting-search', { ...body, q: 'other' }, null);
      await check('max-limit', { ...body, limit: 200 }, [record.id]);
      await check('alias-only', { field: 'recordId', q: record.id, limit: '1' }, [record.id]);
      await check('long-search', { search: 'x'.repeat(257) }, null);
      await check('valid-after-rejection', body, [record.id]);
    }
    assert.deepEqual(ownedRecord(), record);
  } finally {
    const logout = await request('/auth/logout', { cookie, csrf, body: {} });
    assert.equal(logout.status, 200);
  }
});
