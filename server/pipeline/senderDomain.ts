import { FREE_EMAIL_DOMAINS, registrableDomain } from '../../shared/domains.ts';
import { isRewardMessage, REWARD_UNVERIFIED_ACTION } from '../../shared/rewards.ts';
import { result, type Check, type CheckResult } from './types.ts';

const HIRING_PLATFORM_DOMAINS = new Set([
  'ashbyhq.com', 'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'workablemail.com', 'workable.com',
  'smartrecruiters.com', 'myworkday.com', 'icims.com', 'successfactors.com', 'bamboohr.com', 'jobvite.com',
  'teamtailor-mail.com', 'indeed.com', 'linkedin.com', 'bayt.com', 'naukrigulf.com', 'wellfound.com',
]);
const REWARD_BRAND_DOMAINS = [
  'tremendous.com', 'tangocard.com', 'amazon.com', 'paypal.com', 'apple.com', 'google.com', 'microsoft.com',
];

function looksLikeRewardBrand(sender: string): string | null {
  const label = sender.split('.')[0]!.toLowerCase();
  const prefix = label.split('-')[0]!;
  for (const domain of REWARD_BRAND_DOMAINS) {
    const brand = domain.split('.')[0]!;
    // "tremendous-rewards" imitates the provider. A hyphen by itself is not enough.
    if (prefix === brand && label === `${brand}-rewards`) return domain;
    if (prefix !== brand && isLookalike(prefix, brand)) return domain;
  }
  return null;
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
}

/** Folds characters that are easily mistaken for each other. */
const skeleton = (s: string) =>
  s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/0/g, 'o').replace(/[1i]/g, 'l').replace(/5/g, 's').replace(/-/g, '');

export function isLookalike(sender: string, site: string): boolean {
  const a = sender.split('.')[0]!;
  const b = site.split('.')[0]!;
  if (a === b) return true; // same name, different ending: acme.co vs acme.com
  if (skeleton(a) === skeleton(b)) return true;
  if (b.length >= 4 && skeleton(a).includes(skeleton(b))) return true; // acme-careers.com
  return b.length >= 5 && distance(a, b) <= (b.length >= 9 ? 2 : 1);
}

export function checkSenderDomain(senderDomain: string | null, website: string | null,
  websiteSource: 'you' | 'message' | null, rewardMessage = false, links: string[] = []): CheckResult {
  if (!senderDomain) return result('unverified', "Couldn't verify: no sender email was given.", [], {
    whatToDoNow: rewardMessage
      ? REWARD_UNVERIFIED_ACTION
      : "Ask the recruiter to email you from the employer's official company-domain address.",
  });
  const sender = registrableDomain(senderDomain) ?? senderDomain;
  if (FREE_EMAIL_DOMAINS.has(sender)) {
    return result('warning', 'The sender uses a free email service, not a company domain.',
      [{ label: 'Free email provider', quote: sender }]);
  }
  if (rewardMessage) {
    const brand = looksLikeRewardBrand(sender);
    const rewardLinkDomains = [...new Set(links
      .map((link) => registrableDomain(link))
      .filter((domain): domain is string => domain !== null))];
    if (brand) {
      return result('warning', `The sender domain looks like the reward provider ${brand}, but is not its domain.`,
        [{ label: 'Sender domain', quote: sender }, { label: 'Reward provider', quote: brand }]);
    }
    const site = website ? registrableDomain(website) : null;
    const expectedDomains = rewardLinkDomains.length ? rewardLinkDomains : site ? [site] : [];
    if (expectedDomains.length && !expectedDomains.includes(sender)) {
      return result('warning', 'The sender domain does not match the reward link domain.',
        [{ label: 'Sender domain', quote: sender }, ...expectedDomains.map((domain) => ({ label: 'Reward link domain', quote: domain }))]);
    }
    if (!expectedDomains.length) return result('unverified', "Couldn't verify: no reward link domain was found to compare.", [], {
      whatToDoNow: REWARD_UNVERIFIED_ACTION,
    });
    return result('pass', 'The sender domain matches the reward link domain.',
      [{ label: 'Sender domain', quote: sender }, ...expectedDomains.map((domain) => ({ label: 'Reward link domain', quote: domain }))]);
  }
  if (HIRING_PLATFORM_DOMAINS.has(sender)) {
    const evidence = [{ label: 'Hiring platform sender domain', quote: sender }];
    const site = website ? registrableDomain(website) : null;
    if (site) evidence.push({ label: websiteSource === 'you' ? 'Website you gave' : 'Website taken from the message', quote: site });
    return result('unverified',
      `Couldn't verify: the message was sent through a hiring platform (${sender}). Confirm the vacancy on the employer's own site.`,
      evidence, {
        whatToDoNow: "Find the employer's official careers page and ask HR there to confirm the role and sender.",
      });
  }
  const site = website ? registrableDomain(website) : null;
  if (!site) return result('unverified', "Couldn't verify: there is no company website to compare with.", [], {
    whatToDoNow: "Find the employer's official website independently, then ask HR to confirm the sender from a company-domain email.",
  });

  const evidence = [
    { label: 'Sender domain', quote: sender },
    { label: websiteSource === 'you' ? 'Website you gave' : 'Website taken from the message', quote: site },
  ];
  if (sender === site) {
    const note = websiteSource === 'message'
      ? ' That website came from the message itself, so check it is the employer\'s official one.'
      : '';
    return result('pass', `The sender domain matches the website.${note}`, evidence);
  }
  return result('warning', isLookalike(sender, site)
    ? 'The sender domain looks like the website domain but is different (a lookalike).'
    : 'The sender domain does not match the website domain.', evidence);
}

export const senderDomain: Check = async ({ info, text }) =>
  checkSenderDomain(info.senderDomain, info.website, info.websiteSource, isRewardMessage(text), info.links);
