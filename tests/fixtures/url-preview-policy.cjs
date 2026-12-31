// Runs inside the worker container for F14-url-preview.test.mjs. No network call and no database write.
const assert = require('node:assert/strict');
const { fetchAllowedUrl, isOutboundHostAllowed } = require('./dist/handlers');
const { parseFetchAllowedHosts } = require('./dist/config');

function ctxWith(fetchAllowedHostsRaw) {
  return {
    pool: null,
    pack: { collectorHost: 'collector.campusops.internal' },
    config: {
      internalServiceUrl: 'http://internal-service:3005',
      collectorUrl: 'http://collector.campusops.internal:3006',
      fetchAllowedHosts: parseFetchAllowedHosts(fetchAllowedHostsRaw),
      httpTimeoutMs: 2000,
    },
  };
}

const results = [];
function check(label, host, port, allowlistRaw, expected) {
  const actual = isOutboundHostAllowed(host, port, ctxWith(allowlistRaw));
  assert.equal(actual, expected, label);
  results.push({ label, host, port, allowlistRaw, expected, actual });
}

// Nothing allowlisted (the FETCH_ALLOWED_HOSTS default): every destination is denied.
check('empty allowlist denies internal service name', 'agent-service', '', '', false);
check('empty allowlist denies an external host too', 'example.test', '', '', false);

// Internal service names and private/link-local/metadata IP literals are denied
// unconditionally - a wildcard allowlist entry must never override this.
check('wildcard still denies internal service name', 'internal-service', '', '*', false);
check('wildcard still denies the collector host', 'collector.campusops.internal', '', '*', false);
check('wildcard still denies loopback', '127.0.0.1', '', '*', false);
check('wildcard still denies link-local metadata range', '169.254.169.254', '', '*', false);
check('wildcard still denies RFC1918 10/8', '10.0.5.9', '', '*', false);
check('wildcard still denies RFC1918 172.16/12', '172.20.0.4', '', '*', false);
check('wildcard still denies RFC1918 192.168/16', '192.168.1.1', '', '*', false);

// A genuinely external host is allowed once, and only once, an operator opts it in.
check('unlisted external host still denied', 'example.test', '', 'other.test', false);
check('explicitly allowlisted external host is allowed', 'example.test', '', 'example.test,other.test', true);
check('wildcard allows a genuinely external host', 'example.test', '', '*', true);
check('host:port entry only matches that port', 'example.test', '8443', 'example.test:9443', false);
check('host:port entry matches the configured port', 'example.test', '9443', 'example.test:9443', true);

// Redirects and DNS answers, with stand-ins for the resolver and the connection.
const publicAddress = async () => [{ address: '93.184.215.14', family: 4 }];
const privateAddress = async () => [{ address: '10.0.0.5', family: 4 }];
async function follow(label, start, lookup, redirectTo, expected) {
  const sent = [];
  const send = async (url, address) => {
    sent.push(url.host + ' ' + address);
    return redirectTo && sent.length === 1
      ? new Response(null, { status: 302, headers: { location: redirectTo } })
      : new Response('ok', { status: 200 });
  };
  let actual = true;
  try {
    await fetchAllowedUrl(new URL(start), { method: 'GET', headers: {} }, ctxWith('example.com'), lookup, send);
  } catch { actual = false; }
  results.push({ label, expected, actual, connections: sent.length });
}
(async () => {
  await follow('listed host with a public address is fetched', 'https://example.com/', publicAddress, null, true);
  await follow('redirect to the same listed host is followed', 'https://example.com/', publicAddress, 'https://example.com/next', true);
  await follow('redirect to an internal service is refused', 'https://example.com/', publicAddress, 'http://internal-service:3005/healthz', false);
  await follow('redirect to plain HTTP is refused', 'https://example.com/', publicAddress, 'http://example.com/next', false);
  await follow('listed host that resolves to a private address is refused', 'https://example.com/', privateAddress, null, false);
  await follow('listed host on another port is refused', 'https://example.com:8443/', publicAddress, null, false);
  console.log(JSON.stringify(results));
})();
