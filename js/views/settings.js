/**
 * Pengaturan Admin — LGS GRAFIS (dengan Peta Interaktif Pilih Titik Kantor Real-Time)
 */

import {
  getState,
  isCloudMode,
  PERCETAKAN_LOCKED_SCHEDULE,
  saveCompanySettingsRecord,
  saveAppThemeSetting,
  resetDemoData,
  exportDatabaseJSON,
  importDatabaseJSON
} from '../store.js';
import { getSupabaseConfig } from '../config.js';
import {
  getReliableLocation,
  getGoogleMapsUrl,
  reverseGeocodeAddress,
  createInteractiveMap
} from '../geo.js';
import { triggerDownload } from '../export.js';
import { APP_THEMES, applyAppTheme, getActiveThemeId } from '../themes.js';

let settingsMapCtrl = null;

export function renderSettings(container, ctx) {
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);

  function draw() {
    if (settingsMapCtrl) {
      settingsMapCtrl.destroy();
      settingsMapCtrl = null;
    }

    const s = getState().settings;
    const shifts = s.live.shifts;
    const sbCfg = getSupabaseConfig();
    const cloud = isCloudMode();
    const currentThemeId = s.appTheme || getActiveThemeId();
    let isLocationLocked = Boolean(s.officeLocationLocked) || isReadOnly;

    const lockedAtText = s.officeLockedAt
      ? new Date(s.officeLockedAt).toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
      : '';

    container.innerHTML = `
      <div class="stack">
        <div class="alert ${cloud ? 'alert-success' : 'alert-warn'}">
          <span>${cloud ? '☁️' : '🧪'}</span>
          <div>
            <strong>Mode Penyimpanan Aktif:</strong>
            ${
              cloud
                ? `Terhubung ke <strong>Supabase Cloud</strong> (${sbCfg.url}). Akun <strong>Owner bebas dibuka dari tempat lain &amp; perangkat lain</strong> tanpa memindahkan titik pusat GPS absensi karyawan.`
                : `Mode <strong>Demo Lokal (Browser)</strong>.`
            }
          </div>
        </div>

        <!-- PEMILIH TEMA TAMPILAN APLIKASI (LANGSUNG BERUBAH) -->
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">🎨 Tema Tampilan Aplikasi</div>
              <div class="card-sub">
                ${
                  isReadOnly
                    ? 'Mode pantau hanya-baca: tema tampilan hanya dapat diubah oleh Owner/Admin.'
                    : 'Klik salah satu tema di bawah untuk langsung mengubah tampilan seluruh aplikasi (otomatis tersimpan ke browser &amp; sinkron ke semua perangkat).'
                }
              </div>
            </div>
            <span class="badge badge-blue">✨ ${APP_THEMES.find((t) => t.id === currentThemeId)?.name || 'Ocean Emerald'}</span>
          </div>

          <div class="theme-grid">
            ${APP_THEMES.map((t) => {
              const isSelected = t.id === currentThemeId;
              return `
                <button
                  type="button"
                  class="theme-card ${isSelected ? 'active' : ''}"
                  data-theme-pick="${t.id}"
                  ${isReadOnly ? 'disabled' : ''}
                >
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
                      <span class="badge ${isSelected ? 'badge-green' : 'badge-slate'}" style="font-size:10px;">
                        ${isSelected ? '✓ Aktif' : t.badge}
                      </span>
                    </div>
                    <div class="theme-card-tagline">${t.tagline}</div>
                    <div class="theme-card-desc">${t.description}</div>
                  </div>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <form id="settingsForm" class="stack">
          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">📍 Titik Pusat Kantor &amp; Geofence Absensi (Maks. 1 KM + Anti-Fake GPS)</div>
                <div class="card-sub">
                  ${
                    isReadOnly
                      ? 'Mode pantau hanya-baca: seluruh pengaturan lokasi &amp; jadwal terkunci.'
                      : s.officeLocationLocked
                      ? 'Titik pusat <strong>terkunci aman</strong> agar tidak sengaja tergeser saat Owner membuka aplikasi dari lokasi/perangkat lain.'
                      : 'Saat berada di kantor pusat, klik tombol GPS atau <strong>klik / seret pin hijau di peta</strong>, lalu klik <strong>Kunci &amp; Simpan</strong>.'
                  }
                </div>
              </div>
              <div class="row" style="gap:6px;flex-wrap:wrap;">
                <span class="badge ${s.officeLocationLocked ? 'badge-green' : 'badge-amber'}">
                  ${s.officeLocationLocked ? '🔒 Pusat Terkunci' : '🔓 Belum Dikunci'}
                </span>
                ${
                  !isReadOnly
                    ? s.officeLocationLocked
                      ? `<button type="button" id="btnToggleOfficeLock" class="btn btn-warning btn-sm">🔓 Buka Kunci Titik Pusat</button>`
                      : `
                        <button type="button" id="btnUseMyLocation" class="btn btn-primary btn-sm">📡 Ambil GPS Pusat Sekarang</button>
                        <button type="button" id="btnLockAndSaveOffice" class="btn btn-success btn-sm">🔒 Kunci &amp; Simpan Pusat</button>
                      `
                    : ''
                }
              </div>
            </div>

            ${
              s.officeLocationLocked
                ? `<div class="alert alert-success" style="margin-bottom:10px;font-size:12px;">
                    <span>🛡️</span>
                    <div>
                      <strong>Titik Pusat Kantor Terkunci${lockedAtText ? ` (${lockedAtText})` : ''}:</strong>
                      Karyawan wajib absen maksimal <strong>${Number(s.geofenceRadiusMeters || 1000).toLocaleString('id-ID')} meter</strong> dari titik ini.
                      Owner tetap dapat membuka aplikasi dari kota/perangkat lain tanpa batas GPS.
                    </div>
                  </div>`
                : !isReadOnly
                ? `<div class="alert alert-info" style="margin-bottom:10px;font-size:12px;">
                    <span>💡</span>
                    <div>
                      <strong>Langkah Awal Pemasangan Pusat:</strong> Buka halaman ini dari perangkat di kantor pusat → klik <strong>📡 Ambil GPS Pusat Sekarang</strong> (atau geser pin hijau) → klik <strong>🔒 Kunci &amp; Simpan Pusat</strong>.
                    </div>
                  </div>`
                : ''
            }

            <!-- Peta Interaktif Pilih Titik Kantor -->
            <div id="settingsOfficeMap" class="live-map-box tall" style="margin-bottom:10px;"></div>
            <div id="officeAddrPreview" style="font-size:12.5px;font-weight:600;color:var(--text);margin-bottom:12px;">
              🏢 Memuat alamat titik kantor...
            </div>

            <div class="form-grid">
              <div class="form-group full">
                <label class="form-label">Nama / Label Pusat Kantor</label>
                <input type="text" id="setOfficeLabel" class="form-control" value="${s.officeLabel || 'Kantor Pusat LGS GRAFIS'}" ${isLocationLocked ? 'disabled' : ''} placeholder="Contoh: Kantor Pusat LGS GRAFIS" />
              </div>
              <div class="form-group">
                <label class="form-label">Latitude Pusat Kantor</label>
                <input type="number" step="0.000001" id="setLat" class="form-control" value="${s.officeLat}" ${isLocationLocked ? 'disabled' : ''} required />
              </div>
              <div class="form-group">
                <label class="form-label">Longitude Pusat Kantor</label>
                <input type="number" step="0.000001" id="setLng" class="form-control" value="${s.officeLng}" ${isLocationLocked ? 'disabled' : ''} required />
              </div>
              <div class="form-group">
                <label class="form-label">Radius Maksimal Absen (Meter)</label>
                <input type="number" min="20" max="5000" id="setRadius" class="form-control" value="${s.geofenceRadiusMeters || 1000}" />
                <div class="form-hint">Standar 1 km = <strong>1000</strong> meter dari pusat kantor.</div>
              </div>
              <div class="form-group">
                <label class="form-label">Kunci Wajib Dalam Radius (Geofence Strict)</label>
                <select id="setEnforce" class="form-control">
                  <option value="true" ${s.enforceGeofence ? 'selected' : ''}>Aktif — Wajib dalam radius (Tolak di luar batas)</option>
                  <option value="false" ${!s.enforceGeofence ? 'selected' : ''}>Nonaktif (Fleksibel — jarak tetap dicatat)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Proteksi Anti-Fake GPS (Multi-Sampel + Server)</label>
                <select id="setBlockFakeGps" class="form-control">
                  <option value="true" ${s.blockFakeGps !== false ? 'selected' : ''}>Aktif — Blokir Fake GPS, Teleportasi &amp; Anomali Sinyal</option>
                  <option value="false" ${s.blockFakeGps === false ? 'selected' : ''}>Pantau Saja (Tetap tandai kecurigaan di Monitoring)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Batas Akurasi Sinyal GPS Maksimal (Meter)</label>
                <input type="number" min="20" max="5000" id="setMaxAcc" class="form-control" value="${s.maxGpsAccuracyMeters || 250}" />
                <div class="form-hint">Sinyal estimasi IP/VPN kasar (&gt; ${s.maxGpsAccuracyMeters || 250}m) otomatis ditolak saat proteksi aktif.</div>
              </div>
            </div>
            <div style="margin-top:10px;">
              <a id="officeMapsExtLink" href="${getGoogleMapsUrl(s.officeLat, s.officeLng)}" target="_blank" rel="noopener" style="font-size:12.5px;color:var(--primary);font-weight:600;text-decoration:none;">🗺️ Buka titik kantor di Google Maps →</a>
            </div>
          </div>

          <div class="grid grid-2">
            <div class="card">
              <div class="card-header">
                <div>
                  <div class="card-title">🖨️ Pengaturan Percetakan &amp; Tarif Lembur</div>
                  <div class="card-sub">Jadwal Absen Percetakan dikunci permanen: Masuk ≥ 07:00 • Pulang 15:00–17:00</div>
                </div>
                <span class="badge badge-green">🔒 Jadwal Dikunci</span>
              </div>
              <div class="alert alert-info" style="margin-bottom:12px;font-size:12px;">
                <span>🔒</span>
                <div>
                  <strong>Aturan Jam Percetakan Terkunci:</strong>
                  Absen Masuk dibuka mulai <strong>07:00</strong>, Absen Pulang baru bisa setelah <strong>15:00</strong> sampai batas <strong>17:00</strong>.
                  Lewat <strong>17:00</strong> belum absen pulang → aplikasi <strong>otomatis absen sendiri</strong> &amp; tercatat <strong>½ Hari</strong> (memotong 0,5 hari gaji).
                </div>
              </div>
              <div class="form-grid">
                <div class="form-group">
                  <label class="form-label">Jam Masuk Percetakan 🔒</label>
                  <input type="time" id="setPStart" class="form-control" value="${PERCETAKAN_LOCKED_SCHEDULE.startTime}" disabled />
                  <div class="form-hint">Dikunci: mulai pukul 07:00 pagi</div>
                </div>
                <div class="form-group">
                  <label class="form-label">Jam Pulang Minimal 🔒</label>
                  <input type="time" id="setPMinOut" class="form-control" value="${PERCETAKAN_LOCKED_SCHEDULE.minOutTime}" disabled />
                  <div class="form-hint">Dikunci: baru bisa setelah 15:00</div>
                </div>
                <div class="form-group">
                  <label class="form-label">Batas Absen Pulang (→ Auto ½ Hari) 🔒</label>
                  <input type="time" id="setPMaxOut" class="form-control" value="${PERCETAKAN_LOCKED_SCHEDULE.maxOutTime}" disabled />
                  <div class="form-hint">Dikunci: lewat 17:00 auto-absen ½ hari</div>
                </div>
                <div class="form-group">
                  <label class="form-label">Pembagi Hari Kerja / Bulan</label>
                  <input type="number" min="20" max="31" id="setWorkDays" class="form-control" value="${s.workDaysPerMonth}" />
                </div>
                <div class="form-group">
                  <label class="form-label">Lembur Hard Cover (Rp / pcs)</label>
                  <input type="number" min="0" id="setHardRate" class="form-control" value="${s.percetakan.hardCoverRatePerPcs}" />
                </div>
                <div class="form-group">
                  <label class="form-label">Lembur Soft Cover (Rp / pcs)</label>
                  <input type="number" min="0" id="setSoftRate" class="form-control" value="${s.percetakan.softCoverRatePerPcs}" />
                </div>
                <div class="form-group full">
                  <label class="form-label">Lembur Percetakan Per Jam (Rp)</label>
                  <input type="number" min="0" id="setPHourRate" class="form-control" value="${s.percetakan.hourlyOvertimeRate}" />
                </div>
              </div>
            </div>

            <div class="card">
              <div class="card-header">
                <div>
                  <div class="card-title">🎥 Pengaturan Live Media Sosial (3 Shift)</div>
                  <div class="card-sub">Studio LGS GRAFIS &amp; NAYLLA ID — 6 Jam per sesi</div>
                </div>
              </div>
              <div class="form-grid">
                <div class="form-group">
                  <label class="form-label">Gaji Pokok Default Live (Rp/Bulan)</label>
                  <input type="number" min="0" step="50000" id="setLiveBase" class="form-control" value="${s.live.defaultBaseSalary}" />
                </div>
                <div class="form-group">
                  <label class="form-label">Honor Lembur Live (Rp / Jam)</label>
                  <input type="number" min="0" id="setLiveOT" class="form-control" value="${s.live.overtimeHourlyRate}" />
                </div>
                <div class="form-group full">
                  <label class="form-label">Toleransi Lupa Pulang Live (Jam setelah shift → ½ Hari)</label>
                  <input type="number" min="1" max="6" id="setTolerance" class="form-control" value="${s.checkoutToleranceHours}" />
                </div>
                ${shifts
                  .map(
                    (sh, i) => `
                  <div class="form-group">
                    <label class="form-label">${sh.name} — Mulai</label>
                    <input type="time" id="shiftStart_${i}" class="form-control" value="${sh.start}" />
                  </div>
                  <div class="form-group">
                    <label class="form-label">${sh.name} — Selesai</label>
                    <input type="text" id="shiftEnd_${i}" class="form-control" value="${sh.end}" placeholder="HH:MM (24:00 diperbolehkan)" />
                  </div>
                `
                  )
                  .join('')}
              </div>
            </div>
          </div>

          ${
            !isReadOnly
              ? `<div class="row" style="justify-content:flex-end;">
                  <button type="submit" id="btnSaveSettings" class="btn btn-primary btn-lg">💾 Simpan Semua Pengaturan</button>
                </div>`
              : ''
          }
        </form>

        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">🗄️ Backup &amp; Ekspor Data</div>
              <div class="card-sub">Download arsip JSON seluruh data kapan saja</div>
            </div>
          </div>
          <div class="row">
            <button id="btnBackupJson" class="btn btn-secondary btn-sm">⬇️ Download Backup (.json)</button>
            ${
              !cloud && !isReadOnly
                ? `
              <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                ⬆️ Restore Backup (.json)
                <input type="file" id="inputRestoreJson" accept=".json,application/json" class="hidden" />
              </label>
              <button id="btnResetDemo" class="btn btn-danger btn-sm">🧹 Kosongkan Data Lokal</button>
            `
                : ''
            }
          </div>
        </div>
      </div>
    `;

    const labelIn = container.querySelector('#setOfficeLabel');
    const latIn = container.querySelector('#setLat');
    const lngIn = container.querySelector('#setLng');
    const radIn = container.querySelector('#setRadius');
    const maxAccIn = container.querySelector('#setMaxAcc');
    const addrPrev = container.querySelector('#officeAddrPreview');
    const extLink = container.querySelector('#officeMapsExtLink');

    async function updateOfficeAddressPreview(lat, lng) {
      extLink.href = getGoogleMapsUrl(lat, lng);
      const addr = await reverseGeocodeAddress(lat, lng);
      if (document.body.contains(addrPrev)) {
        addrPrev.textContent = addr
          ? `🏢 Alamat Kantor Terpilih: ${addr}`
          : `🏢 Koordinat Kantor: ${lat}, ${lng}`;
      }
    }

    if (isReadOnly) {
      container.querySelectorAll('#settingsForm input, #settingsForm select, #settingsForm textarea').forEach((el) => {
        el.disabled = true;
      });
    }

    settingsMapCtrl = createInteractiveMap(container.querySelector('#settingsOfficeMap'), {
      officeLat: Number(s.officeLat),
      officeLng: Number(s.officeLng),
      geofenceRadius: Number(s.geofenceRadiusMeters || 1000),
      draggableOffice: !isLocationLocked,
      onOfficeMove: (lat, lng) => {
        if (isLocationLocked) return;
        latIn.value = lat;
        lngIn.value = lng;
        updateOfficeAddressPreview(lat, lng);
      }
    });

    updateOfficeAddressPreview(Number(s.officeLat), Number(s.officeLng));

    radIn?.addEventListener('change', () => {
      if (settingsMapCtrl) {
        settingsMapCtrl.setOfficeLocation(Number(latIn.value), Number(lngIn.value), Number(radIn.value) || 1000);
      }
    });

    // Pilih Tema Aplikasi 1-Klik oleh Admin
    container.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (isReadOnly) return;
        const themeId = btn.getAttribute('data-theme-pick');
        const applied = applyAppTheme(themeId, { persistLocal: true });
        try {
          const res = await saveAppThemeSetting(applied.id);
          ctx.toast(
            res?.migrationNeeded
              ? `🎨 Tema "${applied.name}" aktif! Jalankan file supabase/add_locked_schedule_and_themes.sql di Supabase agar tema otomatis sinkron ke semua HP karyawan.`
              : `🎨 Tema "${applied.name}" berhasil diterapkan & disimpan!`,
            res?.migrationNeeded ? 'warn' : 'success'
          );
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menyimpan tema ke server.', 'error');
        }
      });
    });

    function buildUpdatedSettings(lockOverride = null) {
      const updated = structuredClone(s);
      updated.appTheme = getActiveThemeId();
      updated.officeLabel = (labelIn?.value || '').trim() || s.officeLabel || 'Kantor Pusat LGS GRAFIS';
      updated.officeLat = Number(latIn.value) || s.officeLat;
      updated.officeLng = Number(lngIn.value) || s.officeLng;
      updated.geofenceRadiusMeters = Math.max(20, Math.min(5000, Number(radIn.value) || 1000));
      updated.enforceGeofence = container.querySelector('#setEnforce').value === 'true';
      updated.blockFakeGps = container.querySelector('#setBlockFakeGps').value === 'true';
      updated.maxGpsAccuracyMeters = Math.max(20, Math.min(5000, Number(maxAccIn?.value) || 250));
      if (lockOverride !== null) {
        updated.officeLocationLocked = Boolean(lockOverride);
        updated.officeLockedAt = lockOverride ? new Date().toISOString() : null;
      }
      updated.checkoutToleranceHours = Number(container.querySelector('#setTolerance').value) || 2;
      updated.workDaysPerMonth = Number(container.querySelector('#setWorkDays').value) || 26;

      // Jadwal Percetakan dikunci permanen (07:00, 15:00, 17:00)
      updated.percetakan.startTime = PERCETAKAN_LOCKED_SCHEDULE.startTime;
      updated.percetakan.minOutTime = PERCETAKAN_LOCKED_SCHEDULE.minOutTime;
      updated.percetakan.maxOutTime = PERCETAKAN_LOCKED_SCHEDULE.maxOutTime;
      updated.percetakan.scheduleLocked = true;
      updated.percetakan.hardCoverRatePerPcs = Number(container.querySelector('#setHardRate').value) || 0;
      updated.percetakan.softCoverRatePerPcs = Number(container.querySelector('#setSoftRate').value) || 0;
      updated.percetakan.hourlyOvertimeRate = Number(container.querySelector('#setPHourRate').value) || 0;

      updated.live.defaultBaseSalary = Number(container.querySelector('#setLiveBase').value) || 1200000;
      updated.live.overtimeHourlyRate = Number(container.querySelector('#setLiveOT').value) || 7692;
      updated.live.shifts.forEach((sh, i) => {
        sh.start = container.querySelector(`#shiftStart_${i}`).value || sh.start;
        sh.end = container.querySelector(`#shiftEnd_${i}`).value || sh.end;
      });
      return updated;
    }

    // Buka kunci titik pusat (dengan konfirmasi agar Owner di luar kota tidak salah klik)
    container.querySelector('#btnToggleOfficeLock')?.addEventListener('click', async (e) => {
      const ok = confirm(
        'Yakin ingin membuka kunci titik pusat kantor?\n\nPastikan Anda memang ingin memindahkan lokasi pusat absensi. Jika hanya memantau dari lokasi lain, klik Batal.'
      );
      if (!ok) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await saveCompanySettingsRecord(buildUpdatedSettings(false));
        ctx.toast(
          res?.migrationNeeded
            ? 'Kunci dibuka lokal. Jalankan supabase/add_geofence_1km_antifake.sql di SQL Editor Supabase agar kunci tersimpan permanen di server.'
            : 'Kunci titik pusat kantor dibuka. Silakan atur titik baru lalu kunci kembali.',
          res?.migrationNeeded ? 'warn' : 'info'
        );
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal membuka kunci lokasi.', 'error');
        btn.disabled = false;
      }
    });

    // Kunci & Simpan langsung titik pusat kantor
    container.querySelector('#btnLockAndSaveOffice')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '⏳ Mengunci & Menyimpan...';
      try {
        const res = await saveCompanySettingsRecord(buildUpdatedSettings(true));
        ctx.toast(
          res?.migrationNeeded
            ? 'Koordinat & radius 1 km tersimpan! Jalankan supabase/add_geofence_1km_antifake.sql di Supabase SQL Editor untuk mengaktifkan validasi server & kunci permanen.'
            : '🔒 Titik pusat kantor berhasil dikunci & disimpan! Owner bebas buka aplikasi dari lokasi/perangkat lain.',
          res?.migrationNeeded ? 'warn' : 'success'
        );
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal mengunci titik pusat.', 'error');
        btn.disabled = false;
        btn.textContent = '🔒 Kunci & Simpan Pusat';
      }
    });

    // Ambil koordinat lokasi nyata perangkat saat ini
    container.querySelector('#btnUseMyLocation')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '⏳ Membaca GPS Perangkat...';
      try {
        const fix = await getReliableLocation();
        latIn.value = fix.lat;
        lngIn.value = fix.lng;
        if (settingsMapCtrl) {
          settingsMapCtrl.setUserLocation(fix.lat, fix.lng, fix.accuracy, true);
          settingsMapCtrl.setOfficeLocation(fix.lat, fix.lng, Number(radIn.value) || 1000);
        }
        await updateOfficeAddressPreview(fix.lat, fix.lng);
        ctx.toast(`Lokasi pusat terbaca (${fix.lat}, ${fix.lng} • ±${fix.accuracy}m). Klik "Kunci & Simpan Pusat".`, 'success');
      } catch (err) {
        ctx.toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '📡 Ambil GPS Pusat Sekarang';
      }
    });

    container.querySelector('#settingsForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = container.querySelector('#btnSaveSettings');
      saveBtn.disabled = true;

      const updated = buildUpdatedSettings(null);

      try {
        const res = await saveCompanySettingsRecord(updated);
        ctx.toast(
          res?.migrationNeeded
            ? 'Pengaturan tersimpan! Jalankan supabase/add_geofence_1km_antifake.sql di SQL Editor Supabase agar validasi server 1 km & anti-Fake GPS aktif penuh.'
            : 'Semua pengaturan, radius GPS 1 km & proteksi anti-Fake GPS berhasil disimpan!',
          res?.migrationNeeded ? 'warn' : 'success'
        );
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal menyimpan pengaturan.', 'error');
        saveBtn.disabled = false;
      }
    });

    container.querySelector('#btnBackupJson')?.addEventListener('click', () => {
      const json = exportDatabaseJSON();
      triggerDownload(new Blob([json], { type: 'application/json' }), `Backup_LGS_GRAFIS_${Date.now()}.json`);
      ctx.toast('File backup JSON berhasil diunduh.', 'success');
    });

    container.querySelector('#inputRestoreJson')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          importDatabaseJSON(String(reader.result));
          ctx.refreshUserSelector();
          ctx.toast('Data berhasil dipulihkan dari backup!', 'success');
          draw();
        } catch (err) {
          ctx.toast(err.message, 'error');
        }
      };
      reader.readAsText(file);
    });

    container.querySelector('#btnResetDemo')?.addEventListener('click', () => {
      if (confirm('Kosongkan seluruh data lokal di browser?')) {
        resetDemoData();
        ctx.refreshUserSelector();
        ctx.toast('Data lokal dikosongkan.', 'warn');
        draw();
      }
    });
  }

  draw();
}
