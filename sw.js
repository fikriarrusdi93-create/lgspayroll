const CACHE_NAME = 'lgs-payroll-v22';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './apple-touch-icon.png',
  './css/styles.css',
  './icons/logo-lgs.jpg',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/logo-fallback.svg',
  './js/config.js',
  './js/themes.js',
  './js/supabaseClient.js',
  './js/app.js',
  './js/store.js',
  './js/geo.js',
  './js/camera.js',
  './js/payroll.js',
  './js/export.js',
  './js/views/login.js',
  './js/views/dashboard.js',
  './js/views/absensi.js',
  './js/views/izin.js',
  './js/views/karyawan.js',
  './js/views/lembur.js',
  './js/views/pinjaman.js',
  './js/views/payrollView.js',
  './js/views/pesanan.js',
  './js/views/liveReport.js',
  './js/views/arusKas.js',
  './js/views/settings.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(ASSETS.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;

  const isCodeOrDoc =
    event.request.mode === 'navigate' ||
    /\.(js|css|html|json)$/i.test(reqUrl.pathname) ||
    reqUrl.pathname === '/';

  // Navigasi halaman (termasuk saat iOS membuka PWA dari Layar Utama)
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', clone));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(event.request, { ignoreSearch: true })
            .then((hit) => hit || caches.match('./index.html', { ignoreSearch: true }))
        )
    );
    return;
  }

  event.respondWith(
    fetch(event.request, isCodeOrDoc ? { cache: 'no-store' } : undefined)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
