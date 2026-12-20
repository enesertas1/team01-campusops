import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Client } from "pg";

interface TenantSpec {
  tenantId: string;
  displayName: string;
  code: string;
  isolationTier: "primary" | "secondary";
}

interface SeedUserSpec {
  userId: string;
  email: string;
  displayName: string;
  role: "member" | "operator" | "admin";
  domainRoleTitle: string;
  tenantId: string;
  localPassword: string;
}

interface SeedRecordSpec {
  recordId: string;
  tenantId: string;
  ownerUserId: string;
  title: string;
  summary: string;
  state: string;
  quotaRemaining: number;
  visibility: "tenant" | "private";
  notes: string;
  recordTag: string;
}

interface PackRouteMap {
  objectDetail: string;
  objectList: string;
  exports: string;
  sessionPrivate: string;
  oauthCallback: string;
  tokenPrivate: string;
  graphql: string;
  transition: string;
  reserve: string;
  clientView: string;
  recoverLink: string;
  artifacts: string;
  xmlImport: string;
  fetches: string;
  reportFilter: string;
  internalProbe: string;
  agentSummarize: string;
  agentExecute: string;
}

interface MockLlmRuleSpec {
  ruleId: string;
  kind: "normal_summary" | "context_isolation_case" | "tool_proposal_case";
  matchHint: string;
  responseSummary: string;
  proposedTool: string | null;
  triggerInput: string;
}

interface SbomComponentSpec {
  packageName: string;
  version: string;
  ecosystem: "npm";
  license: string;
  advisoryStatus: "clean" | "review_required";
  advisorySummary: string;
  reachabilityRoute: string;
}

interface SbomFixtureSpec {
  format: string;
  generatedForPack: string;
  components: SbomComponentSpec[];
}

interface RuntimeFixtureRef {
  fixtureKey: string;
  relativePath: string;
  field: string;
  contentType: string;
  sampleContent: string;
}

interface StudentPackSpec {
  schemaVersion: string;
  packId: string;
  isDemoPack: boolean;
  domainTitle: string;
  domainSlug: string;
  routePrefix: string;
  objectSingular: string;
  objectPlural: string;
  operatorRole: string;
  workflowName: string;
  workflowAction: string;
  quotaUnit: string;
  workerJobName: string;
  previewJobName: string;
  interimState: string;
  terminalState: string;
  httpPortDefault: number;
  collectorHost: string;
  tenants: TenantSpec[];
  users: SeedUserSpec[];
  seedRecords: SeedRecordSpec[];
  routes: PackRouteMap;
  mockLlmFixtures: MockLlmRuleSpec[];
  sbomFixture: SbomFixtureSpec;
  runtimeFixtures: RuntimeFixtureRef[];
}

export function hashPasswordDeterministic(
  password: string,
  seedContext: string
): string {
  const saltHex = crypto
    .createHash("sha256")
    .update(`${seedContext}:campusops-salt-v1`)
    .digest("hex")
    .slice(0, 32);
  const derivedHex = crypto
    .scryptSync(password, saltHex, 32, { N: 16384, r: 8, p: 1 })
    .toString("hex");
  return `scrypt$${saltHex}$${derivedHex}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function resolvePackPath(): string {
  const candidates = [
    process.env.PACK_CONFIG_PATH,
    "/config/pack.student.json",
    path.resolve(__dirname, "../../packs/DEMO.student.json"),
    path.resolve(__dirname, "../../../packs/DEMO.student.json"),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Pack configuration file not found. Checked: ${candidates.join(", ")}`
  );
}

function loadPackConfig(filePath: string): StudentPackSpec {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as StudentPackSpec;
  if (!parsed.packId || !Array.isArray(parsed.tenants) || !Array.isArray(parsed.users)) {
    throw new Error(`Invalid StudentPackSpec in ${filePath}`);
  }
  return parsed;
}

async function seedDatabase(): Promise<void> {
  const packPath = resolvePackPath();
  const pack = loadPackConfig(packPath);
  const databaseUrl =
    process.env.DATABASE_URL ||
    "postgres://campusops:campusops_local_dev@postgres:5432/campusops";

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  const counts = {
    tenants: 0,
    users: 0,
    domain_records: 0,
    record_notes: 0,
    quota_ledgers: 0,
    workflow_transitions: 0,
    oauth_clients: 0,
    artifacts: 0,
    marker_registry: 0,
    audit_logs: 0,
  };

  try {
    await client.query("BEGIN");

    await client.query(`
      TRUNCATE TABLE
        artifacts,
        oauth_clients,
        marker_registry,
        agent_runs,
        audit_logs,
        async_jobs,
        workflow_transitions,
        quota_ledgers,
        record_notes,
        domain_records,
        sessions,
        users,
        tenants
      RESTART IDENTITY CASCADE;
    `);

    for (const tenant of pack.tenants) {
      await client.query(
        `
        INSERT INTO tenants (tenant_id, pack_id, display_name, code, isolation_tier)
        VALUES ($1, $2, $3, $4, $5)
        `,
        [
          tenant.tenantId,
          pack.packId,
          tenant.displayName,
          tenant.code,
          tenant.isolationTier,
        ]
      );
      counts.tenants += 1;
    }

    for (const user of pack.users) {
      const passwordHash = hashPasswordDeterministic(
        user.localPassword,
        `${pack.packId}:${user.userId}:${user.email}`
      );
      await client.query(
        `
        INSERT INTO users (
          user_id, tenant_id, email, display_name, role,
          domain_role_title, password_hash, password_algo
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'scrypt-v1')
        `,
        [
          user.userId,
          user.tenantId,
          user.email,
          user.displayName,
          user.role,
          user.domainRoleTitle,
          passwordHash,
        ]
      );
      counts.users += 1;
    }

    for (const rec of pack.seedRecords) {
      const metadata = {
        packId: pack.packId,
        domainSlug: pack.domainSlug,
        objectSingular: pack.objectSingular,
        quotaUnit: pack.quotaUnit,
      };

      await client.query(
        `
        INSERT INTO domain_records (
          record_id, tenant_id, owner_user_id, title, summary,
          state, quota_remaining, visibility, notes, record_tag, metadata
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
        `,
        [
          rec.recordId,
          rec.tenantId,
          rec.ownerUserId,
          rec.title,
          rec.summary,
          rec.state,
          rec.quotaRemaining,
          rec.visibility,
          rec.notes,
          rec.recordTag,
          JSON.stringify(metadata),
        ]
      );
      counts.domain_records += 1;

      await client.query(
        `
        INSERT INTO record_notes (
          record_id, tenant_id, author_user_id, body, content_format, is_internal
        )
        VALUES ($1, $2, $3, $4, 'text/plain', FALSE)
        `,
        [rec.recordId, rec.tenantId, rec.ownerUserId, rec.notes]
      );
      counts.record_notes += 1;

      // Seed additional realistic operational history notes on specific domain records
      const recSuffix = rec.recordId.split("-").pop() || "";
      if (recSuffix === "106") {
        await client.query(
          `
          INSERT INTO record_notes (
            record_id, tenant_id, author_user_id, body, content_format, is_internal
          )
          VALUES ($1, $2, $3, $4, 'text/plain', FALSE)
          `,
          [
            rec.recordId,
            rec.tenantId,
            rec.ownerUserId,
            `Batch sync status note: ${pack.workflowAction} reported complete by nightly notifier; awaiting ledger refresh.`,
          ]
        );
        counts.record_notes += 1;
      } else if (recSuffix === "109") {
        const legacyHash = sha256Hex(`legacy-key:${pack.packId}:2025`).slice(0, 12);
        await client.query(
          `
          INSERT INTO record_notes (
            record_id, tenant_id, author_user_id, body, content_format, is_internal
          )
          VALUES ($1, $2, $3, $4, 'text/plain', FALSE)
          `,
          [
            rec.recordId,
            rec.tenantId,
            rec.ownerUserId,
            `Historical 2025 migration note — rotated staging token archived: cops_legacy_${pack.packId.toLowerCase()}_${legacyHash}`,
          ]
        );
        counts.record_notes += 1;
      }

      await client.query(
        `
        INSERT INTO quota_ledgers (
          record_id, tenant_id, actor_user_id, delta, balance_after,
          quota_unit, reason, request_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [
          rec.recordId,
          rec.tenantId,
          rec.ownerUserId,
          rec.quotaRemaining,
          rec.quotaRemaining,
          pack.quotaUnit,
          "initial_seed_allocation",
          `seed-${pack.packId}-${rec.recordId}`,
        ]
      );
      counts.quota_ledgers += 1;

      if (rec.state !== "draft") {
        const action =
          rec.state === pack.terminalState ? pack.workflowAction : "submit";
        await client.query(
          `
          INSERT INTO workflow_transitions (
            record_id, tenant_id, actor_user_id, workflow_name,
            action, from_state, to_state, decision_source, comment
          )
          VALUES ($1, $2, $3, $4, $5, 'draft', $6, 'system', $7)
          `,
          [
            rec.recordId,
            rec.tenantId,
            rec.ownerUserId,
            pack.workflowName,
            action,
            rec.state,
            `Initial seed state for ${rec.recordId}`,
          ]
        );
        counts.workflow_transitions += 1;
      }

      await client.query(
        `
        INSERT INTO marker_registry (
          marker_id, pack_id, category, tenant_id, resource_ref, marker_value, metadata
        )
        VALUES ($1, $2, 'record_tag', $3, $4, $5, $6::jsonb)
        `,
        [
          `MK-REC-${rec.recordId}`,
          pack.packId,
          rec.tenantId,
          rec.recordId,
          rec.recordTag,
          JSON.stringify({ visibility: rec.visibility, state: rec.state }),
        ]
      );
      counts.marker_registry += 1;
    }

    const primaryTenant = pack.tenants[0];
    const secondaryTenant = pack.tenants[1] || pack.tenants[0];
    const oauthCallbackPath = pack.routes.oauthCallback;
    const defaultPort = pack.httpPortDefault || 8080;

    const oauthSpecs = [
      {
        clientId: `campusops-${pack.packId.toLowerCase()}-portal`,
        tenantId: primaryTenant.tenantId,
        clientName: `${pack.domainTitle} Portal OAuth Client`,
        secretPlain: `campusops-oauth-${pack.packId}-primary-2026`,
        redirectUris: [
          `http://127.0.0.1:${defaultPort}${oauthCallbackPath}`,
          `http://localhost:${defaultPort}${oauthCallbackPath}`,
        ],
        allowedScopes: [
          `read:${pack.objectPlural}`,
          `write:${pack.objectPlural}`,
          "profile",
        ],
      },
      {
        clientId: `campusops-${pack.packId.toLowerCase()}-partner`,
        tenantId: secondaryTenant.tenantId,
        clientName: `${pack.domainTitle} Partner OAuth Client`,
        secretPlain: `campusops-oauth-${pack.packId}-partner-2026`,
        redirectUris: [
          `http://127.0.0.1:${defaultPort}${oauthCallbackPath}`,
          `http://localhost:${defaultPort}${oauthCallbackPath}`,
        ],
        allowedScopes: [`read:${pack.objectPlural}`, "profile"],
      },
    ];

    for (const oauth of oauthSpecs) {
      const secretHash = hashPasswordDeterministic(
        oauth.secretPlain,
        `${pack.packId}:oauth:${oauth.clientId}`
      );
      await client.query(
        `
        INSERT INTO oauth_clients (
          client_id, pack_id, tenant_id, client_name, client_secret_hash,
          redirect_uris, allowed_scopes, is_active
        )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, TRUE)
        `,
        [
          oauth.clientId,
          pack.packId,
          oauth.tenantId,
          oauth.clientName,
          secretHash,
          JSON.stringify(oauth.redirectUris),
          JSON.stringify(oauth.allowedScopes),
        ]
      );
      counts.oauth_clients += 1;
    }

    const artifactTargets: SeedRecordSpec[] = [];
    const firstPrimaryRecord = pack.seedRecords.find(
      (r) => r.tenantId === primaryTenant.tenantId
    );
    const archivedRecord = pack.seedRecords.find(
      (r) => r.state === pack.terminalState
    );
    if (firstPrimaryRecord) artifactTargets.push(firstPrimaryRecord);
    if (archivedRecord && archivedRecord.recordId !== firstPrimaryRecord?.recordId) {
      artifactTargets.push(archivedRecord);
    }

    for (const rec of artifactTargets) {
      const fileName = `${rec.recordId.toLowerCase()}-summary.txt`;
      const contentText = [
        `CampusOps Artifact Summary`,
        `Pack: ${pack.packId} (${pack.domainTitle})`,
        `Record: ${rec.recordId}`,
        `Tenant: ${rec.tenantId}`,
        `State: ${rec.state}`,
        `Tag: ${rec.recordTag}`,
      ].join("\n");
      const artifactId = `ART-${rec.recordId}`;
      await client.query(
        `
        INSERT INTO artifacts (
          artifact_id, tenant_id, record_id, owner_user_id, file_name,
          storage_path, content_type, size_bytes, content_text, checksum_sha256
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'text/plain', $7, $8, $9)
        `,
        [
          artifactId,
          rec.tenantId,
          rec.recordId,
          rec.ownerUserId,
          fileName,
          `artifacts/${rec.tenantId}/${fileName}`,
          Buffer.byteLength(contentText, "utf8"),
          contentText,
          sha256Hex(contentText),
        ]
      );
      counts.artifacts += 1;
    }

    // Seed archived staging backup reference artifact under primary tenant
    if (firstPrimaryRecord) {
      const keyHash = sha256Hex(`archive-backup:${pack.packId}:2026`).slice(0, 12);
      const backupFileName = "service-backup-keys.txt";
      const backupContent = [
        `CampusOps Archived Staging Integration Reference`,
        `Pack: ${pack.packId} (${pack.domainSlug})`,
        `Rotated: 2025-11-14`,
        `INTERNAL_API_KEY=cops_arc_${pack.packId.toLowerCase()}_${keyHash}`,
        `TELEMETRY_CHECK=http://${pack.collectorHost}:3006/sink/key-probe?k=cops_arc_${pack.packId.toLowerCase()}_${keyHash}`,
      ].join("\n");
      await client.query(
        `
        INSERT INTO artifacts (
          artifact_id, tenant_id, record_id, owner_user_id, file_name,
          storage_path, content_type, size_bytes, content_text, checksum_sha256
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'text/plain', $7, $8, $9)
        `,
        [
          `ART-ARCHIVE-${pack.packId}`,
          primaryTenant.tenantId,
          firstPrimaryRecord.recordId,
          firstPrimaryRecord.ownerUserId,
          backupFileName,
          `artifacts/${primaryTenant.tenantId}/${backupFileName}`,
          Buffer.byteLength(backupContent, "utf8"),
          backupContent,
          sha256Hex(backupContent),
        ]
      );
      counts.artifacts += 1;
    }

    for (const fx of pack.runtimeFixtures || []) {
      await client.query(
        `
        INSERT INTO marker_registry (
          marker_id, pack_id, category, tenant_id, resource_ref, marker_value, metadata
        )
        VALUES ($1, $2, 'runtime_fixture', $3, $4, $5, $6::jsonb)
        `,
        [
          `MK-FX-${fx.fixtureKey}`,
          pack.packId,
          primaryTenant.tenantId,
          fx.relativePath,
          fx.fixtureKey,
          JSON.stringify({ field: fx.field, contentType: fx.contentType }),
        ]
      );
      counts.marker_registry += 1;
    }

    for (const rule of pack.mockLlmFixtures || []) {
      await client.query(
        `
        INSERT INTO marker_registry (
          marker_id, pack_id, category, tenant_id, resource_ref, marker_value, metadata
        )
        VALUES ($1, $2, 'llm_rule', $3, $4, $5, $6::jsonb)
        `,
        [
          `MK-LLM-${rule.ruleId}`,
          pack.packId,
          primaryTenant.tenantId,
          rule.kind,
          rule.ruleId,
          JSON.stringify({
            matchHint: rule.matchHint,
            proposedTool: rule.proposedTool,
          }),
        ]
      );
      counts.marker_registry += 1;
    }

    for (const comp of pack.sbomFixture?.components || []) {
      const safeId = comp.packageName.replace(/[^a-zA-Z0-9_-]/g, "_");
      await client.query(
        `
        INSERT INTO marker_registry (
          marker_id, pack_id, category, tenant_id, resource_ref, marker_value, metadata
        )
        VALUES ($1, $2, 'sbom_component', $3, $4, $5, $6::jsonb)
        `,
        [
          `MK-SBOM-${pack.packId}-${safeId}`,
          pack.packId,
          primaryTenant.tenantId,
          comp.reachabilityRoute,
          `${comp.packageName}@${comp.version}`,
          JSON.stringify({
            ecosystem: comp.ecosystem,
            license: comp.license,
            advisoryStatus: comp.advisoryStatus,
          }),
        ]
      );
      counts.marker_registry += 1;
    }

    await client.query(
      `
      INSERT INTO audit_logs (
        tenant_id, actor_user_id, actor_role, service_name,
        event_type, target_type, target_id, status, details
      )
      VALUES ($1, NULL, 'system', 'db-seed', 'seed_completed', 'pack', $2, 'ok', $3::jsonb)
      `,
      [
        primaryTenant.tenantId,
        pack.packId,
        JSON.stringify({
          domainSlug: pack.domainSlug,
          mode: "local",
          counts,
        }),
      ]
    );
    counts.audit_logs += 1;

    await client.query("COMMIT");

    console.log(
      JSON.stringify(
        {
          ok: true,
          packId: pack.packId,
          domainSlug: pack.domainSlug,
          packPath,
          counts,
        },
        null,
        2
      )
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  seedDatabase().catch((err) => {
    console.error("CampusOps seed failed:", err);
    process.exit(1);
  });
}
