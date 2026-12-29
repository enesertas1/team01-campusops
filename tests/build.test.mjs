import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inventory } from '../sbom/generate.mjs';
import { compose } from './local.mjs';

const source = inventory();
const services = source.units.filter(u => u.unit.startsWith('services/'));

test('committed dependency inventory matches current source', () => {
  const saved = JSON.parse(readFileSync(new URL('../sbom/inventory.json', import.meta.url)));
  assert.deepEqual(saved, source, 'Run node sbom/generate.mjs and review the diff');
  assert.equal(source.units.length, 9);
  for (const unit of source.units) {
    for (const dep of unit.packages) assert.ok(dep.integrity && dep.version, unit.unit + '/' + dep.path);
  }
});

test('only the proxy publishes a host port, on IPv4 loopback', () => {
  const config = JSON.parse(compose('config', '--format', 'json'));
  const published = Object.entries(config.services).flatMap(([name, s]) =>
    (s.ports || []).map(p => [name, p.host_ip, p.target]));
  assert.equal(Object.keys(config.services).length, 10);
  assert.deepEqual(published, [['proxy', '127.0.0.1', 8080]]);
});

const probe = `
  const fs = require('node:fs');
  const modules = {};
  const info = fs.readFileSync('/proc/1/status', 'utf8');
  const uid = Number(info.match(/^Uid:\\s+\\d+\\s+(\\d+)/m)[1]);
  const index = 'node_modules/.package-lock.json';
  if (fs.existsSync(index)) {
    for (const path of Object.keys(JSON.parse(fs.readFileSync(index)).packages)) {
      modules[path] = JSON.parse(fs.readFileSync(path + '/package.json')).version;
    }
  }
  console.log(JSON.stringify({uid, modules}));
`;

for (const unit of services) {
  const name = unit.unit.slice('services/'.length);
  test(name + ' runs unprivileged with expected production packages', t => {
    const { uid, modules } = JSON.parse(compose('exec', '-T', name, 'node', '-e', probe));
    assert.ok(Number.isInteger(uid) && uid > 0, 'PID 1 must have a non-root effective UID');
    // Vite bundles web dependencies into static files. Other runtimes use production node_modules.
    const expected = new Map(unit.packages.filter(d => name !== 'web' && !d.dev).map(d => [d.path, d]));
    for (const [path, version] of Object.entries(modules)) {
      assert.equal(version, expected.get(path)?.version, path);
    }
    for (const [path, pkg] of expected) {
      if (!pkg.optional) assert.equal(modules[path], pkg.version, path);
    }
    t.diagnostic('PID 1 effective UID ' + uid + ', ' + Object.keys(modules).length + ' indexed packages');
  });
}
