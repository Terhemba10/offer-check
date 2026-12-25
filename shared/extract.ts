import { FREE_EMAIL_DOMAINS, NOT_EMPLOYER_SITES, registrableDomain } from './domains.ts';
import { findFlags } from './phrases.ts';
import type { Extracted } from './types.ts';

/** Returns a clean http(s) URL, or null. Adds https:// when no scheme is given. */
export function normaliseWebsite(value: string): string | null {
  const text = value.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!url.hostname.includes('.') && !url.hostname.startsWith('[')) return null;
    return url.href;
  } catch {
    return null;
  }
}

const EMAIL = /[A-Z0-9._%+-]+@(?:[A-Z0-9-]+\.)+[A-Z]{2,}/gi;
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"'()\[\]]+/gi;

function singleNonRecipientEmail(text: string): string | null {
  const matches = [...text.matchAll(new RegExp(EMAIL.source, 'gi'))];
  const addresses = [...new Set(matches.map((match) => match[0].toLowerCase()))];
  if (addresses.length !== 1) return null;

  const address = addresses[0]!;
  const isRecipient = matches
    .filter((match) => match[0].toLowerCase() === address)
    .some((match) => {
      const index = match.index ?? 0;
      const lineStart = text.lastIndexOf('\n', index - 1) + 1;
      const linePrefix = text.slice(lineStart, index);
      const trimmedPrefix = linePrefix.trim();
      return /^\s*To\s*:/i.test(linePrefix)
        || /\byour\s+(?:email|account)(?:\s+address)?(?:\s+is)?\s*:?\s*$/i.test(trimmedPrefix);
    });
  return isRecipient ? null : address;
}

const NAME = String.raw`([A-Z][A-Za-z0-9&'\-]*(?:[ \t]+(?:[A-Z&][A-Za-z0-9&'\-]*|of|and)){0,4})`;
const COMPANY_PATTERNS = [
  new RegExp(String.raw`(?:^|\n)\s*(?:Company|Employer|Organi[sz]ation)\s*(?:Name)?\s*:\s*${NAME}`),
  new RegExp(String.raw`${NAME}\s+is\s+(?:currently\s+)?(?:hiring|recruiting|looking for)\b`),
  new RegExp(String.raw`\b(?:[Pp]osition|[Rr]ole|[Jj]ob|[Ii]nternship|[Vv]acancy)\b[^.\n]{0,50}?\b(?:at|with)\s+${NAME}`),
  new RegExp(String.raw`\b(?:on behalf of|[Ww]elcome to|[Jj]oin(?:ing)?|[Oo]ffer (?:of employment )?from)\s+${NAME}`),
  new RegExp(String.raw`\b(?:[Ff]rom|[Aa]t|[Ww]ith)\s+${NAME}(?=[,.]|\s+(?:HR|Recruitment|Recruiting|Talent|Human Resources)\b)`),
  new RegExp(String.raw`\n\s*${NAME}\s+(?:HR|Recruitment|Recruiting|Talent(?: Acquisition)?|Human Resources)(?:\s+(?:Team|Department))?\s*(?=\n|$)`),
];
const NOT_A_COMPANY = /^(?:the|our|your|a|an|this|we|i|dear|hello|hi|home|telegram|whatsapp|hr|human|team|monday|tuesday|wednesday|thursday|friday)\b/i;

const TITLE_PATTERNS = [
  /^[ \t]*([A-Z][A-Za-z0-9/&+-]*(?:[ \t]+[A-Za-z][A-Za-z0-9/&+-]*){0,5}?)(?:[ \t]+\([^)\r\n]{1,80}\))?[ \t]+[Pp]osition[ \t]+[Aa]t[ \t]+[A-Z]/,
  /^[ \t]*([A-Z][A-Za-z0-9/&+-]*(?:[ \t]+[A-Za-z][A-Za-z0-9/&+-]*){0,5}?)[ \t]+\([^)\r\n]{1,80}\)[ \t]+[Aa]t[ \t]+[A-Z]/,
  /^[ \t]*([A-Z][A-Za-z0-9/&+-]*(?:[ \t]+(?:[A-Z][A-Za-z0-9/&+-]*|of|and|for|to|in|the)|[ \t]*[-–][ \t]*[A-Z][A-Za-z0-9/&+-]*){1,7})[ \t]+at[ \t]+[A-Z]/,
  /\b[Aa]pplication\s+for\s+(?:the\s+)?([A-Z][A-Za-z0-9/&+-]*(?:[ \t]+(?:[A-Z][A-Za-z0-9/&+-]*|of|and|for|to|in|the)){0,5}(?:[ \t]*\([^()\r\n]{1,80}\))?)(?=\s+(?:[Aa]t|[Ii]s\s+(?:[Aa]pproved|[Aa]ccepted|[Ss]uccessful)|[Pp]osition|[Rr]ole|[Jj]ob)\b|[.,;:!?\n]|$)/,
  /\b(?:[Ss]elected|[Hh]ired)\s+[Aa]s\s+(?:[Aa]n?\s+)?([A-Z][A-Za-z0-9/&+-]*(?:[ \t]+(?:[A-Z][A-Za-z0-9/&+-]*|(?:of|and|for|to|in|the)[ \t]+[A-Z][A-Za-z0-9/&+-]*)){0,5})(?=\s+(?:at|by|with|for)\b|[.,;:!?\n]|$|\s+[a-z])/,
  new RegExp(String.raw`\b(?:[Pp]osition|[Rr]ole|[Pp]ost|[Jj]ob) of (?:an? |the )?([A-Z][A-Za-z0-9/&-]*(?:(?:[ \t]+(?:[A-Z][A-Za-z0-9/&-]*|of|and|for|to|in|the))|(?:[ \t]*[,/&-][ \t]*[A-Z][A-Za-z0-9/&-]*)|(?:[ \t]*\([^()\r\n]{1,80}\))|(?:[ \t]*\[[^\[\]\r\n]{1,80}\])){0,12})(?=\s+(?:at|with|in|for|from)\b|[.,;:!\n]|$)`),
  /\b(?:for|as) (?:the |an? |our )?([A-Z][A-Za-z0-9\/&\- ]{2,60}?)\s+(?:position|role|job|vacancy|opening|internship)\b/,
  /\b(?:hiring|looking for|recruiting) (?:an? )?([A-Z][A-Za-z0-9\/&\-]*(?: [A-Z][A-Za-z0-9\/&\-]*){0,4})/,
];

const titleCase = (s: string) => s.replace(/(^|-)([a-z])/g, (_m, a, c) => a + c.toUpperCase());

const firstMatch = (patterns: RegExp[], text: string, accept: (v: string) => boolean): string | null => {
  for (const pattern of patterns) {
    const value = pattern.exec(text)?.[1]?.trim().replace(/[\s,.\-]+$/, '');
    if (value && accept(value)) return value;
  }
  return null;
};

const stripTrailingCompany = (title: string | null): string | null =>
  title?.replace(/^(.+)[ \t]+at[ \t]+.+$/i, '$1').trim() || null;

const LABELLED_TITLE = /\b(?:Job\s+(?:Title|Application)|Position|Role|Vacancy|Designation)\s*:\s*/iu;
const ABBREVIATIONS = new Set(['dr', 'jr', 'sr', 'prof', 'assoc', 'asst', 'mgr', 'eng']);

function labelledTitle(text: string): string | null {
  const label = LABELLED_TITLE.exec(text);
  if (!label) return null;
  const rest = text.slice(label.index + label[0].length).split(/\r?\n/, 1)[0] ?? '';
  let roundDepth = 0;
  let squareDepth = 0;
  let end = rest.length;
  for (let i = 0; i < rest.length; i++) {
    const char = rest[i]!;
    if (char === '(') roundDepth++;
    else if (char === ')' && roundDepth > 0) roundDepth--;
    else if (char === '[') squareDepth++;
    else if (char === ']' && squareDepth > 0) squareDepth--;
    if (roundDepth || squareDepth || !'.!?'.includes(char) || (rest[i + 1] && !/\s/.test(rest[i + 1]!))) continue;
    if (char === '.') {
      const preceding = rest.slice(0, i).match(/(?:^|\s)([A-Za-z]+)\.$/)?.[1]?.toLowerCase();
      if ((preceding && ABBREVIATIONS.has(preceding)) || /(?:^|\s)[A-Z]\.$/.test(rest.slice(0, i + 1))) continue;
    }
    end = i;
    break;
  }
  return rest.slice(0, end).trim().replace(/[ \t,;:]+$/u, '') || null;
}

export interface Corrections {
  senderEmail?: string | null;
  website?: string | null;
  company?: string | null;
}

export function extract(text: string, given: Corrections = {}): Extracted {
  const fromLine = /(?:^|\n)\s*From\s*:[^\n]*?([A-Z0-9._%+-]+@(?:[A-Z0-9-]+\.)+[A-Z]{2,})/i.exec(text)?.[1];
  const senderEmail = (given.senderEmail || fromLine || singleNonRecipientEmail(text) || null)?.toLowerCase() ?? null;
  const senderDomain = senderEmail?.split('@')[1] ?? null;

  const links = [...new Set(
    [...text.replace(EMAIL, ' ').matchAll(LINK)]
      .map((m) => normaliseWebsite(m[0].replace(/[.,;:!?]+$/, '')))
      .filter((u): u is string => u !== null),
  )].slice(0, 20);

  const employerLink = links.find((link) => {
    const domain = registrableDomain(link);
    return domain !== null && !NOT_EMPLOYER_SITES.has(domain);
  });
  const website = given.website || (employerLink ? new URL(employerLink).origin + '/' : null);

  let company = given.company || firstMatch(COMPANY_PATTERNS, text, (v) => v.length > 1 && !NOT_A_COMPANY.test(v));
  if (!company) {
    // Fall back to the name in a domain that is not a free mail service.
    const domain = website ? registrableDomain(website) : senderDomain && registrableDomain(senderDomain);
    if (domain && !FREE_EMAIL_DOMAINS.has(domain)) company = titleCase(domain.split('.')[0]!);
  }

  const flags = findFlags(text);
  const labelled = labelledTitle(text);
  return {
    company,
    jobTitle: stripTrailingCompany(
      labelled && labelled.length > 2
        ? labelled
        : firstMatch(TITLE_PATTERNS, text, (v) => v.length > 2),
    ),
    senderEmail,
    senderDomain,
    website,
    websiteSource: given.website ? 'you' : website ? 'message' : null,
    links,
    moneyRequests: flags.filter((f) => f.kind === 'payment').map((f) => f.phrase),
    documentRequests: flags.filter((f) => f.kind === 'documents').map((f) => f.phrase),
  };
}
