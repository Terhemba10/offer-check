import type { NewRunInput, Run, RunSummary } from '../../shared/types.ts';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'The server could not do that. Please try again.');
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  create: (input: NewRunInput) => request<{ id: string }>('/api/runs', { method: 'POST', body: JSON.stringify(input) }),
  list: () => request<RunSummary[]>('/api/runs'),
  get: (id: string) => request<Run>(`/api/runs/${encodeURIComponent(id)}`),
  retry: (id: string) => request<{ id: string }>(`/api/runs/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
  remove: (id: string) => request<void>(`/api/runs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** Some browsers only offer crypto.randomUUID over HTTPS, so build the key by hand. */
export const newKey = () =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
