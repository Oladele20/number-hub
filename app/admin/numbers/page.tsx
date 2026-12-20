import { syncLive } from './actions';
export const maxDuration = 60;
import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { vx } from '@/lib/viamoxy';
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

function done(msg: string): never {
  revalidatePath('/admin/numbers');
  redirect('/admin/numbers?msg=' + encodeURIComponent(msg));
}

async function sync() {
  'use server';
  await guard();
  const started = new Date().toISOString();
  const found = new Map<number, any>();
  try {
    let firstSeen = '';
    for (let page = 1; page <= 30; page++) {
      const d = await vx(`/services?page=${page}&limit=200`);
      const arr: any[] = Array.isArray(d) ? d : [];
      if (!arr.length) break;
      const first = String(arr[0].id);
      if (page > 1 && first === firstSeen) break;
      if (page === 1) firstSeen = first;
      for (const s of arr) {
        if (s.type !== 'sms' || !s.serviceKey || !s.countryCode) continue;
        found.set(Number(s.id), {
          id: Number(s.id), service_key: String(s.serviceKey), name: String(s.name),
          country_code: String(s.countryCode), category: String(s.category?.name ?? ''),
          price_ngn: Number(s.price), in_stock: !!s.inStock, updated_at: new Date().toISOString(),
        });
      }
      if (arr.length < 200) break;
    }
  } catch (e: any) {
    return done('Sync failed: ' + e.message);
  }
  const rows = Array.from(found.values());
  if (!rows.length) return done('The provider returned no number services.');
  const sb = service();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('number_services').upsert(rows.slice(i, i + 500));
    if (error) return done('Sync failed: ' + error.message);
  }
  await sb.from('number_services').update({ in_stock: false }).lt('updated_at', started);
  done(`Synced ${rows.length} numbers. New ones start switched off.`);
}

async function setActive(form: FormData) {
  'use server';
  const supabase = await guard();
  const column = form.get('by') === 'category' ? 'category' : 'country_code';
  const on = form.get('on') === '1';
  const { data, error } = await supabase.from('number_services')
    .update({ active: on }).eq(column, String(form.get('value'))).select('id');
  done(error ? error.message : `${on ? 'Switched on' : 'Switched off'} ${data?.length ?? 0} numbers`);
}

async function saveSettings(form: FormData) {
  'use server';
  const supabase = await guard();
  const { error } = await supabase.from('settings').update({
    numbers_on: form.has('numbers_on'),
    number_markup_pct: Number(form.get('markup')),
  }).eq('id', 1);
  done(error ? error.message : 'Saved');
}

async function refundOrder(form: FormData) {
  'use server';
  await guard();
  await service().rpc('number_refund', { p_order: Number(form.get('id')) });
  done('Refunded to the customer.');
}

type Group = { grp: string; total: number; on_count: number };

function GroupList({ title, by, rows, label }: { title: string; by: string; rows: Group[]; label: (g: string) => string }) {
  return (
    <section className="card">
      <h2 className="section-title">{title}</h2>
      {!rows.length && <p className="muted small" style={{ margin: 0 }}>Nothing yet. Tap Sync from provider first.</p>}
      <div className="ledger">
        {rows.map((g) => (
          <form key={g.grp} action={setActive}>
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

export default async function AdminNumbers({ searchParams }: { searchParams: { msg?: string } }) {
  const supabase = await guard();
  const [{ data: cfg }, { data: countries }, { data: servers }, { data: stuck }] = await Promise.all([
    supabase.from('settings').select('*').single(),
    supabase.rpc('number_groups', { kind: 'country' }),
    supabase.rpc('number_groups', { kind: 'category' }),
    supabase.from('number_orders').select('id,cost_kobo,created_at').eq('status', 'Pending')
      .order('created_at').limit(20),
  ]);
  let balance = 'Could not load';
  try {
    const b = await vx('/balance');
    balance = `${b.balance} ${b.currency ?? ''}`;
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

      <section className="stats">
        <div className="stat"><b>{balance}</b><span className="muted small">Provider balance</span></div>
        <div className="stat"><b>{on} of {total}</b><span className="muted small">Numbers switched on</span></div>
      </section>

      <form action={syncLive} className="card">
        <p className="muted small" style={{ margin: 0 }}>Pull the latest countries, apps and prices from your provider. New numbers start switched off.</p>
        <button className="btn-ghost">Sync from provider</button>
      </form>

      <form action={saveSettings} className="card">
        <h2 className="section-title">Pricing and access</h2>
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
                <span>Order #{o.id}<span className="muted small" style={{ display: 'block' }}>{naira(o.cost_kobo)}</span></span>
                <button className="btn-sm">Refund customer</button>
              </form>
            ))}
          </div>
        </section>
      )}

      <GroupList title="Countries" by="country" rows={cs} label={country} />
      <GroupList title="Provider servers" by="category" rows={ss} label={(g) => g || 'Unnamed'} />

      <Nav admin />
    </>
  );
}
