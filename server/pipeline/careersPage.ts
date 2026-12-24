import { registrableDomain } from '../../shared/domains.ts';
import type { Evidence } from '../../shared/types.ts';
import { BlockedAddressError, TooLargeError, type FetchResult, type SafeFetch } from '../net/safeFetch.ts';
import { isLookalike } from './senderDomain.ts';
import { result, type Check } from './types.ts';
import {
  discoverLinkedBoards, fetchBoardJobs, isLinkedBoardPostingUrl, jobTitlesMatch, sitemapPathHasTitle, titleKey,
  type LinkedBoard,
} from './jobBoards.ts';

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

const normalise = (s: string) => ` ${s.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export const mentionsTitle = (text: string, title: string) => {
  const needle = titleKey(title);
  return Boolean(needle && normalise(text).includes(` ${needle} `));
};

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
    const boardLink = discoverLinkedBoards(`<a href="${url.href}">Job board</a>`, pageUrl).length > 0;
    if (domain !== home && !boardLink) continue;
    if (boardLink || CAREERS.test(url.hostname + url.pathname) || CAREERS.test(visibleText(label!))) {
      url.hash = '';
      if (url.href !== pageUrl && !found.includes(url.href)) found.push(url.href);
    }
  }
  return found.slice(0, 10);
}

const actionFor = (website: string | null, careerLinks: string[], extra = '') => {
  const link = careerLinks[0];
  const base = link
    ? `Open the employer's official careers link in the evidence (${link}) and search for the exact role.`
    : website
      ? "Open the employer's official website and use its Careers or Jobs page to search for the exact role."
      : "Find the employer's official website independently (not from the message), then open its Careers or Jobs page.";
  return `${base} ${extra || "Ask HR using contact details on that site to confirm the role and sender; request a reply from a company-domain email."}`;
};

function standardCareerUrls(homeUrl: string): string[] {
  const home = new URL(homeUrl);
  const result = [new URL('/careers', home).href, new URL('/jobs', home).href];
  const domain = registrableDomain(home.hostname);
  if (domain) {
    result.push(`https://careers.${domain}/`, `https://jobs.${domain}/`);
  }
  return [...new Set(result)];
}

async function fetchCareerPages(fetch: SafeFetch, urls: string[], signal: AbortSignal): Promise<FetchResult[]> {
  const results = await Promise.all(urls.map(async (url) => {
    try {
      const page = await fetch(url, { signal, timeoutMs: 5_000, maxBytes: 3_000_000 });
      return page.status === 200 ? page : null;
    } catch (error) {
      if (signal.aborted) throw error;
      return null;
    }
  }));
  return results.filter((page): page is FetchResult => page !== null);
}

async function sitemapJobUrls(fetch: SafeFetch, homeUrl: string, title: string, signal: AbortSignal): Promise<string[]> {
  const sitemapUrl = new URL('/sitemap.xml', homeUrl).href;
  const homeDomain = registrableDomain(homeUrl);
  const matchingUrls = (xml: string) => [...xml.matchAll(/<loc\b[^>]*>\s*([\s\S]*?)\s*<\/loc>/gi)]
    .map((match) => match[1]!.replace(/&amp;/gi, '&').trim())
    .filter((url) => {
      try {
        return registrableDomain(url) === homeDomain && sitemapPathHasTitle(url, title);
      } catch {
        return false;
      }
    });
  try {
    const response = await fetch(sitemapUrl, { signal, timeoutMs: 4_000, maxBytes: 4_000_000 });
    if (response.status !== 200) return [];
    const direct = matchingUrls(response.body);
    if (direct.length) return direct.slice(0, 5);
    const nestedSitemaps = [...response.body.matchAll(/<loc\b[^>]*>\s*([\s\S]*?)\s*<\/loc>/gi)]
      .map((match) => match[1]!.replace(/&amp;/gi, '&').trim())
      .filter((url) => {
        try {
          return registrableDomain(url) === homeDomain && /\.xml(?:\.gz)?(?:\?|$)/i.test(url);
        } catch {
          return false;
        }
      })
      .slice(0, 3);
    const nestedResults = await Promise.all(nestedSitemaps.map(async (url) => {
      try {
        const nested = await fetch(url, { signal, timeoutMs: 4_000, maxBytes: 4_000_000 });
        return nested.status === 200 ? matchingUrls(nested.body) : [];
      } catch (error) {
        if (signal.aborted) throw error;
        return [];
      }
    }));
    return nestedResults.flat().slice(0, 5);
  } catch (error) {
    if (signal.aborted) throw error;
    return [];
  }
}

const providerLabel: Record<LinkedBoard['provider'], string> = {
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  smartrecruiters: 'SmartRecruiters',
  recruitee: 'Recruitee',
  workable: 'Workable',
};

export function createCareersPage(fetch: SafeFetch): Check {
  return async ({ info, signal, jobPostingUrl }) => {
    if (!info.website) return result('unverified', "Couldn't verify: no company website was given or found.", [], {
      whatToDoNow: actionFor(null, []),
    });

    let home: FetchResult;
    try {
      home = await fetch(info.website, { signal, timeoutMs: 6_000, maxBytes: 4_000_000 });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (err instanceof BlockedAddressError) {
        return result('unverified', "Refused to open this address because it is private, internal or not a standard web address.",
          [{ label: (err as Error).message }], { whatToDoNow: actionFor(null, []) });
      }
      if (err instanceof TooLargeError) return result('unverified', `Couldn't verify: ${err.message}`, [], {
        whatToDoNow: actionFor(info.website, []),
      });
      if (code === 'ENOTFOUND') {
        return result('warning', 'The website does not exist (its name has no address).',
          [{ label: 'Website', quote: info.website }]);
      }
      throw err; // timeouts and connection errors are retried
    }
    if (home.status >= 500 || home.status === 429) throw new Error(`The website answered ${home.status}.`);
    if ((home.status === 404 || home.status === 410) && !jobPostingUrl) {
      return result('warning', `The website address answered "not found" (${home.status}).`,
        [{ label: 'Website', quote: info.website }]);
    }
    if (home.status >= 400 && !(jobPostingUrl && (home.status === 404 || home.status === 410))) {
      return result('unverified', `Couldn't verify: the website blocked the check (${home.status}).`, [], {
        whatToDoNow: actionFor(info.website, []),
      });
    }

    const title = info.jobTitle;
    const evidence: Evidence[] = home.status >= 400 ? [] : [{ label: 'The website loads', quote: home.url }];
    if (!title) return result('unverified', "The website loads, but no job title was found in the message.", evidence, {
      whatToDoNow: actionFor(info.website, [], "Ask the recruiter for the exact job title, then rerun the check."),
    });

    const homeDomain = registrableDomain(info.website);
    const linked = careersLinks(home.body, home.url);
    const internalLinks = linked.filter((url) => registrableDomain(url) === homeDomain);
    const initialUrls = [...new Set([...internalLinks, ...standardCareerUrls(home.url)])]
      .filter((url) => registrableDomain(url) === homeDomain)
      .slice(0, 8);
    let pages = await fetchCareerPages(fetch, initialUrls, signal);
    const visited = new Set([home.url, ...initialUrls]);
    const additional = [...new Set(pages.flatMap((page) => careersLinks(page.body, page.url)))]
      .filter((url) => registrableDomain(url) === homeDomain && !visited.has(url))
      .slice(0, 4);
    pages = [...pages, ...await fetchCareerPages(fetch, additional, signal)];

    for (const page of pages) evidence.push({ label: 'Careers page checked', quote: page.url });
    const trustedPages = [home, ...pages].filter((page) => registrableDomain(page.url) === homeDomain);
    const boards = [...new Map(trustedPages.flatMap((page) =>
      discoverLinkedBoards(page.body, page.url)
        .map((board) => [`${board.provider}:${board.slug}`, board] as const))).values()];
    const careerEvidenceLinks = [...internalLinks, ...boards.map((board) => board.pageUrl)];
    let directPostingLookup: Promise<FetchResult | null> | null = null;
    if (jobPostingUrl) {
      const postingDomain = registrableDomain(jobPostingUrl);
      const onEmployerSite = Boolean(postingDomain && postingDomain === homeDomain);
      const onLinkedBoard = isLinkedBoardPostingUrl(jobPostingUrl, boards);
      if (!onEmployerSite && !onLinkedBoard) {
        const lookalike = Boolean(postingDomain && homeDomain && isLookalike(postingDomain, homeDomain));
        const postingEvidence = [...evidence, { label: 'Job posting link', quote: jobPostingUrl }];
        return result(lookalike ? 'warning' : 'unverified',
          `The job posting link is not on the employer's site${lookalike ? ' and its domain looks like the employer domain.' : '.'}`,
          postingEvidence, lookalike ? {} : { whatToDoNow: actionFor(info.website, careerEvidenceLinks) });
      }
      directPostingLookup = fetch(jobPostingUrl, { signal, timeoutMs: 6_000, maxBytes: 4_000_000 })
        .then((response) => response.status === 200 ? response : null)
        .catch((error) => {
          if (signal.aborted) throw error;
          return null;
        });
    }

    const [linkedJobs, sitemapUrls, directPosting] = await Promise.all([
      Promise.all(boards.map((board) => fetchBoardJobs(fetch, board, title, signal))),
      sitemapJobUrls(fetch, info.website, title, signal),
      directPostingLookup ?? Promise.resolve(null),
    ]);
    if (jobPostingUrl) {
      evidence.push({
        label: directPosting ? 'Job posting link checked' : 'Job posting link could not be opened',
        quote: jobPostingUrl,
      });
    }
    const directMatch = directPosting && mentionsTitle(visibleText(directPosting.body), title)
      ? directPosting.url
      : null;
    if (directMatch) {
      evidence.push({ label: 'Job title found on posting', quote: directMatch });
      return result('pass', `The posting mentions "${title}". This does not prove the message came from the employer.`, evidence);
    }

    const boardMatch = linkedJobs.flatMap(({ board, jobs }) =>
      jobs.filter((job) => jobTitlesMatch(job.title, title))
        .map((job) => ({ provider: board.provider, ...job })))[0];
    if (boardMatch) {
      evidence.push({ label: `${providerLabel[boardMatch.provider]} posting matching the title`, quote: boardMatch.url });
      return result('pass', `A linked job board has an open posting for "${title}". This does not prove the message came from the employer.`, evidence);
    }

    const sitemapMatch = sitemapUrls.find((url) => sitemapPathHasTitle(url, title));
    if (sitemapMatch) {
      evidence.push({ label: 'Job URL found in the employer sitemap', quote: sitemapMatch });
      return result('pass', `The employer sitemap lists a job URL matching "${title}". This does not prove the message came from the employer.`, evidence);
    }

    const match = [home, ...pages].find((page) => mentionsTitle(visibleText(page.body), title));
    if (match) {
      evidence.push({ label: 'Job title found on', quote: match.url });
      return result('pass', `The website mentions "${title}". This does not prove the message came from them.`, evidence);
    }

    const possibleBoards = linkedJobs.map(({ board }) => board.pageUrl);
    for (const url of possibleBoards) evidence.push({ label: 'Linked job board checked', quote: url });
    const action = actionFor(info.website, careerEvidenceLinks);
    const jsRequired = pages.some((page) => needsJavaScript(page.body));
    const summary = jsRequired
      ? `Couldn't verify: some careers listings need JavaScript or load dynamically; the title "${title}" was not confirmed.`
      : `Couldn't verify: "${title}" was not found on the employer pages, linked board APIs, or sitemap checked. Listings may load with JavaScript or be on other pages, so confirm with the employer.`;
    return result('unverified', summary, evidence, { whatToDoNow: action });
  };
}
