import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { vx, VxError } from '@/lib/viamoxy';
import Top from '../Top';
import Nav from '../Nav';

const country = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

async function buy(form: FormData) {
  'use server';
  const c = String(form.get('c') ?? '');
  function bounce(m: string): never {
    redirect('/numbers?' + (c ? 'c=' + encodeURIComponent(c) + '&' : '') + 'msg=' + encodeURIComponent(m));
  }
  const { data: auth } = await db().auth.getUser();
  if (!auth.user) redirect('/login');
  const serviceId = Number(form.get('service'));

  const sb = service();
  const { data: svc } = await sb.from('number_services').select('service_key').eq('id', serviceId).single();
  if (!svc) bounce('That number is no longer available.');
  const { data, error } = await sb.rpc('place_number_order', { p_user: auth.user.id, p_service: serviceId });
  if (error || !data?.[0]) bounce(error?.message ?? 'Could not place the order');
  const id = data[0].out_id;

  try {
    const d = await vx('/orders', { method: 'POST', body: { serviceKey: svc.service_key, quantity: 1, idempotencyKey: 'nh-' + id } });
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
    redirect('/numbers/orders?msg=' + encodeURIComponent('We could not confirm this order yet. It will be checked, and refunded if no number was assigned.'));
  }
  redirect('/numbers/orders?msg=' + encodeURIComponent('Number ready. The code will appear here when it arrives.'));
}

export default async function Numbers({ searchParams }: { searchParams: { msg?: string; c?: string } }) {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');

  const pick = searchParams.c ?? '';
  const [{ data: cfg }, { data: codeRows }, { data: chosen }, { data: me }] = await Promise.all([
    supabase.from('settings').select('*').single(),
    supabase.rpc('number_countries'),
    supabase.from('number_services').select('*').eq('active', true).eq('in_stock', true)
      .eq('country_code', pick).order('price_ngn').limit(500),
    supabase.from('profiles').select('balance_kobo,is_admin').eq('id', auth.user.id).single(),
  ]);

  const factor = 100 * (1 + (cfg?.number_markup_pct ?? 0) / 100);
  const price = (ngn: number) => naira(Math.ceil(ngn * factor));
  const codes = ((codeRows ?? []) as { code: string }[])
    .map((r) => r.code)
    .sort((a, b) => country(a).localeCompare(country(b)));

  return (
    <>
      <Top title="Numbers" action={{ href: '/numbers/orders', label: 'My numbers' }} />
      <p className="muted" style={{ margin: 0 }}>Wallet balance: <b style={{ color: 'var(--text)' }}>{naira(me?.balance_kobo ?? 0)}</b></p>
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}

      {cfg?.numbers_on ? (
        <>
          <section className="card">
            <h2 className="section-title">Pick a country</h2>
            {!codes.length && <p className="muted small" style={{ margin: 0 }}>No numbers are on sale right now.</p>}
            <div className="chips">
              {codes.map((code) => (
                <Link key={code} href={`/numbers?c=${code}`} className={code === pick ? 'chip on' : 'chip'}>
                  {country(code)}
                </Link>
              ))}
            </div>
          </section>

          {!!chosen?.length && (
            <section className="card">
              <h2 className="section-title">{country(pick)}</h2>
              <div className="ledger">
                {chosen.map((s) => (
                  <form key={s.id} action={buy}>
                    <input type="hidden" name="service" value={s.id} />
                    <input type="hidden" name="c" value={pick} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 600 }}>{s.name}</span>
                      <span className="muted small" style={{ display: 'block' }}>{s.category}</span>
                    </span>
                    <button className="btn-sm" style={{ flex: 'none' }}>Buy {price(s.price_ngn)}</button>
                  </form>
                ))}
              </div>
            </section>
          )}
          {!pick && !!codes.length && <p className="muted small" style={{ margin: 0 }}>Tap a country above to see the numbers on sale.</p>}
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
