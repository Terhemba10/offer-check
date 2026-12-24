import { registrableDomain } from '../../shared/domains.ts';
import type { Evidence } from '../../shared/types.ts';
import { BlockedAddressError, TooLargeError, type FetchResult, type SafeFetch } from '../net/safeFetch.ts';
import { result, type Check } from './types.ts';

const HIRING_HOSTS = new Set(['greenhouse.io', 'lever.co', 'workable.com', 'ashbyhq.com', 'smartrecruiters.com',
  'myworkdayjobs.com', 'bamboohr.com', 'recruitee.com', 'teamtailor.com', 'breezy.hr', 'jobvite.com', 'icims.com']);
const CAREERS = /career|jobs?\b|join[\s-]?(?:us|our)|vacanc|work[\s-](?:with|for)[\s-]us|hiring|opportunit|openings/i;

const ENTITIES: Record<string, string> = { amp: '&', nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Rough visible text of a page. The result is only compared and shown as plain text. */
export function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

const normalise = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export const mentionsTitle = (text: string, title: string) => normalise(text).includes(normalise(title));

export const needsJavaScript = (html: string) =>
  visibleText(html).length < 300 ||
  /<noscript\b[^>]*>[\s\S]{0,300}?(?:enable|requires?)\s+javascript/i.test(html) ||
  /(?:boards\.greenhouse\.io\/embed|jobs\.lever\.co|apply\.workable\.com|jobs\.ashbyhq\.com|myworkdayjobs\.com)/i.test(html);

export function careersLinks(html: string, pageUrl: string): string[] {
  const home = registrableDomain(pageUrl);
  const found: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"'<>]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    const [, href, label] = m;
    let url: URL;
    try {
      url = new URL(href!.replace(/&amp;/g, '&'), pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    const domain = registrableDomain(url.href);
    const hiringHost = domain !== null && HIRING_HOSTS.has(domain);
    if (domain !== home && !hiringHost) continue;
    if (hiringHost || CAREERS.test(url.hostname + url.pathname) || CAREERS.test(visibleText(label!))) {
      url.hash = '';
      if (url.href !== pageUrl && !found.includes(url.href)) found.push(url.href);
    }
  }
  return found.slice(0, 3);
}

export function createCareersPage(fetch: SafeFetch): Check {
  return async ({ info, signal }) => {
    if (!info.website) return result('unverified', "Couldn't verify: no company website was given or found.");

    const load = (url: string) => fetch(url, { signal });
    let home: FetchResult;
    try {
      home = await load(info.website);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (err instanceof BlockedAddressError) {
        return result('unverified', "Refused to open this address because it is private, internal or not a standard web address.",
          [{ label: (err as Error).message }]);
      }
      if (err instanceof TooLargeError) return result('unverified', `Couldn't verify: ${err.message}`);
      if (code === 'ENOTFOUND') {
        return result('warning', 'The website does not exist (its name has no address).',
          [{ label: 'Website', quote: info.website }]);
      }
      throw err; // timeouts and connection errors are retried
    }
    if (home.status >= 500 || home.status === 429) throw new Error(`The website answered ${home.status}.`);
    if (home.status === 404 || home.status === 410) {
      return result('warning', `The website address answered "not found" (${home.status}).`,
        [{ label: 'Website', quote: info.website }]);
    }
    if (home.status >= 400) {
      return result('unverified', `Couldn't verify: the website blocked the check (${home.status}).`);
    }

    const title = info.jobTitle;
    const evidence: Evidence[] = [{ label: 'The website loads', quote: home.url }];
    if (!title) return result('unverified', "The website loads, but no job title was found in the message.", evidence);

    let links = careersLinks(home.body, home.url);
    if (!links.length) links = ['/careers', '/jobs'].map((p) => new URL(p, home.url).href);

    const pages: FetchResult[] = [];
    for (const link of links) {
      try {
        const page = await load(link);
        if (page.status === 200) pages.push(page);
      } catch (err) {
        if (signal.aborted) throw err;
        // One broken link does not decide the check.
      }
    }
    if (!pages.length) return result('unverified', "Couldn't verify: no careers page could be opened.", evidence);

    for (const page of pages) evidence.push({ label: 'Careers page checked', quote: page.url });
    const match = [home, ...pages].find((p) => mentionsTitle(visibleText(p.body), title));
    if (match) {
      evidence.push({ label: 'Job title found on', quote: match.url });
      return result('pass', `The website mentions "${title}". This does not prove the message came from them.`, evidence);
    }
    if (pages.some((p) => needsJavaScript(p.body))) {
      return result('unverified', "Couldn't verify: the careers page needs JavaScript to show its jobs.", evidence);
    }
    return result('unverified',
      `Couldn't verify: "${title}" was not found on the careers pages checked. Listings may load with JavaScript or be on other pages, so confirm with the employer.`,
      evidence);
  };
}
