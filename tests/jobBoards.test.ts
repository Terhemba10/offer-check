import { describe, expect, it } from 'vitest';
import type { SafeFetch } from '../server/net/safeFetch.ts';
import {
  discoverLinkedBoards, jobTitlesMatch, sitemapPathHasTitle,
} from '../server/pipeline/jobBoards.ts';
import { createCareersPage } from '../server/pipeline/careersPage.ts';
import { extract } from '../shared/extract.ts';

const signal = new AbortController().signal;
const title = 'Cloud Support Engineer';

interface Response {
  status: number;
  body: string;
}

const boardCases: {
  provider: string;
  link: string;
  api: string;
  response: string;
  posting: string;
}[] = [
  {
    provider: 'Greenhouse',
    link: 'https://boards.greenhouse.io/acme',
    api: 'https://boards-api.greenhouse.io/v1/boards/acme/jobs',
    response: JSON.stringify({ jobs: [{ title: 'Cloud Support Engineer (London)', absolute_url: 'https://boards.greenhouse.io/acme/jobs/1' }] }),
    posting: 'https://boards.greenhouse.io/acme/jobs/1',
  },
  {
    provider: 'Lever',
    link: 'https://jobs.lever.co/acme',
    api: 'https://api.lever.co/v0/postings/acme?mode=json',
    response: JSON.stringify([{ text: 'Cloud Support Engineer [London]', hostedUrl: 'https://jobs.lever.co/acme/1' }]),
    posting: 'https://jobs.lever.co/acme/1',
  },
  {
    provider: 'Ashby',
    link: 'https://jobs.ashbyhq.com/acme',
    api: 'https://api.ashbyhq.com/posting-api/job-board/acme',
    response: JSON.stringify({ jobs: [{ title: 'Cloud Support Engineer (London)', jobUrl: 'https://jobs.ashbyhq.com/acme/1' }] }),
    posting: 'https://jobs.ashbyhq.com/acme/1',
  },
  {
    provider: 'SmartRecruiters',
    link: 'https://careers.smartrecruiters.com/acme',
    api: 'https://api.smartrecruiters.com/v1/companies/acme/postings?q=Cloud%20Support%20Engineer',
    response: JSON.stringify({ content: [{ name: 'Cloud Support Engineer (London)', ref: 'https://careers.smartrecruiters.com/acme/1' }] }),
    posting: 'https://careers.smartrecruiters.com/acme/1',
  },
  {
    provider: 'Recruitee',
    link: 'https://acme.recruitee.com',
    api: 'https://acme.recruitee.com/api/offers/',
    response: JSON.stringify({ offers: [{ title: 'Cloud Support Engineer (London)', careers_url: 'https://acme.recruitee.com/o/1' }] }),
    posting: 'https://acme.recruitee.com/o/1',
  },
  {
    provider: 'Workable',
    link: 'https://apply.workable.com/acme',
    api: 'https://www.workable.com/api/accounts/acme?details=true',
    response: JSON.stringify({ jobs: [{ title: 'Cloud Support Engineer (London)', url: 'https://apply.workable.com/acme/j/1' }] }),
    posting: 'https://apply.workable.com/acme/j/1',
  },
];

function mockFetch(pages: Record<string, Response>, calls: { url: string; options?: Parameters<SafeFetch>[1] }[] = []) {
  const fetch: SafeFetch = async (url, options) => {
    calls.push({ url, options });
    const page = pages[url] ?? { status: 404, body: '' };
    return { ...page, url, contentType: page.body.startsWith('{') || page.body.startsWith('[') ? 'application/json' : 'text/html' };
  };
  return fetch;
}

const home = (body: string): Response => ({ status: 200, body });

describe('public job boards', () => {
  it.each(boardCases)('checks a linked $provider API and passes with its posting link', async ({ link, api, response, posting }) => {
    const calls: { url: string; options?: Parameters<SafeFetch>[1] }[] = [];
    const fetch = mockFetch({
      'https://acme.com/': home(`<a href="${link}">Open jobs</a>`),
      [api]: { status: 200, body: response },
    }, calls);
    const info = extract('Job title: Cloud Support Engineer.', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal });
    expect(result.output.outcome).toBe('pass');
    expect(result.evidence).toContainEqual(expect.objectContaining({ quote: posting }));
    expect(calls.find((call) => call.url === api)?.options?.maxBytes).toBe(8_000_000);
  });

  it('discovers Greenhouse from an embedded script URL', () => {
    const boards = discoverLinkedBoards(
      '<script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>',
      'https://acme.com/',
    );
    expect(boards).toMatchObject([{ provider: 'greenhouse', slug: 'acme' }]);
  });

  it('matches case and punctuation while ignoring a bracketed location suffix', () => {
    expect(jobTitlesMatch('Cloud Support Engineer (London, UK)', 'cloud-support engineer')).toBe(true);
  });

  it('finds title words in a job URL listed by the employer sitemap', async () => {
    const sitemapUrl = 'https://acme.com/sitemap.xml';
    const posting = 'https://acme.com/jobs/cloud-support-engineer-london';
    const fetch = mockFetch({
      'https://acme.com/': home('<h1>Welcome</h1>'),
      [sitemapUrl]: { status: 200, body: `<urlset><url><loc>${posting}</loc></url></urlset>` },
    });
    const info = extract('Job title: Cloud Support Engineer.', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal });
    expect(result.output.outcome).toBe('pass');
    expect(result.evidence).toContainEqual(expect.objectContaining({ quote: posting }));
    expect(sitemapPathHasTitle(posting, title)).toBe(true);
  });

  it('follows careers subdomains linked from the employer homepage', async () => {
    const careers = 'https://careers.acme.com/openings';
    const fetch = mockFetch({
      'https://acme.com/': home(`<a href="${careers}">Careers</a>`),
      [careers]: home('<h1>Cloud Support Engineer (London)</h1>'),
    });
    const info = extract('Job title: Cloud Support Engineer.', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal });
    expect(result.output.outcome).toBe('pass');
    expect(result.evidence).toContainEqual(expect.objectContaining({ quote: careers }));
  });

  it('checks a supplied posting URL on the employer domain', async () => {
    const posting = 'https://acme.com/jobs/cloud-support-engineer';
    const fetch = mockFetch({
      'https://acme.com/': home('<h1>Acme</h1>'),
      [posting]: home('<h1>Cloud Support Engineer</h1>'),
    });
    const info = extract('Job title: Cloud Support Engineer.', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal, jobPostingUrl: posting });
    expect(result.output.outcome).toBe('pass');
    expect(result.evidence).toContainEqual(expect.objectContaining({ label: 'Job title found on posting', quote: posting }));
  });

  it('checks a supplied posting URL on a board linked by the employer', async () => {
    const board = 'https://boards.greenhouse.io/acme';
    const posting = 'https://boards.greenhouse.io/acme/jobs/123';
    const fetch = mockFetch({
      'https://acme.com/': home(`<a href="${board}">Open roles</a>`),
      [posting]: home('<h1>Cloud Support Engineer (London)</h1>'),
    });
    const info = extract('Job title: Cloud Support Engineer.', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal, jobPostingUrl: posting });
    expect(result.output.outcome).toBe('pass');
  });

  it.each([
    ['https://other.org/jobs/1', 'unverified'],
    ['https://acme-careers.com/jobs/1', 'warning'],
  ] as const)('does not fetch an unrelated posting link %s', async (posting, outcome) => {
    const calls: { url: string; options?: Parameters<SafeFetch>[1] }[] = [];
    const fetch = mockFetch({ 'https://acme.com/': home('<h1>Acme</h1>') }, calls);
    const info = extract('Job title: Cloud Support Engineer.', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal, jobPostingUrl: posting });
    expect(result.output.outcome).toBe(outcome);
    expect(result.output.summary).toMatch(/link is not on the employer's site/i);
    expect(calls.some((call) => call.url === posting)).toBe(false);
    if (outcome === 'unverified') expect(result.output.whatToDoNow).toBeTruthy();
  });
});
