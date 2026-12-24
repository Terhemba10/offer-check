import {
  CHECK_STEPS, NEXT_STEPS, STEP_LABELS, VERDICTS, WARNING_NEXT_STEP,
  type Step, type StepOutput, type Verdict,
} from '../../shared/types.ts';

/** Combines the checks. A failed check is never a pass. */
export function combine(steps: Step[]): { verdict: Verdict; output: StepOutput } {
  const checks = CHECK_STEPS.map((name) => steps.find((s) => s.name === name)!);
  const warnings = checks.filter((s) => s.status === 'warning');
  const failed = steps.filter((s) => s.status === 'failed');
  const missing = checks
    .filter((s) => s.status === 'failed' || s.status === 'waiting' || s.output?.outcome === 'unverified')
    .map((s) => STEP_LABELS[s.name]);
  // With none of the three employer checks verified, nothing was learned about the employer.
  const employerChecked = checks
    .filter((s) => s.name !== 'red_flags')
    .some((s) => s.status === 'warning' || s.output?.outcome === 'pass');

  const verdict = warnings.length ? VERDICTS.warning
    : failed.length || !employerChecked || checks.some((s) => s.status !== 'done') ? VERDICTS.incomplete
    : VERDICTS.none;

  const count = `${warnings.length} of ${checks.length} checks found warning signs.`;
  const gaps = missing.length ? ` Not verified: ${missing.join(', ')}.` : '';
  return {
    verdict,
    output: {
      outcome: warnings.length ? 'warning' : verdict === VERDICTS.none ? 'pass' : 'unverified',
      summary: count + gaps,
      missing,
      ...(missing.length > 0 && {
        whatToDoNow: "Use the employer's official website to contact HR and confirm any unverified role or sender.",
      }),
      nextSteps: warnings.length
        ? [WARNING_NEXT_STEP, ...NEXT_STEPS.slice(0, 2)]
        : NEXT_STEPS,
    },
  };
}
