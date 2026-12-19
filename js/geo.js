/**
 * Modul Geolocation Real-Time & Peta Interaktif (Leaflet) — LGS GRAFIS
 * - Membaca lokasi SEBENARNYA perangkat secara live (maximumAge: 0, anti cache lama!)
 * - Menyaring sinyal GPS dengan akurasi terbaik (radius meter terkecil)
 * - Fallback otomatis indoor jika satelit lemah, plus deteksi akurasi rendah (IP/Wi-Fi laptop)
 * - Reverse Geocoding alamat asli (Jalan/Desa/Kecamatan/Kota) via OpenStreetMap Nominatim
 * - Peta interaktif Leaflet (mode Peta Jalan & Satelit) dengan pin live perangkat + pin kantor
 */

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
 * Mengumpulkan sampel GPS presisi tinggi minimal 2.5 detik (atau sampai akurasi <= 25m)
 * agar koordinat lonjakan awal tersaring dan yang dipakai adalah titik paling akurat.
 */
export async function getReliableLocation({
  onProgress = () => {},
  onSample = () => {},
  desiredAccuracy = 25,
  highAccuracyTimeout = 11000
} = {}) {
  const env = await checkLocationEnvironment();
  if (!env.ok) {
    throw new Error(env.message);
  }

  onProgress('Membaca sinyal GPS langsung dari perangkat (tanpa cache)...');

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
        const fix = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 999),
          source:
            (pos.coords.accuracy || 999) <= 80
              ? 'GPS Satelit / Presisi Tinggi'
              : (pos.coords.accuracy || 999) <= 500
              ? 'Wi-Fi / Menara Seluler'
              : 'Estimasi Jaringan/IP (Akurasi Rendah)',
          timestamp: pos.timestamp || Date.now()
        };

        // Ambil selalu fix paling akurat, atau fix lebih baru jika akurasinya mirip
        if (!bestFix || fix.accuracy <= bestFix.accuracy) {
          bestFix = fix;
          onSample(bestFix);
          onProgress(`Sinyal perangkat terbaca (±${fix.accuracy}m • sampel #${sampleCount}), menyempurnakan...`);
        }

        const elapsed = Date.now() - startedAt;
        // Berhenti cepat jika sudah dapat GPS sangat tajam (<= 25m) dan minimal 1.2 detik berlalu
        if (fix.accuracy <= desiredAccuracy && (sampleCount >= 2 || elapsed >= 1500)) {
          finish({ ok: true, fix: bestFix });
        } else if (fix.accuracy <= 65 && sampleCount >= 3 && elapsed >= 3000) {
          finish({ ok: true, fix: bestFix });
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
    return highAccResult.fix;
  }

  if (highAccResult.fatal) {
    throw new Error(mapGeoError(highAccResult.error));
  }

  // Fallback indoor tanpa cache lama (maximumAge: 0)
  onProgress('Sinyal satelit tertutup atap, membaca posisi Wi-Fi/BTS perangkat...');
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const acc = Math.round(pos.coords.accuracy || 999);
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: acc,
          source: acc <= 500 ? 'Lokasi Jaringan Wi-Fi/BTS' : 'Estimasi Jaringan/IP (Akurasi Rendah)',
          timestamp: pos.timestamp || Date.now()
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
  geofenceRadius = 250,
  draggableOffice = false,
  onOfficeMove = null
}) {
  if (!window.L || !containerEl) return null;

  const map = window.L.map(containerEl, {
    center: [officeLat, officeLng],
    zoom: 16,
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
      map.setView([lat, lng], 17, { animate: true });
    },
    destroy() {
      map.remove();
    }
  };
}
