import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { vx, VxError } from '@/lib/viamoxy';
import { SvError, svBalance, svBuy, svCheapest } from '@/lib/smsverify';
import Top from '../Top';
import Nav from '../Nav';

const SERVERS = [
  { id: 'server1', label: 'Server 1', ready: true },
  { id: 'server2', label: 'Server 2', ready: true },
];

const country = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

// Keeps search text safe to put in a database filter.
const clean = (t?: string) => (t ?? '').replace(/[%_,()\\]/g, ' ').trim().slice(0, 40);

type Params = { s?: string; c?: string; cq?: string; q?: string; msg?: string };
const link = (p: Params) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) u.set(k, v);
  const qs = u.toString();
  return '/numbers' + (qs ? '?' + qs : '');
};

const WAIT = '/numbers/orders?msg=' + encodeURIComponent('We could not confirm this order yet. It will be checked, and refunded if no number was assigned.');
const READY = '/numbers/orders?msg=' + encodeURIComponent('Number ready. The code will appear here when it arrives.');

async function buy(form: FormData) {
  'use server';
  const s = String(form.get('s') ?? '');
  const c = String(form.get('c') ?? '');
  const q = String(form.get('q') ?? '');
  const bounce = (msg: string): never => redirect(link({ s, c, q, msg }));

  const { data: auth } = await db().auth.getUser();
  if (!auth.user) redirect('/login');
  const serviceId = Number(form.get('service'));

  const sb = service();
  const { data: svc } = await sb.from('number_services')
    .select('service_key,provider,price_ngn').eq('id', serviceId).single();
  if (!svc) bounce('That number is no longer available.');

  // ---- Server 2 (SMSVerify) ----
  if (svc!.provider === 'server2') {
    const [, countryId, code] = svc!.service_key.split(':');

    // Make sure the provider has not raised the price since the last sync.
    let changed = false;
    try {
      const live = await svCheapest(countryId, code);
      if (live != null && live > Number(svc!.price_ngn) * 1.01) {
        await sb.from('number_services').update({ price_ngn: live }).eq('id', serviceId);
        changed = true;
      }
    } catch {}
    if (changed) bounce('The price of this number just changed. Please check it and try again.');

    const { data, error } = await sb.rpc('place_number_order', { p_user: auth.user.id, p_service: serviceId });
    if (error || !data?.[0]) bounce(error?.message ?? 'Could not place the order');
    const id = data[0].out_id;
    await sb.from('number_orders').update({ provider: 'server2' }).eq('id', id);

    try {
      const before = await svBalance().catch(() => null);
      const r = await svBuy(countryId, code);
      await sb.rpc('number_sent', { p_order: id, p_provider_id: r.id, p_provider_number: '', p_phone: r.phone });
      const after = await svBalance().catch(() => null);
      if (before != null && after != null && before >= after) {
        await sb.from('number_costs').upsert({ order_id: id, cost_ngn: Math.round((before - after) * 100) / 100 });
      }
    } catch (e) {
      if (e instanceof SvError) {
        await sb.rpc('number_refund', { p_order: id });
        bounce('This number is not available right now (' + e.message + '). Your money was returned.');
      }
      redirect(WAIT);
    }
    redirect(READY);
  }

  // ---- Server 1 (Viamoxy) ----
  const { data, error } = await sb.rpc('place_number_order', { p_user: auth.user.id, p_service: serviceId });
  if (error || !data?.[0]) bounce(error?.message ?? 'Could not place the order');
  const id = data[0].out_id;

  try {
    const d = await vx('/orders', {
      method: 'POST',
      body: { serviceKey: svc!.service_key, quantity: 1, idempotencyKey: 'nh-' + id },
    });
    if (d?.id == null) throw new Error('No order id in the provider reply');
    await sb.rpc('number_sent', {
      p_order: id, p_provider_id: String(d.id),
      p_provider_number: String(d.orderNumber ?? ''), p_phone: String(d.phoneNumber ?? ''),
    });
    if (d.smsCode) await sb.rpc('number_code', { p_order: id, p_code: String(d.smsCode) });
  } catch (e) {
    if (e instanceof VxError) {
      await sb.rpc('number_refund', { p_order: id });
      bounce('The provider could not supply this number (' + e.message + '). Your money was returned.');
    }
    redirect(WAIT);
  }
  redirect(READY);
}

export default async function Numbers({ searchParams }: { searchParams: Params }) {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');

  const s = SERVERS.find((x) => x.id === searchParams.s && x.ready)?.id ?? '';
  const c = s ? searchParams.c ?? '' : '';
  const cq = clean(searchParams.cq);
  const q = clean(searchParams.q);

  const [{ data: cfg }, { data: me }] = await Promise.all([
    supabase.from('settings').select('*').single(),
    supabase.from('profiles').select('balance_kobo,is_admin').eq('id', auth.user.id).single(),
  ]);
  const factor = 100 * (1 + (cfg?.number_markup_pct ?? 0) / 100);
  const price = (ngn: number) => naira(Math.ceil(ngn * factor));

  let matches: string[] = [];
  if (s && !c) {
    const { data } = await supabase.rpc('number_countries', { p_provider: s });
    matches = ((data ?? []) as { code: string }[])
      .map((r) => r.code)
      .filter((n) => country(n).toLowerCase().includes(cq.toLowerCase()))
      .sort((a, b) => country(a).localeCompare(country(b)));
  }

  let list: any[] = [];
  if (s && c) {
    let query = supabase.from('number_services').select('*')
      .eq('provider', s).eq('active', true).eq('in_stock', true).eq('country_code', c);
    if (q) query = query.ilike('name', `%${q}%`);
    const { data } = await query.order('price_ngn').limit(60);
    list = data ?? [];
  }

  return (
    <>
      <Top title="Numbers" action={{ href: '/numbers/orders', label: 'My numbers' }} />
      <p className="muted" style={{ margin: 0 }}>Wallet balance: <b style={{ color: 'var(--text)' }}>{naira(me?.balance_kobo ?? 0)}</b></p>
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}

      {cfg?.numbers_on ? (
        <>
          <section className="card">
            <h2 className="section-title">Choose a server</h2>
            <div className="chips">
              {SERVERS.map((x) =>
                x.ready ? (
                  <Link key={x.id} href={link({ s: x.id })} className={x.id === s ? 'chip on' : 'chip'}>{x.label}</Link>
                ) : (
                  <span key={x.id} className="chip" style={{ opacity: 0.5 }}>{x.label} (soon)</span>
                ),
              )}
            </div>
          </section>

          {!s && <p className="muted small" style={{ margin: 0 }}>Pick a server to see the countries it covers.</p>}

          {s && !c && (
            <section className="card">
              <h2 className="section-title">Search for a country</h2>
              <form action="/numbers" method="get" className="grid gap-2">
                <input type="hidden" name="s" value={s} />
                <input className="input" name="cq" defaultValue={cq} placeholder="Country, e.g. Germany" autoComplete="off" />
                <button className="btn-ghost">Search</button>
              </form>
              {!matches.length && <p className="muted small" style={{ margin: 0 }}>No country matches that. Try another spelling.</p>}
              <div className="chips">
                {matches.slice(0, 24).map((code) => (
                  <Link key={code} href={link({ s, c: code })} className="chip">{country(code)}</Link>
                ))}
              </div>
              {matches.length > 24 && (
                <p className="muted small" style={{ margin: 0 }}>Showing 24 of {matches.length}. Type in the box to narrow it down.</p>
              )}
            </section>
          )}

          {s && c && (
            <section className="card">
              <div className="row">
                <h2 className="section-title" style={{ margin: 0 }}>{country(c)}</h2>
                <Link href={link({ s })} className="link">Change country</Link>
              </div>
              <form action="/numbers" method="get" className="grid gap-2">
                <input type="hidden" name="s" value={s} />
                <input type="hidden" name="c" value={c} />
                <input className="input" name="q" defaultValue={q} placeholder="App, e.g. WhatsApp" autoComplete="off" />
                <button className="btn-ghost">Search</button>
              </form>
              {!list.length && (
                <p className="muted small" style={{ margin: 0 }}>
                  {q ? `No ${q} numbers in ${country(c)} right now.` : `No numbers on sale in ${country(c)} right now.`}
                </p>
              )}
              <div className="ledger">
                {list.map((x) => (
                  <form key={x.id} action={buy}>
                    <input type="hidden" name="service" value={x.id} />
                    <input type="hidden" name="s" value={s} />
                    <input type="hidden" name="c" value={c} />
                    <input type="hidden" name="q" value={q} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 600 }}>{x.name}</span>
                      <span className="muted small" style={{ display: 'block' }}>{x.category}</span>
                    </span>
                    <button className="btn-sm" style={{ flex: 'none' }}>Buy {price(x.price_ngn)}</button>
                  </form>
                ))}
              </div>
            </section>
          )}

          <p className="muted small" style={{ margin: 0 }}>
            Your wallet is charged when you buy. If no code arrives within 20 minutes, the number is cancelled and your money goes back to your wallet.
          </p>
        </>
      ) : (
        <p className="notice">Numbers are not open yet. Check back soon.</p>
      )}

      <Nav admin={!!me?.is_admin} />
    </>
  );
}
