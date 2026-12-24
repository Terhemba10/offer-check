import { randomUUID } from 'node:crypto';
import { STEP_NAMES, type Run, type RunSummary, type Step, type StepName, type Verdict } from '../shared/types.ts';
import type { Db } from './db.ts';
import { decodeRunInput, encodeRunInput } from './inputData.ts';

export interface CreateRun {
  sessionId: string;
  inputText: string;
  senderEmail: string | null;
  website: string | null;
  jobPostingUrl: string | null;
  company: string | null;
  idempotencyKey: string;
  demoFailStep: StepName | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const toSummary = (r: any, inputText = decodeRunInput(r.input_text).message): RunSummary => ({
  id: r.id,
  company: r.company,
  excerpt: inputText.slice(0, 90),
  status: r.status,
  verdict: r.verdict,
  createdAt: r.created_at.toISOString(),
});

const toStep = (r: any): Step => ({
  name: r.name,
  status: r.status,
  attempts: r.attempts,
  startedAt: r.started_at?.toISOString() ?? null,
  durationMs: r.duration_ms,
  output: r.output,
  evidence: r.evidence ?? [],
  error: r.error,
});

export function createStore(db: Db) {
  async function getRun(id: string, sessionId?: string): Promise<Run | null> {
    const { rows } = await db.query(
      `SELECT * FROM runs WHERE id = $1 AND ($2::text IS NULL OR session_id = $2)`,
      [id, sessionId ?? null],
    );
    const r = rows[0];
    if (!r) return null;
    const inputData = decodeRunInput(r.input_text);
    const steps = await db.query(`SELECT * FROM steps WHERE run_id = $1`, [id]);
    const order = (s: Step) => STEP_NAMES.indexOf(s.name);
    return {
      ...toSummary(r, inputData.message),
      inputText: inputData.message,
      senderEmail: r.sender_email,
      website: r.website,
      jobPostingUrl: inputData.jobPostingUrl,
      demoFailStep: r.demo_fail_step,
      steps: steps.rows.map(toStep).sort((a, b) => order(a) - order(b)),
    };
  }

  return {
    getRun,

    /** Creates the run and its six waiting steps. A repeated key returns the existing run. */
    async createRun(input: CreateRun): Promise<{ id: string; created: boolean }> {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const inserted = await client.query(
          `INSERT INTO runs (id, session_id, input_text, sender_email, website, company, status, idempotency_key, demo_fail_step)
           VALUES ($1,$2,$3,$4,$5,$6,'running',$7,$8)
           ON CONFLICT (session_id, idempotency_key) DO NOTHING RETURNING id`,
          [randomUUID(), input.sessionId, encodeRunInput(input.inputText, input.jobPostingUrl), input.senderEmail,
            input.website, input.company, input.idempotencyKey, input.demoFailStep],
        );
        if (inserted.rows[0]) {
          const id: string = inserted.rows[0].id;
          await client.query(
            `INSERT INTO steps (run_id, name, status) SELECT $1, unnest($2::text[]), 'waiting'`,
            [id, [...STEP_NAMES]],
          );
          await client.query('COMMIT');
          return { id, created: true };
        }
        await client.query('COMMIT');
        const existing = await db.query(`SELECT id FROM runs WHERE session_id = $1 AND idempotency_key = $2`,
          [input.sessionId, input.idempotencyKey]);
        return { id: existing.rows[0].id, created: false };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async listRuns(sessionId: string): Promise<RunSummary[]> {
      const { rows } = await db.query(
        `SELECT * FROM runs WHERE session_id = $1 ORDER BY created_at DESC LIMIT 100`, [sessionId]);
      return rows.map((row) => toSummary(row));
    },

    async deleteRun(id: string, sessionId: string): Promise<boolean> {
      const res = await db.query(`DELETE FROM runs WHERE id = $1 AND session_id = $2`, [id, sessionId]);
      return res.rowCount === 1;
    },

    /** Atomically takes an unfinished run for a retry, so two clicks start only one. */
    async claimForRetry(id: string, sessionId: string): Promise<boolean> {
      const res = await db.query(
        `UPDATE runs SET status = 'running' WHERE id = $1 AND session_id = $2 AND status = 'incomplete'`,
        [id, sessionId]);
      return res.rowCount === 1;
    },

    async stepStarted(runId: string, name: StepName): Promise<void> {
      await db.query(
        `UPDATE steps SET status = 'running', started_at = now(), duration_ms = NULL, error = NULL,
           output = NULL, evidence = NULL WHERE run_id = $1 AND name = $2`,
        [runId, name]);
    },

    async stepAttempt(runId: string, name: StepName): Promise<void> {
      await db.query(`UPDATE steps SET attempts = attempts + 1 WHERE run_id = $1 AND name = $2`, [runId, name]);
    },

    async stepFinished(runId: string, name: StepName, result: {
      status: 'done' | 'warning' | 'failed'; durationMs: number; output?: unknown; evidence?: unknown; error?: string;
    }): Promise<void> {
      await db.query(
        `UPDATE steps SET status = $3, duration_ms = $4, output = $5, evidence = $6, error = $7
         WHERE run_id = $1 AND name = $2`,
        [runId, name, result.status, result.durationMs,
          result.output === undefined ? null : JSON.stringify(result.output),
          result.evidence === undefined ? null : JSON.stringify(result.evidence),
          result.error ?? null]);
    },

    /** Returns true once: the first time the demo failure for this step is claimed. */
    async takeDemoFailure(runId: string, name: StepName): Promise<boolean> {
      const res = await db.query(
        `UPDATE runs SET demo_fail_used = true WHERE id = $1 AND demo_fail_step = $2 AND NOT demo_fail_used`,
        [runId, name]);
      return res.rowCount === 1;
    },

    async setRunCompany(runId: string, company: string | null, website: string | null): Promise<void> {
      await db.query(
        `UPDATE runs SET company = COALESCE(company, $2), website = COALESCE(website, $3) WHERE id = $1`,
        [runId, company, website]);
    },

    async finishRun(runId: string, status: 'complete' | 'incomplete', verdict: Verdict): Promise<void> {
      await db.query(`UPDATE runs SET status = $2, verdict = $3 WHERE id = $1`, [runId, status, verdict]);
    },

    /** Runs left mid-flight by a stopped server. Their finished steps are kept as they are. */
    async recoverInterrupted(): Promise<string[]> {
      await db.query(
        `UPDATE steps SET status = 'failed', error = 'The server restarted while this step was running.'
         WHERE status = 'running'`);
      const { rows } = await db.query(
        `UPDATE runs SET status = 'incomplete', verdict = 'Incomplete' WHERE status = 'running' RETURNING id`);
      return rows.map((r) => r.id);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
