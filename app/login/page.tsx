import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '@/lib/supabase';
import PasswordField from './PasswordField';

const back = (msg: string) => redirect('/login?msg=' + encodeURIComponent(msg));

async function signIn(form: FormData) {
  'use server';
  const { error } = await db().auth.signInWithPassword({
    email: String(form.get('email')),
    password: String(form.get('password')),
  });
  if (error) back(error.message);
  redirect('/dashboard');
}

async function signUp(form: FormData) {
  'use server';
  const { data, error } = await db().auth.signUp({
    email: String(form.get('email')),
    password: String(form.get('password')),
    options: { emailRedirectTo: `${headers().get('origin')}/auth/callback` },
  });
  if (error) back(error.message);
  if (data.session) redirect('/dashboard');
  back('Check your email and tap the link to finish creating your account.');
}

export default function Login({ searchParams }: { searchParams: { msg?: string } }) {
  return (
    <div className="auth">
      <div>
        <div className="logo">nh</div>
        <h1 className="title" style={{ fontSize: '2.2rem', marginTop: '1rem' }}>Number Hub</h1>
        <p className="muted" style={{ marginTop: '0.4rem' }}>
          Top up your wallet in naira and boost your social accounts in minutes.
        </p>
      </div>
      {searchParams.msg && <p className="notice">{searchParams.msg}</p>}
      <form className="card">
        <label className="field">
          Email
          <input className="input" name="email" type="email" placeholder="you@example.com" autoComplete="email" required />
        </label>
        <PasswordField />
        <button className="btn" formAction={signIn}>Sign in</button>
        <button className="btn-ghost" formAction={signUp}>Create account</button>
      </form>
    </div>
  );
}
