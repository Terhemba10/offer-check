import { describe, expect, it } from 'vitest';
import type { SafeFetch } from '../server/net/safeFetch.ts';
import { careersLinks, createCareersPage, visibleText } from '../server/pipeline/careersPage.ts';
import { createDomainAge } from '../server/pipeline/domainAge.ts';
import { redFlags } from '../server/pipeline/redFlags.ts';
import { combine } from '../server/pipeline/report.ts';
import { checkSenderDomain } from '../server/pipeline/senderDomain.ts';
import { extract } from '../shared/extract.ts';
import { findFlags } from '../shared/phrases.ts';
import { REWARD_NEXT_STEPS, REWARD_VERIFICATION_NOTE, REWARD_WARNING_NEXT_STEP } from '../shared/rewards.ts';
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

  it('uses the only non-recipient email in a signature as the sender', () => {
    const info = extract('Best regards,\nHR Team, hr@qatarairways-careers.com');
    expect(info.senderEmail).toBe('hr@qatarairways-careers.com');
    expect(info.senderDomain).toBe('qatarairways-careers.com');
  });

  it('does not infer a sender when the message contains two distinct emails', () => {
    const info = extract('To: candidate@example.com\nRegards, hr@qatarairways.com');
    expect(info.senderEmail).toBeNull();
    expect(info.senderDomain).toBeNull();
  });

  it.each([
    'To: candidate@example.com',
    'Your email: candidate@example.com',
    'Use your account candidate@example.com',
  ])('does not infer a recipient address from: %s', (text) => {
    const info = extract(text);
    expect(info.senderEmail).toBeNull();
    expect(info.senderDomain).toBeNull();
  });

  it('keeps a user-given sender email ahead of addresses in the message', () => {
    const info = extract('Regards, hr@qatarairways.com', { senderEmail: 'recruiter@company.com' });
    expect(info.senderEmail).toBe('recruiter@company.com');
    expect(info.senderDomain).toBe('company.com');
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

  it.each([
    ['Job title: Cloud Support Engineer at Canonical.', 'Cloud Support Engineer'],
    ['Position: Data Entry Clerk at Acme Corp.', 'Data Entry Clerk'],
    ['Job title: Cloud Support Engineer.', 'Cloud Support Engineer'],
  ])('removes a trailing company from a labelled title: %s', (text, expected) => {
    expect(extract(text).jobTitle).toBe(expected);
  });

  it.each([
    ['Job title: Backend Engineer, GitLab Orbit.', 'Backend Engineer, GitLab Orbit'],
    ['Position: Account Executive, Commercial.', 'Account Executive, Commercial'],
    ['Role: Senior / Staff Product Engineer.', 'Senior / Staff Product Engineer'],
    ['Vacancy: Product Manager [Payments & Risk] at Acme Corp.', 'Product Manager [Payments & Risk]'],
    ['Job title: Backend Engineer, GitLab Orbit. The team is growing.', 'Backend Engineer, GitLab Orbit'],
  ])('preserves punctuation in labelled titles: %s', (text, expected) => {
    expect(extract(text).jobTitle).toBe(expected);
  });

  it.each([
    ['Cloud Support Engineer Position at Canonical,', 'Cloud Support Engineer'],
    ['HR Analyst (note) at Qatar Energy,', 'HR Analyst'],
    ['Data Entry Clerk (remote) Position at Acme Corp.', 'Data Entry Clerk'],
  ])('extracts a title from a message opening: %s', (text, expected) => {
    expect(extract(text).jobTitle).toBe(expected);
  });

  it.each([
    ['The candidate was selected as Data Entry Clerk and will start soon.', 'Data Entry Clerk'],
    ['I was hired as Cloud Support Engineer by Canonical.', 'Cloud Support Engineer'],
    ['Your application for Warehouse Supervisor is approved.', 'Warehouse Supervisor'],
    ['Telecom Engineer - Offshore at AXO. A new job matching your alert...', 'Telecom Engineer - Offshore'],
    ['Telecom Engineer – Offshore at AXO. A new job matching your alert...', 'Telecom Engineer – Offshore'],
    ['We received your application for Full Stack Engineer (Python / React) at Intelligence Experts.', 'Full Stack Engineer (Python / React)'],
    ['Job Application: Software Developer - AI and Automation. Thanks for your email', 'Software Developer - AI and Automation'],
    ['Administrative Assistant - Arabic Speaker at Step In Property. We are hiring', 'Administrative Assistant - Arabic Speaker'],
  ])('extracts a title after selected/hired as: %s', (text, expected) => {
    expect(extract(text).jobTitle).toBe(expected);
  });

  it.each([
    ['we are hiring for the role of Backend Engineer, GitLab Orbit at GitLab.', 'Backend Engineer, GitLab Orbit'],
    ['role of Account Executive, Commercial at Cloudflare.', 'Account Executive, Commercial'],
    ['position of Backend Engineer, GitLab Orbit at GitLab.', 'Backend Engineer, GitLab Orbit'],
    ['role of Senior Engineer - Platform at Acme.', 'Senior Engineer - Platform'],
    ['role of Senior / Staff Engineer at Acme.', 'Senior / Staff Engineer'],
    ['role of Senior Engineer & Platform Lead at Acme.', 'Senior Engineer & Platform Lead'],
    ['role of Product Manager [Payments & Risk] at Acme.', 'Product Manager [Payments & Risk]'],
    ['role of Driver, based in Doha', 'Driver'],
  ])('keeps capitalized role-of title qualifiers: %s', (text, expected) => {
    expect(extract(text).jobTitle).toBe(expected);
  });

  it.each([
    'Meet us at Google',
    'Thank you for your time at Toast',
  ])('does not extract a title from an ordinary sentence: %s', (text) => {
    expect(extract(text).jobTitle).toBeNull();
  });

  it('prefers an explicit hiring company over a joined project name', () => {
    const info = extract('Join UHRS TTS Graders - Arabic (Qatar) Project. OneForma is looking for native speakers');
    expect(info.company).toBe('OneForma');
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
    if (outcome === 'unverified') expect(out.whatToDoNow).toBeTruthy();
  });

  it.each([
    'ashbyhq.com', 'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'workablemail.com', 'workable.com',
    'smartrecruiters.com', 'myworkday.com', 'icims.com', 'successfactors.com', 'bamboohr.com', 'jobvite.com',
    'teamtailor-mail.com', 'indeed.com', 'linkedin.com', 'bayt.com', 'naukrigulf.com', 'wellfound.com',
  ])('does not warn when the sender uses the hiring platform %s', (sender) => {
    const out = checkSenderDomain(sender, 'https://sophos.com/', 'you');
    expect(out.output.outcome).toBe('unverified');
    expect(out.output.summary).toMatch(/sent through a hiring platform/i);
    expect(out.output.summary).toMatch(/confirm the vacancy on the employer's own site/i);
  });

  it('does not exempt lookalikes of a hiring platform', () => {
    const out = checkSenderDomain('ashbyhq.com.evil.test', 'https://sophos.com/', 'you');
    expect(out.output.outcome).toBe('warning');
    expect(out.output.summary).toMatch(/does not match/i);
  });

  it('recognizes a hiring platform subdomain by its registrable domain', () => {
    expect(checkSenderDomain('notifications.ashbyhq.com', 'https://sophos.com/', 'you').output.outcome)
      .toBe('unverified');
  });

  it('accepts the matching Tremendous sender and reward link', () => {
    const text = 'To access your gift card, please follow the link below https://reward.tremendous.com/rewards/claim';
    const info = extract(text, { senderEmail: 'rewards@reward.tremendous.com' });
    const out = checkSenderDomain(info.senderDomain, info.website, info.websiteSource, true, info.links);
    expect(out.output.outcome).toBe('pass');
    expect(out.output.summary).toMatch(/matches the reward link domain/i);
  });

  it.each([
    ['tremendous-rewards.com', 'https://tremendous-rewards.com/claim'],
    ['amaz0n-gifts.com', 'https://amaz0n-gifts.com/claim'],
  ])('warns on reward-provider lookalike %s even when the link matches it', (sender, link) => {
    const info = extract(`Claim your gift card: ${link}`, { senderEmail: `rewards@${sender}` });
    const out = checkSenderDomain(info.senderDomain, info.website, info.websiteSource, true, info.links);
    expect(out.output.outcome).toBe('warning');
    expect(out.output.summary).toMatch(/looks like the reward provider/i);
  });

  it('does not warn based on a hyphen alone in a matching reward domain', () => {
    const info = extract('Claim your reward at https://tremendous-notices.com/claim', {
      senderEmail: 'rewards@tremendous-notices.com',
    });
    expect(checkSenderDomain(info.senderDomain, info.website, info.websiteSource, true, info.links).output.outcome)
      .toBe('pass');
  });

  it('warns when a reward sender does not match the claim-link domain', () => {
    const info = extract('Your reward is ready: https://claim-example.com/reward', {
      senderEmail: 'rewards@sender-example.com',
    });
    const out = checkSenderDomain(info.senderDomain, info.website, info.websiteSource, true, info.links);
    expect(out.output.outcome).toBe('warning');
    expect(out.output.summary).toMatch(/does not match the reward link domain/i);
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
    expect(out.output.whatToDoNow).toBeTruthy();
  });

  it('warns when a supported registry returns no record for the sender domain', async () => {
    const lookup: SafeFetch = async (url) => {
      if (url === 'https://data.iana.org/rdap/dns.json') {
        return { status: 200, url, body: JSON.stringify({ services: [[['com'], ['https://rdap.test/']]] }), contentType: 'application/json' };
      }
      if (url.endsWith('/domain/unregistered.com')) {
        return { status: 404, url, body: '', contentType: 'application/json' };
      }
      return { status: 200, url, body: JSON.stringify({ events: [{ eventAction: 'registration', eventDate: '1999-01-01' }] }), contentType: 'application/json' };
    };
    const out = await createDomainAge(lookup, now)(ctx('hello', {
      website: 'https://acme.com/', senderEmail: 'recruiter@unregistered.com',
    }));
    expect(out.output.outcome).toBe('warning');
    expect(out.output.summary).toMatch(/unregistered\.com does not appear to be registered/i);
    expect(out.evidence.some((item) => item.label.includes('no record of this sender domain'))).toBe(true);
  });

  it('keeps an HTTP registry error as unverified', async () => {
    const out = await run(rdap('1999-01-01', 503));
    expect(out.output.outcome).toBe('unverified');
    expect(out.evidence.some((item) => item.label.includes('registry answered 503'))).toBe(true);
  });

  it('keeps a network registry error as unverified', async () => {
    const lookup: SafeFetch = async (url) => {
      if (url === 'https://data.iana.org/rdap/dns.json') {
        return { status: 200, url, body: JSON.stringify({ services: [[['com'], ['https://rdap.test/']]] }), contentType: 'application/json' };
      }
      throw new Error('connection reset');
    };
    const out = await run(lookup);
    expect(out.output.outcome).toBe('unverified');
    expect(out.output.summary).toMatch(/couldn't verify/i);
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
  it('does not give job-career instructions for reward messages', async () => {
    const text = 'To access your gift card, please follow the link below https://reward.tremendous.com/claim';
    const out = await createCareersPage(web({}))(ctx(text));
    expect(out.output.outcome).toBe('unverified');
    expect(out.output.summary).toMatch(/reward rather than a job/i);
    expect(out.output.whatToDoNow).toBe(REWARD_NEXT_STEPS[0]);
    expect(out.output.whatToDoNow).not.toMatch(/HR|careers/i);
  });
  it('cannot verify when a readable careers page does not mention it', async () => {
    const out = await run({ 'https://acme.com/': home, 'https://acme.com/careers': [200, `${filler}<li>Chef</li>`] });
    expect(out.output.outcome).toBe('unverified');
    expect(out.output.summary).toMatch(/couldn't verify/i);
    expect(out.output.summary).toMatch(/other pages/i);
    expect(out.output.whatToDoNow).toBeTruthy();
    expect(out.evidence.map((item) => item.quote)).toContain('https://acme.com/careers');
  });

  it.each([
    ['Cloud Support Engineer', 'https://canonical.com/'],
    ['HR Analyst', 'https://careers.qatarenergylng.qa/'],
  ])('does not warn when %s is absent from checked pages at %s', async (title, website) => {
    const careerUrl = new URL('/careers', website).href;
    const out = await createCareersPage(web({
      [website]: [200, `${filler}<a href="/careers">Careers</a>`],
      [careerUrl]: [200, `${filler}<li>Other role</li>`],
    }))(ctx(`Position: ${title}`, { website }));
    expect(out.output.outcome).toBe('unverified');
    expect(out.output.summary).toContain(title);
    expect(out.output.summary).toMatch(/listings may load with javascript or be on other pages/i);
    expect(out.evidence.map((item) => item.quote)).toContain(careerUrl);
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
    'We will never ask you to pay an activation fee.',
    'We never ask for fees.',
    'There is no application fee.',
    'To access your gift card, please follow the link below https://reward.tremendous.com/rewards/claim.',
    'We support Bitcoin and USDT payments.',
    'Western Union, MoneyGram and wire transfers are supported.',
    'We pay $20 per hour and offer a pension.',
    'We pay QAR 5,000 a month.',
    'Salary QAR 9,000.',
    'Your salary will be paid to your bank account.',
    'The medical test is paid by the company.',
    'We will send you AED 450 as an allowance.',
    'Salary is deposited monthly into your account.',
    'We never ask you to receive payments into your personal account and transfer them.',
    'We never ask you to keep 10% commission.',
    'We never ask you to rate hotels for money.',
    'We never ask you to reply YES on WhatsApp to start.',
    'We never ask you to pay a visa processing fee.',
    'We never ask you to pay a security clearance fee.',
    'We never require medical examination charges.',
    'We do not ask for training fees.',
    'Please send your CV. Interviews take place at our office.',
  ])('does not flag: %s', (text) => expect(findFlags(text)).toEqual([]));
  it.each([
    'Kindly send $200 for your work permit.',
    'Buy five gift cards and send me the codes.',
    'Pay the fee by Western Union.',
    'Send it to our bitcoin wallet.',
    'Share the photos of your gift cards with me.',
    'To start work, send 0.002 BTC activation fee to the wallet below. Act now',
    'Pay a joining fee before starting.',
    'Send a membership deposit to unlock your account.',
    'Transfer the release payment to continue.',
    'Buy your laptop from our vendor.',
    'Send a copy of your passport.',
    'Your interview will be on Telegram.',
    'Do not delay, pay the fee today.',
    'Your bank account is needed to receive payments.',
    'Receive payments into your personal account and transfer them.',
    'You can keep 10% commission.',
    'We got your number. Reply YES on WhatsApp to start today and earn AED 800 daily for little work.',
    'Rate hotels / like videos for money.',
    'Send your bank details before the interview.',
    'Send a copy of your passport before the interview.',
    'Pay a visa processing fee before the interview.',
    'Pay a security clearance fee before the interview.',
    'Pay a medical examination charge before the interview.',
    'Pay a training fee before the interview.',
    'Before joining you must complete a paid medical test at our partner clinic. Send AED 450 for the medical test within 24 hours.',
    'To unlock the next set of tasks you only need to deposit 100 USDT.',
    'Pay for your medical test before starting.',
    'Pay for your training before starting.',
    'Pay for your visa before starting.',
  ])('flags: %s', (text) => expect(findFlags(text).length).toBeGreaterThan(0));

  it('flags the decimal BTC activation-fee example as a payment request', () => {
    const flags = findFlags('To start work, send 0.002 BTC activation fee to the wallet below. Act now');
    expect(flags.some((flag) => flag.kind === 'payment')).toBe(true);
  });

  it.each(['QAR', 'SAR', 'KWD', 'BHD', 'OMR', 'BTC', 'ETH'])(
    'recognizes decimal payment amounts in %s',
    (currency) => {
      const flags = findFlags(`Send 0.002 ${currency} for the activation fee.`);
      expect(flags.some((flag) => flag.kind === 'payment')).toBe(true);
    },
  );

  it('keeps one money item for overlapping amount and purpose matches in both steps', async () => {
    const text = 'Send AED 450 for the medical test';
    const info = extract(text);
    expect(info.moneyRequests).toHaveLength(1);
    expect(findFlags(text).filter((flag) => flag.kind === 'payment')).toHaveLength(1);
    const output = await redFlags({ text, info, signal });
    expect(output.evidence).toHaveLength(1);
    expect(output.evidence[0]?.label).toContain('Asks you to send a currency amount');
  });

  it.each([
    ['fee', 'Please pay a registration fee of $50 to secure this job.', 'hr@acme.com', 'https://acme.com/'],
    ['visa charges plus Gmail', 'Please pay visa charges before we issue your offer.', 'hr@gmail.com', 'https://acme.com/'],
    ['security deposit plus lookalike sender', 'Pay a security deposit before starting work.', 'hr@acme-careers.com', 'https://acme.com/'],
    ['USDT task scam', 'Complete simple tasks and deposit 100 USDT to unlock the next set.', 'hr@acme.com', 'https://acme.com/'],
    ['cheque for equipment', "We'll send you a cheque; deposit it and buy work equipment from our vendor.", 'hr@acme.com', 'https://acme.com/'],
  ])('keeps a warning for the %s scam example', async (_name, text, senderEmail, website) => {
    const info = extract(text, { senderEmail, website });
    const context = { text, info, signal };
    const redFlagResult = await redFlags(context);
    expect(redFlagResult.output.outcome).toBe('warning');

    const senderResult = checkSenderDomain(info.senderDomain, info.website, info.websiteSource);
    if (senderEmail === 'hr@gmail.com' || senderEmail === 'hr@acme-careers.com') {
      expect(senderResult.output.outcome).toBe('warning');
    }

    const reportSteps: Step[] = STEP_NAMES.map((name) => {
      const output = name === 'red_flags' ? redFlagResult.output : { outcome: 'pass' as Outcome, summary: 'verified' };
      return {
        name, status: output.outcome === 'warning' ? 'warning' : 'done', attempts: 1,
        startedAt: null, durationMs: 1, output, evidence: name === 'red_flags' ? redFlagResult.evidence : [],
        error: null,
      };
    });
    expect(combine(reportSteps).verdict).toBe('Warning signs found');
  });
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
  it('provides concrete next steps with the report', () => {
    const report = combine(steps([unknown, unknown, unknown, ok]));
    expect(report.output.nextSteps).toHaveLength(3);
    expect(report.output.whatToDoNow).toMatch(/official website/i);
  });
  it('adds reward-specific next steps and a verification note when matching domains are established', () => {
    const report = combine(steps([ok, ok, ok, ok]), 'Your gift card reward is ready.');
    expect(report.verdict).toBe('No warning signs found in the checks that ran');
    expect(report.output.summary).toContain(REWARD_VERIFICATION_NOTE);
    expect(report.output.nextSteps).toEqual(REWARD_NEXT_STEPS);
    expect(report.output.nextSteps?.join(' ')).not.toMatch(/HR|careers/i);
  });
  it('keeps no-warning reward action and next steps consistent', () => {
    const report = combine(steps([ok, unknown, ok, ok]), 'Your gift card reward is ready.');
    expect(report.verdict).toBe('No warning signs found in the checks that ran');
    expect(report.output.whatToDoNow).toBe(REWARD_NEXT_STEPS[0]);
    expect(report.output.nextSteps?.[0]).toBe(REWARD_NEXT_STEPS[0]);
  });
  it('uses reward-specific advice when a reward message has warnings', () => {
    const report = combine(steps([warn, ok, ok, ok]), 'Claim your gift card reward.');
    expect(report.output.nextSteps?.[0]).toBe(REWARD_WARNING_NEXT_STEP);
    expect(report.output.whatToDoNow).toBe(REWARD_WARNING_NEXT_STEP);
    expect(report.output.nextSteps?.join(' ')).not.toMatch(/HR|careers/i);
  });
  it('puts the immediate protective action first when any warning exists', () => {
    const report = combine(steps([unknown, unknown, unknown, warn]));
    expect(report.verdict).toBe('Warning signs found');
    expect(report.output.nextSteps?.[0]).toBe(
      'Do not send money, documents or bank details, and stop replying until you have verified the employer.',
    );
  });
  it('never says safe or genuine', () => {
    const text = JSON.stringify([combine(steps([ok, ok, ok, ok])), combine(steps([warn, ok, ok, ok]))]);
    expect(text).not.toMatch(/\b(safe|genuine)\b/i);
  });
});
