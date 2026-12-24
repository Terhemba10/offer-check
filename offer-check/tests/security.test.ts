import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPublicAddress } from '../server/net/address.ts';
import { createSafeFetch } from '../server/net/safeFetch.ts';
import { createCareersPage } from '../server/pipeline/careersPage.ts';
import { extract, normaliseWebsite } from '../shared/extract.ts';
import { MESSAGE, startServer } from './helpers.ts';

describe('private address blocking', () => {
  it.each([
    '127.0.0.1', '127.8.8.8', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '100.100.100.200', '168.63.129.16', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fe80::1', 'fc00::1', 'fd00:ec2::254', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
    '64:ff9b::a9fe:a9fe', '2002:7f00:1::', 'not-an-ip',
  ])('refuses %s', (ip) => expect(isPublicAddress(ip)).toBe(false));

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111'])('allows %s', (ip) =>
    expect(isPublicAddress(ip)).toBe(true));

  const safeFetch = createSafeFetch();
  it.each([
    'http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/',
    'http://2130706433/', 'http://0x7f.1/', 'http://127.1/', 'http://[::ffff:127.0.0.1]/',
  ])('refuses to fetch %s', async (url) => {
    await expect(safeFetch(url)).rejects.toMatchObject({ code: 'EBLOCKED' });
  });

  it('refuses other schemes, ports and embedded passwords', async () => {
    for (const url of ['file:///etc/passwd', 'ftp://example.com/', 'http://example.com:8080/', 'http://a:b@example.com/']) {
      await expect(safeFetch(url)).rejects.toMatchObject({ code: 'EBLOCKED' });
    }
    expect(normaliseWebsite('javascript:alert(1)')).toBeNull();
    expect(normaliseWebsite('file:///etc/passwd')).toBeNull();
  });

  it('refuses a public name that resolves to a private address, even alongside a public one', async () => {
    const rebinding = createSafeFetch({
      resolve: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }],
    });
    await expect(rebinding('http://looks-public.example/')).rejects.toMatchObject({ code: 'EBLOCKED' });
  });

  it('shows a refused website as "Couldn\'t verify", never as a pass', async () => {
    const check = createCareersPage(safeFetch);
    const out = await check({
      text: '', info: extract('x', { website: 'http://169.254.169.254/' }), signal: AbortSignal.timeout(5000),
    });
    expect(out.output.outcome).toBe('unverified');
    expect(out.output.summary).toContain('Refused');
  });
});

describe('redirects, size and time limits', () => {
  let server: http.Server;
  let port: number;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/to-metadata') res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
      else if (req.url === '/to-private-name') res.writeHead(302, { location: `http://internal.test:${port}/ok` }).end();
      else if (req.url === '/loop') res.writeHead(302, { location: '/loop' }).end();
      else if (req.url === '/big') res.end('x'.repeat(50_000));
      else if (req.url === '/slow') setTimeout(() => res.end('late'), 2000);
      else res.end('ok');
    }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  // The test server is on loopback, so "public.test" is mapped there and only that address is allowed.
  const fetcher = () => createSafeFetch({
    anyPort: true,
    resolve: async (host) => [{ address: host === 'public.test' ? '127.0.0.1' : '10.0.0.9', family: 4 }],
    isAllowed: (ip) => ip === '127.0.0.1',
  });
  const get = (path: string, options = {}) => fetcher()(`http://public.test:${port}${path}`, options);

  it('connects to the checked address', async () => expect((await get('/ok')).body).toBe('ok'));
  it('checks every redirect', async () => {
    await expect(get('/to-metadata')).rejects.toMatchObject({ code: 'EBLOCKED' });
    await expect(get('/to-private-name')).rejects.toMatchObject({ code: 'EBLOCKED' });
  });
  it('stops redirect loops', async () => await expect(get('/loop')).rejects.toThrow('redirects'));
  it('limits response size', async () =>
    await expect(get('/big', { maxBytes: 1000 })).rejects.toMatchObject({ code: 'ETOOLARGE' }));
  it('limits response time', async () => await expect(get('/slow', { timeoutMs: 100 })).rejects.toThrow());
});

describe('sessions, requests and rate limits', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => (server = await startServer({ limits: { perSession: 3, perIp: 100, windowMs: 60_000 } })));
  afterAll(() => server.close());

  it('hides one session\'s checks from another', async () => {
    const owner = server.client();
    const other = server.client();
    const { id } = await owner.create();
    await owner.settled(id);
    expect(await (await other.call('/api/runs')).json()).toEqual([]);
    for (const [path, method] of [['', 'GET'], ['/events', 'GET'], ['/retry', 'POST'], ['', 'DELETE']]) {
      expect((await other.call(`/api/runs/${id}${path}`, { method })).status).toBe(404);
    }
    expect((await owner.call(`/api/runs/${id}`)).status).toBe(200);
  });

  it('does not let another session reuse an idempotency key to reach a run', async () => {
    const key = randomUUID();
    const a = await server.client().create({ idempotencyKey: key });
    const b = await server.client().create({ idempotencyKey: key });
    expect(a.id).not.toBe(b.id);
  });

  it('sets a hidden, same-site cookie', async () => {
    const res = await fetch(`${server.base}/api/runs`);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/);
    const https = await fetch(`${server.base}/api/runs`, { headers: { 'x-forwarded-proto': 'https' } });
    expect(https.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; Partitioned; SameSite=None/);
  });

  it('refuses writes from another site', async () => {
    const res = await server.client().call('/api/runs', {
      method: 'POST', headers: { origin: 'https://evil.example' },
      body: { inputText: MESSAGE, idempotencyKey: randomUUID() },
    });
    expect(res.status).toBe(403);
  });

  it('rate limits checks', async () => {
    const c = server.client();
    await c.call('/api/runs');
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await c.create()).status);
    expect(statuses).toEqual([201, 201, 201, 429]);
  });

  it('stores user text exactly, to be shown as plain text', async () => {
    const c = server.client();
    const text = '<img src=x onerror=alert(1)> Pay a registration fee';
    const run = await c.settled((await c.create({ inputText: text })).id);
    expect(run.inputText).toBe(text);
  });
});

describe('client renders text as text', () => {
  it('never injects HTML', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    for (const file of await readdir('client/src', { recursive: true })) {
      if (!file.endsWith('.tsx')) continue;
      expect(await readFile(`client/src/${file}`, 'utf8')).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    }
  });
});
