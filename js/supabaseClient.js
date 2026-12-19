/**
 * Klien Supabase (@supabase/supabase-js versi pin 2.49.4)
 * - Login menggunakan Email ATAU Username + Password + opsi "Simpan Login"
 * - Provisioning akun akses karyawan baru langsung oleh Owner TANPA mengeluarkan sesi Owner
 * - Upload foto selfie absensi ke private bucket `attendance-selfies` + Signed URL
 */

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import { getSupabaseConfig } from './config.js';

const REMEMBER_PREF_KEY = 'lgs_remember_login_pref';
const SAVED_IDENTIFIER_KEY = 'lgs_saved_login_email';

let supabaseInstance = null;
let cachedConfigKey = '';
const signedUrlCache = new Map();

export function getRememberPreference() {
  const val = localStorage.getItem(REMEMBER_PREF_KEY);
  return val === null ? true : val === 'true';
}

export function setRememberPreference(remember) {
  localStorage.setItem(REMEMBER_PREF_KEY, remember ? 'true' : 'false');
}

export function getSavedLoginEmail() {
  return localStorage.getItem(SAVED_IDENTIFIER_KEY) || '';
}

export function setSavedLoginEmail(identifier, remember) {
  if (remember && identifier) {
    localStorage.setItem(SAVED_IDENTIFIER_KEY, identifier.trim());
  } else {
    localStorage.removeItem(SAVED_IDENTIFIER_KEY);
  }
}

const adaptiveAuthStorage = {
  getItem(key) {
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
  },
  setItem(key, value) {
    if (getRememberPreference()) {
      localStorage.setItem(key, value);
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, value);
      localStorage.removeItem(key);
    }
  },
  removeItem(key) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
};

export function getSupabaseClient(forceRecreate = false) {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.publishableKey) return null;

  const key = `${cfg.url}|${cfg.publishableKey}`;
  if (!supabaseInstance || forceRecreate || cachedConfigKey !== key) {
    supabaseInstance = createClient(cfg.url, cfg.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: adaptiveAuthStorage,
        storageKey: 'lgs-grafis-auth-token'
      }
    });
    cachedConfigKey = key;
  }
  return supabaseInstance;
}

export function resetSupabaseClient() {
  supabaseInstance = null;
  cachedConfigKey = '';
  signedUrlCache.clear();
}

/**
 * Login menggunakan Email ATAU Username + Password
 */
export async function signInWithEmail(identifier, password, rememberMe = true) {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Koneksi Supabase belum diatur.');

  const cleanId = String(identifier || '').trim().toLowerCase();
  if (!cleanId) throw new Error('Masukkan Email atau Username terlebih dahulu.');

  setRememberPreference(rememberMe);
  setSavedLoginEmail(cleanId, rememberMe);

  let loginEmail = cleanId;
  if (!cleanId.includes('@')) {
    const { data: resolved, error: rpcErr } = await sb.rpc('resolve_login_email', {
      p_identifier: cleanId
    });
    if (rpcErr) {
      throw new Error(
        'Login via username belum aktif di database. Jalankan supabase/update_username.sql di SQL Editor, atau login memakai Email.'
      );
    }
    if (!resolved) {
      throw new Error(`Username "${cleanId}" tidak ditemukan atau akun tidak aktif.`);
    }
    loginEmail = resolved;
  }

  const { data, error } = await sb.auth.signInWithPassword({
    email: loginEmail,
    password
  });
  if (error) {
    const msg = String(error.message || '');
    if (msg.toLowerCase().includes('email not confirmed')) {
      throw new Error(
        'Akun belum terkonfirmasi oleh Supabase ("Email not confirmed"). Matikan "Confirm email" di Supabase → Authentication → Email, lalu jalankan supabase/fix_employee_login.sql.'
      );
    }
    if (msg.toLowerCase().includes('invalid login credentials')) {
      throw new Error(
        `Username/Email (${loginEmail}) atau Password salah, atau akun karyawan belum terdaftar di Supabase Auth.`
      );
    }
    throw error;
  }
  return data;
}

export async function signUpWithEmail(fullName, email, password) {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Koneksi Supabase belum diatur.');

  const { data, error } = await sb.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: {
      data: {
        full_name: fullName.trim()
      }
    }
  });
  if (error) throw error;
  return data;
}

/**
 * Admin langsung membuat atau mengubah Password akun login karyawan di Supabase
 * TANPA verifikasi email dan TANPA mengeluarkan sesi login Owner!
 */
export async function adminSetEmployeePassword(employeeId, password) {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Koneksi Supabase belum diatur.');

  const { data, error } = await sb.rpc('admin_set_employee_password', {
    p_employee_id: employeeId,
    p_password: String(password || '').trim()
  });

  if (error) {
    const msg = String(error.message || '');
    if (msg.toLowerCase().includes('could not find the function') || msg.toLowerCase().includes('does not exist')) {
      throw new Error(
        'Fungsi pembuat password langsung belum dipasang di Supabase. Jalankan file supabase/direct_password_auth.sql di SQL Editor Supabase terlebih dahulu.'
      );
    }
    throw error;
  }
  return data;
}

/**
 * Dibuat khusus untuk Owner saat mendaftarkan akun login karyawan baru (fallback jika RPC belum terpasang)
 */
export async function provisionEmployeeAuthAccount({ fullName, email, password }) {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.publishableKey) {
    return { created: false, mode: 'local' };
  }

  const isolatedClient = createClient(cfg.url, cfg.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `lgs-provision-temp-${Date.now()}`
    }
  });

  const { data, error } = await isolatedClient.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: {
      data: {
        full_name: fullName.trim()
      }
    }
  });

  if (error) throw error;
  return {
    created: true,
    userId: data?.user?.id || null,
    needsEmailConfirm: !data?.session
  };
}

export async function signOutSupabase() {
  const sb = getSupabaseClient();
  signedUrlCache.clear();
  if (!sb) return;
  await sb.auth.signOut();
}

export async function getActiveSession() {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.auth.getSession();
  if (error) return null;
  return data?.session || null;
}

export async function getCurrentEmployeeProfile(authUserId) {
  const sb = getSupabaseClient();
  if (!sb || !authUserId) return null;

  const { data, error } = await sb
    .from('employees')
    .select('*')
    .eq('auth_user_id', authUserId)
    .maybeSingle();
  if (error) throw error;
  if (data) return data;

  // Fallback: tautkan otomatis berdasarkan email jika auth_user_id sempat NULL
  const { data: linked, error: rpcErr } = await sb.rpc('link_my_employee_profile');
  if (!rpcErr && Array.isArray(linked) && linked.length > 0) {
    return linked[0];
  }
  return null;
}

export async function uploadSelfieDataUrl(dataUrl, authUserId, label = 'selfie') {
  const sb = getSupabaseClient();
  if (!sb) return dataUrl;

  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const folder = authUserId || 'admin';
  const filePath = `${folder}/${Date.now()}_${label}.jpg`;

  const { error } = await sb.storage
    .from('attendance-selfies')
    .upload(filePath, blob, {
      contentType: 'image/jpeg',
      upsert: true
    });

  if (error) throw error;
  return filePath;
}

export async function resolvePhotoUrl(pathOrDataUrl) {
  if (!pathOrDataUrl) return null;
  if (pathOrDataUrl.startsWith('data:') || pathOrDataUrl.startsWith('http')) {
    return pathOrDataUrl;
  }
  const cached = signedUrlCache.get(pathOrDataUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }
  const sb = getSupabaseClient();
  if (!sb) return null;

  const { data, error } = await sb.storage
    .from('attendance-selfies')
    .createSignedUrl(pathOrDataUrl, 3600);

  if (error || !data?.signedUrl) return null;
  signedUrlCache.set(pathOrDataUrl, {
    url: data.signedUrl,
    expiresAt: Date.now() + 50 * 60 * 1000
  });
  return data.signedUrl;
}
