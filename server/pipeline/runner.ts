import type { EventEmitter } from 'node:events';
import { extract } from '../../shared/extract.ts';
import { CHECK_STEPS, VERDICTS, type Extracted, type Run, type StepName } from '../../shared/types.ts';
import type { Store } from '../store.ts';
import { combine } from './report.ts';
import type { CheckResult, Checks } from './types.ts';

export interface RunnerOptions {
  timeouts?: Partial<Record<StepName, number>>;
  attempts?: number;
  backoffMs?: number;
}

const TIMEOUTS: Record<StepName, number> = {
  extract: 5_000, sender_domain: 5_000, domain_age: 12_000, careers_page: 30_000, red_flags: 5_000, report: 5_000,
};

const finished = (status: string) => status === 'done' || status === 'warning';

/** Runs a promise with a deadline, and tells the work to stop when the deadline passes. */
async function withTimeout<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Timed out after ${ms / 1000} s.`);
      controller.abort(err);
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    clearTimeout(timer!);
  }
}

export function createRunner(store: Store, checks: Checks, bus: EventEmitter, options: RunnerOptions = {}) {
  const { attempts = 3, backoffMs = 500 } = options;
  const timeouts = { ...TIMEOUTS, ...options.timeouts };

  /** Returns false if the step failed every attempt. */
  async function runStep(runId: string, name: StepName, work: (signal: AbortSignal) => Promise<CheckResult>) {
    await store.stepStarted(runId, name);
    bus.emit('change', runId);
    const begun = performance.now();
    const forced = await store.takeDemoFailure(runId, name);
    let error = '';
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await store.stepAttempt(runId, name);
      bus.emit('change', runId);
      try {
        if (forced) throw new Error('Demo: this step was forced to fail.');
        const { output, evidence } = await withTimeout(timeouts[name], work);
        await store.stepFinished(runId, name, {
          status: output.outcome === 'warning' && name !== 'report' ? 'warning' : 'done',
          durationMs: Math.round(performance.now() - begun), output, evidence,
        });
        bus.emit('change', runId);
        return true;
      } catch (err) {
        error = err instanceof Error ? err.message || err.name : String(err);
        if (attempt < attempts) await new Promise((r) => setTimeout(r, backoffMs * 3 ** (attempt - 1)));
      }
    }
    await store.stepFinished(runId, name, {
      status: 'failed', durationMs: Math.round(performance.now() - begun), error: error.slice(0, 300),
    });
    bus.emit('change', runId);
    return false;
  }

  const load = async (runId: string): Promise<Run> => {
    const run = await store.getRun(runId);
    if (!run) throw new Error('deleted');
    return run;
  };

  const step = (run: Run, name: StepName) => run.steps.find((s) => s.name === name)!;

  /** Runs every unfinished step. Finished steps are never run again. */
  async function pipeline(runId: string): Promise<void> {
    let run = await load(runId);

    if (!finished(step(run, 'extract').status)) {
      await runStep(runId, 'extract', async () => {
        const info = extract(run.inputText, {
          senderEmail: run.senderEmail, website: run.website, company: run.company,
        });
        const senderFoundInMessage = !run.senderEmail && info.senderEmail !== null;
        return {
          output: {
            outcome: 'info',
            summary: [
              `Company: ${info.company ?? 'not found'}`,
              `Job title: ${info.jobTitle ?? 'not found'}`,
              `Sender domain: ${info.senderDomain ?? 'not given'}${senderFoundInMessage ? ' (sender email found in message)' : ''}`,
              `Website: ${info.website ?? 'not found'}`,
            ].join(' · '),
            extracted: info,
          },
          evidence: [
            ...info.links.map((quote) => ({ label: 'Link', quote })),
            ...info.moneyRequests.map((quote) => ({ label: 'Money request', quote })),
            ...info.documentRequests.map((quote) => ({ label: 'Document or account request', quote })),
          ],
        };
      });
      run = await load(runId);
    }

    const info: Extracted | undefined = step(run, 'extract').output?.extracted;
    if (info) {
      await store.setRunCompany(runId, info.company, info.website);
      // The four checks run side by side. One failing does not stop the others.
      await Promise.all(CHECK_STEPS
        .filter((name) => !finished(step(run, name).status))
        .map((name) => runStep(runId, name, (signal) => checks[name]({
          text: run.inputText, info, signal, jobPostingUrl: run.jobPostingUrl,
        }))));
      run = await load(runId);

      const ready = CHECK_STEPS.every((name) => finished(step(run, name).status));
      if (ready && !finished(step(run, 'report').status)) {
        await runStep(runId, 'report', async () => ({ output: combine(run.steps, run.inputText).output, evidence: [] }));
        run = await load(runId);
      }
    }
    await settle(run);
  }

  async function settle(run: Run): Promise<void> {
    const complete = run.steps.every((s) => finished(s.status));
    // Until the report step has finished, "no warnings" can never be claimed.
    let { verdict } = combine(run.steps, run.inputText);
    if (!complete && verdict === VERDICTS.none) verdict = VERDICTS.incomplete;
    await store.finishRun(run.id, complete ? 'complete' : 'incomplete', verdict);
    bus.emit('change', run.id);
  }

  return {
    execute: pipeline,

    start(runId: string): void {
      pipeline(runId).catch(async (err) => {
        if (err.message === 'deleted') return;
        console.error(`Run ${runId} stopped:`, err);
        try {
          await store.finishRun(runId, 'incomplete', VERDICTS.incomplete);
          bus.emit('change', runId);
        } catch (e) {
          console.error('Could not record the stopped run:', (e as Error).message);
        }
      });
    },

    /** Called once at server start: closes runs a previous process left open. */
    async recover(): Promise<number> {
      const ids = await store.recoverInterrupted();
      for (const id of ids) await settle(await load(id));
      return ids.length;
    },
  };
}
