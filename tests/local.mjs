import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const cwd = fileURLToPath(new URL('../application/', import.meta.url));
export const pack = JSON.parse(readFileSync(new URL('../application/pack.student.json', import.meta.url)));
assert.equal(pack.packId, 'A');
assert.equal(pack.domainSlug, 'equipment');

export function compose(...args) {
  return execFileSync('docker', ['compose', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();
}

// Set TRACE_FILE to save each request, response and PostgreSQL readback. Credentials are masked.
const mask = text => text
  .replace(/("(?:\w*token|password|\w*secret|session_?id|sid)"\s*:\s*")[^"]+/gi, '$1[masked]')
  .replace(/("(?:code|code_?verifier)"\s*:\s*")[\w-]{32,}(?=")/gi, '$1[masked]')
  .replace(/eyJ[\w-]+\.[\w-]*\.?[\w-]*/g, '[masked JWT]');
const maskUrlSecrets = text => text.replace(/([?&](?:token|reset_token|code|code_verifier)=)[^&"'\s\\]+/gi, '$1[masked]');
function trace(...lines) {
  if (process.env.TRACE_FILE) appendFileSync(process.env.TRACE_FILE, maskUrlSecrets(mask(lines.join('\n'))) + '\n\n');
}
const short = text => text.length > 1500 ? text.slice(0, 1500) + ' ... [' + text.length + ' characters]' : text;

// Use the proxy port from this Compose project. Never follow redirects or accept a remote base URL.
export function localClient() {
  const host = compose('port', 'proxy', '8080');
  assert.match(host, /^127\.0\.0\.1:\d+$/);
  const origin = 'http://' + host;
  return async function request(path, { cookie, csrf, token, body, method, contentType, headers: extraHeaders } = {}) {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    // Default: JSON body, as every existing caller expects. Passing contentType
    // sends `body` as-is (a raw string) with that content type instead - needed
    // for routes that accept application/xml or text/plain, not JSON.
    const isRaw = typeof contentType === 'string';
    const response = await fetch(url, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: {
        ...(cookie && { cookie }),
        ...(token && { authorization: 'Bearer ' + token }),
        ...(csrf && { 'x-csrf-token': csrf }),
        ...(body && { 'content-type': isRaw ? contentType : 'application/json' }),
        ...extraHeaders
      },
      body: body && (isRaw ? body : JSON.stringify(body)),
      signal: AbortSignal.timeout(10000),
      redirect: 'error'
    });
    if (process.env.TRACE_FILE) {
      trace('> ' + (method ?? (body ? 'POST' : 'GET')) + ' ' + url.pathname + url.search,
        '> auth: ' + ([cookie && 'session cookie', csrf && 'CSRF token', token && 'Bearer token'].filter(Boolean).join(', ') || 'none'),
        ...(body ? ['> ' + JSON.stringify(body)] : []),
        '< HTTP ' + response.status + ' ' + (response.headers.get('content-type') ?? ''),
        ...['content-disposition', 'x-content-type-options', 'content-security-policy', 'cache-control', 'x-proxy-cache'].filter(h => response.headers.has(h))
          .map(h => '< ' + h + ': ' + response.headers.get(h)),
        '< ' + short(await response.clone().text()));
    }
    return response;
  };
}

// psql quotes named values as literals. Keep all queries read-only and return aggregate data only.
export function readState(sql, vars = {}) {
  const args = Object.entries(vars).map(([k, v]) => '--set=' + k + '=' + v);
  const data = execFileSync('docker', [
    'compose', 'exec', '-T', 'postgres', 'sh', '-c',
    'exec psql -XAtq -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 "$@"',
    'psql', ...args
  ], { cwd, input: 'BEGIN READ ONLY;\n' + sql + ';\nCOMMIT;\n', encoding: 'utf8', timeout: 15000 });
  trace('PostgreSQL> ' + sql.replace(/\s+/g, ' ').trim(), 'variables: ' + JSON.stringify(vars), 'result: ' + short(data.trim()));
  return JSON.parse(data);
}
