import { createHmac, timingSafeEqual } from 'crypto';

const BASE = 'https://api.paystack.co';

async function call(path: string, init?: RequestInit) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error('Payments are not set up yet.');
  const res = await fetch(BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
  });
  const json = await res.json().catch(() => null);
  if (!json?.status) throw new Error(json?.message ?? 'Paystack did not answer. Try again.');
  return json.data;
}

export function startPayment(p: { email: string; amountKobo: number; reference: string; callbackUrl: string }) {
  return call('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email: p.email,
      amount: p.amountKobo,
      reference: p.reference,
      callback_url: p.callbackUrl,
      currency: 'NGN',
    }),
  }) as Promise<{ authorization_url: string }>;
}

// Always ask Paystack directly. Never trust amounts or status sent by the browser.
export function checkPayment(reference: string) {
  return call('/transaction/verify/' + encodeURIComponent(reference)) as Promise<{
    status: string; amount: number; currency: string; reference: string;
  }>;
}

export function validSignature(rawBody: string, signature: string | null) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key || !signature) return false;
  const expected = createHmac('sha512', key).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
