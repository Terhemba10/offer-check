import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { VERDICTS, type RunSummary } from '../../../shared/types.ts';
import { api } from '../api.ts';

const tone = (run: RunSummary) => {
  if (run.status === 'running') return 'run';
  return run.verdict === VERDICTS.warning ? 'warn' : run.verdict === VERDICTS.none ? '' : 'unknown';
};

export function History() {
  const [runs, setRuns] = useState<RunSummary[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    api.list().then(setRuns).catch((err: Error) => setError(err.message));
  }, []);

  async function remove(run: RunSummary) {
    if (!window.confirm('Delete this check and its message? This cannot be undone.')) return;
    try {
      await api.remove(run.id);
      setRuns((current) => current?.filter((r) => r.id !== run.id));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <h2>History</h2>
      <p className="muted">Only checks made in this browser.</p>
      {error && <div className="panel notice fail column" role="alert">{error}</div>}
      {runs?.length === 0 && <p className="panel column">No checks yet. <Link to="/check"><b>Check an offer</b></Link>.</p>}
      <div className="list">
        {runs?.map((run) => (
          <div key={run.id} className={`node ${tone(run)}`}>
            <Link to={`/how-it-works/${run.id}`}>
              <b>{run.company ?? run.excerpt}</b>
              <div className="muted">{run.status === 'running' ? 'Running' : run.verdict}</div>
              <div className="muted">{new Date(run.createdAt).toLocaleString()}</div>
            </Link>
            <button className="btn small danger" onClick={() => remove(run)}>Delete</button>
          </div>
        ))}
      </div>
    </>
  );
}
