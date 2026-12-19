import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';

function base(request: Request) {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const proto = request.headers.get('x-forwarded-proto') ?? 'https';
  return `${proto}://${host}`;
}

export async function POST(request: Request) {
  await db().auth.signOut();
  return NextResponse.redirect(`${base(request)}/login`, 303);
}
