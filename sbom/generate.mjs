import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const app = new URL('../application/', import.meta.url);
const read = file => readFileSync(new URL(file, app), 'utf8');
const units = ['db', ...readdirSync(new URL('services/', app), { withFileTypes: true })
  .filter(dir => dir.isDirectory()).map(dir => 'services/' + dir.name).sort()];

export function packages(unit) {
  const lock = JSON.parse(read(unit + '/package-lock.json'));
  const manifest = JSON.parse(read(unit + '/package.json'));
  const deps = Object.entries(lock.packages).filter(([path]) => path).map(([path, entry]) => {
    const name = entry.name || path.split('node_modules/').at(-1);
    const direct = path === 'node_modules/' + name &&
      (Object.hasOwn(manifest.dependencies ?? {}, name) || Object.hasOwn(manifest.devDependencies ?? {}, name));
    return {
      path, name, version: entry.version, direct, dev: !!entry.dev, optional: !!entry.optional,
      license: entry.license ?? null, integrity: entry.integrity ?? null,
      ...(entry.os && { os: entry.os }), ...(entry.cpu && { cpu: entry.cpu })
    };
  });
  return {
    unit, name: manifest.name, version: manifest.version,
    lockSha256: createHash('sha256').update(read(unit + '/package-lock.json')).digest('hex'),
    packages: deps.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  };
}

// Flagged components that the team removed from the running application.
const removed = new Map([['@campusops/equipment-filter-engine', {
  deployment: 'removed',
  replacedBy: 'application/services/api/src/reportFilter.ts'
}]]);

export function inventory() {
  const pack = JSON.parse(read('pack.student.json'));
  const images = new Set();
  for (const unit of units) {
    for (const [, image] of read(unit + '/Dockerfile').matchAll(/^FROM\s+(\S+)/gm)) images.add(image);
  }
  for (const [, image] of read('compose.yaml').matchAll(/^ +image:\s+(\S+)/gm)) images.add(image);
  return {
    packId: pack.packId,
    domain: pack.domainSlug,
    scope: 'Source lockfiles including development and platform-specific packages',
    imageReferences: [...images].sort(),
    trainingFixtures: pack.sbomFixture.components.map(({ packageName, version, license, advisoryStatus }) =>
      ({ packageName, version, license, advisoryStatus, ...removed.get(packageName) })),
    units: units.map(packages)
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = inventory();
  writeFileSync(new URL('inventory.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
  const all = data.units.flatMap(unit => unit.packages);
  console.log(data.units.length, 'units,', all.length, 'entries,',
    new Set(all.map(dep => dep.name + '@' + dep.version)).size, 'distinct npm name/version pairs');
}
