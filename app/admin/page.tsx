import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import Top from '../Top';
import Nav from '../Nav';

function done(error: { message: string } | null) {
  revalidatePath('/admin');
  redirect('/admin?msg=' + encodeURIComponent(error ? error.message : 'Saved'));
}

async function saveSettings(form: FormData) {
  'use server';
  const { error } = await db().from('settings').update({
    test_payments: form.has('test_payments'),
    numbers_on: form.has('numbers_on'),
    giftcards_on: form.has('giftcards_on'),
    images_on: form.has('images_on'),
    usd_rate: Number(form.get('usd_rate')),
    number_markup_pct: Number(form.get('number_markup_pct')),
    image_price_kobo: Math.round(Number(form.get('image_price')) * 100),
  }).eq('id', 1);
  done(error);
}

async function addRate(form: FormData) {
  'use server';
  const { error } = await db().from('giftcard_rates').insert({
    brand: String(form.get('brand')).trim(),
    naira_per_usd: Number(form.get('rate')),
  });
  done(error);
}

async function editRate(form: FormData) {
  'use server';
  const { error } = await db().from('giftcard_rates').update({
    naira_per_usd: Number(form.get('rate')),
    active: form.has('active'),
    updated_at: new Date().toISOString(),
  }).eq('id', Number(form.get('id')));
  done(error);
}

async function adjust(form: FormData) {
  'use server';
  const { error } = await db().rpc('admin_adjust', {
    target_email: String(form.get('email')),
    amount_naira: Number(form.get('amount')),
    reason: String(form.get('reason')),
  });
  done(error);
}

export default async function Admin({ searchParams }: { searchParams: { msg?: string } }) {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');
  const { data: isAdmin } = await supabase.rpc('is_admin');
  if (!isAdmin) redirect('/dashboard');

  const [{ data: s }, { data: rates }, { data: users }, { count: userCount }, { count: orderCount }, { count: openCount }, { data: balances }] =
    await Promise.all([
      supabase.from('settings').select('*').single(),
      supabase.from('giftcard_rates').select('*').order('brand'),
      supabase.from('profiles').select('id,email,balance_kobo').order('created_at', { ascending: false }).limit(50),
      supabase.from('profiles').select('*', { count: 'exact', head: true }),
      supabase.from('boost_orders').select('*', { count: 'exact', head: true }),
      supabase.from('boost_orders').select('*', { count: 'exact', head: true })
        .in('status', ['Pending', 'Processing', 'In progress']),
      supabase.from('profiles').select('balance_kobo').limit(1000),
    ]);

  const walletTotal = (balances ?? []).reduce((a: number, r: any) => a + Number(r.balance_kobo), 0);
  const toggles = [
    ['test_payments', 'Test payments', 'Lets users add fake money. Keep off when live.'],
    ['numbers_on', 'Virtual numbers', 'Not built yet'],
    ['giftcards_on', 'Gift cards', 'Shows your rates on the wallet page'],
    ['images_on', 'Image editing', 'Not built yet'],
  ];
  const fields = [
    ['usd_rate', 'Naira per $1', s?.usd_rate, 'Use 1 while your panel prices in naira'],
    ['number_markup_pct', 'Virtual number markup (%)', s?.number_markup_pct, ''],
    ['image_price', 'Image edit price in naira', (s?.image_price_kobo ?? 0) / 100, ''],
  ];

  return (
    <>
      <Top title="Admin" />
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}

      <section className="stats">
        <div className="stat"><b>{userCount ?? 0}</b><span className="muted small">Users</span></div>
        <div className="stat"><b>{orderCount ?? 0}</b><span className="muted small">Boost orders</span></div>
        <div className="stat"><b>{openCount ?? 0}</b><span className="muted small">Orders in progress</span></div>
        <div className="stat"><b>{naira(walletTotal)}</b><span className="muted small">Held in wallets</span></div>
      </section>

      <Link href="/admin/boost" className="btn-ghost">Manage Boost services</Link>
      <Link href="/admin/numbers" className="btn-ghost">Manage Numbers</Link>

      <form action={saveSettings} className="card">
        <h2 className="section-title">Settings</h2>
        {toggles.map(([key, label, hint]) => (
          <label key={key} className="row">
            <span>
              {label}
              <span className="muted small" style={{ display: 'block' }}>{hint}</span>
            </span>
            <input className="switch" type="checkbox" name={key} defaultChecked={s?.[key]} />
          </label>
        ))}
        {fields.map(([key, label, value, hint]) => (
          <label key={key} className="field">
            {label}
            <input className="input" name={key} type="number" step="any" min={0} defaultValue={value} required />
            {hint && <span className="small">{hint}</span>}
          </label>
        ))}
        <button className="btn">Save settings</button>
      </form>

      <section className="card">
        <h2 className="section-title">Gift card rates</h2>
        {!rates?.length && <p className="muted small" style={{ margin: 0 }}>No rates yet. Add your first card below.</p>}
        {rates?.map((r) => (
          <form key={`${r.id}-${r.updated_at}`} action={editRate} className="row" style={{ gap: '0.5rem' }}>
            <input type="hidden" name="id" value={r.id} />
            <span style={{ flex: 1, minWidth: 0 }}>{r.brand}</span>
            <input className="input" style={{ width: '6rem' }} name="rate" type="number" step="any" min={1} defaultValue={r.naira_per_usd} required />
            <input className="switch" type="checkbox" name="active" defaultChecked={r.active} aria-label="Active" />
            <button className="btn-sm">Save</button>
          </form>
        ))}
        <form action={addRate} className="grid gap-2">
          <input className="input" name="brand" placeholder="Card name, e.g. Amazon US" required />
          <input className="input" name="rate" type="number" step="any" min={1} placeholder="Naira for $1" required />
          <button className="btn-ghost">Add card</button>
        </form>
      </section>

      <form action={adjust} className="card">
        <h2 className="section-title">Adjust a wallet</h2>
        <input className="input" name="email" type="email" placeholder="User email" required />
        <input className="input" name="amount" type="number" step="0.01" placeholder="Amount in naira (use - to remove)" required />
        <input className="input" name="reason" placeholder="Reason" required />
        <button className="btn">Apply</button>
      </form>

      <section className="card">
        <h2 className="section-title">Latest users</h2>
        <div className="ledger">
          {users?.map((u) => (
            <div key={u.id}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.email}</span>
              <span className="num">{naira(u.balance_kobo)}</span>
            </div>
          ))}
        </div>
      </section>

      <Nav admin />
    </>
  );
}
