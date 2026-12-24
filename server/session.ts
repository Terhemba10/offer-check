import { randomBytes } from 'node:crypto';
import type { RequestHandler } from 'express';

const NAME = 'oc_session';

/** Anonymous session: a random id in an HttpOnly cookie. No account, no personal data. */
export const session: RequestHandler = (req, res, next) => {
  const match = /(?:^|;\s*)oc_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '');
  let id = match?.[1];
  if (!id) {
    id = randomBytes(32).toString('hex');
    res.cookie(NAME, id, {
      httpOnly: true,
      path: '/',
      maxAge: 180 * 24 * 60 * 60 * 1000,
      // Over HTTPS the app may be shown inside a frame on another site (the Replit preview),
      // which needs SameSite=None. Cross-site writes are blocked by sameOrigin below.
      ...(req.secure
        ? { secure: true, sameSite: 'none' as const, partitioned: true }
        : { sameSite: 'lax' as const }),
    });
  }
  res.locals.sessionId = id;
  next();
};

/** Refuses state-changing requests sent by a page on another host. */
export const sameOrigin: RequestHandler = (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try {
      host = new URL(origin).host;
    } catch { /* "null" or malformed: refused below */ }
    if (host !== req.headers.host && host !== req.headers['x-forwarded-host']) {
      res.status(403).json({ error: 'Requests from other sites are not allowed.' });
      return;
    }
  }
  next();
};
