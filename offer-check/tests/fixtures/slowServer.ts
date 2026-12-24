// A real server process whose careers check never finishes, so a test can kill it mid-run.
import { startServer, MESSAGE } from '../helpers.ts';

const server = await startServer({
  checks: { careers_page: () => new Promise(() => {}) },
  runner: { timeouts: { careers_page: 600_000 } },
});
const client = server.client();
const { id } = await client.create({ inputText: MESSAGE });
for (;;) {
  const run = await server.store.getRun(id);
  const others = run!.steps.filter((s) => !['careers_page', 'report'].includes(s.name));
  const hanging = run!.steps.find((s) => s.name === 'careers_page')!;
  if (others.every((s) => s.status === 'done' || s.status === 'warning') && hanging.status === 'running') break;
  await new Promise((r) => setTimeout(r, 20));
}
process.send!({ id, cookie: client.cookie() });
