/**
 * Konfigurasi Supabase — LGS GRAFIS PWA
 * Isi SUPABASE_URL dan SUPABASE_PUBLISHABLE_KEY (Publishable / Anon Key — BUKAN service_role!)
 * sebelum deploy permanen, ATAU cukup masukkan lewat tombol "Atur Koneksi Supabase" di halaman Login.
 */

const CONFIG_STORAGE_KEY = 'lgs_supabase_config_v1';

export const DEFAULT_SUPABASE_CONFIG = {
  url: 'https://otkpherzipxivnmaglox.supabase.co',
  publishableKey: 'sb_publishable_iXAP_nNIgssouQVlhIIQNg_4XAALZPi'
};

export function getSupabaseConfig() {
  if (DEFAULT_SUPABASE_CONFIG.url && DEFAULT_SUPABASE_CONFIG.publishableKey) {
    return { ...DEFAULT_SUPABASE_CONFIG, source: 'file' };
  }
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.url && parsed?.publishableKey) {
        return {
          url: String(parsed.url).trim().replace(/\/+$/, ''),
          publishableKey: String(parsed.publishableKey).trim(),
          source: 'browser'
        };
      }
    }
  } catch {
    // ignore
  }
  return { url: '', publishableKey: '', source: 'none' };
}

export function saveSupabaseConfig(url, publishableKey) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  const cleanKey = String(publishableKey || '').trim();
  if (!cleanUrl || !cleanKey) {
    localStorage.removeItem(CONFIG_STORAGE_KEY);
    return;
  }
  localStorage.setItem(
    CONFIG_STORAGE_KEY,
    JSON.stringify({ url: cleanUrl, publishableKey: cleanKey })
  );
}

export function isSupabaseConfigured() {
  const cfg = getSupabaseConfig();
  return Boolean(cfg.url && cfg.publishableKey);
}
