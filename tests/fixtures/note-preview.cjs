// Run the installed preview handler with a synthetic job and a read-only database connection.
const { Pool } = require('pg');
const { loadWorkerConfig, loadPackMetadata } = require('./dist/config');
const { dispatchJob } = require('./dist/handlers');
const [recordId, tenant, actor, normal, internal] = process.argv.slice(1);
const config = loadWorkerConfig();
const pack = loadPackMetadata(config.packConfigPath);
const pool = new Pool({ connectionString: config.databaseUrl, options: '-c default_transaction_read_only=on' });
dispatchJob({
  job_type: 'preview', payload: { recordId }, tenant_id: tenant, created_by_user_id: actor
}, { pool, pack, config }).then(({ noteCount, textPreview, htmlPreview }) => {
  const formats = [textPreview, htmlPreview];
  console.log(JSON.stringify({
    normalInBoth: formats.every(value => value.includes(normal)),
    internalInEither: formats.some(value => value.includes(internal)),
    count: noteCount,
  }));
}).finally(() => pool.end());
