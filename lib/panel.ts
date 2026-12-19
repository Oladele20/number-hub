export class PanelError extends Error {}

export async function panel(params: Record<string, string>) {
  const url = process.env.PANEL_API_URL;
  const key = process.env.PANEL_API_KEY;
  if (!url || !key) throw new PanelError('Panel is not configured');
  const res = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams({ key, ...params }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json();
  if (data && data.error) throw new PanelError(String(data.error));
  return data;
}
