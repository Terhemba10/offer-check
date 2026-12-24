import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import { createLimiter } from './rateLimit.ts';
import { sameOrigin, session } from './session.ts';
import type { Store } from './store.ts';
import { BadRequest, parseNewRun } from './validate.ts';

export interface AppDeps {
  store: Store;
  /** Starts (or resumes) a run in the background. */
  start: (runId: string) => void;
  /** Emits a run id whenever that run changes. */
  bus: EventEmitter;
  limits?: { perSession: number; perIp: number; windowMs: number };
  staticDir?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createApp({ store, start, bus, limits, staticDir = resolve('dist/client') }: AppDeps) {
  const { perSession, perIp, windowMs } = limits ?? { perSession: 10, perIp: 30, windowMs: 10 * 60_000 };
  const sessionLimit = createLimiter(perSession, windowMs);
  const ipLimit = createLimiter(perIp, windowMs);

  const app = express();
  app.disable('x-powered-by');
  // Replit puts one proxy in front of the app; this makes req.ip and req.secure correct.
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'",
    });
    next();
  });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(session, sameOrigin, express.json({ limit: '100kb' }));

  const limited = (req: Request, res: Response): boolean => {
    if (ipLimit(req.ip ?? 'unknown') && sessionLimit(res.locals.sessionId)) return false;
    res.status(429).json({ error: 'Too many checks. Please wait a few minutes and try again.' });
    return true;
  };

  /** Loads a run only if it belongs to this session; otherwise answers 404. */
  const ownRun = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const run = UUID.test(id) ? await store.getRun(id, res.locals.sessionId) : null;
    if (!run) res.status(404).json({ error: 'Check not found.' });
    return run;
  };

  api.post('/runs', async (req, res) => {
    const input = parseNewRun(req.body);
    if (limited(req, res)) return;
    const { id, created } = await store.createRun({ ...input, sessionId: res.locals.sessionId });
    if (created) start(id);
    res.status(created ? 201 : 200).json({ id });
  });

  api.get('/runs', async (_req, res) => {
    res.json(await store.listRuns(res.locals.sessionId));
  });

  api.get('/runs/:id', async (req, res) => {
    const run = await ownRun(req, res);
    if (run) res.json(run);
  });

  api.get('/runs/:id/events', async (req, res) => {
    const run = await ownRun(req, res);
    if (!run) return;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });

    let closed = false;
    let chain = Promise.resolve();
    // Each event is a full snapshot, sent in order, so a reconnect needs no replay.
    const send = () => {
      chain = chain.then(async () => {
        if (closed) return;
        const current = await store.getRun(run.id, res.locals.sessionId);
        if (closed) return;
        if (!current) {
          res.end('event: gone\ndata: {}\n\n');
          return;
        }
        res.write(`data: ${JSON.stringify(current)}\n\n`);
        if (current.status !== 'running') res.end('event: end\ndata: {}\n\n');
      }).catch((err) => {
        console.error('Event stream error:', err.message);
        res.end();
      });
    };
    const onChange = (id: string) => {
      if (id === run.id) send();
    };
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);
    bus.on('change', onChange);
    res.on('close', () => {
      closed = true;
      clearInterval(heartbeat);
      bus.off('change', onChange);
    });
    send();
  });

  api.post('/runs/:id/retry', async (req, res) => {
    const run = await ownRun(req, res);
    if (!run) return;
    if (run.status === 'complete') {
      res.status(409).json({ error: 'There are no failed steps to retry.' });
      return;
    }
    if (run.status === 'running') {
      res.status(202).json({ id: run.id });
      return;
    }
    if (limited(req, res)) return;
    if (await store.claimForRetry(run.id, res.locals.sessionId)) {
      bus.emit('change', run.id);
      start(run.id);
    }
    res.status(202).json({ id: run.id });
  });

  api.delete('/runs/:id', async (req, res) => {
    const run = await ownRun(req, res);
    if (!run) return;
    await store.deleteRun(run.id, res.locals.sessionId);
    bus.emit('change', run.id);
    res.status(204).end();
  });

  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });
  app.use('/api', api);

  if (existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get('/{*path}', (_req, res) => res.sendFile(resolve(staticDir, 'index.html')));
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof BadRequest) {
      res.status(400).json({ error: err.message });
    } else if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'The message is too long.' });
    } else if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'The request was not valid JSON.' });
    } else {
      console.error(err);
      res.status(500).json({ error: 'Something went wrong on the server.' });
    }
  };
  app.use(onError);
  app.set('bus', bus);
  return app;
}
