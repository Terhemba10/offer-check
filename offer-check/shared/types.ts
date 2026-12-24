export const STEP_NAMES = ['extract', 'sender_domain', 'domain_age', 'careers_page', 'red_flags', 'report'] as const;
export type StepName = (typeof STEP_NAMES)[number];
export const CHECK_STEPS = ['sender_domain', 'domain_age', 'careers_page', 'red_flags'] as const;
export type CheckStepName = (typeof CHECK_STEPS)[number];

export const STEP_LABELS: Record<StepName, string> = {
  extract: 'Read the message',
  sender_domain: 'Sender domain',
  domain_age: 'Domain age',
  careers_page: 'Careers page',
  red_flags: 'Red flags',
  report: 'Report',
};

export type StepStatus = 'waiting' | 'running' | 'done' | 'warning' | 'failed';
export type RunStatus = 'running' | 'complete' | 'incomplete';

export const VERDICTS = {
  warning: 'Warning signs found',
  none: 'No warning signs found in the checks that ran',
  incomplete: 'Incomplete',
} as const;
export type Verdict = (typeof VERDICTS)[keyof typeof VERDICTS];

export const ADVICE = [
  "Confirm the offer through contacts listed on the employer's official website.",
  'Never pay for a job offer.',
];

export type Outcome = 'pass' | 'warning' | 'unverified' | 'info';

export interface Evidence {
  label: string;
  /** Plain text. May contain user or fetched text, so only ever render it as text. */
  quote?: string;
}

export interface Extracted {
  company: string | null;
  jobTitle: string | null;
  senderEmail: string | null;
  senderDomain: string | null;
  website: string | null;
  websiteSource: 'you' | 'message' | null;
  links: string[];
  moneyRequests: string[];
  documentRequests: string[];
}

export interface StepOutput {
  outcome: Outcome;
  summary: string;
  extracted?: Extracted;
  missing?: string[];
}

export interface Step {
  name: StepName;
  status: StepStatus;
  attempts: number;
  startedAt: string | null;
  durationMs: number | null;
  output: StepOutput | null;
  evidence: Evidence[];
  error: string | null;
}

export interface RunSummary {
  id: string;
  company: string | null;
  excerpt: string;
  status: RunStatus;
  verdict: Verdict | null;
  createdAt: string;
}

export interface Run extends RunSummary {
  inputText: string;
  senderEmail: string | null;
  website: string | null;
  demoFailStep: StepName | null;
  steps: Step[];
}

export const MAX_TEXT = 20_000;

export interface NewRunInput {
  inputText: string;
  senderEmail?: string;
  website?: string;
  company?: string;
  idempotencyKey: string;
  demoFailStep?: StepName | null;
}
