// Local development only: runs a real PostgreSQL inside this folder (.localdb/).
// On Replit, use the built-in PostgreSQL database instead.
import { existsSync } from 'node:fs';
import EmbeddedPostgres from 'embedded-postgres';
import pgClient from 'pg';

export const LOCAL_URL = 'postgres://offercheck:offercheck@127.0.0.1:54329/offercheck';

export async function startLocalDb({ dir = '.localdb', port = 54329 } = {}) {
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'offercheck',
    password: 'offercheck',
    port,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: () => {},
  });
  const fresh = !existsSync(`${dir}/PG_VERSION`);
  if (fresh) await pg.initialise();
  await pg.start();
  // embedded-postgres leaves its connection open if createDatabase fails, so check first.
  const client = new pgClient.Client({ connectionString: `postgres://offercheck:offercheck@127.0.0.1:${port}/postgres` });
  await client.connect();
  const found = await client.query("SELECT 1 FROM pg_database WHERE datname = 'offercheck'");
  if (!found.rowCount) await client.query('CREATE DATABASE offercheck');
  await client.end();
  return pg;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/local-db.mjs')) {
  const pg = await startLocalDb();
  console.log(`Local PostgreSQL ready.\nDATABASE_URL=${LOCAL_URL}\nPress Ctrl+C to stop.`);
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      await pg.stop();
      process.exit(0);
    });
  }
  setInterval(() => {}, 1 << 30);
}
