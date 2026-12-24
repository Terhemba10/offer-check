import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { createApp, type AppDeps } from '../server/app.ts';
import { createDb } from '../server/db.ts';
import { createRunner, type RunnerOptions } from '../server/pipeline/runner.ts';
import { redFlags } from '../server/pipeline/redFlags.ts';
import { senderDomain } from '../server/pipeline/senderDomain.ts';
import { result, type Checks } from '../server/pipeline/types.ts';
import { createStore } from '../server/store.ts';
import type { Run } from '../shared/types.ts';

/** Checks that never touch the network. */
export const offlineChecks = (overrides: Partial<Checks> = {}): Checks => ({
  sender_domain: senderDomain,
  red_flags: redFlags,
  domain_age: async () => result('pass', 'old domain'),
  careers_page: async () => result('pass', 'title found'),
  ...overrides,
});

export async function startServer(opts: {
  checks?: Partial<Checks>; runner?: RunnerOptions; limits?: AppDeps['limits'];
} = {}) {
  const db = await createDb(process.env.TEST_DATABASE_URL!);
  const store = createStore(db);
  const bus = new EventEmitter().setMaxListeners(0);
  const runner = createRunner(store, offlineChecks(opts.checks), bus, { backoffMs: 5, ...opts.runner });
  const app = createApp({
    store, bus, start: runner.start,
    limits: opts.limits ?? { perSession: 1000, perIp: 1000, windowMs: 60_000 },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  /** A browser-like client that keeps its own session cookie. */
  function client() {
    let cookie = '';
    async function call(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
      const res = await fetch(base + path, {
        method: init.method,
        headers: { cookie, 'content-type': 'application/json', ...init.headers },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0]!;
      return res;
    }
    async function create(body: Record<string, unknown> = {}) {
      const res = await call('/api/runs', {
        method: 'POST', body: { inputText: MESSAGE, idempotencyKey: randomUUID(), ...body },
      });
      return { status: res.status, ...(await res.json() as { id: string; error?: string }) };
    }
    async function settled(id: string): Promise<Run> {
      for (let i = 0; i < 500; i++) {
        const run = await (await call(`/api/runs/${id}`)).json() as Run;
        if (run.status !== 'running') return run;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('run did not finish');
    }
    return { call, create, settled, cookie: () => cookie };
  }

  return {
    db, store, runner, base, client,
    async close() {
      server.closeAllConnections();
      server.close();
      await db.end();
    },
  };
}

export const MESSAGE = `From: hr.acme@gmail.com
Dear candidate, you have been selected for the position of Data Entry Clerk at Acme Corp.
Please pay a registration fee of $50 within 24 hours. See https://www.acme.com/`;

export const stepOf = (run: Run, name: string) => run.steps.find((s) => s.name === name)!;
