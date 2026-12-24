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
  syncFromSupabase,
  runAutoCheckoutEngine
} from './store.js';
import {
  getActiveSession,
  getCurrentEmployeeProfile,
  signOutSupabase
} from './supabaseClient.js';
import { isSupabaseConfigured } from './config.js';
import { renderLoginScreen } from './views/login.js';
import { renderDashboard } from './views/dashboard.js';
import { renderAbsensi, cleanupAbsensi } from './views/absensi.js';
import { renderIzin } from './views/izin.js';
import { renderKaryawan } from './views/karyawan.js';
import { renderLembur, cleanupLembur } from './views/lembur.js';
import { renderPinjaman } from './views/pinjaman.js';
import { renderPayrollView } from './views/payrollView.js';
import { renderPesanan } from './views/pesanan.js';
import { renderLiveReport } from './views/liveReport.js';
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
    subtitle: 'Koordinat GPS, jam pulang 15:00–17:00, shift live & tarif lembur',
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
btnQuickAbsen.addEventListener('click', () => navigate('absensi'));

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
const isStandaloneMode =
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

function syncInstallButtonsUI() {
  const loginInstallBtn = document.getElementById('btnLoginInstallPwa');
  if (isStandaloneMode) {
    btnInstallPwa.classList.add('hidden');
    if (loginInstallBtn) loginInstallBtn.classList.add('hidden');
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
  } else {
    btnInstallPwa.classList.remove('hidden');
    btnInstallPwa.textContent = '📲 Install Aplikasi';
  }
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
  toast('✅ Aplikasi LGS GRAFIS berhasil ter-install di perangkat Anda!', 'success');
});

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

  // Cek apakah sudah terinstall atau browser iOS Safari (yang tidak punya prompt otomatis)
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  if (isIOS) {
    toast('Di iPhone Safari: ketuk ikon Share (⬆️) di bawah → "Add to Home Screen".', 'info');
  } else {
    toast(
      'Aplikasi sudah terpasang ATAU browser sedang memuat ikon PWA. Klik ikon Install di sisi kanan address bar Chrome/Edge, atau tutup & jalankan ulang JALANKAN_APLIKASI.bat lalu refresh.',
      'warn'
    );
  }
}

btnInstallPwa.addEventListener('click', handleInstallPwaClick);
syncInstallButtonsUI();

if ('serviceWorker' in navigator) {
  let swReloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloaded) return;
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

function startAutoCheckoutLoop() {
  if (autoCheckoutInterval) clearInterval(autoCheckoutInterval);
  // Mode pengembangan: timer auto-checkout latar belakang dinonaktifkan sementara
  // agar bebas tes Absen Masuk & Absen Pulang kapan saja (termasuk di atas jam 17:00).
}

async function boot() {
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
