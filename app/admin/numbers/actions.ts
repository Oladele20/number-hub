'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/lib/supabase';
import { service } from '@/lib/service';
import { vx } from '@/lib/viamoxy';

// The apps we sell. Add or remove names here to change what gets synced.
const APPS = ['whatsapp', 'telegram', 'instagram', 'facebook', 'google', 'tiktok', 'twitter', 'snapchat', 'discord', 'microsoft'];

function done(msg: string): never {
  revalidatePath('/admin/numbers');
  redirect('/admin/numbers?msg=' + encodeURIComponent(msg));
}

export async function syncLive() {
  const supabase = db();
  const { data } = await supabase.auth.getUser();
  const { data: isAdmin } = await supabase.rpc('is_admin');
  if (!data.user || !isAdmin) redirect('/dashboard');

  const started = new Date().toISOString();
  const deadline = Date.now() + 48000;
  const found = new Map<string, any>();
  const perApp: Record<string, number> = {};
  const completed: string[] = [];
  let lastError = '';

  let countries: string[] = [];
  try {
    const list = await vx('/server-a/countries');
    countries = (Array.isArray(list) ? list : []).map((c: any) => String(c.name)).filter(Boolean);
  } catch (e: any) {
    return done('Could not load countries: ' + e.message);
  }

  async function doCountry(name: string) {
    const mine: any[] = [];
    for (let page = 1; page <= 8; page++) {
      const d = await vx(`/server-a/services?country=${encodeURIComponent(name)}&page=${page}&limit=100`);
      const arr: any[] = Array.isArray(d) ? d : [];
      for (const s of arr) {
        if (s.type !== 'sms' || !s.serviceKey) continue;
        const app = APPS.find((a) => String(s.service ?? s.name).toLowerCase().includes(a));
        if (!app) continue;
        mine.push({
          app,
          row: {
            service_key: String(s.serviceKey),
            name: String(s.name),
            country_code: String(s.country ?? name),
            category: String(s.label ?? 'Server A'),
            price_ngn: Number(s.price),
            in_stock: !!s.inStock,
            updated_at: new Date().toISOString(),
          },
        });
      }
      if (arr.length < 100) break;
    }
    // Only keep results once the whole country finished.
    for (const m of mine) {
      found.set(m.row.service_key, m.row);
      perApp[m.app] = (perApp[m.app] ?? 0) + 1;
    }
  }

  const queue = [...countries];
  async function worker() {
    while (queue.length) {
      if (Date.now() > deadline) return;
      const name = queue.shift()!;
      try {
        await doCountry(name);
        completed.push(name);
      } catch (e: any) {
        lastError = e.message;
      }
    }
  }
  await Promise.all(Array.from({ length: 12 }, worker));

  const rows = Array.from(found.values());
  if (!rows.length) {
    return done('Nothing found. ' + (lastError ? 'Provider said: ' + lastError : 'No matching numbers in any country.'));
  }
  const sb = service();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('number_services').upsert(rows.slice(i, i + 500), { onConflict: 'service_key' });
    if (error) return done('Sync failed: ' + error.message);
  }
  // Only mark numbers as sold out in countries that finished this time.
  await sb.from('number_services').update({ in_stock: false })
    .in('country_code', completed).lt('updated_at', started);

  const apps = Object.entries(perApp).map(([a, n]) => `${a} ${n}`).join(', ');
  const partial = completed.length < countries.length
    ? ` Only ${completed.length} of ${countries.length} countries finished (time ran out or the provider had an error). Tap Sync again.`
    : '';
  done(`Synced ${rows.length} numbers in ${completed.length} countries (${apps}). New ones start switched off.${partial}`);
}
