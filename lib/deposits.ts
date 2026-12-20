import { service } from './service';
import { checkPayment } from './paystack';

// Confirms a payment with Paystack, then credits the wallet once.
// Returns 'credited' | 'already' | 'pending' | 'mismatch' | 'unknown'.
export async function settleDeposit(reference: string) {
  const p = await checkPayment(reference);
  if (p.status !== 'success' || p.currency !== 'NGN') return 'pending';
  const { data, error } = await service().rpc('credit_deposit', {
    p_reference: reference,
    p_paid_kobo: p.amount,
  });
  if (error) throw new Error(error.message);
  return String(data);
}
