import { redirect } from 'next/navigation';
import { db } from '@/lib/supabase';
import { settleDeposit } from '@/lib/deposits';

export const dynamic = 'force-dynamic';

export default async function Verify({ searchParams }: { searchParams: { reference?: string; trxref?: string } }) {
  const supabase = db();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect('/login');
  const ref = searchParams.reference ?? searchParams.trxref ?? '';

  // Only look at deposits that belong to this signed-in user.
  const { data: own } = await supabase.from('deposits').select('reference').eq('reference', ref).maybeSingle();
  let msg = 'We could not find that payment.';
  if (own) {
    try {
      const r = await settleDeposit(ref);
      msg =
        r === 'credited' || r === 'already' ? 'Payment received. Your wallet has been topped up.'
        : r === 'pending' ? 'We have not received this payment yet. If you were charged, it will show up here shortly.'
        : 'We could not confirm this payment automatically. If you were charged, contact support with your reference: ' + ref;
    } catch {
      msg = 'We could not check this payment right now. If you were charged, it will show up in a few minutes.';
    }
  }
  redirect('/dashboard?msg=' + encodeURIComponent(msg));
}
