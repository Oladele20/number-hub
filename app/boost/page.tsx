import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { panel, PanelError } from '@/lib/panel';
import { platformOf } from '@/lib/platform';
import Top from '../Top';
import Nav from '../Nav';
import PriceBox from './PriceBox';

function go(msg: string, p = ''): never {
  redirect('/boost?' + (p ? 'p=' + encodeURIComponent(p) + '&' : '') + 'msg=' + encodeURIComponent(msg));
}

async function order(form: FormData) {
  'use server';
  const p = String(form.get('p') ?? '');
  function fail(m: string): never {
    return go(m, p);
  }
  const { data: auth } = await db().auth.getUser();
  if (!auth.user) redirect('/login');
  const link = String(form.get('link')).trim();
  const qty = Math.floor(Number(form.get('quantity')));
  const serviceId = Number(form.get('service'));
  if (!/^https?:\/\/\S{3,500}$/.test(link)) fail('Enter the full link, starting with https://');

  const sb = service();
  const { data, error } = await sb.rpc('place_boost_order', {
    p_user: auth.user.id, p_service: serviceId, p_link: link, p_qty: qty,
  });
  if (error || !data?.[0]) fail(error?.message ?? 'Could not place the order');
  const id = data[0].out_id;

  let refused: string | null = null;
  try {
    const r = await panel({ action: 'add', service: String(serviceId), link, quantity: String(qty) });
    await sb.rpc('boost_sent', { p_order: id, p_provider: String(r.order) });
  } catch (e) {
    if (e instanceof PanelError) {
      refused = e.message;
      await sb.rpc('boost_status', { p_order: id, p_status: 'Failed', p_remains: null });
    }
  }
  if (refused) fail('The order was refused and your money was returned.');
  fail('Order placed. Follow its progress under Order history.');
}

export default async function Boost({ searchParams }: { searchParams: { msg?: string; p?: string } }) {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');

  const [{ data: cfg }, { data: services }, { data: me }] = await Promise.all([
    supabase.from('settings').select('*').single(),
    supabase.from('boost_services').select('*').eq('active', true).order('category').order('name'),
    supabase.from('profiles').select('balance_kobo,is_admin').eq('id', auth.user.id).single(),
  ]);

  const factor = (cfg?.usd_rate ?? 0) * (1 + (cfg?.boost_markup_pct ?? 0) / 100) * 100;
  const per1000 = (rate: number) => naira(Math.ceil(rate * factor));

  const list = services ?? [];
  const names = new Map<string, string>();
  for (const s of list) {
    const n = platformOf(s.category);
    if (!names.has(n.toLowerCase())) names.set(n.toLowerCase(), n);
  }
  const chips = Array.from(names.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  const pick = (searchParams.p ?? '').toLowerCase();
  const chosen = list.filter((s) => platformOf(s.category).toLowerCase() === pick);
  const cats = Array.from(new Set(chosen.map((s) => s.category.trim())));

  const prices: Record<string, number> = {};
  const limits: Record<string, [number, number]> = {};
  for (const s of chosen) {
    prices[String(s.id)] = s.rate_usd_per_1000 * factor;
    limits[String(s.id)] = [s.min_qty, s.max_qty];
  }

  return (
    <>
      <Top title="Boost" action={{ href: '/boost/orders', label: 'Order history' }} />
      <p className="muted" style={{ margin: 0 }}>Wallet balance: <b style={{ color: 'var(--text)' }}>{naira(me?.balance_kobo ?? 0)}</b></p>
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}

      {cfg?.boosts_on ? (
        <>
          <section className="card">
            <h2 className="section-title">Pick a platform</h2>
            <div className="chips">
              {chips.map(([k, name]) => (
                <Link key={k} href={`/boost?p=${k}`} className={k === pick ? 'chip on' : 'chip'}>{name}</Link>
              ))}
            </div>
          </section>

          {chosen.length > 0 && (
            <form action={order} className="card">
              <input type="hidden" name="p" value={pick} />
              <h2 className="section-title">Pick a service</h2>
              {cats.map((cat) => (
                <div key={cat} className="grid gap-2">
                  <p className="group-title">{cat}</p>
                  {chosen.filter((s) => s.category.trim() === cat).map((s) => {
                    const [title, ...rest] = String(s.name).split('|').map((t) => t.trim()).filter(Boolean);
                    return (
                      <label key={s.id} className="opt">
                        <input type="radio" name="service" value={s.id} required style={{ marginTop: '0.3rem' }} />
                        <span style={{ flex: 1 }}>
                          <span className="opt-title">{title ?? s.name}</span>
                          {rest.length > 0 && <span className="opt-detail">{rest.join(', ')}</span>}
                          <span className="opt-price">
                            <b>{per1000(s.rate_usd_per_1000)}</b> per 1,000
                            <span className="muted"> (order {s.min_qty.toLocaleString()} to {s.max_qty.toLocaleString()})</span>
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              ))}
              <h2 className="section-title" style={{ marginTop: '0.5rem' }}>Your order</h2>
              <label className="field">
                Link
                <input className="input" name="link" placeholder="https://..." inputMode="url" required />
              </label>
              <label className="field">
                Quantity
                <input className="input" name="quantity" type="number" min={1} inputMode="numeric" placeholder="e.g. 500" required />
              </label>
              <PriceBox prices={prices} limits={limits} balance={me?.balance_kobo ?? 0} />
              <button className="btn">Place order</button>
            </form>
          )}
          {!pick && <p className="muted small" style={{ margin: 0 }}>Tap a platform above to see its services.</p>}
        </>
      ) : (
        <p className="notice">Boost is not open yet. Check back soon.</p>
      )}

      <Nav admin={!!me?.is_admin} />
    </>
  );
}
