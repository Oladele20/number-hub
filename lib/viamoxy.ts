// Only a clear "success: false" answer from the provider counts as a refusal.
// Timeouts and unreadable replies are ambiguous: the order may exist on their side.
export class VxError extends Error {}

export async function vx(path: string, init: { method?: string; body?: unknown } = {}) {
  const base = process.env.VIAMOXY_API_URL;
  const key = process.env.VIAMOXY_API_KEY;
  if (!base || !key) throw new VxError('The number provider is not set up yet');
  const res = await fetch(base.replace(/\/$/, '') + path, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json();
  if (!json || json.success === false) throw new VxError(String(json?.error ?? 'Provider error'));
  return json.data;
}
