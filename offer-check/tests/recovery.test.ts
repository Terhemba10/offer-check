import { fork } from 'node:child_process';
import { once } from 'node:events';
import { afterAll, describe, expect, it } from 'vitest';
import { result } from '../server/pipeline/types.ts';
import type { Run } from '../shared/types.ts';
import { startServer, stepOf } from './helpers.ts';

const open: { close(): Promise<void> }[] = [];
const start = async (opts?: Parameters<typeof startServer>[0]) => {
  const server = await startServer(opts);
  open.push(server);
  return server;
};
afterAll(async () => {
  for (const s of open) await s.close();
});

const stamps = (run: Run) => Object.fromEntries(run.steps.map((s) => [s.name, `${s.startedAt} x${s.attempts}`]));

describe('failure and recovery', () => {
  it('forced failure, then retry, re-runs only that step', async () => {
    const calls = { age: 0, careers: 0 };
    const server = await start({
      checks: {
        domain_age: async () => (calls.age++, result('pass', 'old')),
        careers_page: async () => (calls.careers++, result('pass', 'found')),
      },
    });
    const c = server.client();
    const { id } = await c.create({ demoFailStep: 'careers_page' });
    const failed = await c.settled(id);
    expect(failed.status).toBe('incomplete');
    expect(stepOf(failed, 'careers_page')).toMatchObject({ status: 'failed', attempts: 3 });
    expect(stepOf(failed, 'careers_page').error).toContain('Demo');
    expect(stepOf(failed, 'report').status).toBe('waiting');
    expect(calls).toEqual({ age: 1, careers: 0 });

    // Two quick clicks on Retry start only one resume.
    await Promise.all([1, 2].map(() => c.call(`/api/runs/${id}/retry`, { method: 'POST' })));
    const done = await c.settled(id);
    expect(done.status).toBe('complete');
    expect(calls).toEqual({ age: 1, careers: 1 });
    for (const name of ['extract', 'sender_domain', 'domain_age', 'red_flags']) {
      expect(stamps(done)[name]).toBe(stamps(failed)[name]);
    }
    expect((await c.call(`/api/runs/${id}/retry`, { method: 'POST' })).status).toBe(409);
  });

  it('retries with backoff and succeeds without the user', async () => {
    let tries = 0;
    const server = await start({
      checks: {
        domain_age: async () => {
          if (++tries < 3) throw new Error('flaky');
          return result('pass', 'old');
        },
      },
    });
    const c = server.client();
    const run = await c.settled((await c.create()).id);
    expect(stepOf(run, 'domain_age')).toMatchObject({ status: 'done', attempts: 3 });
  });

  it('times a hanging step out and marks the run incomplete', async () => {
    const server = await start({
      checks: { careers_page: () => new Promise(() => {}) },
      runner: { timeouts: { careers_page: 30 } },
    });
    const c = server.client();
    const run = await c.settled((await c.create()).id);
    expect(stepOf(run, 'careers_page')).toMatchObject({ status: 'failed', attempts: 3 });
    expect(stepOf(run, 'careers_page').error).toContain('Timed out');
    expect(stepOf(run, 'red_flags').status).toBe('warning');
  });

  it('a failed first step can be resumed', async () => {
    const server = await start();
    const c = server.client();
    const { id } = await c.create({ demoFailStep: 'extract' });
    const failed = await c.settled(id);
    expect(failed.verdict).toBe('Incomplete');
    expect(stepOf(failed, 'red_flags').status).toBe('waiting');
    await c.call(`/api/runs/${id}/retry`, { method: 'POST' });
    expect((await c.settled(id)).status).toBe('complete');
  });

  it('loses no finished step when the server is killed mid-run', async () => {
    const child = fork(new URL('./fixtures/slowServer.ts', import.meta.url), {
      execArgv: ['--import', 'tsx'], env: process.env,
    });
    const [{ id, cookie }] = await once(child, 'message') as [{ id: string; cookie: string }];
    child.kill('SIGKILL');
    await once(child, 'exit');

    const server = await start();
    const before = (await server.store.getRun(id))!;
    expect(before.status).toBe('running');
    await server.runner.recover();

    const call = (path: string, method = 'GET') => fetch(server.base + path, { method, headers: { cookie } });
    const recovered = await (await call(`/api/runs/${id}`)).json() as Run;
    expect(recovered.status).toBe('incomplete');
    expect(stepOf(recovered, 'careers_page').status).toBe('failed');
    expect(stepOf(recovered, 'careers_page').error).toContain('restarted');
    const kept = ['extract', 'sender_domain', 'domain_age', 'red_flags'];
    for (const name of kept) expect(stamps(recovered)[name]).toBe(stamps(before)[name]);

    await call(`/api/runs/${id}/retry`, 'POST');
    let done = recovered;
    while (done.status !== 'complete') {
      await new Promise((r) => setTimeout(r, 30));
      done = await (await call(`/api/runs/${id}`)).json() as Run;
    }
    for (const name of kept) expect(stamps(done)[name]).toBe(stamps(before)[name]);
  });
});
