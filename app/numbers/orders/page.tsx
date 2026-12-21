import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { cancelAndRefund, settle } from '@/lib/numbers';
import Top from '../../Top';
import Nav from '../../Nav';
import AutoRefresh from '../AutoRefresh';
import CopyButton from '../CopyButton';

const LABEL: Record<string, string> = {
  Waiting: 'Waiting for code', Completed: 'Code received', Refunded: 'Refunded', Pending: 'Confirming',
};
const badge = (s: string) => (s === 'Completed' ? 'b-ok' : s === 'Waiting' ? 'b-warn' : s === 'Refunded' ? 'b-bad' : '');
const when = (t: string) => new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' });

async function cancel(form: FormData) {
  'use server';
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');
  const { data: o } = await supabase.from('number_orders')
    .select('id,provider,provider_id,expires_at,status').eq('id', Number(form.get('id'))).eq('user_id', auth.user.id).single();
  if (!o || o.status !== 'Waiting') redirect('/numbers/orders');
  await cancelAndRefund(o);
  const { data: after } = await service().from('number_orders').select('status').eq('id', o.id).single();
  redirect('/numbers/orders?msg=' + encodeURIComponent(
    after?.status === 'Refunded'
      ? 'Cancelled. Your money was returned to your wallet.'
      : 'The provider could not cancel this number yet. Try again in a minute.',
  ));
}

export default async function NumberOrders({ searchParams }: { searchParams: { msg?: string } }) {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');

  const load = () => supabase.from('number_orders')
    .select('*, number_services(name,country_code)').eq('user_id', auth.user!.id)
    .order('created_at', { ascending: false }).limit(30);

  let { data: orders } = await load();
  const waiting = (orders ?? []).filter((o) => o.status === 'Waiting');
  if (waiting.length) {
    await Promise.allSettled(waiting.map((o) => settle(o)));
    ({ data: orders } = await load());
  }
  const stillWaiting = (orders ?? []).some((o) => o.status === 'Waiting');
  const { data: me } = await supabase.from('profiles').select('is_admin').eq('id', auth.user.id).single();

  return (
    <>
      <Top title="My numbers" action={{ href: '/numbers', label: 'Buy a number' }} />
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}
      {stillWaiting && <AutoRefresh />}

      {!orders?.length && (
        <section className="card">
          <p className="muted" style={{ margin: 0 }}>You have not bought a number yet.</p>
          <Link href="/numbers" className="btn-ghost">Buy your first number</Link>
        </section>
      )}

      {orders?.map((o: any) => {
        const mins = Math.max(0, Math.ceil((new Date(o.expires_at).getTime() - Date.now()) / 60000));
        return (
          <section key={o.id} className="card">
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <span style={{ minWidth: 0, fontWeight: 600 }}>{o.number_services?.name}</span>
              <span className={`badge ${badge(o.status)}`} style={{ flex: 'none' }}>{LABEL[o.status] ?? o.status}</span>
            </div>
            {o.phone && (
              <div className="row">
                <b className="display num" style={{ fontSize: '1.35rem' }}>{o.phone}</b>
                <CopyButton text={o.phone} />
              </div>
            )}
            {o.status === 'Completed' && (
              <div className="total">
                <span className="muted small">Your code</span>
                <span className="row">
                  <b>{o.sms_code}</b>
                  <CopyButton text={String(o.sms_code)} />
                </span>
              </div>
            )}
            {o.status === 'Waiting' && (
              <>
                <p className="muted small" style={{ margin: 0 }}>
                  Waiting for the code. This page updates by itself. About {mins} min left before the number is cancelled and refunded.
                </p>
                <form action={cancel}>
                  <input type="hidden" name="id" value={o.id} />
                  <button className="btn-ghost">Cancel and refund</button>
                </form>
              </>
            )}
            {o.status === 'Pending' && (
              <p className="muted small" style={{ margin: 0 }}>We are confirming this order with the provider. If no number appears, it will be refunded.</p>
            )}
            {o.status === 'Refunded' && (
              <p className="small pos" style={{ margin: 0 }}>Refunded {naira(o.refunded_kobo)} to your wallet.</p>
            )}
            <p className="muted small" style={{ margin: 0 }}>Bought {when(o.created_at)} for {naira(o.cost_kobo)}</p>
          </section>
        );
      })}

      <Nav admin={!!me?.is_admin} />
    </>
  );
}
