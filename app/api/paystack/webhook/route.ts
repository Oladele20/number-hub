import { NextResponse } from 'next/server';
import { validSignature } from '@/lib/paystack';
import { settleDeposit } from '@/lib/deposits';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const raw = await request.text();
  if (!validSignature(raw, request.headers.get('x-paystack-signature'))) {
    return new NextResponse('Bad signature', { status: 401 });
  }
  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return new NextResponse('Bad body', { status: 400 });
  }
  if (event?.event === 'charge.success' && event?.data?.reference) {
    try {
      await settleDeposit(String(event.data.reference));
    } catch {
      // Not 200 on purpose, so Paystack sends it again later.
      return new NextResponse('Try again', { status: 500 });
    }
  }
  return NextResponse.json({ ok: true });
}
