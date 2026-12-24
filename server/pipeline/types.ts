import type { CheckStepName, Evidence, Extracted, StepOutput } from '../../shared/types.ts';

export interface CheckResult {
  output: StepOutput;
  evidence: Evidence[];
}

export interface CheckContext {
  text: string;
  info: Extracted;
  signal: AbortSignal;
  jobPostingUrl?: string | null;
}

/** A check returns a result, or throws to be retried and then marked failed. */
export type Check = (ctx: CheckContext) => Promise<CheckResult>;
export type Checks = Record<CheckStepName, Check>;

export const result = (
  outcome: StepOutput['outcome'],
  summary: string,
  evidence: Evidence[] = [],
  extra: Omit<StepOutput, 'outcome' | 'summary'> = {},
): CheckResult => ({ output: { outcome, summary, ...extra }, evidence });
