import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { createApp } from './app.ts';
import { createDb } from './db.ts';
import { createSafeFetch } from './net/safeFetch.ts';
import { createChecks } from './pipeline/checks.ts';
import { createRunner } from './pipeline/runner.ts';
import { createStore } from './store.ts';

if (existsSync('.env')) process.loadEnvFile('.env'); // never overrides variables already set

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. On Replit, add the PostgreSQL database. Locally, run "npm run dev".');
  process.exit(1);
}

const db = await createDb(url);
const store = createStore(db);
const bus = new EventEmitter().setMaxListeners(0);
const runner = createRunner(store, createChecks(createSafeFetch()), bus);

const recovered = await runner.recover();
if (recovered) console.log(`Marked ${recovered} interrupted run(s) as resumable.`);

const port = Number(process.env.PORT ?? 3000);
createApp({ store, bus, start: runner.start }).listen(port, '0.0.0.0', () => {
  console.log(`Offer Check is listening on port ${port}`);
});
