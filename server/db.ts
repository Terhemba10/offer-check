import pg from 'pg';

export type Db = pg.Pool;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id uuid PRIMARY KEY,
  session_id text NOT NULL,
  input_text text NOT NULL,
  sender_email text,
  website text,
  job_posting_url text,
  company text,
  status text NOT NULL CHECK (status IN ('running','complete','incomplete')),
  verdict text,
  idempotency_key text NOT NULL,
  demo_fail_step text,
  demo_fail_used boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS runs_session_created ON runs (session_id, created_at DESC);
CREATE TABLE IF NOT EXISTS steps (
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('waiting','running','done','warning','failed')),
  attempts integer NOT NULL DEFAULT 0,
  started_at timestamptz,
  duration_ms integer,
  output jsonb,
  evidence jsonb,
  error text,
  UNIQUE (run_id, name)
);
ALTER TABLE runs ADD COLUMN IF NOT EXISTS job_posting_url text;
`;

export async function createDb(connectionString: string): Promise<Db> {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // An idle connection dropping must not crash the server.
  pool.on('error', (err) => console.error('Database connection error:', err.message));
  await pool.query(SCHEMA);
  return pool;
}
