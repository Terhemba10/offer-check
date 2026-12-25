import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { extract } from '../../../shared/extract.ts';
import { MAX_TEXT, STEP_LABELS, STEP_NAMES, type StepName } from '../../../shared/types.ts';
import { api, newKey } from '../api.ts';

interface Fields {
  inputText: string;
  senderEmail: string;
  company: string;
  website: string;
  jobPostingUrl: string;
}

export function NewCheck() {
  const navigate = useNavigate();
  const previous = useLocation().state as Fields | null;
  const [fields, setFields] = useState<Fields>({
    inputText: '', senderEmail: '', company: '', website: '', jobPostingUrl: '', ...previous,
  });
  const [demo, setDemo] = useState(false);
  const [demoStep, setDemoStep] = useState<StepName>('careers_page');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // The same key is sent until the form changes, so a repeated submit cannot make a second run.
  const key = useRef(newKey());
  const inFlight = useRef(false);

  const found = useMemo(() => extract(fields.inputText, { senderEmail: fields.senderEmail }),
    [fields.inputText, fields.senderEmail]);

  const set = (name: keyof Fields) => (e: { target: { value: string } }) => {
    key.current = newKey();
    setFields((f) => ({ ...f, [name]: e.target.value }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError('');
    try {
      const { id } = await api.create({
        ...fields, idempotencyKey: key.current, demoFailStep: demo ? demoStep : null,
      });
      navigate(`/how-it-works/${id}`);
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
      inFlight.current = false;
    }
  }

  const hint = (value: string | null) => (value ? `Found: ${value}` : 'Not found in the message');

  return (
    <form className="column" onSubmit={submit}>
      <h2>New check</h2>
      <div className="panel notice warn">Do not paste passport, ID or bank numbers. Remove them first.</div>
      <div className="field">
        <label htmlFor="text">Recruiter message or offer letter</label>
        <textarea id="text" required maxLength={MAX_TEXT} value={fields.inputText} onChange={set('inputText')} />
      </div>
      <div className="field">
        <label htmlFor="email">Sender's email address (if you have it)</label>
        <input id="email" type="email" value={fields.senderEmail} onChange={set('senderEmail')}
          placeholder={found.senderEmail ? `Found in message: ${found.senderEmail}` : 'name@company.com'} />
      </div>
      <p className="muted field">Check what was found, and type over it if it is wrong.</p>
      <div className="field">
        <label htmlFor="company">Company name</label>
        <input id="company" type="text" maxLength={100} value={fields.company} onChange={set('company')}
          placeholder={hint(found.company)} />
      </div>
      <div className="field">
        <label htmlFor="website">Company website</label>
        <input id="website" type="text" maxLength={300} value={fields.website} onChange={set('website')}
          placeholder={hint(found.website)} inputMode="url" />
        <p className="muted">Best: find the employer's official website yourself and enter it here. A link in the message can be fake.</p>
      </div>
      <div className="field">
        <label htmlFor="jobPostingUrl">Link to the job posting (optional)</label>
        <input id="jobPostingUrl" type="text" maxLength={2000} value={fields.jobPostingUrl}
          onChange={set('jobPostingUrl')} placeholder="https://…" inputMode="url" />
        <p className="muted">We only open links on the employer's site or on a job board linked from that site.</p>
      </div>

      <div className="panel demo">
        <label className="row">
          <input type="checkbox" checked={demo} onChange={(e) => { key.current = newKey(); setDemo(e.target.checked); }} />
          Demo: force one step to fail once, to show recovery
        </label>
        {demo && (
          <select aria-label="Step to fail" className="field" value={demoStep}
            onChange={(e) => { key.current = newKey(); setDemoStep(e.target.value as StepName); }}>
            {STEP_NAMES.map((name) => <option key={name} value={name}>{STEP_LABELS[name]}</option>)}
          </select>
        )}
      </div>

      {error && <div className="panel notice fail" role="alert">{error}</div>}
      <p className="field">
        <button className="btn primary" disabled={sending || !fields.inputText.trim()}>
          {sending ? 'Starting…' : 'Run the check'}
        </button>
      </p>
    </form>
  );
}
