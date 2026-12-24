import { describe, expect, it } from 'vitest';
import type { SafeFetch } from '../server/net/safeFetch.ts';
import { careersLinks, createCareersPage, visibleText } from '../server/pipeline/careersPage.ts';
import { createDomainAge } from '../server/pipeline/domainAge.ts';
import { redFlags } from '../server/pipeline/redFlags.ts';
import { combine } from '../server/pipeline/report.ts';
import { checkSenderDomain } from '../server/pipeline/senderDomain.ts';
import { extract } from '../shared/extract.ts';
import { findFlags } from '../shared/phrases.ts';
import { CHECK_STEPS, STEP_NAMES, type Step, type StepStatus, type Outcome } from '../shared/types.ts';
import { MESSAGE } from './helpers.ts';

const signal = new AbortController().signal;
const ctx = (text: string, given = {}) => ({ text, info: extract(text, given), signal });

/** A fake web: address -> [status, body]. */
const web = (pages: Record<string, [number, string]>): SafeFetch => async (url) => {
  const page = pages[url];
  if (!page) return { status: 404, url, body: '', contentType: '' };
  return { status: page[0], url, body: page[1], contentType: 'text/html' };
};

describe('1. extract', () => {
  it('finds company, sender, links, title and requests', () => {
    const info = extract(MESSAGE);
    expect(info).toMatchObject({
      company: 'Acme Corp', jobTitle: 'Data Entry Clerk', senderEmail: 'hr.acme@gmail.com',
      senderDomain: 'gmail.com', website: 'https://www.acme.com/', websiteSource: 'message',
    });
    expect(info.moneyRequests).toContain('registration fee');
  });

  it.each([
    ['Job title', 'Data Entry Clerk'],
    ['POSITION', 'Data Entry Clerk'],
    ['Role', 'Data Entry Clerk'],
    ['vacancy', 'Data Entry Clerk'],
  ])('extracts a mid-sentence %s label and stops at punctuation', (label, expected) => {
    const info = extract(`Hello, ${label}: ${expected}. More details follow on the next line.`);
    expect(info.jobTitle).toBe(expected);
  });

  it.each(['Job title', 'Position', 'Role', 'Vacancy'])('extracts %s labels on their own line', (label) => {
    const info = extract(`Hello,\n${label}: Data Entry Clerk\nPlease reply to this message.`);
    expect(info.jobTitle).toBe('Data Entry Clerk');
  });

  it('prefers what the user corrected', () => {
    const info = extract(MESSAGE, { company: 'Initech', website: 'https://initech.com/', senderEmail: 'a@initech.com' });
    expect(info).toMatchObject({ company: 'Initech', websiteSource: 'you', senderDomain: 'initech.com' });
  });

  it('does not treat chat or shortener links as the employer website', () => {
    expect(extract('Message us https://t.me/hr_bob or https://bit.ly/x').website).toBeNull();
  });
});

describe('2. sender domain', () => {
  it.each([
    ['gmail.com', 'https://acme.com/', 'warning', /free email/],
    ['acme.com', 'https://www.acme.com/', 'pass', /matches/],
    ['hr.acme.co.uk', 'https://acme.co.uk/', 'pass', /matches/],
    ['acme-careers.com', 'https://acme.com/', 'warning', /lookalike/],
    ['arnazon.com', 'https://amazon.com/', 'warning', /lookalike/],
    ['rnicrosoft.com', 'https://microsoft.com/', 'warning', /lookalike/],
    ['somethingelse.com', 'https://acme.com/', 'warning', /does not match/],
    ['acme.com', null, 'unverified', /Couldn't verify/],
    [null, 'https://acme.com/', 'unverified', /Couldn't verify/],
  ])('%s against %s is %s', (sender, site, outcome, summary) => {
    const out = checkSenderDomain(sender, site, 'you').output;
    expect(out.outcome).toBe(outcome);
    expect(out.summary).toMatch(summary);
  });
});

describe('3. domain age', () => {
  const now = () => Date.parse('2026-06-01');
  const rdap = (created: string, status = 200) => web({
    'https://data.iana.org/rdap/dns.json': [200, JSON.stringify({ services: [[['com'], ['https://rdap.test/']]] })],
    'https://rdap.test/domain/acme.com': [status, JSON.stringify({ events: [{ eventAction: 'registration', eventDate: created }] })],
  });
  const run = (fetch: SafeFetch, website = 'https://acme.com/') =>
    createDomainAge(fetch, now)(ctx('hello', { website }));

  it('passes an old domain', async () => expect((await run(rdap('1999-01-01'))).output.outcome).toBe('pass'));
  it('warns about a new domain', async () => expect((await run(rdap('2026-05-01'))).output.outcome).toBe('warning'));
  it("says couldn't verify when the ending has no RDAP", async () => {
    const out = await run(rdap('1999-01-01'), 'https://acme.zz/');
    expect(out.output.outcome).toBe('unverified');
    expect(out.evidence[0]!.label).toContain('does not offer RDAP');
  });
  it('fails (to be retried) when the registry errors', async () => {
    await expect(run(rdap('1999-01-01', 503))).rejects.toThrow('503');
  });
});

describe('4. careers page', () => {
  const filler = `<p>${'We build things for people around the world. '.repeat(20)}</p>`;
  const message = 'The role of Data Entry Clerk at Acme.';
  const run = (pages: Record<string, [number, string]>) =>
    createCareersPage(web(pages))(ctx(message, { website: 'https://acme.com/' }));
  const home: [number, string] = [200, `${filler}<a href="/careers">Careers</a>`];

  it('passes when the careers page mentions the title', async () => {
    const out = await run({ 'https://acme.com/': home, 'https://acme.com/careers': [200, `${filler}<li>Data Entry  Clerk</li>`] });
    expect(out.output.outcome).toBe('pass');
  });
  it('warns when a readable careers page does not mention it', async () => {
    const out = await run({ 'https://acme.com/': home, 'https://acme.com/careers': [200, `${filler}<li>Chef</li>`] });
    expect(out.output.outcome).toBe('warning');
  });
  it("says couldn't verify when the page needs JavaScript", async () => {
    const out = await run({ 'https://acme.com/': home, 'https://acme.com/careers': [200, '<div id="root"></div>'] });
    expect(out.output.outcome).toBe('unverified');
    expect(out.output.summary).toContain('JavaScript');
  });
  it('fails (to be retried) on a server error', async () => {
    await expect(run({ 'https://acme.com/': [500, ''] })).rejects.toThrow('500');
  });
  it('follows only links on the same domain or known hiring sites', () => {
    const links = careersLinks(
      '<a href="https://evil.com/careers">Careers</a><a href="/jobs">Open roles</a><a href="https://boards.greenhouse.io/acme">x</a>',
      'https://acme.com/');
    expect(links).toEqual(['https://acme.com/jobs', 'https://boards.greenhouse.io/acme']);
  });
  it('strips scripts and tags from fetched pages', () => {
    expect(visibleText('<script>alert(1)</script><b>A &amp; B</b>')).toBe('A & B');
  });
});

describe('5. red flags', () => {
  it('quotes the exact phrase', async () => {
    const out = await redFlags(ctx(MESSAGE));
    expect(out.output.outcome).toBe('warning');
    expect(out.evidence.map((e) => e.label)).toContain('Asks for a fee: "registration fee"');
  });
  it.each([
    'We will never ask you to pay a registration fee.',
    'There is no application fee.',
    'We pay $20 per hour and offer a pension.',
    'Please send your CV. Interviews take place at our office.',
  ])('does not flag: %s', (text) => expect(findFlags(text)).toEqual([]));
  it.each([
    'Kindly send $200 for your work permit.',
    'Buy your laptop from our vendor.',
    'Send a copy of your passport.',
    'Your interview will be on Telegram.',
    'Do not delay, pay the fee today.',
  ])('flags: %s', (text) => expect(findFlags(text).length).toBeGreaterThan(0));
});

describe('6. report', () => {
  const steps = (checks: [StepStatus, Outcome?][]): Step[] => STEP_NAMES.map((name) => {
    const i = (CHECK_STEPS as readonly string[]).indexOf(name);
    const [status, outcome] = i >= 0 ? checks[i]! : ['done' as StepStatus, 'info' as Outcome];
    return {
      name, status, attempts: 1, startedAt: null, durationMs: 1, evidence: [], error: null,
      output: outcome ? { outcome, summary: '' } : null,
    };
  });
  const ok: [StepStatus, Outcome] = ['done', 'pass'];
  const unknown: [StepStatus, Outcome] = ['done', 'unverified'];
  const warn: [StepStatus, Outcome] = ['warning', 'warning'];

  it('gives only the three allowed verdicts', () => {
    expect(combine(steps([ok, ok, ok, ok])).verdict).toBe('No warning signs found in the checks that ran');
    expect(combine(steps([ok, unknown, ok, ok])).verdict).toBe('No warning signs found in the checks that ran');
    expect(combine(steps([warn, ok, ['failed'], ok])).verdict).toBe('Warning signs found');
    expect(combine(steps([ok, ok, ['failed'], ok])).verdict).toBe('Incomplete');
    expect(combine(steps([unknown, unknown, unknown, ok])).verdict).toBe('Incomplete');
  });
  it('never says safe or genuine', () => {
    const text = JSON.stringify([combine(steps([ok, ok, ok, ok])), combine(steps([warn, ok, ok, ok]))]);
    expect(text).not.toMatch(/\b(safe|genuine)\b/i);
  });
});
