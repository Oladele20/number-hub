import { syncLive } from './actions';
import { syncServer2 } from './actions2';
export const maxDuration = 60;
import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { vx } from '@/lib/viamoxy';
import { svBalance } from '@/lib/smsverify';
import Top from '../../Top';
import Nav from '../../Nav';

const country = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

async function guard() {
  const supabase = db();
  const { data } = await supabase.auth.getUser();
  const { data: isAdmin } = await supabase.rpc('is_admin');
  if (!data.user || !isAdmin) redirect('/dashboard');
  return supabase;
}

const serverOf = (v: unknown) => (v === 'server2' ? 'server2' : 'server1');

function done(msg: string, s = 'server1'): never {
  revalidatePath('/admin/numbers');
  redirect(`/admin/numbers?s=${s}&msg=` + encodeURIComponent(msg));
}

async function setActive(form: FormData) {
  'use server';
  const supabase = await guard();
  const p = serverOf(form.get('p'));
  const column = form.get('by') === 'category' ? 'category' : 'country_code';
  const on = form.get('on') === '1';
  const { data, error } = await supabase.from('number_services')
    .update({ active: on }).eq('provider', p).eq(column, String(form.get('value'))).select('id');
  done(error ? error.message : `${on ? 'Switched on' : 'Switched off'} ${data?.length ?? 0} numbers`, p);
}

async function saveSettings(form: FormData) {
  'use server';
  const supabase = await guard();
  const { error } = await supabase.from('settings').update({
    numbers_on: form.has('numbers_on'),
    number_markup_pct: Number(form.get('markup')),
  }).eq('id', 1);
  done(error ? error.message : 'Saved', serverOf(form.get('s')));
}

async function refundOrder(form: FormData) {
  'use server';
  await guard();
  await service().rpc('number_refund', { p_order: Number(form.get('id')) });
  done('Refunded to the customer.', serverOf(form.get('s')));
}

type Group = { grp: string; total: number; on_count: number };

function GroupList({ title, by, p, rows, label }: { title: string; by: string; p: string; rows: Group[]; label: (g: string) => string }) {
  return (
    <section className="card">
      <h2 className="section-title">{title}</h2>
      {!rows.length && <p className="muted small" style={{ margin: 0 }}>Nothing yet. Tap Sync first.</p>}
      <div className="ledger">
        {rows.map((g) => (
          <form key={g.grp} action={setActive}>
            <input type="hidden" name="p" value={p} />
            <input type="hidden" name="by" value={by} />
            <input type="hidden" name="value" value={g.grp} />
            <span style={{ minWidth: 0 }}>
              {label(g.grp)}
              <span className="muted small" style={{ display: 'block' }}>{g.on_count} of {g.total} on</span>
            </span>
            <span className="row" style={{ gap: '0.5rem', flex: 'none' }}>
              <button className="btn-sm" name="on" value="1">All on</button>
              <button className="btn-sm" name="on" value="0">All off</button>
            </span>
          </form>
        ))}
      </div>
    </section>
  );
}

export default async function AdminNumbers({ searchParams }: { searchParams: { msg?: string; s?: string } }) {
  const supabase = await guard();
  const s = serverOf(searchParams.s);
  const [{ data: cfg }, { data: countries }, { data: servers }, { data: stuck }] = await Promise.all([
    supabase.from('settings').select('*').single(),
    supabase.rpc('number_groups', { kind: 'country', p_provider: s }),
    supabase.rpc('number_groups', { kind: 'category', p_provider: s }),
    supabase.from('number_orders').select('id,cost_kobo,created_at').eq('status', 'Pending')
      .order('created_at').limit(20),
  ]);

  let costs: any[] = [];
  if (s === 'server2') {
    const { data } = await supabase.from('number_costs')
      .select('order_id,cost_ngn,number_orders(cost_kobo)').order('order_id', { ascending: false }).limit(10);
    costs = data ?? [];
  }

  let balance = 'Could not load';
  try {
    if (s === 'server2') {
      balance = naira(Math.round((await svBalance()) * 100));
    } else {
      const b = await vx('/balance');
      balance = `${b.balance} ${b.currency ?? ''}`;
    }
  } catch {}

  const cs = ((countries ?? []) as Group[]).map((g) => ({ ...g, total: Number(g.total), on_count: Number(g.on_count) }))
    .sort((a, b) => country(a.grp).localeCompare(country(b.grp)));
  const ss = ((servers ?? []) as Group[]).map((g) => ({ ...g, total: Number(g.total), on_count: Number(g.on_count) }));
  const total = cs.reduce((a, g) => a + g.total, 0);
  const on = cs.reduce((a, g) => a + g.on_count, 0);

  return (
    <>
      <Top title="Number services" />
      <Link href="/admin" className="link" style={{ justifySelf: 'start' }}>Back to admin</Link>
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}

      <div className="chips">
        <Link href="/admin/numbers?s=server1" className={s === 'server1' ? 'chip on' : 'chip'}>Server 1</Link>
        <Link href="/admin/numbers?s=server2" className={s === 'server2' ? 'chip on' : 'chip'}>Server 2</Link>
      </div>

      <section className="stats">
        <div className="stat"><b>{balance}</b><span className="muted small">Provider balance</span></div>
        <div className="stat"><b>{on} of {total}</b><span className="muted small">Numbers switched on</span></div>
      </section>

      <form action={s === 'server2' ? syncServer2 : syncLive} className="card">
        <p className="muted small" style={{ margin: 0 }}>
          Pull the latest countries, apps and prices from {s === 'server2' ? 'Server 2' : 'Server 1'}. New numbers start switched off.
        </p>
        <button className="btn-ghost">Sync {s === 'server2' ? 'Server 2' : 'Server 1'}</button>
      </form>

      <form action={saveSettings} className="card">
        <input type="hidden" name="s" value={s} />
        <h2 className="section-title">Pricing and access (both servers)</h2>
        <label className="row">
          <span>Numbers are open to customers</span>
          <input className="switch" type="checkbox" name="numbers_on" defaultChecked={cfg?.numbers_on} />
        </label>
        <label className="field">
          Your markup (%)
          <input className="input" name="markup" type="number" step="any" min={0} defaultValue={cfg?.number_markup_pct} required />
          <span className="small">Added on top of the provider price. Both are in naira.</span>
        </label>
        <button className="btn">Save</button>
      </form>

      {s === 'server2' && (
        <section className="card">
          <h2 className="section-title">Cost check</h2>
          <p className="muted small" style={{ margin: 0 }}>
            What the customer paid, against what Server 2 charged you. If the amount on the right is ever negative, switch that country off and tell me.
          </p>
          {!costs.length && <p className="muted small" style={{ margin: 0 }}>No Server 2 orders yet.</p>}
          <div className="ledger">
            {costs.map((c) => {
              const paid = Number(c.number_orders?.cost_kobo ?? 0) / 100;
              const cost = Number(c.cost_ngn);
              const left = paid - cost;
              return (
                <div key={c.order_id}>
                  <span>
                    Order #{c.order_id}
                    <span className="muted small" style={{ display: 'block' }}>Paid {naira(paid * 100)}, cost {naira(cost * 100)}</span>
                  </span>
                  <span className={`num ${left >= 0 ? 'pos' : 'neg'}`}>{left >= 0 ? '+' : ''}{naira(Math.round(left * 100))}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!!stuck?.length && (
        <section className="card">
          <h2 className="section-title">Orders to check</h2>
          <p className="muted small" style={{ margin: 0 }}>
            These were paid for but the provider never confirmed a number. Check your provider account first. If nothing was bought there, refund the customer.
          </p>
          <div className="ledger">
            {stuck.map((o: any) => (
              <form key={o.id} action={refundOrder}>
                <input type="hidden" name="id" value={o.id} />
                <input type="hidden" name="s" value={s} />
                <span>Order #{o.id}<span className="muted small" style={{ display: 'block' }}>{naira(o.cost_kobo)}</span></span>
                <button className="btn-sm">Refund customer</button>
              </form>
            ))}
          </div>
        </section>
      )}

      <GroupList title="Countries" by="country" p={s} rows={cs} label={country} />
      <GroupList title="Provider servers" by="category" p={s} rows={ss} label={(g) => g || 'Unnamed'} />

      <Nav admin />
    </>
  );
}
