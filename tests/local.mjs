import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const cwd = fileURLToPath(new URL('../application/', import.meta.url));
export const pack = JSON.parse(readFileSync(new URL('../application/pack.student.json', import.meta.url)));
assert.equal(pack.packId, 'A');
assert.equal(pack.domainSlug, 'equipment');

export function compose(...args) {
  return execFileSync('docker', ['compose', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();
}

// Use the proxy port from this Compose project. Never follow redirects or accept a remote base URL.
export function localClient() {
  const host = compose('port', 'proxy', '8080');
  assert.match(host, /^127\.0\.0\.1:\d+$/);
  const origin = 'http://' + host;
  return async function request(path, { cookie, csrf, token, body, method, contentType } = {}) {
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
        ...(body && { 'content-type': isRaw ? contentType : 'application/json' })
      },
      body: body && (isRaw ? body : JSON.stringify(body)),
      signal: AbortSignal.timeout(10000),
      redirect: 'error'
    });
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
  return JSON.parse(data);
}
