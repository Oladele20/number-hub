import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';

function base(request: Request) {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const proto = request.headers.get('x-forwarded-proto') ?? 'https';
  return `${proto}://${host}`;
}

export async function GET(request: Request) {
  const code = new URL(request.url).searchParams.get('code');
  if (code) {
    const { error } = await db().auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${base(request)}/dashboard`);
  }
  return NextResponse.redirect(`${base(request)}/login?msg=Please+sign+in`);
}
