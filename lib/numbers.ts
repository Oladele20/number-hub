import { service } from './service';
import { vx, VxError } from './viamoxy';
import { svStatus, svCancel } from './smsverify';

const DEAD = ['cancelled', 'canceled', 'expired', 'failed', 'refunded'];

export type NumberOrder = { id: number; provider?: string; provider_id: string | null; expires_at: string };

// Ask the provider about an order and update ours. Returns true if it is now settled.
async function recheck(o: NumberOrder) {
  if (!o.provider_id) return false;
  const sb = service();

  if (o.provider === 'server2') {
    const st = await svStatus(o.provider_id);
    if (st.state === 'ok' && st.code) {
      await sb.rpc('number_code', { p_order: o.id, p_code: st.code });
      return true;
    }
    if (st.state === 'cancel') {
      await sb.rpc('number_refund', { p_order: o.id });
      return true;
    }
    return false;
  }

  const d = await vx(`/orders?order_id=${encodeURIComponent(o.provider_id)}`);
  const row = Array.isArray(d) ? d[0] : d;
  if (row?.smsCode) {
    await sb.rpc('number_code', { p_order: o.id, p_code: String(row.smsCode) });
    return true;
  }
  if (DEAD.includes(String(row?.status ?? '').toLowerCase())) {
    await sb.rpc('number_refund', { p_order: o.id });
    return true;
  }
  return false;
}

// Cancel with the provider. Only a confirmed cancel refunds the customer.
export async function cancelAndRefund(o: NumberOrder) {
  if (!o.provider_id) return;

  if (o.provider === 'server2') {
    try {
      await svCancel(o.provider_id);
      await recheck(o); // refunds only if the provider now reports the order as cancelled
    } catch {}
    return;
  }

  try {
    await vx(`/orders/${encodeURIComponent(o.provider_id)}/cancel`, { method: 'POST' });
    await service().rpc('number_refund', { p_order: o.id });
  } catch (e) {
    if (e instanceof VxError) {
      try { await recheck(o); } catch {}
    }
  }
}

// Called each time a waiting order is viewed: pick up the code, or cancel once it is overdue.
export async function settle(o: NumberOrder) {
  try {
    if (await recheck(o)) return;
  } catch {
    return;
  }
  if (new Date(o.expires_at).getTime() < Date.now()) await cancelAndRefund(o);
}
