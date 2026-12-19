import { redirect } from 'next/navigation';
import { db } from '@/lib/supabase';

export default async function Home() {
  const { data } = await db().auth.getUser();
  redirect(data.user ? '/dashboard' : '/login');
}
