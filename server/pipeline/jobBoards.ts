import type { SafeFetch } from '../net/safeFetch.ts';
import { registrableDomain } from '../../shared/domains.ts';

export type BoardProvider = 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters' | 'recruitee' | 'workable';

export interface LinkedBoard {
  provider: BoardProvider;
  slug: string;
  pageUrl: string;
}

export interface BoardJob {
  title: string;
  url: string;
}

export interface BoardFetchResult {
  board: LinkedBoard;
  requestUrl: string;
  jobs: BoardJob[];
  error?: string;
}

const SAFE_SLUG = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const GENERIC_SINGLE_WORD_TITLES = new Set([
  'senior', 'junior', 'manager', 'engineer', 'assistant', 'officer', 'associate', 'specialist',
  'analyst', 'coordinator', 'administrator', 'consultant', 'executive', 'director', 'lead', 'staff',
  'intern', 'developer', 'representative', 'technician', 'supervisor', 'agent', 'support', 'clerk',
  'accountant', 'designer', 'architect', 'operator', 'secretary', 'trainer', 'recruiter', 'writer',
  'editor', 'scientist', 'attorney', 'lawyer', 'driver', 'worker', 'trainee', 'professional',
]);
const TITLE_FILLER_WORDS = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to']);

const firstPath = (url: URL) => decodeURIComponent(url.pathname.split('/').filter(Boolean)[0] ?? '');
const pathMatch = (url: URL, pattern: RegExp) => pattern.exec(url.pathname)?.[1] ?? '';

function providerAndSlug(url: URL): Omit<LinkedBoard, 'pageUrl'> | null {
  const host = url.hostname.toLowerCase();
  let provider: BoardProvider | null = null;
  let slug = '';

  if (['boards.greenhouse.io', 'job-boards.greenhouse.io'].includes(host)) {
    provider = 'greenhouse';
    slug = url.pathname.startsWith('/embed/')
      ? url.searchParams.get('for') ?? ''
      : firstPath(url);
  } else if (host === 'boards-api.greenhouse.io') {
    provider = 'greenhouse';
    slug = pathMatch(url, /^\/v1\/boards\/([^/]+)/);
  } else if (host === 'api.lever.co') {
    provider = 'lever';
    slug = pathMatch(url, /^\/v0\/postings\/([^/]+)/);
  } else if (host === 'jobs.lever.co' || host.endsWith('.jobs.lever.co')) {
    provider = 'lever';
    slug = firstPath(url);
  } else if (host === 'jobs.ashbyhq.com') {
    provider = 'ashby';
    slug = firstPath(url);
  } else if (host === 'api.ashbyhq.com') {
    provider = 'ashby';
    slug = pathMatch(url, /^\/posting-api\/job-board\/([^/]+)/);
  } else if (host === 'careers.smartrecruiters.com') {
    provider = 'smartrecruiters';
    slug = firstPath(url);
  } else if (host === 'api.smartrecruiters.com') {
    provider = 'smartrecruiters';
    slug = pathMatch(url, /^\/v1\/companies\/([^/]+)/);
  } else if (host.endsWith('.recruitee.com') && host !== 'www.recruitee.com') {
    provider = 'recruitee';
    slug = host.slice(0, -'.recruitee.com'.length);
  } else if (host === 'apply.workable.com') {
    provider = 'workable';
    slug = firstPath(url);
  } else if (host === 'www.workable.com' || host === 'workable.com') {
    provider = 'workable';
    slug = pathMatch(url, /^\/api\/accounts\/([^/]+)/);
  }

  if (!provider || !SAFE_SLUG.test(slug)) return null;
  return { provider, slug: slug.toLowerCase() };
}

/** Finds board references in links, embeds, and script text on employer-owned pages. */
export function discoverLinkedBoards(html: string, pageUrl: string): LinkedBoard[] {
  const normalized = html.replace(/\\\//g, '/').replace(/&amp;/gi, '&');
  const candidates = new Set<string>();
  for (const match of normalized.matchAll(/(?:href|src)\s*=\s*["']([^"']+)["']/gi)) {
    candidates.add(match[1]!);
  }
  for (const match of normalized.matchAll(/(?:https?:)?\/\/[^\s"'<>\\]+/gi)) {
    candidates.add(match[0]);
  }

  const boards = new Map<string, LinkedBoard>();
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate, pageUrl);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      const board = providerAndSlug(url);
      if (!board) continue;
      const key = `${board.provider}:${board.slug}`;
      if (!boards.has(key)) {
        const page = boardPageUrl(board.provider, board.slug);
        boards.set(key, { ...board, pageUrl: page });
      }
    } catch {
      // Ignore malformed references embedded in fetched markup.
    }
  }
  return [...boards.values()].slice(0, 8);
}

export function boardPageUrl(provider: BoardProvider, slug: string): string {
  switch (provider) {
    case 'greenhouse': return `https://boards.greenhouse.io/${slug}`;
    case 'lever': return `https://jobs.lever.co/${slug}`;
    case 'ashby': return `https://jobs.ashbyhq.com/${slug}`;
    case 'smartrecruiters': return `https://careers.smartrecruiters.com/${slug}`;
    case 'recruitee': return `https://${slug}.recruitee.com`;
    case 'workable': return `https://apply.workable.com/${slug}`;
  }
}

export function boardApiUrl(board: LinkedBoard, title: string): string {
  const slug = encodeURIComponent(board.slug);
  switch (board.provider) {
    case 'greenhouse': return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=false`;
    case 'lever': return `https://api.lever.co/v0/postings/${slug}?mode=json`;
    case 'ashby': return `https://api.ashbyhq.com/posting-api/job-board/${slug}`;
    case 'smartrecruiters':
      return `https://api.smartrecruiters.com/v1/companies/${slug}/postings?q=${encodeURIComponent(title)}`;
    case 'recruitee': return `https://${slug}.recruitee.com/api/offers/`;
    case 'workable': return `https://www.workable.com/api/accounts/${slug}?details=true`;
  }
}

export function titleKey(value: string): string {
  return value
    .trim()
    .replace(/\s*[\[(][^\])]{1,100}[\])]\s*$/u, '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function meaningfulTitleWords(value: string): string[] {
  return titleKey(value).split(' ').filter((word) => word && !TITLE_FILLER_WORDS.has(word));
}

export function isGenericSingleWordTitle(value: string): boolean {
  const words = titleKey(value).split(' ').filter(Boolean);
  return words.length === 1 && GENERIC_SINGLE_WORD_TITLES.has(words[0]!);
}

export const jobTitlesMatch = (left: string, right: string): boolean =>
  Boolean(titleKey(left) && !isGenericSingleWordTitle(left) && !isGenericSingleWordTitle(right)
    && titleKey(left) === titleKey(right));

export function sitemapPathHasTitle(url: string, title: string): boolean {
  if (isGenericSingleWordTitle(title)) return false;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  const pathWords = new Set(titleKey(path).split(' ').filter(Boolean));
  const titleWords = meaningfulTitleWords(title);
  if (titleWords.length === 0) return false;
  return titleWords.length > 0 && titleWords.every((word) => pathWords.has(word));
}

function stringsFrom(value: unknown, keys: string[]): string[] {
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  return keys.flatMap((key) => typeof record[key] === 'string' ? [record[key] as string] : []);
}

function arrayAt(value: unknown, key: string): unknown[] {
  if (!value || typeof value !== 'object') return [];
  const result = (value as Record<string, unknown>)[key];
  return Array.isArray(result) ? result : [];
}

export function parseBoardJobs(provider: BoardProvider, body: string): BoardJob[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }

  const entries = Array.isArray(data) ? data : arrayAt(data, {
    greenhouse: 'jobs',
    lever: 'jobs',
    ashby: 'jobs',
    smartrecruiters: 'content',
    recruitee: 'offers',
    workable: 'jobs',
  }[provider]);
  const titleKeys: Record<BoardProvider, string[]> = {
    greenhouse: ['title'],
    lever: ['text', 'title'],
    ashby: ['title'],
    smartrecruiters: ['name', 'title'],
    recruitee: ['title'],
    workable: ['title', 'full_title'],
  };
  const urlKeys: Record<BoardProvider, string[]> = {
    greenhouse: ['absolute_url', 'url'],
    lever: ['hostedUrl', 'applyUrl', 'url'],
    ashby: ['jobUrl', 'applyUrl', 'url'],
    smartrecruiters: ['ref', 'url', 'applyUrl'],
    recruitee: ['careers_url', 'url', 'apply_url'],
    workable: ['url', 'shortlink', 'application_url'],
  };
  return entries.flatMap((entry) => {
    const title = stringsFrom(entry, titleKeys[provider])[0];
    const url = stringsFrom(entry, urlKeys[provider])[0];
    return title && url && /^https?:\/\//i.test(url) ? [{ title, url }] : [];
  });
}

function boardJobEntries(provider: BoardProvider, data: unknown): unknown[] | null {
  if (provider === 'lever') return Array.isArray(data) ? data : null;
  const key = {
    greenhouse: 'jobs',
    lever: 'jobs',
    ashby: 'jobs',
    smartrecruiters: 'content',
    recruitee: 'offers',
    workable: 'jobs',
  }[provider];
  const entries = arrayAt(data, key);
  return data !== null && typeof data === 'object' && Array.isArray((data as Record<string, unknown>)[key])
    ? entries
    : null;
}

export async function fetchBoardJobs(fetch: SafeFetch, board: LinkedBoard, title: string, signal: AbortSignal): Promise<BoardFetchResult> {
  const requestUrl = boardApiUrl(board, title);
  try {
    const response = await fetch(requestUrl, { signal, timeoutMs: 6_000, maxBytes: 8_000_000 });
    if (response.status !== 200) {
      return { board, requestUrl, jobs: [], error: `HTTP ${response.status}` };
    }
    let data: unknown;
    try {
      data = JSON.parse(response.body);
    } catch {
      return { board, requestUrl, jobs: [], error: 'response was not valid JSON' };
    }
    const entries = boardJobEntries(board.provider, data);
    if (!entries) return { board, requestUrl, jobs: [], error: 'response did not contain a readable job list' };
    const jobs = parseBoardJobs(board.provider, response.body);
    if (entries.length > 0 && jobs.length === 0) {
      return { board, requestUrl, jobs, error: 'response did not contain readable job titles and links' };
    }
    return { board, requestUrl, jobs };
  } catch (error) {
    if (signal.aborted) throw error;
    return {
      board,
      requestUrl,
      jobs: [],
      error: error instanceof Error ? error.message : 'request failed',
    };
  }
}

/** Builds a Greenhouse candidate from the employer's domain; the board is not confirmed as theirs. */
export function guessedGreenhouseBoard(website: string): LinkedBoard | null {
  const domain = registrableDomain(website);
  const slug = domain?.split('.')[0]?.toLowerCase();
  if (!slug || !SAFE_SLUG.test(slug)) return null;
  return { provider: 'greenhouse', slug, pageUrl: boardPageUrl('greenhouse', slug) };
}

/** True only when the exact board account was linked from the employer's own site. */
export function isLinkedBoardPostingUrl(url: string, boards: LinkedBoard[]): boolean {
  try {
    const parsed = providerAndSlug(new URL(url));
    return Boolean(parsed && boards.some((board) => board.provider === parsed.provider && board.slug === parsed.slug));
  } catch {
    return false;
  }
}

/** Returns a supported, unlinked board only when its slug matches the employer's domain name. */
export function domainNameBoardForPostingUrl(
  url: string,
  website: string,
  linkedBoards: LinkedBoard[],
): LinkedBoard | null {
  try {
    const parsed = providerAndSlug(new URL(url));
    const domainName = registrableDomain(website)?.split('.')[0]?.toLowerCase();
    if (!parsed || !domainName || parsed.slug !== domainName) return null;
    if (linkedBoards.some((board) => board.provider === parsed.provider && board.slug === parsed.slug)) return null;
    return { ...parsed, pageUrl: boardPageUrl(parsed.provider, parsed.slug) };
  } catch {
    return null;
  }
}
