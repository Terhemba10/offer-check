import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import {
  ADVICE, NEXT_STEPS, STEP_LABELS, VERDICTS, WARNING_NEXT_STEP, type Run,
} from '../../../shared/types.ts';
import { api } from '../api.ts';
import { Diagram } from '../Diagram.tsx';
import { useRun } from '../useRun.ts';

export function HowItWorks() {
  const { id } = useParams();
  return id ? <LiveRun id={id} /> : <Latest />;
}

/** Without a chosen check, show the newest one, or the empty diagram. */
function Latest() {
  const [latest, setLatest] = useState<string | null>();
  useEffect(() => {
    api.list().then((runs) => setLatest(runs[0]?.id ?? null)).catch(() => setLatest(null));
  }, []);
  if (latest === undefined) return <h2>How it works</h2>;
  if (latest) return <Navigate to={`/how-it-works/${latest}`} replace />;
  return (
    <>
      <h2>How it works</h2>
      <p className="muted">These are the steps. Run a check to watch them happen live.</p>
      <Diagram />
      <p className="field"><Link to="/check" className="btn primary">Check an offer</Link></p>
    </>
  );
}

function Verdict({ run }: { run: Run }) {
  const [copyStatus, setCopyStatus] = useState('');
  if (run.status === 'running') {
    return <div className="panel notice column" role="status">Checking… results appear below as each step finishes.</div>;
  }
  const failed = run.steps.filter((s) => s.status === 'failed').map((s) => STEP_LABELS[s.name]);
  const unverified = run.steps.find((s) => s.name === 'report')?.output?.missing
    ?? run.steps.filter((s) => s.output?.outcome === 'unverified' && s.name !== 'report').map((s) => STEP_LABELS[s.name]);
  const hasWarnings = run.steps.some((step) => step.status === 'warning' || step.output?.outcome === 'warning');
  const nextSteps = run.steps.find((s) => s.name === 'report')?.output?.nextSteps
    ?? (hasWarnings ? [WARNING_NEXT_STEP, ...NEXT_STEPS.slice(0, 2)] : NEXT_STEPS);
  const extracted = run.steps.find((s) => s.name === 'extract')?.output?.extracted;
  const confirmationMessage =
    `Hello, I received a message from ${extracted?.senderEmail ?? run.senderEmail ?? '[sender email]'} about the ` +
    `${extracted?.jobTitle ? `"${extracted.jobTitle}"` : '[job title]'} role at ${run.company ?? 'your company'}. ` +
    'Could your official HR team confirm that this role is open, that this sender is authorized, and that no payment is required to apply or start? Thank you.';
  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(confirmationMessage);
      setCopyStatus('Message copied.');
    } catch {
      setCopyStatus('Copy was unavailable. Select the message above and copy it.');
    }
  }
  const tone = run.verdict === VERDICTS.warning ? 'warn' : run.verdict === VERDICTS.none ? 'ok' : '';
  return (
    <div className={`panel notice ${tone} column report-panel`} role="status">
      <h2>{run.verdict}</h2>
      {failed.length > 0 && <p>Did not finish: {failed.join(', ')}. A failed check is not a pass.</p>}
      {failed.length === 0 && unverified.length > 0 && <p>Couldn't verify: {unverified.join(', ')}.</p>}
      {ADVICE.map((line) => <p key={line}><b>{line}</b></p>)}
      {nextSteps.length > 0 && (
        <section className="report-section">
          <h3>Next steps</h3>
          <ol>{nextSteps.map((step) => <li key={step}>{step}</li>)}</ol>
        </section>
      )}
      <section className="report-section">
        <b>Message for the employer's official HR contact</b>
        <blockquote>{confirmationMessage}</blockquote>
        <button className="btn small" type="button" onClick={copyMessage}>Copy confirmation message</button>
        {copyStatus && <span className="muted" role="status"> {copyStatus}</span>}
      </section>
    </div>
  );
}

function LiveRun({ id }: { id: string }) {
  const { run, error, reload } = useRun(id);
  const [busy, setBusy] = useState(false);
  const [retryError, setRetryError] = useState('');

  async function retry() {
    setBusy(true);
    setRetryError('');
    try {
      await api.retry(id);
      reload();
    } catch (err) {
      setRetryError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>How it works</h2>
      {run && (
        <p className="muted">
          Live run from {new Date(run.createdAt).toLocaleString()}{run.company ? ` · ${run.company}` : ''}
        </p>
      )}
      {run?.demoFailStep && (
        <p><span className="sample">Demo mode: "{STEP_LABELS[run.demoFailStep]}" is forced to fail once</span></p>
      )}
      {error && <div className="panel notice fail column" role="alert">{error}</div>}
      {run && <Verdict run={run} />}
      {run && <Diagram steps={run.steps} />}
      {run?.status === 'incomplete' && (
        <p className="field"><button className="btn primary" onClick={retry} disabled={busy}>Retry failed steps</button></p>
      )}
      {retryError && <p className="panel notice fail column" role="alert">{retryError}</p>}
      {run && run.status !== 'running' && (
        <p className="field">
          <Link
            to="/check"
            className="btn small"
            state={{
              inputText: run.inputText, senderEmail: run.senderEmail ?? '',
              company: run.company ?? '', website: run.website ?? '', jobPostingUrl: run.jobPostingUrl ?? '',
            }}
          >
            Correct the company or website and check again
          </Link>
        </p>
      )}
    </>
  );
}
