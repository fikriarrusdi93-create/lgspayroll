/**
 * Modul Geolocation Real-Time, Anti-Fake GPS Multi-Sampel & Peta Interaktif (Leaflet) — LGS GRAFIS
 * - Membaca lokasi SEBENARNYA perangkat secara live (maximumAge: 0, anti cache lama!)
 * - Menyaring sinyal GPS dengan akurasi terbaik (radius meter terkecil)
 * - Analisis Anti-Fake GPS berlapis:
 *   1) Deteksi tampering API browser Geolocation (extension/DevTools spoofer)
 *   2) Deteksi akurasi mustahil (<= 0m, <= 1m buatan) & akurasi terlalu lebar (> batas meter)
 *   3) Deteksi koordinat beku identik + metadata satelit kosong (mock location statis)
 *   4) Deteksi teleportasi kecepatan mustahil antar sampel & terhadap lokasi terakhir perangkat
 *   5) Deteksi timestamp tidak sinkron (masa depan / cache basi)
 * - Reverse Geocoding alamat asli (Jalan/Desa/Kecamatan/Kota) via OpenStreetMap Nominatim
 * - Peta interaktif Leaflet (mode Peta Jalan & Satelit) dengan pin live perangkat + pin kantor
 */

const LAST_FIX_STORAGE_KEY = 'lgs_last_verified_gps_v1';

export function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function getGoogleMapsUrl(lat, lng) {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

export function isLikelyMobileDevice() {
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && window.innerWidth <= 1024);
}

function isNativeGeoFunction(fn) {
  if (typeof fn !== 'function') return false;
  try {
    const src = Function.prototype.toString.call(fn);
    return src.includes('[native code]');
  } catch {
    return true;
  }
}

function readLastStoredFix() {
  try {
    const raw = localStorage.getItem(LAST_FIX_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveVerifiedLocationFix(fix) {
  if (!fix || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return;
  try {
    localStorage.setItem(
      LAST_FIX_STORAGE_KEY,
      JSON.stringify({
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
        timestamp: Date.now()
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Analisis Anti-Fake GPS dari kumpulan sampel watchPosition + riwayat terakhir
 */
export function evaluateAntiFakeGps(samples, bestFix, { maxAccuracyMeters = 250 } = {}) {
  const hardFlags = [];
  const softFlags = [];
  let trustScore = 100;
  const list = Array.isArray(samples) && samples.length > 0 ? samples : bestFix ? [bestFix] : [];
  const fix = bestFix || list[list.length - 1];

  if (!fix) {
    return {
      trustScore: 0,
      trustLevel: 'BLOCKED',
      mockSuspected: true,
      mockReason: 'Data koordinat GPS kosong',
      flags: ['NO_FIX'],
      sampleCount: 0
    };
  }

  // 1. Cek integritas fungsi browser Geolocation (deteksi spoofer ekstensi / DevTools override)
  if (
    navigator.geolocation &&
    (!isNativeGeoFunction(navigator.geolocation.getCurrentPosition) ||
      !isNativeGeoFunction(navigator.geolocation.watchPosition))
  ) {
    hardFlags.push('BROWSER_GEO_OVERRIDDEN');
    trustScore -= 70;
  }

  // 2. Validitas koordinat dasar
  if (
    !Number.isFinite(fix.lat) ||
    !Number.isFinite(fix.lng) ||
    fix.lat < -90 ||
    fix.lat > 90 ||
    fix.lng < -180 ||
    fix.lng > 180 ||
    (fix.lat === 0 && fix.lng === 0)
  ) {
    hardFlags.push('INVALID_COORDINATES');
    trustScore -= 90;
  }

  // 3. Cek akurasi tidak wajar (0m / <= 1m khas Fake GPS Android & ekstensi)
  const rawAcc = Number(fix.rawAccuracy ?? fix.accuracy);
  if (!Number.isFinite(rawAcc) || rawAcc <= 0) {
    hardFlags.push('ZERO_ACCURACY_MOCK');
    trustScore -= 80;
  } else if (rawAcc <= 1.0) {
    hardFlags.push('ARTIFICIAL_1M_ACCURACY');
    trustScore -= 65;
  } else if (rawAcc > maxAccuracyMeters) {
    softFlags.push(`LOW_ACCURACY_${Math.round(rawAcc)}M`);
    trustScore -= 30;
  }

  // 4. Cek timestamp masa depan atau cache basi
  const now = Date.now();
  const tsDiffSec = Math.round((now - (fix.timestamp || now)) / 1000);
  if (tsDiffSec < -120) {
    hardFlags.push('FUTURE_GPS_TIMESTAMP');
    trustScore -= 60;
  } else if (tsDiffSec > 60) {
    softFlags.push('STALE_GPS_TIMESTAMP');
    trustScore -= 25;
  }

  // 5. Analisis antar sampel: teleportasi & koordinat beku buatan
  if (list.length >= 2) {
    let exactSameCoords = true;
    let exactSameAcc = true;
    let allNoAltitude = true;
    let allNoMotion = true;

    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      if (cur.altitude !== null && cur.altitude !== undefined) allNoAltitude = false;
      if (
        (cur.speed !== null && cur.speed !== undefined) ||
        (cur.heading !== null && cur.heading !== undefined)
      ) {
        allNoMotion = false;
      }

      if (i > 0) {
        const prev = list[i - 1];
        if (cur.rawLat !== prev.rawLat || cur.rawLng !== prev.rawLng) {
          exactSameCoords = false;
        }
        if (cur.rawAccuracy !== prev.rawAccuracy) {
          exactSameAcc = false;
        }

        // Cek loncatan teleportasi antar sampel presisi tinggi
        const dtSec = Math.max(0.1, ((cur.receivedAt || cur.timestamp) - (prev.receivedAt || prev.timestamp)) / 1000);
        const stepDist = calculateDistanceMeters(prev.lat, prev.lng, cur.lat, cur.lng);
        const bothSharp = (prev.accuracy || 999) <= 80 && (cur.accuracy || 999) <= 80;
        if (bothSharp && stepDist > 400 && dtSec <= 60 && stepDist / dtSec > 55) {
          hardFlags.push(`TELEPORT_SAMPLE_${stepDist}M`);
          trustScore -= 70;
        }
      }
    }

    const spanMs =
      (list[list.length - 1].receivedAt || now) - (list[0].receivedAt || now);

    // Indikasi kuat mock GPS statis di HP: >= 4 sampel identik persis + akurasi bulat rendah <= 5m + tanpa altitude/speed
    if (
      isLikelyMobileDevice() &&
      list.length >= 4 &&
      spanMs >= 2000 &&
      exactSameCoords &&
      exactSameAcc &&
      rawAcc <= 5 &&
      Number.isInteger(rawAcc) &&
      allNoAltitude &&
      allNoMotion
    ) {
      hardFlags.push('STATIC_MOCK_SIGNAL');
      trustScore -= 65;
    } else if (
      isLikelyMobileDevice() &&
      list.length >= 3 &&
      exactSameCoords &&
      exactSameAcc &&
      allNoAltitude &&
      allNoMotion &&
      rawAcc <= 10
    ) {
      softFlags.push('LOW_VARIANCE_SIGNAL');
      trustScore -= 20;
    }
  }

  // 6. Cek teleportasi terhadap lokasi terverifikasi terakhir di perangkat ini
  const prevStored = readLastStoredFix();
  if (prevStored && Number.isFinite(prevStored.lat) && Number.isFinite(prevStored.lng)) {
    const elapsedSec = (now - (prevStored.timestamp || 0)) / 1000;
    if (elapsedSec > 1 && elapsedSec <= 900) {
      const jumpMeters = calculateDistanceMeters(prevStored.lat, prevStored.lng, fix.lat, fix.lng);
      const bothReliable = (prevStored.accuracy || 999) <= 100 && (fix.accuracy || 999) <= 100;
      if (bothReliable && jumpMeters > 500 && jumpMeters / elapsedSec > 55) {
        hardFlags.push(`TELEPORT_HISTORY_${jumpMeters}M`);
        trustScore -= 70;
      }
    }
  }

  trustScore = Math.max(0, Math.min(100, trustScore));
  const mockSuspected = hardFlags.length > 0 || trustScore < 40;
  const allFlags = [...hardFlags, ...softFlags];

  const reasonMap = {
    BROWSER_GEO_OVERRIDDEN: 'API Lokasi browser dimodifikasi / terdeteksi ekstensi spoofer',
    INVALID_COORDINATES: 'Koordinat GPS tidak valid',
    ZERO_ACCURACY_MOCK: 'Akurasi GPS 0 meter (pola Fake GPS)',
    ARTIFICIAL_1M_ACCURACY: 'Akurasi buatan <= 1 meter (pola Fake GPS)',
    FUTURE_GPS_TIMESTAMP: 'Waktu sinyal GPS tidak sinkron / dimanipulasi',
    STATIC_MOCK_SIGNAL: 'Sinyal GPS beku identik tanpa fluktuasi satelit (indikasi Mock GPS)'
  };

  let mockReason = '';
  if (hardFlags.length > 0) {
    const first = hardFlags[0];
    if (first.startsWith('TELEPORT_')) {
      mockReason = 'Terdeteksi perpindahan lokasi mustahil / teleportasi (indikasi Fake GPS)';
    } else {
      mockReason = reasonMap[first] || 'Terdeteksi anomali sinyal Fake GPS';
    }
  } else if (mockSuspected) {
    mockReason = 'Skor keaslian sinyal GPS terlalu rendah';
  }

  return {
    trustScore,
    trustLevel: mockSuspected ? 'BLOCKED' : trustScore >= 75 ? 'VERIFIED' : 'WARNING',
    mockSuspected,
    mockReason,
    flags: allFlags,
    sampleCount: list.length
  };
}

export async function checkLocationEnvironment() {
  if (!('geolocation' in navigator)) {
    return {
      ok: false,
      code: 'UNSUPPORTED',
      message: 'Browser/perangkat ini tidak mendukung GPS Geolocation.'
    };
  }

  const isLocal =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '[::1]';

  if (!window.isSecureContext && !isLocal) {
    return {
      ok: false,
      code: 'INSECURE_CONTEXT',
      message:
        'Akses GPS & Kamera ditolak browser karena halaman tidak dibuka lewat HTTPS atau localhost.'
    };
  }

  if (navigator.permissions && navigator.permissions.query) {
    try {
      const perm = await navigator.permissions.query({ name: 'geolocation' });
      if (perm.state === 'denied') {
        return {
          ok: false,
          code: 'PERMISSION_DENIED',
          message:
            'Izin Lokasi diblokir di browser. Klik ikon info/gembok di bilah alamat → Lokasi → Izinkan, lalu muat ulang.'
        };
      }
    } catch {
      // Safari iOS tidak mendukung permissions.query untuk geolocation
    }
  }

  return { ok: true };
}

export function mapGeoError(err) {
  if (!err) return 'Gagal membaca lokasi perangkat.';
  switch (err.code) {
    case 1:
      return 'Izin lokasi ditolak. Aktifkan izin Lokasi untuk browser di pengaturan HP/Windows Anda.';
    case 2:
      return 'Sinyal GPS/Lokasi perangkat tidak tersedia. Nyalakan GPS / Windows Location Services lalu coba lagi.';
    case 3:
      return 'Waktu pencarian sinyal GPS habis. Pastikan GPS menyala lalu klik "Kalibrasi Ulang GPS".';
    default:
      return err.message || 'Terjadi kendala saat membaca lokasi.';
  }
}

/**
 * Reverse Geocoding alamat sebenarnya dari koordinat perangkat (Bahasa Indonesia)
 */
let lastGeoKey = '';
let lastGeoAddress = '';

export async function reverseGeocodeAddress(lat, lng) {
  const key = `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;
  if (key === lastGeoKey && lastGeoAddress) return lastGeoAddress;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&accept-language=id`;
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return '';
    const data = await res.json();
    const a = data.address || {};
    const parts = [
      a.road || a.pedestrian || a.neighbourhood || a.hamlet,
      a.village || a.suburb || a.town,
      a.city_district || a.county || a.city,
      a.state
    ].filter(Boolean);
    const formatted = parts.length > 0 ? parts.join(', ') : data.display_name || '';
    lastGeoKey = key;
    lastGeoAddress = formatted;
    return formatted;
  } catch {
    return '';
  }
}

/**
 * Ambil lokasi REAL-TIME perangkat (maximumAge: 0, anti cache lama!)
 * Mengumpulkan multi-sampel GPS presisi tinggi untuk penyaringan akurasi & verifikasi Anti-Fake GPS.
 */
export async function getReliableLocation({
  onProgress = () => {},
  onSample = () => {},
  desiredAccuracy = 25,
  highAccuracyTimeout = 11000,
  verifyAntiFake = false,
  maxAccuracyMeters = 250
} = {}) {
  const env = await checkLocationEnvironment();
  if (!env.ok) {
    throw new Error(env.message);
  }

  onProgress(
    verifyAntiFake
      ? 'Memverifikasi sinyal satelit & keaslian GPS perangkat (anti-Fake GPS)...'
      : 'Membaca sinyal GPS langsung dari perangkat (tanpa cache)...'
  );

  const collectedSamples = [];

  const highAccResult = await new Promise((resolve) => {
    let bestFix = null;
    let sampleCount = 0;
    let settled = false;
    let watchId = null;
    const startedAt = Date.now();

    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      clearTimeout(timer);
      resolve(val);
    };

    const timer = setTimeout(() => {
      finish(bestFix ? { ok: true, fix: bestFix } : { ok: false, reason: 'TIMEOUT' });
    }, highAccuracyTimeout);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        sampleCount++;
        const rawAcc = Number(pos.coords.accuracy);
        const acc = Number.isFinite(rawAcc) ? Math.round(rawAcc) : 999;
        const fix = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          rawLat: pos.coords.latitude,
          rawLng: pos.coords.longitude,
          accuracy: acc,
          rawAccuracy: Number.isFinite(rawAcc) ? rawAcc : 999,
          altitude: pos.coords.altitude,
          altitudeAccuracy: pos.coords.altitudeAccuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
          source:
            acc <= 80
              ? 'GPS Satelit / Presisi Tinggi'
              : acc <= 500
              ? 'Wi-Fi / Menara Seluler'
              : 'Estimasi Jaringan/IP (Akurasi Rendah)',
          timestamp: pos.timestamp || Date.now(),
          receivedAt: Date.now()
        };

        collectedSamples.push(fix);

        // Ambil selalu fix paling akurat, atau fix lebih baru jika akurasinya mirip
        if (!bestFix || fix.accuracy <= bestFix.accuracy) {
          bestFix = fix;
          onSample(bestFix);
          onProgress(
            verifyAntiFake
              ? `Memeriksa keaslian GPS (±${fix.accuracy}m • sampel #${sampleCount})...`
              : `Sinyal perangkat terbaca (±${fix.accuracy}m • sampel #${sampleCount}), menyempurnakan...`
          );
        }

        const elapsed = Date.now() - startedAt;
        if (verifyAntiFake) {
          // Untuk verifikasi anti-Fake GPS: kumpulkan minimal 3 sampel (>= 2.2 detik) jika sinyal tajam
          if (fix.accuracy <= desiredAccuracy && sampleCount >= 3 && elapsed >= 2200) {
            finish({ ok: true, fix: bestFix });
          } else if (fix.accuracy <= 80 && sampleCount >= 4 && elapsed >= 3400) {
            finish({ ok: true, fix: bestFix });
          } else if (elapsed >= 4500 && bestFix) {
            finish({ ok: true, fix: bestFix });
          }
        } else {
          // Berhenti cepat jika sudah dapat GPS sangat tajam (<= 25m) dan minimal 1.2 detik berlalu
          if (fix.accuracy <= desiredAccuracy && (sampleCount >= 2 || elapsed >= 1500)) {
            finish({ ok: true, fix: bestFix });
          } else if (fix.accuracy <= 65 && sampleCount >= 3 && elapsed >= 3000) {
            finish({ ok: true, fix: bestFix });
          }
        }
      },
      (err) => {
        if (err.code === 1) {
          finish({ ok: false, fatal: true, error: err });
        } else if (bestFix) {
          finish({ ok: true, fix: bestFix });
        } else {
          finish({ ok: false, error: err });
        }
      },
      {
        enableHighAccuracy: true,
        timeout: highAccuracyTimeout,
        maximumAge: 0 // WAJIB 0 agar selalu baca lokasi nyata sekarang, bukan cache lama!
      }
    );
  });

  if (highAccResult.ok) {
    const antiFake = evaluateAntiFakeGps(collectedSamples, highAccResult.fix, { maxAccuracyMeters });
    return {
      ...highAccResult.fix,
      trustScore: antiFake.trustScore,
      trustLevel: antiFake.trustLevel,
      mockSuspected: antiFake.mockSuspected,
      mockReason: antiFake.mockReason,
      securityFlags: antiFake.flags,
      sampleCount: antiFake.sampleCount
    };
  }

  if (highAccResult.fatal) {
    throw new Error(mapGeoError(highAccResult.error));
  }

  // Fallback indoor tanpa cache lama (maximumAge: 0)
  onProgress('Sinyal satelit tertutup atap, membaca posisi Wi-Fi/BTS perangkat...');
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const rawAcc = Number(pos.coords.accuracy);
        const acc = Number.isFinite(rawAcc) ? Math.round(rawAcc) : 999;
        const fix = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          rawLat: pos.coords.latitude,
          rawLng: pos.coords.longitude,
          accuracy: acc,
          rawAccuracy: Number.isFinite(rawAcc) ? rawAcc : 999,
          altitude: pos.coords.altitude,
          altitudeAccuracy: pos.coords.altitudeAccuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
          source: acc <= 500 ? 'Lokasi Jaringan Wi-Fi/BTS' : 'Estimasi Jaringan/IP (Akurasi Rendah)',
          timestamp: pos.timestamp || Date.now(),
          receivedAt: Date.now()
        };
        const antiFake = evaluateAntiFakeGps([fix], fix, { maxAccuracyMeters });
        resolve({
          ...fix,
          trustScore: antiFake.trustScore,
          trustLevel: antiFake.trustLevel,
          mockSuspected: antiFake.mockSuspected,
          mockReason: antiFake.mockReason,
          securityFlags: antiFake.flags,
          sampleCount: antiFake.sampleCount
        });
      },
      (err) => reject(new Error(mapGeoError(err))),
      {
        enableHighAccuracy: false,
        timeout: 12000,
        maximumAge: 0
      }
    );
  });
}

/**
 * Pelacak Lokasi Live Kontinu (untuk update pin biru real-time di peta)
 */
export class LiveLocationWatcher {
  constructor() {
    this.watchId = null;
  }

  async start({ onUpdate, onError }) {
    this.stop();
    const env = await checkLocationEnvironment();
    if (!env.ok) {
      onError(new Error(env.message));
      return;
    }

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = Math.round(pos.coords.accuracy || 999);
        onUpdate({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: acc,
          source:
            acc <= 80
              ? 'GPS Satelit / Presisi Tinggi'
              : acc <= 500
              ? 'Wi-Fi / Menara Seluler'
              : 'Estimasi Jaringan/IP (Akurasi Rendah)',
          timestamp: pos.timestamp || Date.now()
        });
      },
      (err) => {
        // Jika high accuracy gagal (bukan denied), coba fallback sekali
        if (err.code !== 1) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const acc = Math.round(pos.coords.accuracy || 999);
              onUpdate({
                lat: Number(pos.coords.latitude.toFixed(6)),
                lng: Number(pos.coords.longitude.toFixed(6)),
                accuracy: acc,
                source: acc <= 500 ? 'Lokasi Jaringan Wi-Fi/BTS' : 'Estimasi Jaringan/IP (Akurasi Rendah)',
                timestamp: pos.timestamp || Date.now()
              });
            },
            (err2) => onError(new Error(mapGeoError(err2))),
            { enableHighAccuracy: false, timeout: 12000, maximumAge: 0 }
          );
        } else {
          onError(new Error(mapGeoError(err)));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0
      }
    );
  }

  stop() {
    if (this.watchId !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }
}

/**
 * Pembuat Peta Interaktif Leaflet (Peta Jalan + Satelit)
 */
export function createInteractiveMap(containerEl, {
  officeLat,
  officeLng,
  geofenceRadius = 1000,
  draggableOffice = false,
  onOfficeMove = null
}) {
  if (!window.L || !containerEl) return null;

  const initialZoom = geofenceRadius >= 800 ? 14 : 16;
  const map = window.L.map(containerEl, {
    center: [officeLat, officeLng],
    zoom: initialZoom,
    zoomControl: true
  });

  const streetLayer = window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap'
  });

  const satelliteLayer = window.L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      maxZoom: 19,
      attribution: '© Esri Satelit'
    }
  );

  streetLayer.addTo(map);
  window.L.control.layers({ '🗺️ Peta Jalan': streetLayer, '🛰️ Satelit': satelliteLayer }).addTo(map);

  const officeIcon = window.L.divIcon({
    className: '',
    html: '<div class="office-pin-marker" title="Lokasi Kantor LGS GRAFIS"></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11]
  });

  const userIcon = window.L.divIcon({
    className: '',
    html: '<div class="gps-pulse-marker" title="Lokasi Perangkat Anda"></div>',
    iconSize: [18, 18],
    iconAnchor: [9, 9]
  });

  const officeMarker = window.L.marker([officeLat, officeLng], {
    icon: officeIcon,
    draggable: draggableOffice
  })
    .addTo(map)
    .bindPopup('🏢 <strong>Lokasi Kantor / Studio LGS GRAFIS</strong>');

  const officeCircle = window.L.circle([officeLat, officeLng], {
    radius: geofenceRadius,
    color: '#059669',
    fillColor: '#10b981',
    fillOpacity: 0.14,
    weight: 2
  }).addTo(map);

  let userMarker = null;
  let userAccCircle = null;
  let hasCenteredOnUser = false;

  if (draggableOffice && onOfficeMove) {
    officeMarker.on('dragend', () => {
      const pos = officeMarker.getLatLng();
      officeCircle.setLatLng(pos);
      onOfficeMove(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
    });
    map.on('click', (e) => {
      const { lat, lng } = e.latlng;
      officeMarker.setLatLng([lat, lng]);
      officeCircle.setLatLng([lat, lng]);
      onOfficeMove(Number(lat.toFixed(6)), Number(lng.toFixed(6)));
    });
  }

  return {
    map,
    setUserLocation(lat, lng, accuracy = 30, forceCenter = false) {
      if (!userMarker) {
        userMarker = window.L.marker([lat, lng], { icon: userIcon })
          .addTo(map)
          .bindPopup('📍 <strong>Lokasi Perangkat Anda Sekarang</strong>');
        userAccCircle = window.L.circle([lat, lng], {
          radius: Math.min(accuracy, 1500),
          color: '#0284c7',
          fillColor: '#38bdf8',
          fillOpacity: 0.16,
          weight: 1.5
        }).addTo(map);
      } else {
        userMarker.setLatLng([lat, lng]);
        userAccCircle.setLatLng([lat, lng]);
        userAccCircle.setRadius(Math.min(accuracy, 1500));
      }

      if (!hasCenteredOnUser || forceCenter) {
        hasCenteredOnUser = true;
        const zoom = accuracy <= 100 ? 17 : accuracy <= 500 ? 15 : 13;
        map.setView([lat, lng], zoom, { animate: true });
      }
    },
    setOfficeLocation(lat, lng, radius) {
      officeMarker.setLatLng([lat, lng]);
      officeCircle.setLatLng([lat, lng]);
      if (radius) officeCircle.setRadius(radius);
      const z = (radius || geofenceRadius) >= 800 ? 14 : 16;
      map.setView([lat, lng], z, { animate: true });
    },
    destroy() {
      map.remove();
    }
  };
}
