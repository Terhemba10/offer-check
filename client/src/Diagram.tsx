import { useEffect, useState } from 'react';
import { CHECK_STEPS, STEP_LABELS, STEP_NAMES, type Step, type StepName } from '../../shared/types.ts';

const ABOUT: Record<StepName, string> = {
  extract: 'Finds the company, sender domain, links, job title and any requests for money or documents.',
  sender_domain: "Compares the sender's domain with the company website. Flags free email services and lookalikes.",
  domain_age: 'Asks the public domain registry (RDAP) when the domain was registered.',
  careers_page: 'Opens the website and looks for the job title on its careers page.',
  red_flags: 'Looks for payment requests and pressure, and quotes the exact words.',
  report: 'Combines the results into one verdict.',
};

export const stepLabel = (step: Step) => {
  if (step.output?.outcome === 'unverified' && step.name !== 'report') return "Couldn't verify";
  return { waiting: 'Waiting', running: 'Running', done: 'Done', warning: 'Warning', failed: 'Failed' }[step.status];
};

const tone = (step: Step) => {
  if (step.status === 'done' && step.output?.outcome === 'unverified') return 'unknown';
  return { waiting: 'wait', running: 'run', done: '', warning: 'warn', failed: 'fail' }[step.status];
};

export const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 100 ? 2 : 1)} s`;

/** Time a running step has taken so far. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, []);
  return <> · {seconds(Math.max(0, now - Date.parse(since)))}</>;
}

function Node({ step, number }: { step: Step; number: number }) {
  return (
    <div className={`node ${tone(step)}`} data-step={step.name}>
      <div className="head">
        <b>{number}. {STEP_LABELS[step.name]}</b>
        <span>
          {stepLabel(step)}
          {step.status === 'running' && step.startedAt && <Elapsed since={step.startedAt} />}
          {step.durationMs !== null && step.status !== 'running' && ` · ${seconds(step.durationMs)}`}
        </span>
      </div>
      {!step.output && !step.error && <p>{ABOUT[step.name]}</p>}
      {step.attempts > 1 && <p>Attempts: {step.attempts}</p>}
      {step.output && <p>{step.output.summary}</p>}
      {step.error && <p>{step.error}</p>}
      {step.evidence.length > 0 && (
        <ul>
          {step.evidence.map((item, i) => (
            <li key={i}>
              {item.label}
              {item.quote && <blockquote>{item.quote}</blockquote>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const BLANK: Step[] = STEP_NAMES.map((name) => ({
  name, status: 'waiting', attempts: 0, startedAt: null, durationMs: null, output: null, evidence: [], error: null,
}));

export function Diagram({ steps = BLANK }: { steps?: Step[] }) {
  const find = (name: StepName) => steps.find((s) => s.name === name)!;
  return (
    <div className="flow">
      <Node step={find('extract')} number={1} />
      <div className="parallel">
        {CHECK_STEPS.map((name, i) => <Node key={name} step={find(name)} number={i + 2} />)}
      </div>
      <Node step={find('report')} number={6} />
    </div>
  );
}
