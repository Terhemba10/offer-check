import { getDomain } from 'tldts';

export const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.co.in', 'ymail.com', 'rocketmail.com',
  'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'live.com', 'msn.com', 'aol.com', 'icloud.com', 'me.com',
  'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com', 'yandex.ru', 'zoho.com',
  'zohomail.com', 'tutanota.com', 'tuta.com', 'fastmail.com', 'qq.com', '163.com', '126.com', 'mail.ru',
  'rediffmail.com', 'consultant.com',
]);

/** Links to these are never treated as the employer's website. */
export const NOT_EMPLOYER_SITES = new Set([
  'wa.me', 'whatsapp.com', 't.me', 'telegram.me', 'telegram.org', 'bit.ly', 'tinyurl.com', 'goo.gl', 't.co',
  'forms.gle', 'google.com', 'linkedin.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com',
  'youtube.com', 'zoom.us', 'indeed.com', 'glassdoor.com', 'lnkd.in', 'calendly.com', 'typeform.com',
  ...FREE_EMAIL_DOMAINS,
]);

/** The part of a host name someone registers, e.g. jobs.acme.co.uk -> acme.co.uk. */
export const registrableDomain = (hostOrUrl: string): string | null => getDomain(hostOrUrl);
