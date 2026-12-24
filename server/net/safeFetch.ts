import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { isPublicAddress } from './address.ts';

export class BlockedAddressError extends Error {
  code = 'EBLOCKED';
}
export class TooLargeError extends Error {
  code = 'ETOOLARGE';
}

export interface FetchResult {
  status: number;
  url: string;
  body: string;
  contentType: string;
}

export interface FetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

interface Deps {
  resolve?: Resolve;
  /** Overridden only in tests, to reach a local test server. */
  isAllowed?: (address: string) => boolean;
  anyPort?: boolean;
}

const systemResolve: Resolve = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

export function createSafeFetch({ resolve = systemResolve, isAllowed = isPublicAddress, anyPort = false }: Deps = {}) {
  /** DNS lookup used by the socket itself, so the address checked is the address connected to. */
  const lookup: LookupFunction = (host, options, callback) => {
    resolve(host).then((all) => {
      if (all.length === 0) {
        throw Object.assign(new Error(`No address for ${host}`), { code: 'ENOTFOUND' });
      }
      if (!all.every((a) => isAllowed(a.address))) {
        throw new BlockedAddressError(`${host} points to a private or internal address.`);
      }
      if ((options as dns.LookupOptions).all) (callback as (e: null, a: typeof all) => void)(null, all);
      else callback(null, all[0]!.address, all[0]!.family);
    }).catch((err) => callback(err, '', 0));
  };

  function checkUrl(url: URL): void {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new BlockedAddressError('Only http and https addresses are allowed.');
    }
    if (url.username || url.password) throw new BlockedAddressError('Addresses with passwords are not allowed.');
    if (url.port && !anyPort) throw new BlockedAddressError('Only the standard web ports are allowed.');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // A literal IP never goes through DNS, so it is checked here.
    if (isIP(host) && !isAllowed(host)) {
      throw new BlockedAddressError(`${host} is a private or internal address.`);
    }
  }

  function once(url: URL, signal: AbortSignal, maxBytes: number) {
    return new Promise<FetchResult & { location?: string }>((done, fail) => {
      const client = url.protocol === 'https:' ? https : http;
      const req = client.request(url, {
        method: 'GET',
        agent: false, // a fresh socket, so every request goes through the checked lookup
        lookup,
        signal,
        headers: {
          'user-agent': 'OfferCheck/1.0 (job offer checker)',
          accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5',
          'accept-encoding': 'identity',
        },
      }, (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '');
        if (status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          done({ status, url: url.href, body: '', contentType, location: res.headers.location });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            fail(new TooLargeError('The page is too large to check.'));
            req.destroy();
          } else chunks.push(chunk);
        });
        res.on('error', fail);
        res.on('end', () => {
          try {
            let data: Buffer = Buffer.concat(chunks);
            const limit = { maxOutputLength: maxBytes };
            const encoding = res.headers['content-encoding'];
            if (encoding === 'gzip') data = gunzipSync(data, limit);
            else if (encoding === 'br') data = brotliDecompressSync(data, limit);
            else if (encoding === 'deflate') data = inflateSync(data, limit);
            done({ status, url: url.href, body: data.toString('utf8'), contentType });
          } catch {
            fail(new TooLargeError('The page could not be unpacked within the size limit.'));
          }
        });
      });
      req.on('error', fail);
      req.end();
    });
  }

  return async function safeFetch(address: string, options: FetchOptions = {}): Promise<FetchResult> {
    const { timeoutMs = 8000, maxBytes = 2_000_000, maxRedirects = 5 } = options;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let url = new URL(address);
    for (let hop = 0; hop <= maxRedirects; hop++) {
      checkUrl(url); // every redirect target is checked again
      const res = await once(url, signal, maxBytes);
      if (res.location === undefined) return res;
      url = new URL(res.location, url);
    }
    throw new Error('Too many redirects.');
  };
}

export type SafeFetch = ReturnType<typeof createSafeFetch>;
