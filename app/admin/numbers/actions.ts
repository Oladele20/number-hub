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
  const found = new Map<string, any>();
  const report: string[] = [];
  let lastError = '';

  await Promise.all(APPS.map(async (app) => {
    let count = 0;
    try {
      let firstSeen = '';
      for (let page = 1; page <= 6; page++) {
        const d = await vx(`/server-a/services?search=${app}&page=${page}&limit=100`);
        const arr: any[] = Array.isArray(d) ? d : [];
        if (!arr.length) break;
        const first = String(arr[0].serviceKey);
        if (page > 1 && first === firstSeen) break;
        if (page === 1) firstSeen = first;
        for (const s of arr) {
          if (s.type !== 'sms' || !s.serviceKey || !s.country) continue;
          if (!String(s.service ?? s.name).toLowerCase().includes(app)) continue;
          found.set(String(s.serviceKey), {
            service_key: String(s.serviceKey),
            name: String(s.name),
            country_code: String(s.country),
            category: String(s.label ?? 'Server A'),
            price_ngn: Number(s.price),
            in_stock: !!s.inStock,
            updated_at: new Date().toISOString(),
          });
          count++;
        }
        if (arr.length < 100) break;
      }
    } catch (e: any) {
      lastError = e.message;
    }
    report.push(`${app} ${count}`);
  }));

  const rows = Array.from(found.values());
  if (!rows.length) {
    return done('Nothing found. ' + (lastError ? 'Provider said: ' + lastError : 'The provider returned no numbers for these apps.'));
  }
  const sb = service();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('number_services').upsert(rows.slice(i, i + 500), { onConflict: 'service_key' });
    if (error) return done('Sync failed: ' + error.message);
  }
  await sb.from('number_services').update({ in_stock: false }).lt('updated_at', started);
  done(`Synced ${rows.length} numbers (${report.join(', ')}). New ones start switched off.`);
}
