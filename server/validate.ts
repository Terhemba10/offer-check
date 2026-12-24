import { MAX_TEXT, STEP_NAMES, type StepName } from '../shared/types.ts';
import { normaliseWebsite } from '../shared/extract.ts';

export class BadRequest extends Error {}

const optional = (value: unknown, field: string, max: number): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BadRequest(`${field} must be text.`);
  const trimmed = value.replace(/\u0000/g, '').trim();
  if (trimmed.length > max) throw new BadRequest(`${field} is too long.`);
  return trimmed || null;
};

export function parseNewRun(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const inputText = optional(b.inputText, 'Message', MAX_TEXT);
  if (!inputText) throw new BadRequest('Paste the message or offer letter first.');

  const senderEmail = optional(b.senderEmail, 'Sender email', 254);
  if (senderEmail && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(senderEmail)) {
    throw new BadRequest('Sender email does not look like an email address.');
  }

  const rawWebsite = optional(b.website, 'Website', 300);
  const website = rawWebsite ? normaliseWebsite(rawWebsite) : null;
  if (rawWebsite && !website) throw new BadRequest('Website must be an http or https web address.');

  const rawJobPostingUrl = optional(b.jobPostingUrl, 'Job posting link', 2_000);
  const jobPostingUrl = rawJobPostingUrl ? normaliseWebsite(rawJobPostingUrl) : null;
  if (rawJobPostingUrl && !jobPostingUrl) {
    throw new BadRequest('Job posting link must be an http or https web address.');
  }

  const key = b.idempotencyKey;
  if (typeof key !== 'string' || !/^[A-Za-z0-9-]{8,100}$/.test(key)) {
    throw new BadRequest('Missing or invalid idempotency key.');
  }

  const demo = b.demoFailStep ?? null;
  if (demo !== null && !STEP_NAMES.includes(demo as StepName)) throw new BadRequest('Unknown demo step.');

  return {
    inputText,
    senderEmail: senderEmail?.toLowerCase() ?? null,
    website,
    jobPostingUrl,
    company: optional(b.company, 'Company', 100),
    idempotencyKey: key,
    demoFailStep: demo as StepName | null,
  };
}
