/**
 * Layar Login 1 Pintu (Owner & Karyawan dibedakan otomatis dari akun User)
 * - Tanpa pendaftaran mandiri (akun karyawan dibuat langsung oleh Owner di Master Karyawan)
 * - Mendukung Username atau Email + Password + Opsi "Simpan Login"
 */

import { isSupabaseConfigured } from '../config.js';
import {
  getRememberPreference,
  getSavedLoginEmail,
  signInWithEmail
} from '../supabaseClient.js';

export function renderLoginScreen(container, { onSupabaseAuthenticated, onShowInstallGuide, toast }) {
  function draw() {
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
            </div>
          </div>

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
