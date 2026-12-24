// Starts the local database (if DATABASE_URL is not set), the API server and Vite.
import { spawn } from 'node:child_process';
import { LOCAL_URL, startLocalDb } from './local-db.mjs';

const pg = process.env.DATABASE_URL ? null : await startLocalDb();
const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? LOCAL_URL, PORT: '3000' };
const run = (args) => spawn(process.execPath, args, { stdio: 'inherit', env });
const children = [
  run(['node_modules/tsx/dist/cli.mjs', 'watch', 'server/index.ts']),
  run(['node_modules/vite/bin/vite.js']),
];

async function stop() {
  for (const child of children) child.kill();
  await pg?.stop();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
