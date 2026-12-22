'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/lib/supabase';
import { service } from '@/lib/service';
import { svJson, SV_SERVER } from '@/lib/smsverify';

// The apps we sell. Add or remove names here to change what gets synced.
const APPS = ['whatsapp', 'telegram', 'instagram', 'facebook', 'google', 'tiktok', 'twitter', 'snapchat', 'discord', 'microsoft', 'signal'];

function done(msg: string): never {
  revalidatePath('/admin/numbers');
  redirect('/admin/numbers?s=server2&msg=' + encodeURIComponent(msg));
}

export async function syncServer2() {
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

  let countries: { id: string; name: string }[] = [];
  try {
    const j = await svJson('/countries', { server_id: SV_SERVER });
    countries = ((j.countries ?? []) as any[])
      .filter((c) => c?.id != null && c?.name)
      .map((c) => ({ id: String(c.id), name: String(c.name) }));
  } catch (e: any) {
    return done('Could not load countries: ' + e.message);
  }

  // Countries we have never synced go first, so tapping Sync again finishes the rest.
  const sb = service();
  const { data: known } = await sb.rpc('number_groups', { kind: 'country', p_provider: 'server2' });
  const have = new Set<string>(((known ?? []) as { grp: string }[]).map((g) => g.grp));
  countries.sort((a, b) => Number(have.has(a.name)) - Number(have.has(b.name)));

  async function doCountry(c: { id: string; name: string }) {
    const j = await svJson('/services', { server_id: SV_SERVER, country: c.id });
    // The same app is listed many times at different prices. We keep the lowest one.
    const best = new Map<string, { app: string; name: string; price: number }>();
    for (const s of (j.services ?? []) as any[]) {
      const app = APPS.find((a) => String(s.name).toLowerCase().includes(a));
      const price = Number(s.price);
      if (!app || !s.code || !Number.isFinite(price)) continue;
      const cur = best.get(String(s.code));
      if (!cur || price < cur.price) best.set(String(s.code), { app, name: String(s.name), price });
    }
    for (const [code, b] of best) {
      const key = `s2:${c.id}:${code}`;
      found.set(key, {
        service_key: key,
        name: `${c.name} ${b.name}`,
        country_code: c.name,
        category: 'Server 2',
        provider: 'server2',
        price_ngn: b.price,
        in_stock: true,
        updated_at: new Date().toISOString(),
      });
      perApp[b.app] = (perApp[b.app] ?? 0) + 1;
    }
  }

  const queue = [...countries];
  async function worker() {
    while (queue.length) {
      if (Date.now() > deadline) return;
      const c = queue.shift()!;
      try {
        await doCountry(c);
        completed.push(c.name);
      } catch (e: any) {
        lastError = e.message;
      }
    }
  }
  await Promise.all(Array.from({ length: 10 }, worker));

  const rows = Array.from(found.values());
  if (!rows.length) {
    return done('Nothing found. ' + (lastError ? 'Provider said: ' + lastError : 'No matching numbers in any country.'));
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('number_services').upsert(rows.slice(i, i + 500), { onConflict: 'service_key' });
    if (error) return done('Sync failed: ' + error.message);
  }
  await sb.from('number_services').update({ in_stock: false })
    .eq('provider', 'server2').in('country_code', completed).lt('updated_at', started);

  const apps = Object.entries(perApp).map(([a, n]) => `${a} ${n}`).join(', ');
  const partial = completed.length < countries.length
    ? ` Only ${completed.length} of ${countries.length} countries finished (time ran out or the provider had an error). Tap Sync again.`
    : '';
  done(`Synced ${rows.length} numbers in ${completed.length} countries (${apps}). New ones start switched off.${partial}`);
}
