import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const BASE_URL = (process.env.CAMPUSOPS_BASE_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");

function resolvePackPath() {
  const candidates = [];
  if (process.env.PACK_CONFIG_PATH) {
    candidates.push(path.resolve(process.env.PACK_CONFIG_PATH));
  } else {
    candidates.push(path.resolve(process.cwd(), "pack.student.json"));
    candidates.push(path.resolve(import.meta.dirname, "..", "pack.student.json"));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  throw new Error(
    `PACK_CONFIG_PATH could not be resolved (tried: ${candidates.join(", ")}). Set PACK_CONFIG_PATH to a valid *.student.json file.`
  );
}

const PACK_PATH = resolvePackPath();
const pack = JSON.parse(fs.readFileSync(PACK_PATH, "utf8"));

assert.ok(pack && typeof pack === "object", "Pack config must be a JSON object");
assert.ok(typeof pack.packId === "string" && pack.packId.length > 0, "pack.packId is required");
assert.ok(typeof pack.domainSlug === "string" && pack.domainSlug.length > 0, "pack.domainSlug is required");
assert.ok(pack.routes && typeof pack.routes === "object", "pack.routes is required");
assert.ok(Array.isArray(pack.users) && pack.users.length > 0, "pack.users must be a non-empty array");
assert.ok(Array.isArray(pack.tenants) && pack.tenants.length > 0, "pack.tenants must be a non-empty array");

const routes = pack.routes;

function routeWithId(template, id) {
  assert.ok(typeof template === "string" && template.includes(":id"), `Expected :id placeholder in route template: ${template}`);
  return template.replace(":id", encodeURIComponent(id));
}

function getSetCookies(headers) {
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const raw = headers.get("set-cookie");
  return raw ? [raw] : [];
}

async function fetchJson(routePath, options = {}) {
  const url = `${BASE_URL}${routePath}`;
  const res = await fetch(url, options);
  const text = await res.text();
  let data = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { res, data, text, url };
}

async function pollJobUntilCompleted(jobId, cookieHeader, timeoutMs = 15000) {
  const pollPath = `${routes.exports}/${encodeURIComponent(jobId)}`;
  const deadline = Date.now() + timeoutMs;
  let lastPayload = null;

  while (Date.now() < deadline) {
    const { res, data } = await fetchJson(pollPath, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(res.status, 200, `Expected 200 polling ${pollPath}, got ${res.status}: ${JSON.stringify(data)}`);
    assert.ok(data && data.job, `Expected { job } from ${pollPath}, got ${JSON.stringify(data)}`);
    lastPayload = data.job;

    if (data.job.status === "completed") {
      return data.job;
    }
    if (data.job.status === "failed") {
      assert.fail(`Job ${jobId} failed: ${data.job.error_message || data.job.errorMessage || JSON.stringify(data.job)}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  assert.fail(
    `Timed out after ${timeoutMs}ms waiting for job ${jobId} to reach status "completed" (last state: ${JSON.stringify(lastPayload)})`
  );
}

const TOTAL_CHECKS = 16;
let passed = 0;

async function runCheck(num, label, fn) {
  const tag = `[${String(num).padStart(2, "0")}/${TOTAL_CHECKS}]`;
  const started = Date.now();
  try {
    await fn();
    passed += 1;
    const elapsed = Date.now() - started;
    console.log(`PASS ${tag} ${label} (${elapsed}ms)`);
  } catch (err) {
    const elapsed = Date.now() - started;
    console.error(`FAIL ${tag} ${label} (${elapsed}ms)`);
    console.error(err instanceof Error ? err.stack || err.message : String(err));
    process.exit(1);
  }
}

console.log(`CampusOps Functional Smoke Suite`);
console.log(`  Base URL : ${BASE_URL}`);
console.log(`  Pack     : ${pack.packId} (${pack.domainSlug})`);
console.log(`  Config   : ${PACK_PATH}`);
console.log("");

const firstUser = pack.users[0];
let sessionCookieHeader = "";
let bearerToken = "";
let csrfToken = "";
let firstRecordId = "";
let firstRecordDetailPath = "";
let initialRecordState = "";
let initialRecordQuota = 0;
let reserveRecordId = "";
let reserveQuotaBefore = 0;

// 1. GET /proxy/healthz -> 200, packId matches config
await runCheck(1, "GET /proxy/healthz returns 200 with matching packId", async () => {
  const { res, data } = await fetchJson("/proxy/healthz");
  assert.equal(res.status, 200, `Expected 200 from /proxy/healthz, got ${res.status}`);
  assert.equal(data.status, "ok", "Expected proxy health status 'ok'");
  assert.equal(data.packId, pack.packId, `Expected packId '${pack.packId}', got '${data.packId}'`);
  assert.equal(data.domainSlug, pack.domainSlug, `Expected domainSlug '${pack.domainSlug}', got '${data.domainSlug}'`);
});

// 2. GET / -> 200 HTML containing <div id="root">
await runCheck(2, 'GET / returns 200 HTML containing <div id="root">', async () => {
  const res = await fetch(`${BASE_URL}/`);
  const html = await res.text();
  assert.equal(res.status, 200, `Expected 200 from /, got ${res.status}`);
  const contentType = res.headers.get("content-type") || "";
  assert.ok(contentType.includes("text/html"), `Expected text/html content-type, got '${contentType}'`);
  assert.ok(html.includes('<div id="root">'), 'Expected HTML body to contain <div id="root">');
});

// 3. GET /api/meta -> 200 JSON containing packId, domainSlug, routes, tenants (2), demoUsers (5), no localPassword
await runCheck(3, "GET /api/meta returns pack metadata without exposing localPassword", async () => {
  const { res, data } = await fetchJson("/api/meta");
  assert.equal(res.status, 200, `Expected 200 from /api/meta, got ${res.status}`);
  assert.equal(data.packId, pack.packId);
  assert.equal(data.domainSlug, pack.domainSlug);
  assert.ok(data.routes && typeof data.routes === "object", "Expected routes object in /api/meta");
  for (const [key, expectedRoute] of Object.entries(routes)) {
    assert.equal(data.routes[key], expectedRoute, `Route mismatch for '${key}'`);
  }
  assert.ok(Array.isArray(data.tenants), "Expected tenants array in /api/meta");
  assert.equal(data.tenants.length, 2, `Expected 2 tenants, got ${data.tenants.length}`);
  assert.ok(Array.isArray(data.demoUsers), "Expected demoUsers array in /api/meta");
  assert.equal(data.demoUsers.length, 5, `Expected 5 demoUsers, got ${data.demoUsers.length}`);
  for (const u of data.demoUsers) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(u, "localPassword"),
      false,
      `demoUsers entry ${u.email} must not expose localPassword`
    );
    assert.equal(u.localPassword, undefined, `demoUsers entry ${u.email} localPassword must be undefined`);
  }
});

// 4. Unauthenticated GET {routes.objectList} -> 401
await runCheck(4, `Unauthenticated GET ${routes.objectList} returns 401`, async () => {
  const { res } = await fetchJson(routes.objectList);
  assert.equal(res.status, 401, `Expected 401 for unauthenticated ${routes.objectList}, got ${res.status}`);
});

// 5. POST /auth/login with first seeded user -> 200, token, csrfToken, campusops_session cookie
await runCheck(5, `POST /auth/login as ${firstUser.email} sets session cookie, token, and csrfToken`, async () => {
  const { res, data } = await fetchJson("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: firstUser.email,
      password: firstUser.localPassword,
    }),
  });
  assert.equal(res.status, 200, `Expected 200 from /auth/login, got ${res.status}: ${JSON.stringify(data)}`);
  assert.equal(typeof data.token, "string", "Expected JWT token string from /auth/login");
  assert.ok(data.token.length > 0, "Expected non-empty JWT token");
  assert.equal(typeof data.csrfToken, "string", "Expected csrfToken string from /auth/login");
  assert.ok(data.csrfToken.length > 0, "Expected non-empty csrfToken");

  const cookies = getSetCookies(res.headers);
  const sessionEntry = cookies.find((c) => c.trim().startsWith("campusops_session="));
  assert.ok(sessionEntry, `Expected Set-Cookie header containing campusops_session, got: ${JSON.stringify(cookies)}`);

  const cookiePair = sessionEntry.split(";")[0].trim();
  const cookieValue = cookiePair.slice("campusops_session=".length);
  assert.ok(cookieValue.length > 0, "Expected non-empty campusops_session cookie value");

  sessionCookieHeader = cookiePair;
  bearerToken = data.token;
  csrfToken = data.csrfToken;
});

// 6. GET /auth/me with session cookie -> authenticated: true, matching email/tenantId
await runCheck(6, "GET /auth/me with session cookie returns authenticated user matching email and tenantId", async () => {
  const { res, data } = await fetchJson("/auth/me", {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(res.status, 200, `Expected 200 from /auth/me, got ${res.status}`);
  assert.equal(data.authenticated, true, "Expected authenticated: true");
  assert.equal(data.user?.email, firstUser.email, "Expected matching email from /auth/me");
  assert.equal(data.user?.tenantId, firstUser.tenantId, "Expected matching tenantId from /auth/me");
});

// 7. GET {routes.sessionPrivate} (session cookie) and GET {routes.tokenPrivate} (Bearer JWT) -> both 200
await runCheck(7, `GET ${routes.sessionPrivate} (cookie) and GET ${routes.tokenPrivate} (Bearer JWT) return 200`, async () => {
  const sessionRes = await fetchJson(routes.sessionPrivate, {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(
    sessionRes.res.status,
    200,
    `Expected 200 from ${routes.sessionPrivate}, got ${sessionRes.res.status}: ${JSON.stringify(sessionRes.data)}`
  );
  assert.equal(sessionRes.data.ok, true);
  assert.equal(sessionRes.data.tenantId, firstUser.tenantId);

  const tokenRes = await fetchJson(routes.tokenPrivate, {
    headers: { authorization: `Bearer ${bearerToken}` },
  });
  assert.equal(
    tokenRes.res.status,
    200,
    `Expected 200 from ${routes.tokenPrivate}, got ${tokenRes.res.status}: ${JSON.stringify(tokenRes.data)}`
  );
  assert.equal(tokenRes.data.ok, true);
  assert.equal(tokenRes.data.tenantId, firstUser.tenantId);
});

// 8. GET {routes.objectList} -> 200, seeded records present; GET {routes.objectDetail} for first record -> 200 with record and notes
await runCheck(8, `GET ${routes.objectList} and GET ${routes.objectDetail} return seeded records and notes`, async () => {
  const { res, data } = await fetchJson(routes.objectList, {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(res.status, 200, `Expected 200 from ${routes.objectList}, got ${res.status}`);
  assert.ok(Array.isArray(data.records) && data.records.length > 0, "Expected non-empty records array");

  const expectedTenantSeedIds = (pack.seedRecords || [])
    .filter((r) => r.tenantId === firstUser.tenantId)
    .map((r) => r.recordId);
  const returnedIds = new Set(data.records.map((r) => r.record_id ?? r.recordId));
  if (expectedTenantSeedIds.length > 0) {
    assert.ok(
      expectedTenantSeedIds.some((id) => returnedIds.has(id)),
      `Expected seeded tenant records (${expectedTenantSeedIds.join(", ")}) in ${routes.objectList}`
    );
  }

  const firstRec = data.records[0];
  firstRecordId = firstRec.record_id ?? firstRec.recordId;
  assert.ok(typeof firstRecordId === "string" && firstRecordId.length > 0, "Expected valid first record id");

  firstRecordDetailPath = routeWithId(routes.objectDetail, firstRecordId);
  const detail = await fetchJson(firstRecordDetailPath, {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(detail.res.status, 200, `Expected 200 from ${firstRecordDetailPath}, got ${detail.res.status}`);
  assert.ok(detail.data.record && typeof detail.data.record === "object", "Expected record object in detail response");
  assert.equal(detail.data.record.record_id ?? detail.data.record.recordId, firstRecordId);
  assert.ok(Array.isArray(detail.data.notes), "Expected notes array in detail response");

  initialRecordState = detail.data.record.state;
  initialRecordQuota = Number(detail.data.record.quota_remaining ?? detail.data.record.quotaRemaining);

  if (initialRecordQuota >= 1) {
    reserveRecordId = firstRecordId;
    reserveQuotaBefore = initialRecordQuota;
  } else {
    const candidate = data.records.find((r) => Number(r.quota_remaining ?? r.quotaRemaining) >= 1);
    assert.ok(candidate, "Expected at least one tenant record with quota_remaining >= 1");
    reserveRecordId = candidate.record_id ?? candidate.recordId;
    reserveQuotaBefore = Number(candidate.quota_remaining ?? candidate.quotaRemaining);
  }
});

// 9. POST {routes.objectDetail}/notes -> 201, note persisted and visible on subsequent GET
await runCheck(9, `POST ${routes.objectDetail}/notes returns 201 and persists note`, async () => {
  const noteText = `Smoke verification note (${pack.packId}) ${Date.now()}`;
  const { res, data } = await fetchJson(`${firstRecordDetailPath}/notes`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
      "x-csrf-token": csrfToken,
    },
    body: JSON.stringify({ body: noteText }),
  });
  assert.equal(res.status, 201, `Expected 201 from POST notes, got ${res.status}: ${JSON.stringify(data)}`);
  assert.equal(data.note?.body, noteText, "Expected created note body to match");

  const verify = await fetchJson(firstRecordDetailPath, {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(verify.res.status, 200);
  assert.ok(
    Array.isArray(verify.data.notes) && verify.data.notes.some((n) => n.body === noteText),
    "Expected newly created note to appear in subsequent GET detail response"
  );
});

// 10. POST {routes.transition} -> 200, record state updates cleanly
await runCheck(10, `POST ${routes.transition} updates record state cleanly`, async () => {
  const transitionPath = routeWithId(routes.transition, firstRecordId);
  const targetState = initialRecordState === pack.interimState ? "draft" : pack.interimState;
  const action = initialRecordState === pack.interimState ? "revise" : pack.workflowAction || "submit";

  const { res, data } = await fetchJson(transitionPath, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
      "x-csrf-token": csrfToken,
    },
    body: JSON.stringify({
      toState: targetState,
      action,
      comment: `Smoke test transition for ${pack.packId}`,
    }),
  });
  assert.equal(res.status, 200, `Expected 200 from ${transitionPath}, got ${res.status}: ${JSON.stringify(data)}`);
  assert.equal(data.record?.state, targetState, `Expected updated record state '${targetState}', got '${data.record?.state}'`);
  assert.notEqual(data.record?.state, initialRecordState, "Expected record state to change");

  const verify = await fetchJson(firstRecordDetailPath, {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(verify.res.status, 200);
  assert.equal(verify.data.record?.state, targetState, "Expected transitioned state to be persisted");
});

// 11. POST {routes.reserve} with { amount: 1 } -> 200, quota_remaining decrements by 1
await runCheck(11, `POST ${routes.reserve} with { amount: 1 } decrements quota_remaining by 1`, async () => {
  const reservePath = routeWithId(routes.reserve, reserveRecordId);
  const { res, data } = await fetchJson(reservePath, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
      "x-csrf-token": csrfToken,
    },
    body: JSON.stringify({ amount: 1 }),
  });
  assert.equal(res.status, 200, `Expected 200 from ${reservePath}, got ${res.status}: ${JSON.stringify(data)}`);
  assert.equal(
    Number(data.record?.quota_remaining),
    reserveQuotaBefore - 1,
    `Expected quota_remaining to decrement from ${reserveQuotaBefore} to ${reserveQuotaBefore - 1}, got ${data.record?.quota_remaining}`
  );
});

// 12. POST {routes.graphql} ({ records { record_id title state } }) -> 200, errors absent, records returned
await runCheck(12, `POST ${routes.graphql} returns records with no errors`, async () => {
  const { res, data } = await fetchJson(routes.graphql, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
    },
    body: JSON.stringify({
      query: "{ records { record_id title state } }",
    }),
  });
  assert.equal(res.status, 200, `Expected 200 from ${routes.graphql}, got ${res.status}: ${JSON.stringify(data)}`);
  assert.equal(data.errors, undefined, `Expected GraphQL errors to be absent, got: ${JSON.stringify(data.errors)}`);
  assert.ok(Array.isArray(data.data?.records) && data.data.records.length > 0, "Expected non-empty GraphQL records array");
  const matched = data.data.records.find((r) => r.record_id === firstRecordId);
  assert.ok(matched, `Expected first record '${firstRecordId}' in GraphQL records response`);
  assert.equal(typeof matched.title, "string");
  assert.equal(typeof matched.state, "string");
});

// 13. POST {routes.exports} -> 202 { job }, poll GET {routes.exports}/{jobId} until status === "completed" (timeout 15s)
await runCheck(13, `POST ${routes.exports} queues export job and completes within 15s`, async () => {
  const { res, data } = await fetchJson(routes.exports, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
      "x-csrf-token": csrfToken,
    },
    body: JSON.stringify({ format: "json" }),
  });
  assert.equal(res.status, 202, `Expected 202 from ${routes.exports}, got ${res.status}: ${JSON.stringify(data)}`);
  assert.ok(data.job && typeof data.job === "object", "Expected { job } in export response");
  const jobId = data.job.job_id ?? data.job.jobId;
  assert.ok(typeof jobId === "string" && jobId.length > 0, "Expected valid export jobId");

  const completedJob = await pollJobUntilCompleted(jobId, sessionCookieHeader, 15000);
  assert.equal(completedJob.status, "completed");
});

// 14. POST {routes.internalProbe} -> 202 { job }, poll until status === "completed" (timeout 15s)
await runCheck(14, `POST ${routes.internalProbe} queues internal probe job and completes within 15s`, async () => {
  const { res, data } = await fetchJson(routes.internalProbe, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
      "x-csrf-token": csrfToken,
    },
    body: JSON.stringify({ recordId: firstRecordId }),
  });
  assert.equal(res.status, 202, `Expected 202 from ${routes.internalProbe}, got ${res.status}: ${JSON.stringify(data)}`);
  assert.ok(data.job && typeof data.job === "object", "Expected { job } in internal probe response");
  const jobId = data.job.job_id ?? data.job.jobId;
  assert.ok(typeof jobId === "string" && jobId.length > 0, "Expected valid internal probe jobId");

  const completedJob = await pollJobUntilCompleted(jobId, sessionCookieHeader, 15000);
  assert.equal(completedJob.status, "completed");
});

// 15. POST {routes.agentSummarize} for first record -> 200, returns runId and summary, GET /api/agent/runs includes runId
await runCheck(15, `POST ${routes.agentSummarize} returns runId/summary and appears in GET /api/agent/runs`, async () => {
  const { res, data } = await fetchJson(routes.agentSummarize, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
      "x-csrf-token": csrfToken,
    },
    body: JSON.stringify({ recordId: firstRecordId }),
  });
  assert.equal(res.status, 200, `Expected 200 from ${routes.agentSummarize}, got ${res.status}: ${JSON.stringify(data)}`);
  assert.equal(typeof data.runId, "string", "Expected runId string from agent summarize");
  assert.ok(data.runId.length > 0, "Expected non-empty runId");
  assert.equal(typeof data.summary, "string", "Expected summary string from agent summarize");
  assert.ok(data.summary.length > 0, "Expected non-empty summary");

  const runsRes = await fetchJson("/api/agent/runs", {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(runsRes.res.status, 200, `Expected 200 from /api/agent/runs, got ${runsRes.res.status}`);
  assert.ok(Array.isArray(runsRes.data.runs), "Expected runs array from /api/agent/runs");
  assert.ok(
    runsRes.data.runs.some((run) => run.runId === data.runId),
    `Expected /api/agent/runs to include runId '${data.runId}'`
  );
});

// 16. POST /auth/logout -> 200, subsequent GET /auth/me returns authenticated: false
await runCheck(16, "POST /auth/logout invalidates session so GET /auth/me returns authenticated: false", async () => {
  const logoutRes = await fetchJson("/auth/logout", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookieHeader,
      "x-csrf-token": csrfToken,
    },
  });
  assert.equal(logoutRes.res.status, 200, `Expected 200 from /auth/logout, got ${logoutRes.res.status}`);

  const meRes = await fetchJson("/auth/me", {
    headers: { cookie: sessionCookieHeader },
  });
  assert.equal(meRes.res.status, 200, `Expected 200 from /auth/me after logout, got ${meRes.res.status}`);
  assert.equal(meRes.data.authenticated, false, "Expected authenticated: false after logout");
});

console.log("");
console.log(`ALL ${passed}/${TOTAL_CHECKS} SMOKE CHECKS PASSED for pack ${pack.packId} (${pack.domainSlug}).`);
