// Executed inside the worker image by outbound-fetch-ssrf.test.mjs. Pure function
// checks only - no network call, no database write, no shared state mutated.
const assert = require('node:assert/strict');
const { isOutboundHostAllowed } = require('./dist/handlers');
const { parseFetchAllowedHosts } = require('./dist/config');

function ctxWith(fetchAllowedHostsRaw) {
  return {
    pool: null,
    pack: { collectorHost: 'collector.campusops.internal' },
    config: {
      internalServiceUrl: 'http://internal-service:3005',
      collectorUrl: 'http://collector.campusops.internal:3006',
      fetchAllowedHosts: parseFetchAllowedHosts(fetchAllowedHostsRaw),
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

console.log(JSON.stringify(results));
