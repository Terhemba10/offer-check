import { describe, expect, it } from 'vitest';
import type { SafeFetch } from '../server/net/safeFetch.ts';
import {
  boardApiUrl, discoverLinkedBoards, fetchBoardJobs, jobTitlesMatch, sitemapPathHasTitle,
} from '../server/pipeline/jobBoards.ts';
import { createCareersPage, mentionsTitle } from '../server/pipeline/careersPage.ts';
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
    api: 'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=false',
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

  it('does not pass a generic one-word role from page text or a board list', () => {
    expect(mentionsTitle('Welcome, Senior', 'Senior')).toBe(false);
    expect(jobTitlesMatch('Senior', 'Senior')).toBe(false);
    expect(sitemapPathHasTitle('https://acme.com/jobs/senior', 'Senior')).toBe(false);
  });

  it('keeps a generic one-word title unverified even when it appears on the homepage', async () => {
    const fetch = mockFetch({
      'https://acme.com/': home('<h1>Senior</h1>'),
    });
    const info = extract('Job title: Senior.', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal });
    expect(result.output.outcome).toBe('unverified');
    expect(result.output.summary).toMatch(/too generic/i);
  });

  it('requires at least two title words and respects phrase boundaries on page text', () => {
    expect(mentionsTitle('Senior Product Engineer openings', 'Senior Product Engineer')).toBe(true);
    expect(mentionsTitle('Senior Engineering Manager', 'Senior Engineer')).toBe(false);
    expect(mentionsTitle('Senior', 'Senior Engineer')).toBe(false);
  });

  it('requests the Greenhouse API without job content and accepts a response over 500 KB', async () => {
    const board = { provider: 'greenhouse' as const, slug: 'cloudflare', pageUrl: 'https://boards.greenhouse.io/cloudflare' };
    const requestUrl = boardApiUrl(board, 'Account Executive, Commercial');
    expect(requestUrl).toBe('https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs?content=false');
    const body = JSON.stringify({
      jobs: [{
        title: 'Account Executive, Commercial',
        absolute_url: 'https://boards.greenhouse.io/cloudflare/jobs/123',
        content: 'x'.repeat(600_000),
      }],
    });
    const calls: { url: string; options?: Parameters<SafeFetch>[1] }[] = [];
    const result = await fetchBoardJobs(mockFetch({ [requestUrl]: home(body) }, calls), board, 'Account Executive, Commercial', signal);
    expect(result.jobs[0]?.title).toBe('Account Executive, Commercial');
    expect(result.error).toBeUndefined();
    expect(calls[0]?.options?.maxBytes).toBe(8_000_000);
  });

  it('reports a linked board API failure rather than saying the title was not found', async () => {
    const api = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=false';
    const fetch = mockFetch({
      'https://acme.com/': home('<a href="https://boards.greenhouse.io/acme">Careers</a>'),
      [api]: { status: 503, body: 'temporarily unavailable' },
      'https://acme.com/careers': { status: 404, body: '' },
      'https://acme.com/jobs': { status: 404, body: '' },
      'https://careers.acme.com/': { status: 404, body: '' },
      'https://jobs.acme.com/': { status: 404, body: '' },
      'https://acme.com/sitemap.xml': { status: 404, body: '' },
    });
    const info = extract('Job title: Account Executive, Commercial', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal });
    expect(result.output.outcome).toBe('unverified');
    expect(result.output.summary).toContain('HTTP 503');
    expect(result.output.summary).not.toMatch(/was not found on the employer pages/i);
  });

  it('checks a domain-name Greenhouse slug as unconfirmed and never passes it', async () => {
    const linkedApi = 'https://boards-api.greenhouse.io/v1/boards/gitlabcrm/jobs?content=false';
    const guessedApi = 'https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=false';
    const fetch = mockFetch({
      'https://about.gitlab.com/': home('<a href="https://boards.greenhouse.io/gitlabcrm">Careers</a>'),
      'https://about.gitlab.com/careers': { status: 404, body: '' },
      'https://about.gitlab.com/jobs': { status: 404, body: '' },
      'https://careers.gitlab.com/': { status: 404, body: '' },
      'https://jobs.gitlab.com/': { status: 404, body: '' },
      'https://about.gitlab.com/sitemap.xml': { status: 404, body: '' },
      [linkedApi]: { status: 200, body: JSON.stringify({ jobs: [] }) },
      [guessedApi]: {
        status: 200,
        body: JSON.stringify({ jobs: [{ title: 'Account Executive, Commercial', absolute_url: 'https://boards.greenhouse.io/gitlab/jobs/123' }] }),
      },
    });
    const info = extract('Job title: Account Executive, Commercial', { website: 'https://about.gitlab.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal });
    expect(result.output.outcome).toBe('unverified');
    expect(result.output.summary).toMatch(/ownership.*unconfirmed/i);
    expect(result.evidence).toContainEqual(expect.objectContaining({
      label: 'Possible Greenhouse listing; board ownership is unconfirmed',
      quote: 'https://boards.greenhouse.io/gitlab/jobs/123',
    }));
  });

  it('checks the supplied unlinked domain-name board only through its known API', async () => {
    const api = 'https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=false';
    const posting = 'https://job-boards.greenhouse.io/gitlab/jobs/8771512002';
    const calls: { url: string; options?: Parameters<SafeFetch>[1] }[] = [];
    const fetch = mockFetch({
      'https://about.gitlab.com/': home('<h1>GitLab</h1>'),
      [api]: {
        status: 200,
        body: JSON.stringify({
          jobs: [{
            title: 'Account Executive, Commercial',
            absolute_url: posting,
          }],
        }),
      },
    }, calls);
    const info = extract('Job title: Account Executive, Commercial', { website: 'https://about.gitlab.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal, jobPostingUrl: posting });

    expect(calls).toContainEqual(expect.objectContaining({ url: api }));
    expect(calls.some((call) => call.url === posting)).toBe(false);
    expect(result.output.outcome).toBe('unverified');
    expect(result.output.summary).toMatch(/appears on the "gitlab" board at Greenhouse/i);
    expect(result.output.summary).toMatch(/website does not link.*ownership is unconfirmed/i);
    expect(result.output.whatToDoNow).toMatch(/ask HR/i);
    expect(result.evidence).toContainEqual(expect.objectContaining({
      label: 'Possible listing on an unlinked domain-name board; ownership is unconfirmed',
      quote: posting,
    }));
  });

  it('says when the role is absent from the unlinked domain-name board', async () => {
    const api = 'https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=false';
    const posting = 'https://job-boards.greenhouse.io/gitlab/jobs/8771512002';
    const fetch = mockFetch({
      'https://about.gitlab.com/': home('<h1>GitLab</h1>'),
      [api]: {
        status: 200,
        body: JSON.stringify({
          jobs: [{ title: 'Other Role', absolute_url: 'https://job-boards.greenhouse.io/gitlab/jobs/other' }],
        }),
      },
    });
    const info = extract('Job title: Account Executive, Commercial', { website: 'https://about.gitlab.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal, jobPostingUrl: posting });
    expect(result.output.outcome).toBe('unverified');
    expect(result.output.summary).toMatch(/was not listed on the unlinked Greenhouse board "gitlab"/i);
  });

  it('does not fetch a domain-name board when its slug differs from the employer', async () => {
    const posting = 'https://job-boards.greenhouse.io/notgitlab/jobs/8771512002';
    const calls: { url: string; options?: Parameters<SafeFetch>[1] }[] = [];
    const fetch = mockFetch({
      'https://about.gitlab.com/': home('<h1>GitLab</h1>'),
    }, calls);
    const info = extract('Job title: Account Executive, Commercial', { website: 'https://about.gitlab.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal, jobPostingUrl: posting });
    expect(result.output.outcome).toBe('unverified');
    expect(result.output.summary).toMatch(/link is not on the employer's site/i);
    expect(calls.some((call) => call.url === posting)).toBe(false);
    expect(calls.some((call) => call.url.includes('boards-api.greenhouse.io/v1/boards/notgitlab/'))).toBe(false);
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

  it('deduplicates repeated and translated careers links before fetching', async () => {
    const calls: { url: string; options?: Parameters<SafeFetch>[1] }[] = [];
    const fetch = mockFetch({
      'https://acme.com/': home(
        '<a href="/en/careers">Careers</a><a href="/fr/careers">Carrières</a><a href="/careers/">Open roles</a><a href="/careers?source=nav">Jobs</a>',
      ),
      'https://acme.com/careers': home('<h1>Senior Product Engineer</h1>'),
      'https://acme.com/jobs': { status: 404, body: '' },
      'https://careers.acme.com/': { status: 404, body: '' },
      'https://jobs.acme.com/': { status: 404, body: '' },
      'https://acme.com/sitemap.xml': { status: 404, body: '' },
    }, calls);
    const info = extract('Job title: Senior Product Engineer', { website: 'https://acme.com/' });
    const result = await createCareersPage(fetch)({ text: '', info, signal });
    const careerCalls = calls.filter((call) => /careers/i.test(new URL(call.url).pathname));
    expect(result.output.outcome).toBe('pass');
    expect(careerCalls.map((call) => call.url)).toEqual(['https://acme.com/careers']);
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
