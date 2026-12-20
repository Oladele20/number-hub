import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { randomUUID } from 'crypto';
import { headers } from 'next/headers';
import { db, naira } from '@/lib/supabase';
import { service } from '@/lib/service';
import { startPayment } from '@/lib/paystack';
import Top from '../Top';
import Nav from '../Nav';

const LABEL: Record<string, string> = {
  deposit: 'Deposit',
  test_deposit: 'Test deposit',
  boost_order: 'Boost order',
  boost_refund: 'Boost refund',
  number_order: 'Number purchase',
  number_refund: 'Number refund',
  admin_adjust: 'Adjustment',
};
const when = (t: string) => new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' });

async function topUp(form: FormData) {
  'use server';
  const { data: auth } = await db().auth.getUser();
  if (!auth.user?.email) redirect('/login');
  const amount = Math.floor(Number(form.get('amount')));
  if (!Number.isFinite(amount) || amount < 100 || amount > 500000) {
    redirect('/dashboard?msg=' + encodeURIComponent('Enter an amount between 100 and 500,000 naira.'));
  }
  const reference = 'NH-' + randomUUID().replace(/-/g, '');
  const { error } = await service().from('deposits').insert({
    user_id: auth.user.id, reference, amount_kobo: amount * 100,
  });
  if (error) redirect('/dashboard?msg=' + encodeURIComponent('Could not start the payment. Try again.'));

  const h = headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto') ?? 'https';
  let url = '';
  try {
    const r = await startPayment({
      email: auth.user.email, amountKobo: amount * 100, reference,
      callbackUrl: `${proto}://${host}/dashboard/verify`,
    });
    url = r.authorization_url;
  } catch (e: any) {
    redirect('/dashboard?msg=' + encodeURIComponent(e.message));
  }
  redirect(url);
}

async function deposit(form: FormData) {
  'use server';
  const { error } = await db().rpc('test_deposit', { amount_naira: Math.floor(Number(form.get('amount'))) });
  if (error) redirect('/dashboard?msg=' + encodeURIComponent(error.message));
  revalidatePath('/dashboard');
  redirect('/dashboard?msg=Test+money+added');
}

export default async function Dashboard({ searchParams }: { searchParams: { msg?: string } }) {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');

  const [{ data: me }, { data: settings }, { data: rates }, { data: history }] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', auth.user.id).single(),
    supabase.from('settings').select('*').single(),
    supabase.from('giftcard_rates').select('*').eq('active', true).order('brand'),
    supabase.from('transactions').select('*').eq('user_id', auth.user.id)
      .order('created_at', { ascending: false }).limit(10),
  ]);

  const name = auth.user.email?.split('@')[0] ?? 'there';
  const soon = ['Gift card exchange', 'Image editing'];

  return (
    <>
      <Top title={`Hi, ${name}`} signOut />
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}

      <section className="balance">
        <p className="muted small" style={{ margin: 0 }}>Wallet balance</p>
        <p className="amount">{naira(me?.balance_kobo ?? 0)}</p>
        {process.env.PAYSTACK_SECRET_KEY ? (
          <form action={topUp} className="grid gap-2 pt-3">
            <input className="input" name="amount" type="number" min={100} max={500000} placeholder="Amount in naira" required />
            <button className="btn">Add money</button>
            <p className="muted small" style={{ margin: 0 }}>Pay by card, bank transfer or USSD on Paystack. Your wallet is topped up as soon as the payment is confirmed.</p>
          </form>
        ) : (
          <p className="muted small" style={{ margin: '0.5rem 0 0' }}>Deposits open soon.</p>
        )}
        {settings?.test_payments && (
          <form action={deposit} className="grid gap-2 pt-3">
            <p className="small" style={{ margin: 0, color: 'var(--gold)' }}>Test mode: this money is not real.</p>
            <input className="input" name="amount" type="number" min={100} max={100000} placeholder="Amount in naira" required />
            <button className="btn-ghost">Add test money</button>
          </form>
        )}
      </section>

      <section className="tiles">
        <Link href="/boost" className="tile live">
          <span className="display text-lg font-bold">Boost</span>
          <span className="muted small">Followers, likes and views</span>
        </Link>
        <Link href="/numbers" className="tile live">
          <span className="display text-lg font-bold">Virtual numbers</span>
          <span className="muted small">Codes for WhatsApp, Telegram and more</span>
        </Link>
        {soon.map((n) => (
          <div key={n} className="tile off">
            <span className="display text-lg font-bold">{n}</span>
            <span className="muted small">Coming soon</span>
          </div>
        ))}
      </section>

      {settings?.giftcards_on && !!rates?.length && (
        <section className="card">
          <h2 className="section-title">Gift card rates</h2>
          <div className="ledger">
            {rates.map((r) => (
              <div key={r.id}><span>{r.brand}</span><span className="num">₦{r.naira_per_usd} for $1</span></div>
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="section-title">Recent activity</h2>
        {!history?.length && (
          <p className="muted small" style={{ margin: 0 }}>
            Nothing here yet. Add money or place a Boost order and it will show up.
          </p>
        )}
        <div className="ledger">
          {history?.map((t) => (
            <div key={t.id}>
              <span>
                {LABEL[t.kind] ?? 'Activity'}
                <span className="muted small" style={{ display: 'block' }}>{when(t.created_at)}</span>
              </span>
              <span className={`num ${t.amount_kobo >= 0 ? 'pos' : 'neg'}`}>
                {t.amount_kobo >= 0 ? '+' : ''}{naira(t.amount_kobo)}
              </span>
            </div>
          ))}
        </div>
      </section>

      <Nav admin={!!me?.is_admin} />
    </>
  );
}
