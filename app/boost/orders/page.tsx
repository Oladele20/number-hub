import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { panel } from '@/lib/panel';
import Top from '../../Top';
import Nav from '../../Nav';

const FINAL = ['Completed', 'Canceled', 'Failed', 'Partial'];

const badge = (s: string) =>
  s === 'Completed' ? 'b-ok' : s === 'Failed' || s === 'Canceled' ? 'b-bad' : s === 'Partial' ? 'b-warn' : '';
const when = (t: string) =>
  new Date(t).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

async function refreshStatuses(orders: any[]) {
  const open = orders.filter((o) => o.provider_order_id && !FINAL.includes(o.status));
  if (!open.length) return false;
  const sb = service();
  await Promise.allSettled(open.map(async (o) => {
    const s = await panel({ action: 'status', order: o.provider_order_id });
    await sb.rpc('boost_status', {
      p_order: o.id, p_status: String(s.status), p_remains: Number(s.remains ?? 0),
    });
  }));
  return true;
}

export default async function Orders() {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');

  const load = () => supabase.from('boost_orders')
    .select('*, boost_services(name)').eq('user_id', auth.user!.id)
    .order('created_at', { ascending: false }).limit(50);

  let { data: orders } = await load();
  if (await refreshStatuses(orders ?? [])) ({ data: orders } = await load());
  const { data: me } = await supabase.from('profiles').select('is_admin').eq('id', auth.user.id).single();

  return (
    <>
      <Top title="Order history" action={{ href: '/boost', label: 'New order' }} />

      {!orders?.length ? (
        <section className="card">
          <p className="muted" style={{ margin: 0 }}>You have not placed any orders yet.</p>
          <Link href="/boost" className="btn-ghost">Start a Boost order</Link>
        </section>
      ) : (
        <section className="card">
          <div className="ledger">
            {orders.map((o: any) => (
              <div key={o.id} style={{ alignItems: 'flex-start' }}>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span className="line-clamp-2" style={{ display: '-webkit-box', fontWeight: 600 }}>
                    {String(o.boost_services?.name ?? '').split('|')[0].trim()}
                  </span>
                  <span className="muted small" style={{ display: 'block' }}>
                    {o.quantity.toLocaleString()} units, {when(o.created_at)}
                  </span>
                  <span className="muted small" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {o.link}
                  </span>
                  {o.refunded_kobo > 0 && (
                    <span className="small pos" style={{ display: 'block' }}>Refunded {naira(o.refunded_kobo)}</span>
                  )}
                </span>
                <span style={{ textAlign: 'right', flex: 'none' }}>
                  <span className="num" style={{ display: 'block' }}>{naira(o.cost_kobo)}</span>
                  <span className={`badge ${badge(o.status)}`}>{o.status}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <Nav admin={!!me?.is_admin} />
    </>
  );
}
