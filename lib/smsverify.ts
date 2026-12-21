// SMSVerify answers in plain text ("ACCESS_NUMBER:123:+1555...") or JSON for lists.
// A recognised refusal (BAD_KEY, NO_BALANCE ...) is an SvError. Timeouts and unreadable
// replies are plain Errors: the order may exist on their side, so we never auto-refund those.
export class SvError extends Error {}

export const SV_SERVER = process.env.SMSVERIFY_SERVER_ID ?? '43';
const REFUSAL = /^(BAD|NO|WRONG|ERROR)(_[A-Z]+)*$/;

async function raw(path: string, params: Record<string, string | number> = {}) {
  const base = process.env.SMSVERIFY_API_URL;
  const key = process.env.SMSVERIFY_API_KEY;
  if (!base || !key) throw new SvError('The number provider is not set up yet');
  const u = new URL(base.replace(/\/$/, '') + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  u.searchParams.set('api_key', key);
  try {
    const res = await fetch(u.toString(), { cache: 'no-store', signal: AbortSignal.timeout(25000) });
    return (await res.text()).trim();
  } catch {
    // Never pass the original error on: it could contain the address with the key in it.
    throw new Error('Could not reach the number provider');
  }
}

export async function svJson(path: string, params: Record<string, string | number> = {}) {
  const t = await raw(path, params);
  let j: any;
  try {
    j = JSON.parse(t);
  } catch {
    if (REFUSAL.test(t)) throw new SvError(t);
    throw new Error('Unreadable reply from the number provider');
  }
  if (j?.status !== 'success') throw new SvError(String(j?.message ?? j?.error ?? j?.status ?? 'Provider error'));
  return j;
}

export async function svBalance() {
  const t = await raw('/balance');
  const m = /^ACCESS_BALANCE:\s*([0-9.]+)$/.exec(t);
  if (!m) {
    if (REFUSAL.test(t)) throw new SvError(t);
    throw new Error('Unreadable balance reply');
  }
  return Number(m[1]);
}

export async function svBuy(country: string, code: string) {
  const t = await raw('/get-number', { country, service: code });
  const m = /^ACCESS_NUMBER:([^:]+):(.+)$/.exec(t);
  if (m) return { id: m[1].trim(), phone: m[2].trim() };
  if (REFUSAL.test(t)) throw new SvError(t);
  throw new Error('Unreadable reply when buying a number');
}

export async function svStatus(id: string): Promise<{ state: 'wait' | 'ok' | 'cancel' | 'unknown'; code?: string }> {
  const t = await raw('/status', { id });
  if (t === 'STATUS_WAIT_CODE') return { state: 'wait' };
  if (t === 'STATUS_CANCEL') return { state: 'cancel' };
  const m = /^STATUS_OK:(.+)$/.exec(t);
  if (m) return { state: 'ok', code: m[1].trim() };
  return { state: 'unknown' };
}

export function svCancel(id: string) {
  return raw('/set-status', { id, status: 8 });
}

// Lowest listed price for an app in a country right now, or null if it is not listed.
export async function svCheapest(country: string, code: string) {
  const j = await svJson('/services', { server_id: SV_SERVER, country });
  const prices = ((j.services ?? []) as any[])
    .filter((s) => s.code === code)
    .map((s) => Number(s.price))
    .filter((n) => Number.isFinite(n));
  return prices.length ? Math.min(...prices) : null;
}
