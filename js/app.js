/**
 * Entry Point & Router Aplikasi PWA — LGS GRAFIS Payroll, Absensi GPS & Orderan
 * Mendukung:
 * - Login Email & Password via Supabase Auth + Opsi "Simpan Login" (localStorage vs sessionStorage)
 * - Mode Supabase Cloud Penuh + Mode Demo Lokal (tanpa konfigurasi)
 * - Auto-Checkout scheduler (Percetakan maks 17:00 → ½ Hari; Live +2 jam → ½ Hari)
 */

import {
  getState,
  isCloudMode,
  setCloudMode,
  setReadOnlyMode,
  isReadOnlyMode,
  syncFromSupabase,
  saveAppThemeSetting,
  getCheckoutDeadlineDate,
  runAutoCheckoutEngine
} from './store.js';
import {
  APP_THEMES,
  applyAppTheme,
  getActiveThemeId,
  getSavedLocalTheme
} from './themes.js';
import {
  getActiveSession,
  getCurrentEmployeeProfile,
  signOutSupabase
} from './supabaseClient.js';
import { isSupabaseConfigured } from './config.js';
import { renderLoginScreen } from './views/login.js';
import { renderDashboard } from './views/dashboard.js';
import { renderAbsensi, cleanupAbsensi } from './views/absensi.js?v=23';
import { renderIzin } from './views/izin.js';
import { renderKaryawan } from './views/karyawan.js';
import { renderLembur, cleanupLembur } from './views/lembur.js';
import { renderPinjaman } from './views/pinjaman.js';
import { renderPayrollView } from './views/payrollView.js';
import { renderPesanan } from './views/pesanan.js';
import { renderLiveReport } from './views/liveReport.js?v=23';
import { renderArusKas, cleanupArusKas } from './views/arusKas.js';
import { renderSettings } from './views/settings.js';

const DEMO_SESSION_KEY = 'lgs_demo_mode_active';

const ROUTES = {
  dashboard: {
    title: 'Dashboard Interaktif',
    subtitle: 'Ringkasan 1-klik operasional LGS GRAFIS',
    icon: '📊',
    section: 'Utama',
    roles: ['ADMIN'],
    render: renderDashboard
  },
  arusKas: {
    title: 'Buku Kas Umum',
    subtitle: 'Arus kas real-time (Debet, Kredit & Saldo Berjalan) dari inputan Karyawan & Admin',
    icon: '📒',
    section: 'Utama',
    roles: ['ADMIN', 'EMPLOYEE'],
    render: renderArusKas
  },
  absensi: {
    title: 'Absensi Selfie & GPS',
    subtitle: 'Baca & kunci lokasi maps + kamera langsung tanpa upload',
    icon: '📸',
    section: 'Operasional',
    roles: ['ADMIN', 'EMPLOYEE'],
    render: renderAbsensi
  },
  izin: {
    title: 'Izin / Tidak Masuk',
    subtitle: 'Pengajuan tidak masuk, sakit, atau cuti karyawan',
    icon: '📝',
    section: 'Operasional',
    roles: ['ADMIN', 'EMPLOYEE'],
    render: renderIzin
  },
  lembur: {
    title: 'Lembur & Absen Lembur',
    subtitle: 'Live Sesi 1/2/3 (Wajib Absen Masuk/Keluar + Foto Dashboard) & Percetakan',
    icon: '⏱️',
    section: 'Operasional',
    roles: ['ADMIN', 'EMPLOYEE'],
    render: renderLembur
  },
  liveReport: {
    title: 'Laporan Sesi Live',
    subtitle: 'Omset Shopee & TikTok — Studio LGS GRAFIS & NAYLLA ID',
    icon: '🎥',
    section: 'Operasional',
    roles: ['ADMIN'],
    render: renderLiveReport
  },
  pesanan: {
    title: 'Rekap Orderan Yasin',
    subtitle: 'Tracking 9 status desain & export Excel siap kirim',
    icon: '📦',
    section: 'Percetakan',
    roles: ['ADMIN'],
    render: renderPesanan
  },
  karyawan: {
    title: 'Master Karyawan',
    subtitle: 'Data karyawan Percetakan & Live Media Sosial',
    icon: '👥',
    section: 'Payroll & SDM',
    roles: ['ADMIN'],
    render: renderKaryawan
  },
  pinjaman: {
    title: 'Pinjaman / Kasbon',
    subtitle: 'Potong otomatis ke akumulasi gaji karyawan',
    icon: '🏦',
    section: 'Payroll & SDM',
    roles: ['ADMIN', 'EMPLOYEE'],
    render: renderPinjaman
  },
  payroll: {
    title: 'Payroll & Slip Gaji',
    subtitle: 'Gajian 2 mingguan (Percetakan) & bulanan (Live)',
    icon: '💰',
    section: 'Payroll & SDM',
    roles: ['ADMIN', 'EMPLOYEE'],
    render: renderPayrollView
  },
  settings: {
    title: 'Pengaturan Admin',
    subtitle: 'Tema tampilan, koordinat GPS, jam terkunci 07:00 & 15:00–17:00, shift live & tarif lembur',
    icon: '⚙️',
    section: 'Sistem',
    roles: ['ADMIN'],
    render: renderSettings
  }
};

let currentRoute = 'dashboard';
let currentRouteParams = {};
let activeUser = {
  role: 'ADMIN',
  isReadOnly: false,
  employeeId: null,
  label: 'Admin / Owner LGS GRAFIS',
  email: '',
  meta: 'Akses Penuh Semua Modul'
};
let autoCheckoutInterval = null;

const authRoot = document.getElementById('authRoot');
const appShell = document.getElementById('app');
const viewContainer = document.getElementById('viewContainer');
const sidebar = document.getElementById('sidebar');
const sidebarBackdrop = document.getElementById('sidebarBackdrop');
const sidebarNav = document.getElementById('sidebarNav');
const mobileBottomNav = document.getElementById('mobileBottomNav');
const activeUserSelect = document.getElementById('activeUserSelect');
const activeUserMeta = document.getElementById('activeUserMeta');
const cloudUserBox = document.getElementById('cloudUserBox');
const demoSwitcherBox = document.getElementById('demoSwitcherBox');
const cloudRoleBadge = document.getElementById('cloudRoleBadge');
const cloudUserName = document.getElementById('cloudUserName');
const cloudUserEmail = document.getElementById('cloudUserEmail');
const btnSyncCloud = document.getElementById('btnSyncCloud');
const btnLogout = document.getElementById('btnLogout');
const pageTitle = document.getElementById('pageTitle');
const pageSubtitle = document.getElementById('pageSubtitle');
const onlineBadge = document.getElementById('onlineBadge');

const modalOverlay = document.getElementById('modalOverlay');
const modalCard = document.getElementById('modalCard');
const modalTitle = document.getElementById('modalTitle');
const modalBody = document.getElementById('modalBody');
const modalFooter = document.getElementById('modalFooter');

function toast(message, type = 'info') {
  const wrap = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 3800);
}

function openModal({ title, bodyHtml, footerHtml = '', onMount = null }) {
  modalTitle.textContent = title;
  modalBody.innerHTML = bodyHtml;
  if (footerHtml) {
    modalFooter.innerHTML = footerHtml;
    modalFooter.classList.remove('hidden');
  } else {
    modalFooter.innerHTML = '';
    modalFooter.classList.add('hidden');
  }
  modalOverlay.classList.remove('hidden');
  if (onMount) onMount(modalCard);
}

function closeModal() {
  modalOverlay.classList.add('hidden');
  modalBody.innerHTML = '';
  modalFooter.innerHTML = '';
}

document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) closeModal();
});

const SIDEBAR_PREF_KEY = 'lgs_sidebar_collapsed';

function isMobileViewport() {
  return window.innerWidth <= 768;
}

function triggerLayoutRefresh() {
  setTimeout(() => window.dispatchEvent(new Event('resize')), 270);
}

function closeSidebarMobile() {
  sidebar.classList.remove('open');
  sidebarBackdrop.classList.add('hidden');
}

function toggleSidebar() {
  if (isMobileViewport()) {
    const willOpen = !sidebar.classList.contains('open');
    sidebar.classList.toggle('open', willOpen);
    sidebarBackdrop.classList.toggle('hidden', !willOpen);
  } else {
    const collapsed = appShell.classList.toggle('sidebar-collapsed');
    localStorage.setItem(SIDEBAR_PREF_KEY, collapsed ? '1' : '0');
    triggerLayoutRefresh();
  }
}

function hideSidebar() {
  if (isMobileViewport()) {
    closeSidebarMobile();
  } else {
    appShell.classList.add('sidebar-collapsed');
    localStorage.setItem(SIDEBAR_PREF_KEY, '1');
    triggerLayoutRefresh();
  }
}

// Pulihkan status terakhir sidebar di desktop
if (localStorage.getItem(SIDEBAR_PREF_KEY) === '1') {
  appShell.classList.add('sidebar-collapsed');
}

document.getElementById('btnOpenSidebar').addEventListener('click', toggleSidebar);
document.getElementById('btnCloseSidebar').addEventListener('click', hideSidebar);
sidebarBackdrop.addEventListener('click', closeSidebarMobile);
const btnQuickAbsen = document.getElementById('btnQuickAbsen');
const btnQuickTheme = document.getElementById('btnQuickTheme');
btnQuickAbsen.addEventListener('click', () => navigate('absensi'));

function syncThemeQuickButton() {
  if (!btnQuickTheme) return;
  const show = activeUser.role === 'ADMIN' && !activeUser.isReadOnly;
  btnQuickTheme.classList.toggle('hidden', !show);
}

function openQuickThemeModal() {
  if (activeUser.role !== 'ADMIN' || activeUser.isReadOnly) return;
  const activeId = getActiveThemeId();
  openModal({
    title: '🎨 Pilih Tema Tampilan Aplikasi',
    bodyHtml: `
      <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px;">
        Klik salah satu tema di bawah untuk langsung mengubah tampilan seluruh aplikasi. Pilihan Admin otomatis tersimpan untuk semua perangkat.
      </p>
      <div class="theme-grid" style="grid-template-columns:repeat(2, minmax(0, 1fr));">
        ${APP_THEMES.map((t) => {
          const isSelected = t.id === activeId;
          return `
            <button type="button" class="theme-card ${isSelected ? 'active' : ''}" data-quick-theme="${t.id}">
              <div class="theme-preview-box" style="background:${t.preview.bg};">
                <div class="theme-preview-sidebar" style="background:${t.preview.sidebar};">
                  <span class="theme-dot" style="background:${t.preview.primary};"></span>
                  <span class="theme-dot" style="background:${t.preview.accent};"></span>
                </div>
                <div class="theme-preview-main">
                  <div class="theme-preview-bar" style="background:linear-gradient(90deg, ${t.preview.primary}, ${t.preview.accent});"></div>
                  <div class="theme-preview-cards">
                    <span style="background:${t.preview.surface};"></span>
                    <span style="background:${t.preview.surface};"></span>
                  </div>
                </div>
              </div>
              <div class="theme-card-meta">
                <div class="row-between" style="gap:6px;">
                  <strong class="theme-card-name">${t.name}</strong>
                  <span class="badge ${isSelected ? 'badge-green' : 'badge-slate'}" style="font-size:10px;">${isSelected ? '✓ Aktif' : t.badge}</span>
                </div>
                <div class="theme-card-tagline">${t.tagline}</div>
              </div>
            </button>
          `;
        }).join('')}
      </div>
    `,
    onMount: (card) => {
      card.querySelectorAll('[data-quick-theme]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const themeId = btn.getAttribute('data-quick-theme');
          const applied = applyAppTheme(themeId, { persistLocal: true });
          try {
            const res = await saveAppThemeSetting(applied.id);
            toast(
              res?.migrationNeeded
                ? `🎨 Tema "${applied.name}" aktif! Jalankan supabase/add_locked_schedule_and_themes.sql agar sinkron ke semua perangkat.`
                : `🎨 Tema "${applied.name}" berhasil diterapkan!`,
              res?.migrationNeeded ? 'warn' : 'success'
            );
            closeModal();
            if (currentRoute === 'settings') navigate('settings', currentRouteParams);
          } catch (err) {
            toast(err.message || 'Gagal menyimpan tema.', 'error');
          }
        });
      });
    }
  });
}

btnQuickTheme?.addEventListener('click', openQuickThemeModal);

function showLoginView() {
  cleanupAbsensi();
  cleanupArusKas();
  cleanupLembur();
  setReadOnlyMode(false);
  if (autoCheckoutInterval) {
    clearInterval(autoCheckoutInterval);
    autoCheckoutInterval = null;
  }
  appShell.classList.add('hidden');
  authRoot.classList.remove('hidden');

  renderLoginScreen(authRoot, {
    toast,
    onShowInstallGuide: handleInstallPwaClick,
    onSupabaseAuthenticated: async (session) => {
      await enterSupabaseApp(session);
    }
  });
  syncInstallButtonsUI();
}

async function enterSupabaseApp(session) {
  try {
    const authUser = session.user;
    const profile = await getCurrentEmployeeProfile(authUser.id);
    if (!profile) {
      throw new Error(
        'Profil karyawan tidak ditemukan untuk akun email ini. Hubungi Admin untuk menambahkan email Anda di Master Karyawan.'
      );
    }

    const isSuperAdmin = profile.role === 'SUPER_ADMIN';
    const isAdmin = profile.role === 'ADMIN' || isSuperAdmin;
    setCloudMode(true, authUser.id);
    setReadOnlyMode(isSuperAdmin);
    await syncFromSupabase(isAdmin);
    const syncedTheme = getState().settings?.appTheme;
    if (syncedTheme) {
      applyAppTheme(syncedTheme, { persistLocal: true });
    }

    activeUser = {
      role: isAdmin ? 'ADMIN' : 'EMPLOYEE',
      isReadOnly: isSuperAdmin,
      employeeId: profile.id,
      label: isSuperAdmin ? 'Mode Pantau' : profile.name,
      email: profile.email || authUser.email,
      meta: isSuperAdmin
        ? 'Akses Lihat Semua Menu • Hanya-Baca'
        : isAdmin
        ? 'Admin / Owner • Akses Penuh'
        : `${profile.mode === 'LIVE' ? `Live • ${profile.division}` : 'Percetakan'}`
    };

    cloudUserBox.classList.remove('hidden');
    demoSwitcherBox.classList.add('hidden');
    btnSyncCloud.classList.remove('hidden');
    // Hilangkan tombol Absen Cepat di akun Owner / Mode Pantau (khusus Karyawan saja)
    btnQuickAbsen.classList.toggle('hidden', isAdmin);
    syncThemeQuickButton();
    cloudRoleBadge.textContent = isSuperAdmin
      ? '👁️ PANTAU (READ-ONLY)'
      : isAdmin
      ? '☁️ SUPABASE • OWNER'
      : '☁️ SUPABASE • KARYAWAN';
    cloudUserName.textContent = activeUser.label;
    cloudUserEmail.textContent = activeUser.email;
    activeUserMeta.textContent = activeUser.meta;

    authRoot.classList.add('hidden');
    appShell.classList.remove('hidden');

    startAutoCheckoutLoop();
    navigate(isAdmin ? 'dashboard' : 'absensi');
  } catch (err) {
    toast(err.message || 'Gagal memuat data Supabase.', 'error');
    await signOutSupabase();
    showLoginView();
  }
}

function enterDemoApp() {
  setCloudMode(false, null);
  setReadOnlyMode(false);
  cloudUserBox.classList.add('hidden');
  demoSwitcherBox.classList.remove('hidden');
  btnSyncCloud.classList.add('hidden');

  authRoot.classList.add('hidden');
  appShell.classList.remove('hidden');

  refreshUserSelector();
  syncThemeQuickButton();
  startAutoCheckoutLoop();
  navigate(activeUser.role === 'ADMIN' ? 'dashboard' : 'absensi');
}

function refreshUserSelector() {
  if (isCloudMode()) return;
  const state = getState();
  const prevVal = activeUserSelect.value || 'ADMIN';
  activeUserSelect.innerHTML = `
    <option value="ADMIN">👑 Admin / Owner LGS GRAFIS</option>
    <optgroup label="Simulasi Mode Karyawan">
      ${state.employees
        .filter((e) => e.active !== false)
        .map(
          (e) =>
            `<option value="${e.id}">👤 ${e.name} (${e.mode === 'LIVE' ? e.division : 'Percetakan'})</option>`
        )
        .join('')}
    </optgroup>
  `;
  activeUserSelect.value = [...activeUserSelect.options].some((o) => o.value === prevVal)
    ? prevVal
    : 'ADMIN';
  applySelectedDemoUser(activeUserSelect.value, false);
}

function applySelectedDemoUser(val, shouldNavigate = true) {
  const state = getState();
  if (val === 'ADMIN') {
    activeUser = {
      role: 'ADMIN',
      employeeId: null,
      label: 'Admin / Owner LGS GRAFIS',
      email: 'admin@lgsgrafis.id',
      meta: 'Mode Demo Lokal • Akses Penuh'
    };
  } else {
    const emp = state.employees.find((e) => e.id === val);
    if (emp) {
      activeUser = {
        role: 'EMPLOYEE',
        employeeId: emp.id,
        label: emp.name,
        email: emp.email || '',
        meta: `${emp.mode === 'LIVE' ? `Live • ${emp.division}` : 'Percetakan'} • Mode Demo`
      };
    }
  }
  activeUserMeta.textContent = activeUser.meta;
  syncThemeQuickButton();
  renderNav();
  if (shouldNavigate) {
    const allowed = ROUTES[currentRoute]?.roles.includes(activeUser.role);
    navigate(allowed ? currentRoute : activeUser.role === 'ADMIN' ? 'dashboard' : 'absensi');
  }
}

activeUserSelect.addEventListener('change', () => applySelectedDemoUser(activeUserSelect.value, true));

btnSyncCloud.addEventListener('click', async () => {
  if (!isCloudMode()) return;
  btnSyncCloud.disabled = true;
  btnSyncCloud.textContent = '⏳ Sync...';
  try {
    await syncFromSupabase(activeUser.role === 'ADMIN');
    const syncedTheme = getState().settings?.appTheme;
    if (syncedTheme) applyAppTheme(syncedTheme, { persistLocal: true });
    toast('Data terbaru berhasil disinkronkan dari Supabase.', 'success');
    navigate(currentRoute, currentRouteParams);
  } catch (err) {
    toast(err.message || 'Gagal sinkronisasi.', 'error');
  } finally {
    btnSyncCloud.disabled = false;
    btnSyncCloud.textContent = '🔄 Sync';
  }
});

btnLogout.addEventListener('click', async () => {
  if (isCloudMode()) {
    await signOutSupabase();
    setCloudMode(false, null);
    setReadOnlyMode(false);
    toast('Anda telah keluar dari akun.', 'info');
  } else {
    sessionStorage.removeItem(DEMO_SESSION_KEY);
  }
  showLoginView();
});

function renderNav() {
  const state = getState();
  const pendingOT = state.overtimes.filter((o) => o.status === 'PENDING').length;
  const pendingLeave = (state.leaveRequests || []).filter((l) => l.status === 'PENDING').length;
  const pendingCashflow = (state.cashflowEntries || []).filter((c) => c.status === 'PENDING').length;

  const grouped = {};
  Object.entries(ROUTES).forEach(([key, cfg]) => {
    if (!cfg.roles.includes(activeUser.role)) return;
    if (!grouped[cfg.section]) grouped[cfg.section] = [];
    grouped[cfg.section].push({ key, ...cfg });
  });

  sidebarNav.innerHTML = Object.entries(grouped)
    .map(
      ([sec, items]) => `
      <div class="nav-section-label">${sec}</div>
      ${items
        .map((it) => {
          const badge =
            it.key === 'lembur' && pendingOT > 0 && activeUser.role === 'ADMIN'
              ? `<span class="nav-badge">${pendingOT}</span>`
              : it.key === 'izin' && pendingLeave > 0 && activeUser.role === 'ADMIN'
              ? `<span class="nav-badge">${pendingLeave}</span>`
              : it.key === 'arusKas' && pendingCashflow > 0 && activeUser.role === 'ADMIN'
              ? `<span class="nav-badge">${pendingCashflow}</span>`
              : it.key === 'pesanan'
              ? `<span class="nav-badge">${state.orders.length}</span>`
              : '';
          const navTitle =
            it.key === 'absensi' && activeUser.role === 'ADMIN'
              ? 'Monitoring Absensi'
              : it.key === 'arusKas' && activeUser.role === 'EMPLOYEE'
              ? 'Input Kas / Setoran'
              : it.title;
          const navIcon =
            it.key === 'absensi' && activeUser.role === 'ADMIN'
              ? '📋'
              : it.key === 'arusKas' && activeUser.role === 'EMPLOYEE'
              ? '🧾'
              : it.icon;
          return `
            <button class="nav-item ${currentRoute === it.key ? 'active' : ''}" data-route="${it.key}">
              <span class="nav-item-left"><span>${navIcon}</span><span>${navTitle}</span></span>
              ${badge}
            </button>
          `;
        })
        .join('')}
    `
    )
    .join('');

  sidebarNav.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigate(btn.getAttribute('data-route'));
      closeSidebarMobile();
    });
  });

  const mobileKeys =
    activeUser.role === 'ADMIN'
      ? ['dashboard', 'absensi', 'arusKas', 'pesanan', 'payroll']
      : ['absensi', 'arusKas', 'izin', 'lembur', 'payroll'];

  mobileBottomNav.innerHTML = mobileKeys
    .map((key) => {
      const r = ROUTES[key];
      const shortName =
        key === 'dashboard'
          ? 'Home'
          : key === 'absensi'
          ? 'Absen'
          : key === 'arusKas'
          ? activeUser.role === 'ADMIN'
            ? 'BKU'
            : 'Kas'
          : key === 'pesanan'
          ? 'Order'
          : key === 'payroll'
          ? 'Gaji'
          : key === 'liveReport'
          ? 'Live'
          : r.title.split(' ')[0];
      return `
        <button class="bottom-nav-btn ${currentRoute === key ? 'active' : ''}" data-mroute="${key}">
          <span>${r.icon}</span>
          <span>${shortName}</span>
        </button>
      `;
    })
    .join('');

  mobileBottomNav.querySelectorAll('[data-mroute]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.getAttribute('data-mroute')));
  });
}

function navigate(routeKey, params = {}) {
  const cfg = ROUTES[routeKey] || ROUTES.dashboard;
  if (!cfg.roles.includes(activeUser.role)) {
    routeKey = activeUser.role === 'ADMIN' ? 'dashboard' : 'absensi';
  }

  if (currentRoute === 'absensi' && routeKey !== 'absensi') {
    cleanupAbsensi();
  }
  if (currentRoute === 'arusKas' && routeKey !== 'arusKas') {
    cleanupArusKas();
  }
  if (currentRoute === 'lembur' && routeKey !== 'lembur') {
    cleanupLembur();
  }

  currentRoute = routeKey;
  currentRouteParams = params;

  const target = ROUTES[currentRoute];
  if (currentRoute === 'absensi' && activeUser.role === 'ADMIN') {
    pageTitle.textContent = 'Monitoring Absensi Karyawan';
    pageSubtitle.textContent = 'Verifikasi foto selfie watermark, koordinat Maps & omset Live';
  } else if (currentRoute === 'arusKas' && activeUser.role === 'EMPLOYEE') {
    pageTitle.textContent = 'Input Kas & Setoran';
    pageSubtitle.textContent = 'Lapor setoran tunai/COD & belanja operasional ke Arus Kas Owner';
  } else {
    pageTitle.textContent = target.title;
    pageSubtitle.textContent = target.subtitle;
  }

  renderNav();

  const ctx = {
    activeUser,
    routeParams: currentRouteParams,
    navigate,
    toast,
    openModal,
    closeModal,
    refreshUserSelector
  };

  target.render(viewContainer, ctx);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function startClock() {
  const timeEl = document.getElementById('liveClockTime');
  const dateEl = document.getElementById('liveClockDate');
  const tick = () => {
    const now = new Date();
    timeEl.textContent = now.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    dateEl.textContent = now.toLocaleDateString('id-ID', {
      weekday: 'long',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };
  tick();
  setInterval(tick, 1000);
}

function updateOnlineStatus() {
  if (navigator.onLine) {
    onlineBadge.className = 'status-pill status-online';
    onlineBadge.textContent = isCloudMode() ? '● Cloud Online' : '● Online';
  } else {
    onlineBadge.className = 'status-pill status-offline';
    onlineBadge.textContent = '● Offline (PWA)';
  }
}
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);

let deferredInstallPrompt = window.__lgsDeferredPrompt || null;
const btnInstallPwa = document.getElementById('btnInstallPwa');
const iosInstallBanner = document.getElementById('iosInstallBanner');
const iosBannerSub = document.getElementById('iosBannerSub');
const IOS_BANNER_DISMISS_KEY = 'lgs_ios_banner_dismissed_v20';

function detectDevicePwaContext() {
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const isIPhone = /iPhone|iPod/i.test(ua);
  const isIPad = /iPad/i.test(ua) || (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isIOS = isIPhone || isIPad;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isInAppBrowser =
    isIOS && /(WhatsApp|FBAN|FBAV|Instagram|Line|TikTok|BytedanceWebview|Twitter|GSA\/|Telegram)/i.test(ua);
  const isCriOS = isIOS && /CriOS/i.test(ua);
  const isFxiOS = isIOS && /FxiOS/i.test(ua);
  const isEdgiOS = isIOS && /EdgiOS/i.test(ua);
  const isIOSSafari = isIOS && !isInAppBrowser && !isCriOS && !isFxiOS && !isEdgiOS && /Safari/i.test(ua);
  const isSecure = window.isSecureContext || window.location.protocol === 'https:' || window.location.hostname === 'localhost';
  return {
    isIOS,
    isIPhone,
    isIPad,
    isStandalone,
    isInAppBrowser,
    isCriOS,
    isFxiOS,
    isEdgiOS,
    isIOSSafari,
    isSecure
  };
}

function updateIosBannerUI() {
  if (!iosInstallBanner) return;
  const dev = detectDevicePwaContext();
  const dismissed = sessionStorage.getItem(IOS_BANNER_DISMISS_KEY) === '1';
  if (!dev.isIOS || dev.isStandalone || dismissed) {
    iosInstallBanner.classList.add('hidden');
    return;
  }
  if (iosBannerSub) {
    iosBannerSub.textContent = dev.isInAppBrowser
      ? 'Buka link ini di Safari iPhone dulu untuk menginstall'
      : dev.isCriOS || dev.isEdgiOS || dev.isFxiOS
      ? 'Gunakan tombol Share (kanan atas) atau buka di Safari'
      : 'Ketuk Share (⬆️) di bawah → Tambah ke Layar Utama';
  }
  iosInstallBanner.classList.remove('hidden');
}

document.getElementById('btnIosBannerGuide')?.addEventListener('click', () => {
  handleInstallPwaClick();
});
document.getElementById('btnIosBannerClose')?.addEventListener('click', () => {
  sessionStorage.setItem(IOS_BANNER_DISMISS_KEY, '1');
  iosInstallBanner?.classList.add('hidden');
});

function syncInstallButtonsUI() {
  const dev = detectDevicePwaContext();
  const loginInstallBtn = document.getElementById('btnLoginInstallPwa');
  if (dev.isStandalone) {
    btnInstallPwa.classList.add('hidden');
    if (loginInstallBtn) loginInstallBtn.classList.add('hidden');
    updateIosBannerUI();
    return;
  }

  if (deferredInstallPrompt) {
    btnInstallPwa.classList.remove('hidden');
    btnInstallPwa.textContent = '📲 Install Aplikasi Sekarang';
    if (loginInstallBtn) {
      loginInstallBtn.classList.remove('hidden');
      loginInstallBtn.className = 'btn btn-success btn-xs';
      loginInstallBtn.textContent = '📲 Install Sekarang';
    }
  } else if (dev.isIOS) {
    btnInstallPwa.classList.remove('hidden');
    btnInstallPwa.textContent = '🍎 Cara Install di iPhone';
    if (loginInstallBtn) {
      loginInstallBtn.classList.remove('hidden');
      loginInstallBtn.className = 'btn btn-primary btn-xs';
      loginInstallBtn.textContent = '🍎 Install di iPhone';
    }
  } else {
    btnInstallPwa.classList.remove('hidden');
    btnInstallPwa.textContent = '📲 Install Aplikasi';
  }
  updateIosBannerUI();
}

window.addEventListener('lgs-pwa-ready', () => {
  deferredInstallPrompt = window.__lgsDeferredPrompt;
  syncInstallButtonsUI();
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  window.__lgsDeferredPrompt = e;
  syncInstallButtonsUI();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  window.__lgsDeferredPrompt = null;
  btnInstallPwa.classList.add('hidden');
  iosInstallBanner?.classList.add('hidden');
  toast('✅ Aplikasi LGS GRAFIS berhasil ter-install di perangkat Anda!', 'success');
});

function openIosInstallModal(dev) {
  const currentUrl = window.location.href;
  const swReady = 'serviceWorker' in navigator;

  const browserAlert = !dev.isSecure
    ? `<div class="alert alert-danger" style="margin-bottom:12px;">
         <span>⚠️</span>
         <div>
           <strong>Koneksi belum HTTPS:</strong> iPhone/iOS mewajibkan alamat <strong>HTTPS</strong> agar PWA, Kamera Selfie, dan GPS bekerja penuh. Pastikan aplikasi dibuka lewat link deploy HTTPS (Vercel).
         </div>
       </div>`
    : dev.isInAppBrowser
    ? `<div class="alert alert-warn" style="margin-bottom:12px;">
         <span>⚠️</span>
         <div>
           <strong>Anda membuka link dari browser dalam aplikasi (WhatsApp / IG / TikTok):</strong>
           iPhone <strong>tidak menyediakan tombol Install</strong> di browser dalam aplikasi. Salin link di bawah lalu tempel &amp; buka di <strong>Safari</strong>.
         </div>
       </div>`
    : dev.isCriOS || dev.isEdgiOS || dev.isFxiOS
    ? `<div class="alert alert-info" style="margin-bottom:12px;">
         <span>💡</span>
         <div>
           <strong>Anda memakai ${dev.isCriOS ? 'Chrome' : dev.isEdgiOS ? 'Edge' : 'Firefox'} di iPhone:</strong>
           Pada iOS 16.4+, Anda bisa ketuk ikon <strong>Share (⬆️) di kanan atas</strong> → <strong>Tambahkan ke Layar Utama</strong>. Jika menu tersebut tidak muncul, salin link di bawah dan buka di <strong>Safari</strong>.
         </div>
       </div>`
    : `<div class="alert alert-success" style="margin-bottom:12px;">
         <span>🍎</span>
         <div>
           <strong>Siap Dipasang di Safari iPhone!</strong>
           Apple iOS tidak memunculkan popup install otomatis seperti Android, sehingga pemasangan dilakukan 3 ketukan cepat di Safari:
         </div>
       </div>`;

  const stepsHtml = dev.isInAppBrowser
    ? `
      <div class="ios-step-list">
        <div class="ios-step-item">
          <span class="ios-step-num">1</span>
          <div>Klik tombol <strong>📋 Salin Link Aplikasi</strong> di bawah (atau ketuk ikon kompas/Safari di pojok layar).</div>
        </div>
        <div class="ios-step-item">
          <span class="ios-step-num">2</span>
          <div>Buka aplikasi <strong>Safari</strong> di iPhone, tempel link di kolom alamat, lalu buka halaman ini.</div>
        </div>
        <div class="ios-step-item">
          <span class="ios-step-num">3</span>
          <div>Di Safari, ketuk ikon <strong>Share (⬆️)</strong> di bagian bawah → geser ke bawah → pilih <strong>➕ Tambah ke Layar Utama (Add to Home Screen)</strong> → ketuk <strong>Tambah</strong>.</div>
        </div>
      </div>
    `
    : `
      <div class="ios-step-list">
        <div class="ios-step-item">
          <span class="ios-step-num">1</span>
          <div>
            Ketuk tombol <strong>Share</strong> (ikon kotak dengan panah ke atas <strong>⬆️</strong>)
            ${dev.isCriOS || dev.isEdgiOS || dev.isFxiOS ? 'di <strong>pojok kanan atas</strong> address bar' : 'di <strong>bar bagian bawah Safari</strong> (atau kanan atas di iPad)'}.
          </div>
        </div>
        <div class="ios-step-item">
          <span class="ios-step-num">2</span>
          <div>
            Geser daftar menu ke bawah lalu pilih <strong>➕ Tambah ke Layar Utama</strong> <em>(Add to Home Screen)</em>.
          </div>
        </div>
        <div class="ios-step-item">
          <span class="ios-step-num">3</span>
          <div>
            Pastikan nama <strong>LGS GRAFIS</strong> tampil beserta ikon logo, lalu ketuk <strong>Tambah (Add)</strong> di pojok kanan atas. Ikon aplikasi langsung muncul di Home Screen iPhone Anda!
          </div>
        </div>
      </div>
    `;

  openModal({
    title: '🍎 Panduan Install Aplikasi di iPhone / iPad',
    bodyHtml: `
      ${browserAlert}
      ${stepsHtml}

      <div style="margin-top:12px;">
        <button type="button" id="btnCopyIosAppUrl" class="btn btn-primary btn-block">📋 Salin Link Aplikasi (Untuk Buka di Safari)</button>
      </div>

      <div class="ios-diag-grid">
        <div class="ios-diag-pill">
          <span>Protokol HTTPS</span>
          <span class="badge ${dev.isSecure ? 'badge-green' : 'badge-red'}">${dev.isSecure ? '✓ Aman' : '✕ HTTP'}</span>
        </div>
        <div class="ios-diag-pill">
          <span>Ikon Apple 180px</span>
          <span class="badge badge-green">✓ PNG Siap</span>
        </div>
        <div class="ios-diag-pill">
          <span>Service Worker</span>
          <span class="badge ${swReady ? 'badge-green' : 'badge-amber'}">${swReady ? '✓ Aktif' : 'Standar'}</span>
        </div>
        <div class="ios-diag-pill">
          <span>Browser Terdeteksi</span>
          <span class="badge ${dev.isIOSSafari ? 'badge-green' : 'badge-amber'}">${dev.isIOSSafari ? 'Safari' : dev.isInAppBrowser ? 'In-App' : dev.isCriOS ? 'Chrome iOS' : 'iOS Web'}</span>
        </div>
      </div>
    `,
    onMount: (card) => {
      card.querySelector('#btnCopyIosAppUrl')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(currentUrl);
          toast('✅ Link aplikasi disalin! Tempel & buka di Safari iPhone Anda.', 'success');
        } catch {
          prompt('Salin link aplikasi ini dan buka di Safari iPhone:', currentUrl);
        }
      });
    }
  });
}

async function handleInstallPwaClick() {
  const promptEvent = deferredInstallPrompt || window.__lgsDeferredPrompt;
  if (promptEvent) {
    promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      toast('✅ Mengunduh & memasang Aplikasi LGS GRAFIS...', 'success');
    }
    deferredInstallPrompt = null;
    window.__lgsDeferredPrompt = null;
    syncInstallButtonsUI();
    return;
  }

  const dev = detectDevicePwaContext();
  if (dev.isIOS) {
    openIosInstallModal(dev);
    return;
  }

  openModal({
    title: '📲 Install Aplikasi LGS GRAFIS',
    bodyHtml: `
      <div class="alert alert-info" style="margin-bottom:12px;">
        <span>💡</span>
        <div>
          Jika tombol install otomatis belum muncul, kemungkinan aplikasi <strong>sudah terpasang</strong> atau browser menunggu beberapa detik untuk memuat manifest PWA.
        </div>
      </div>
      <div class="ios-step-list">
        <div class="ios-step-item">
          <span class="ios-step-num">1</span>
          <div><strong>Android (Chrome):</strong> Ketuk menu titik tiga (⋮) di kanan atas → pilih <strong>Install app / Tambahkan ke layar utama</strong>.</div>
        </div>
        <div class="ios-step-item">
          <span class="ios-step-num">2</span>
          <div><strong>Laptop / PC (Chrome / Edge):</strong> Klik ikon <strong>Install (⊕)</strong> di sisi kanan kolom alamat browser.</div>
        </div>
      </div>
    `
  });
}

btnInstallPwa.addEventListener('click', handleInstallPwaClick);
syncInstallButtonsUI();

if ('serviceWorker' in navigator) {
  let swReloaded = false;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Hindari reload paksa saat pemasangan SW pertama kali (krusial untuk kelancaran PWA iOS Safari)
    if (!hadController || swReloaded) return;
    swReloaded = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  });
}

async function checkAndRunAutoCheckout(silent = false) {
  if (isReadOnlyMode()) return;
  const st = getState();
  const hasExpired = (st.attendance || []).some(
    (a) => a.checkInTime && !a.checkOutTime && new Date() > getCheckoutDeadlineDate(a)
  );
  if (!hasExpired) return;
  try {
    const count = await runAutoCheckoutEngine();
    if (count > 0) {
      if (!silent) {
        toast(
          `⏰ ${count} absensi melewati batas pulang (17:00) otomatis dicatat pulang ½ Hari dan disesuaikan ke gaji.`,
          'warn'
        );
      }
      if (['dashboard', 'absensi', 'payroll'].includes(currentRoute)) {
        navigate(currentRoute, currentRouteParams);
      }
    }
  } catch {
    // Abaikan error sementara saat jaringan offline
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !appShell.classList.contains('hidden')) {
    checkAndRunAutoCheckout(false);
  }
});

function startAutoCheckoutLoop() {
  if (autoCheckoutInterval) clearInterval(autoCheckoutInterval);
  // Jalankan langsung saat masuk aplikasi, lalu cek otomatis setiap 60 detik
  checkAndRunAutoCheckout(false);
  autoCheckoutInterval = setInterval(() => {
    if (!document.hidden) {
      checkAndRunAutoCheckout(false);
    }
  }, 60000);
}

async function boot() {
  applyAppTheme(getSavedLocalTheme(), { persistLocal: false });
  startClock();
  updateOnlineStatus();

  if (isSupabaseConfigured()) {
    const session = await getActiveSession();
    if (session) {
      await enterSupabaseApp(session);
      updateOnlineStatus();
      return;
    }
  }

  if (sessionStorage.getItem(DEMO_SESSION_KEY) === '1') {
    enterDemoApp();
    return;
  }

  showLoginView();
}

boot();
