'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/lib/supabase';
import { service } from '@/lib/service';
import { vx } from '@/lib/viamoxy';

// The apps we sell. Add or remove names here to change what gets synced.
const APPS = ['whatsapp', 'telegram', 'instagram', 'facebook', 'google', 'tiktok', 'twitter', 'snapchat', 'discord', 'microsoft', 'signal'];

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

  // The country list is paged too (50 at a time), so read every page.
  let countries: string[] = [];
  try {
    const seen = new Set<string>();
    let firstSeen = '';
    for (let page = 1; page <= 10; page++) {
      const list = await vx(`/server-a/countries?page=${page}&limit=100`);
      const arr: any[] = Array.isArray(list) ? list : [];
      if (!arr.length) break;
      const first = String(arr[0].name);
      if (page > 1 && first === firstSeen) break;
      if (page === 1) firstSeen = first;
      for (const c of arr) if (c?.name) seen.add(String(c.name));
    }
    countries = Array.from(seen);
  } catch (e: any) {
    return done('Could not load countries: ' + e.message);
  }

  // Countries we have never synced go first, so tapping Sync again finishes the rest.
  const sb = service();
  const { data: known } = await sb.rpc('number_groups', { kind: 'country' });
  const have = new Set<string>(((known ?? []) as { grp: string }[]).map((g) => g.grp));
  countries.sort((a, b) => Number(have.has(a)) - Number(have.has(b)));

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
            provider: 'server1',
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
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('number_services').upsert(rows.slice(i, i + 500), { onConflict: 'service_key' });
    if (error) return done('Sync failed: ' + error.message);
  }
  // Only mark numbers as sold out in countries that finished this time.
  await sb.from('number_services').update({ in_stock: false })
    .eq('provider', 'server1').in('country_code', completed).lt('updated_at', started);

  const apps = Object.entries(perApp).map(([a, n]) => `${a} ${n}`).join(', ');
  const partial = completed.length < countries.length
    ? ` Only ${completed.length} of ${countries.length} countries finished (time ran out or the provider had an error). Tap Sync again.`
    : '';
  done(`Synced ${rows.length} numbers in ${completed.length} countries (${apps}). New ones start switched off.${partial}`);
}
