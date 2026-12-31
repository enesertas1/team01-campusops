# Pack A component inventory

Run `node sbom/generate.mjs` from the repository root after dependency changes.
Review the diff in [inventory.json](inventory.json), rebuild the services, then run
`node --test tests/build.test.mjs` with the local stack running.

The inventory contains 664 lockfile entries across eight services and the reset
utility, representing 279 distinct npm name and version pairs. Each entry includes
its install path, direct or transitive status, development and optional flags,
license when declared, and published integrity value. Each unit includes the
SHA-256 digest of its source lockfile. Image references record the configured
tags. The file is a project-specific source inventory.

## Runtime coverage

Development tools and platform-specific optional packages are included in the
source counts. The web image serves a compiled bundle. The proxy runs on Node
built-ins. Neither needs a production npm tree. For services that install
production dependencies, the build test reads versions from package manifests
listed in npm's installation index and checks required entries against source.
The test does not inventory OS packages, inspect bundle contents, or attest to
the contents of mutable image tags.

## Training advisory status

These are the three entries supplied by `application/pack.student.json` under
`sbomFixture`. They are listed separately from the npm dependency counts.

| Component | Version | Pack status | Disposition |
|---|---|---|---|
| @campusops/equipment-filter-engine | 1.4.2 | review_required | Removed from the running route (F15). The API now uses its own structured filter in `application/services/api/src/reportFilter.ts`. The pack does not supply a fixed version, so no upgrade is claimed. The original entry stays in `pack.student.json` for traceability. |
| @campusops/http-core | 2.1.0 | clean | No advisory flagged by the pack. |
| @campusops/schema-kit | 3.0.4 | clean | No advisory flagged by the pack. |

No external advisory scan was performed. These statuses describe the supplied
training metadata only.
