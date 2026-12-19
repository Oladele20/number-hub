import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/lib/supabase';
import { service } from '@/lib/service';
import { panel } from '@/lib/panel';
import { platformOf } from '@/lib/platform';
import Top from '../../Top';
import Nav from '../../Nav';

async function guard() {
  const supabase = db();
  const { data } = await supabase.auth.getUser();
  const { data: isAdmin } = await supabase.rpc('is_admin');
  if (!data.user || !isAdmin) redirect('/dashboard');
  return supabase;
}

function done(msg: string): never {
  revalidatePath('/admin/boost');
  redirect('/admin/boost?msg=' + encodeURIComponent(msg));
}

async function sync() {
  'use server';
  await guard();
  let list: any[];
  try {
    list = await panel({ action: 'services' });
  } catch (e: any) {
    return done('Sync failed: ' + e.message);
  }
  const rows = list.map((s) => ({
    id: Number(s.service), name: String(s.name), category: String(s.category ?? ''),
    rate_usd_per_1000: Number(s.rate), min_qty: Number(s.min), max_qty: Number(s.max),
    updated_at: new Date().toISOString(),
  }));
  const sb = service();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('boost_services').upsert(rows.slice(i, i + 500));
    if (error) return done('Sync failed: ' + error.message);
  }
  done(`Synced ${rows.length} services. New ones start switched off.`);
}

async function setCategory(form: FormData) {
  'use server';
  const supabase = await guard();
  const word = String(form.get('word')).trim();
  if (!word) done('Type part of a category name');
  const on = form.get('on') === '1';
  const { data, error } = await supabase.from('boost_services')
    .update({ active: on }).ilike('category', `%${word}%`).select('id');
  done(error ? error.message : `${on ? 'Switched on' : 'Switched off'} ${data?.length ?? 0} services`);
}

async function saveSettings(form: FormData) {
  'use server';
  const supabase = await guard();
  const { error } = await supabase.from('settings').update({
    boosts_on: form.has('boosts_on'),
    boost_markup_pct: Number(form.get('markup')),
  }).eq('id', 1);
  done(error ? error.message : 'Saved');
}

export default async function AdminBoost({ searchParams }: { searchParams: { msg?: string } }) {
  const supabase = await guard();
  const [{ data: cfg }, { data: all }] = await Promise.all([
    supabase.from('settings').select('*').single(),
    supabase.from('boost_services').select('id,category,active').limit(5000),
  ]);
  let panelBalance = 'Could not load';
  try {
    const b = await panel({ action: 'balance' });
    panelBalance = `${b.balance} ${b.currency ?? ''}`;
  } catch {}

  const groups = new Map<string, { name: string; total: number; on: number }>();
  for (const s of all ?? []) {
    const n = platformOf(s.category);
    const g = groups.get(n.toLowerCase()) ?? { name: n, total: 0, on: 0 };
    g.total += 1;
    if (s.active) g.on += 1;
    groups.set(n.toLowerCase(), g);
  }
  const platforms = Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name));
  const onCount = (all ?? []).filter((s) => s.active).length;

  return (
    <>
      <Top title="Boost services" />
      <Link href="/admin" className="link" style={{ justifySelf: 'start' }}>Back to admin</Link>
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}

      <section className="stats">
        <div className="stat"><b>{panelBalance}</b><span className="muted small">Panel balance</span></div>
        <div className="stat"><b>{onCount} of {all?.length ?? 0}</b><span className="muted small">Services switched on</span></div>
      </section>

      <form action={sync} className="card">
        <p className="muted small" style={{ margin: 0 }}>Pull the latest services and prices from your panel. New services start switched off.</p>
        <button className="btn-ghost">Sync from panel</button>
      </form>

      <form action={saveSettings} className="card">
        <h2 className="section-title">Pricing and access</h2>
        <label className="row">
          <span>Boost is open to customers</span>
          <input className="switch" type="checkbox" name="boosts_on" defaultChecked={cfg?.boosts_on} />
        </label>
        <label className="field">
          Your markup (%)
          <input className="input" name="markup" type="number" step="any" min={0} defaultValue={cfg?.boost_markup_pct} required />
          <span className="small">Added on top of the panel price.</span>
        </label>
        <button className="btn">Save</button>
      </form>

      <section className="card">
        <h2 className="section-title">Platforms</h2>
        {!platforms.length && <p className="muted small" style={{ margin: 0 }}>No services yet. Tap Sync from panel first.</p>}
        <div className="ledger">
          {platforms.map((g) => (
            <form key={g.name} action={setCategory}>
              <input type="hidden" name="word" value={g.name} />
              <span>
                {g.name}
                <span className="muted small" style={{ display: 'block' }}>{g.on} of {g.total} on</span>
              </span>
              <span className="row" style={{ gap: '0.5rem' }}>
                <button className="btn-sm" name="on" value="1">All on</button>
                <button className="btn-sm" name="on" value="0">All off</button>
              </span>
            </form>
          ))}
        </div>
      </section>

      <Nav admin />
    </>
  );
}
