import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MESSAGE, startServer, stepOf } from './helpers.ts';

let server: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => (server = await startServer()));
afterAll(() => server.close());

describe('API and database', () => {
  it('runs every step and records its result and time', async () => {
    const c = server.client();
    const { id, status } = await c.create();
    expect(status).toBe(201);
    const run = await c.settled(id);
    expect(run.status).toBe('complete');
    expect(run.verdict).toBe('Warning signs found');
    expect(run.company).toBe('Acme Corp');
    expect(run.steps).toHaveLength(6);
    for (const step of run.steps) {
      expect(['done', 'warning']).toContain(step.status);
      expect(step.attempts).toBe(1);
      expect(step.durationMs).toBeGreaterThanOrEqual(0);
    }
    expect(stepOf(run, 'sender_domain').status).toBe('warning');
  });

  it('creates one run for a double click', async () => {
    const c = server.client();
    await c.call('/api/runs'); // get the session cookie first
    const key = randomUUID();
    const [a, b] = await Promise.all([c.create({ idempotencyKey: key }), c.create({ idempotencyKey: key })]);
    expect(a.id).toBe(b.id);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    await c.settled(a.id);
    expect(await (await c.call('/api/runs')).json()).toHaveLength(1);
  });

  it('streams the run over server-sent events and ends when it is done', async () => {
    const c = server.client();
    const { id } = await c.create();
    const body = await (await c.call(`/api/runs/${id}/events`)).text();
    expect(body).toContain('data: {');
    expect(body).toContain('event: end');
  });

  it('keeps user corrections of company and website', async () => {
    const c = server.client();
    const { id } = await c.create({ company: 'Globex', website: 'globex.com' });
    const run = await c.settled(id);
    expect(run.company).toBe('Globex');
    expect(run.website).toBe('https://globex.com/');
  });

  it('stores an optional job posting link with the run', async () => {
    const c = server.client();
    const { id, status } = await c.create({ jobPostingUrl: 'https://acme.com/jobs/cloud-support-engineer' });
    expect(status).toBe(201);
    const run = await c.settled(id);
    expect(run.inputText).toBe(MESSAGE);
    expect(run.jobPostingUrl).toBe('https://acme.com/jobs/cloud-support-engineer');
    const history = await (await c.call('/api/runs')).json() as Array<{ id: string; excerpt: string }>;
    expect(history.find((item) => item.id === id)?.excerpt).toContain(MESSAGE.slice(0, 20));
  });

  it('deletes a run', async () => {
    const c = server.client();
    const { id } = await c.create();
    await c.settled(id);
    expect((await c.call(`/api/runs/${id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await c.call(`/api/runs/${id}`)).status).toBe(404);
    const steps = await server.db.query('SELECT 1 FROM steps WHERE run_id = $1', [id]);
    expect(steps.rowCount).toBe(0);
  });

  it('rejects bad input', async () => {
    const c = server.client();
    for (const body of [
      { inputText: '   ' }, { inputText: 'x'.repeat(20_001) }, { senderEmail: 'nope' },
      { website: 'ftp://acme.com' }, { jobPostingUrl: 'ftp://acme.com/jobs/1' },
      { idempotencyKey: 'no' }, { demoFailStep: 'rm' },
    ]) {
      expect((await c.create({ inputText: MESSAGE, ...body })).status).toBe(400);
    }
  });
});
