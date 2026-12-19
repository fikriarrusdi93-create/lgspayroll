/**
 * Layar Login 1 Pintu (Owner & Karyawan dibedakan otomatis dari akun User)
 * - Tanpa pendaftaran mandiri (akun karyawan dibuat langsung oleh Owner di Master Karyawan)
 * - Mendukung Username atau Email + Password + Opsi "Simpan Login"
 */

import { getSupabaseConfig, saveSupabaseConfig, isSupabaseConfigured } from '../config.js';
import {
  getRememberPreference,
  getSavedLoginEmail,
  signInWithEmail,
  resetSupabaseClient
} from '../supabaseClient.js';

export function renderLoginScreen(container, { onSupabaseAuthenticated, onShowInstallGuide, toast }) {
  let showConfig = !isSupabaseConfigured();

  function draw() {
    const cfg = getSupabaseConfig();
    const configured = isSupabaseConfigured();
    const rememberChecked = getRememberPreference();
    const savedIdentifier = getSavedLoginEmail();

    container.innerHTML = `
      <div class="auth-page">
        <div class="auth-card">
          <div class="auth-header">
            <img src="./icons/logo-lgs.jpg" onerror="this.src='./icons/logo-fallback.svg'" class="lgs-logo-circle" alt="LGS GRAFIS" width="64" height="64" />
            <div>
              <h1 class="auth-title">LGS GRAFIS</h1>
              <p class="auth-subtitle">Portal Payroll, Absensi GPS &amp; Orderan</p>
            </div>
          </div>

          <div class="row-between" style="margin-bottom:16px;">
            <span class="badge ${configured ? 'badge-green' : 'badge-amber'}">
              ${configured ? '☁️ Terhubung Cloud' : '⚠️ Koneksi Belum Diatur'}
            </span>
            <div class="row" style="gap:6px;">
              <button type="button" id="btnLoginInstallPwa" class="btn btn-secondary btn-xs">📲 Install Aplikasi</button>
              <button type="button" id="btnToggleSbConfig" class="btn btn-secondary btn-xs">
                ${showConfig ? '✕ Tutup' : '⚙️ Koneksi'}
              </button>
            </div>
          </div>

          ${
            showConfig
              ? `
            <div class="card" style="background:#f3faf9;padding:14px;margin-bottom:16px;box-shadow:none;">
              <div style="font-weight:700;font-size:13px;margin-bottom:8px;">⚙️ Koneksi Project Supabase</div>
              <div class="stack" style="gap:10px;">
                <div class="form-group">
                  <label class="form-label">Project URL</label>
                  <input type="url" id="sbUrlInput" class="form-control" value="${cfg.url}" placeholder="https://xxxxx.supabase.co" />
                </div>
                <div class="form-group">
                  <label class="form-label">Publishable / Anon Key</label>
                  <input type="password" id="sbKeyInput" class="form-control" value="${cfg.publishableKey}" placeholder="sb_publishable_..." />
                </div>
                <div class="row">
                  <button type="button" id="btnSaveSbConfig" class="btn btn-primary btn-sm">💾 Simpan Koneksi</button>
                  ${cfg.source === 'browser' ? '<button type="button" id="btnClearSbConfig" class="btn btn-danger btn-xs">Hapus</button>' : ''}
                </div>
              </div>
            </div>
          `
              : ''
          }

          <form id="loginForm" class="stack" style="gap:14px;">
            <div class="form-group">
              <label class="form-label" for="loginEmail">Email atau Username</label>
              <input type="text" id="loginEmail" class="form-control" value="${savedIdentifier}" placeholder="Masukkan email atau username..." autocomplete="username" required />
            </div>

            <div class="form-group">
              <label class="form-label" for="loginPassword">Password</label>
              <div class="password-wrap">
                <input type="password" id="loginPassword" class="form-control" placeholder="Masukkan password..." autocomplete="current-password" required />
                <button type="button" class="pwd-toggle" id="btnTogglePwd" aria-label="Tampilkan Password">👁️</button>
              </div>
            </div>

            <label class="remember-row">
              <input type="checkbox" id="chkRememberLogin" ${rememberChecked ? 'checked' : ''} />
              <span><strong>Simpan Login</strong> — tetap masuk di perangkat ini</span>
            </label>

            <button type="submit" id="btnLoginSubmit" class="btn btn-primary btn-lg btn-block" ${!configured ? 'disabled' : ''}>
              🔐 Masuk ke Aplikasi
            </button>
          </form>

          <p style="text-align:center;font-size:11.5px;color:var(--text-muted);margin-top:16px;">
            Login satu pintu untuk <strong>Owner</strong> dan <strong>Karyawan</strong>.<br/>
            Belum punya akun karyawan? Hubungi Admin / Owner LGS GRAFIS.
          </p>
        </div>
      </div>
    `;

    container.querySelector('#btnLoginInstallPwa')?.addEventListener('click', () => {
      if (onShowInstallGuide) onShowInstallGuide();
    });

    container.querySelector('#btnToggleSbConfig')?.addEventListener('click', () => {
      showConfig = !showConfig;
      draw();
    });

    container.querySelector('#btnSaveSbConfig')?.addEventListener('click', () => {
      const url = container.querySelector('#sbUrlInput').value.trim();
      const key = container.querySelector('#sbKeyInput').value.trim();
      if (!url.startsWith('https://') || !key) {
        toast('Masukkan Project URL (https://...) dan Publishable/Anon Key yang valid.', 'error');
        return;
      }
      saveSupabaseConfig(url, key);
      resetSupabaseClient();
      showConfig = false;
      toast('Koneksi Supabase berhasil disimpan!', 'success');
      draw();
    });

    container.querySelector('#btnClearSbConfig')?.addEventListener('click', () => {
      saveSupabaseConfig('', '');
      resetSupabaseClient();
      toast('Konfigurasi Supabase di browser dihapus.', 'warn');
      draw();
    });

    container.querySelector('#btnTogglePwd')?.addEventListener('click', () => {
      const inp = container.querySelector('#loginPassword');
      if (!inp) return;
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    container.querySelector('#loginForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identifier = container.querySelector('#loginEmail').value.trim();
      const password = container.querySelector('#loginPassword').value;
      const remember = container.querySelector('#chkRememberLogin').checked;
      const btn = container.querySelector('#btnLoginSubmit');

      btn.disabled = true;
      btn.textContent = '⏳ Memverifikasi akun...';
      try {
        const data = await signInWithEmail(identifier, password, remember);
        toast('Login berhasil! Memuat aplikasi LGS GRAFIS...', 'success');
        await onSupabaseAuthenticated(data.session);
      } catch (err) {
        toast(err.message || 'Email/Username atau password salah.', 'error');
        btn.disabled = false;
        btn.textContent = '🔐 Masuk ke Aplikasi';
      }
    });
  }

  draw();
}
