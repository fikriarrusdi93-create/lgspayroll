/**
 * Pengaturan Admin — LGS GRAFIS (dengan Peta Interaktif Pilih Titik Kantor Real-Time)
 */

import {
  getState,
  isCloudMode,
  saveCompanySettingsRecord,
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

let settingsMapCtrl = null;

export function renderSettings(container, ctx) {
  function draw() {
    if (settingsMapCtrl) {
      settingsMapCtrl.destroy();
      settingsMapCtrl = null;
    }

    const s = getState().settings;
    const shifts = s.live.shifts;
    const sbCfg = getSupabaseConfig();
    const cloud = isCloudMode();

    container.innerHTML = `
      <div class="stack">
        <div class="alert ${cloud ? 'alert-success' : 'alert-warn'}">
          <span>${cloud ? '☁️' : '🧪'}</span>
          <div>
            <strong>Mode Penyimpanan Aktif:</strong>
            ${
              cloud
                ? `Terhubung ke <strong>Supabase Cloud</strong> (${sbCfg.url}). Semua perubahan pengaturan tersimpan langsung di database Postgres.`
                : `Mode <strong>Demo Lokal (Browser)</strong>.`
            }
          </div>
        </div>

        <form id="settingsForm" class="stack">
          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">📍 Titik Lokasi Kantor / Studio LGS GRAFIS (Peta Interaktif)</div>
                <div class="card-sub">Klik tombol GPS untuk pakai lokasi perangkat saat ini, atau <strong>klik / seret pin hijau langsung di peta</strong></div>
              </div>
              <button type="button" id="btnUseMyLocation" class="btn btn-primary btn-sm">📡 Gunakan Lokasi Perangkat Sekarang</button>
            </div>

            <!-- Peta Interaktif Pilih Titik Kantor -->
            <div id="settingsOfficeMap" class="live-map-box tall" style="margin-bottom:10px;"></div>
            <div id="officeAddrPreview" style="font-size:12.5px;font-weight:600;color:#063954;margin-bottom:12px;">
              🏢 Memuat alamat titik kantor...
            </div>

            <div class="form-grid">
              <div class="form-group">
                <label class="form-label">Latitude Kantor</label>
                <input type="number" step="0.000001" id="setLat" class="form-control" value="${s.officeLat}" required />
              </div>
              <div class="form-group">
                <label class="form-label">Longitude Kantor</label>
                <input type="number" step="0.000001" id="setLng" class="form-control" value="${s.officeLng}" required />
              </div>
              <div class="form-group">
                <label class="form-label">Radius Toleransi Absen (Meter)</label>
                <input type="number" min="20" max="5000" id="setRadius" class="form-control" value="${s.geofenceRadiusMeters}" />
              </div>
              <div class="form-group">
                <label class="form-label">Kunci Wajib Dalam Radius (Geofence Strict)</label>
                <select id="setEnforce" class="form-control">
                  <option value="false" ${!s.enforceGeofence ? 'selected' : ''}>Nonaktif (Fleksibel — jarak tetap dicatat)</option>
                  <option value="true" ${s.enforceGeofence ? 'selected' : ''}>Aktif (Tolak absen jika di luar radius meter)</option>
                </select>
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
                  <div class="card-sub">Pulang minimal 15:00 s/d maks 17:00 (lewat 17:00 → Auto ½ Hari)</div>
                </div>
              </div>
              <div class="form-grid">
                <div class="form-group">
                  <label class="form-label">Jam Masuk Percetakan</label>
                  <input type="time" id="setPStart" class="form-control" value="${s.percetakan.startTime}" />
                </div>
                <div class="form-group">
                  <label class="form-label">Jam Pulang Minimal</label>
                  <input type="time" id="setPMinOut" class="form-control" value="${s.percetakan.minOutTime}" />
                </div>
                <div class="form-group">
                  <label class="form-label">Batas Maksimal Absen Pulang (→ Auto ½ Hari)</label>
                  <input type="time" id="setPMaxOut" class="form-control" value="${s.percetakan.maxOutTime || '17:00'}" />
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

          <div class="row" style="justify-content:flex-end;">
            <button type="submit" id="btnSaveSettings" class="btn btn-primary btn-lg">💾 Simpan Semua Pengaturan</button>
          </div>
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
              !cloud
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

    const latIn = container.querySelector('#setLat');
    const lngIn = container.querySelector('#setLng');
    const radIn = container.querySelector('#setRadius');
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

    settingsMapCtrl = createInteractiveMap(container.querySelector('#settingsOfficeMap'), {
      officeLat: Number(s.officeLat),
      officeLng: Number(s.officeLng),
      geofenceRadius: Number(s.geofenceRadiusMeters || 250),
      draggableOffice: true,
      onOfficeMove: (lat, lng) => {
        latIn.value = lat;
        lngIn.value = lng;
        updateOfficeAddressPreview(lat, lng);
      }
    });

    updateOfficeAddressPreview(Number(s.officeLat), Number(s.officeLng));

    radIn?.addEventListener('change', () => {
      if (settingsMapCtrl) {
        settingsMapCtrl.setOfficeLocation(Number(latIn.value), Number(lngIn.value), Number(radIn.value) || 250);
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
          settingsMapCtrl.setOfficeLocation(fix.lat, fix.lng, Number(radIn.value) || 250);
        }
        await updateOfficeAddressPreview(fix.lat, fix.lng);
        ctx.toast(`Lokasi perangkat terbaca (${fix.lat}, ${fix.lng} • ±${fix.accuracy}m). Klik Simpan Pengaturan.`, 'success');
      } catch (err) {
        ctx.toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '📡 Gunakan Lokasi Perangkat Sekarang';
      }
    });

    container.querySelector('#settingsForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = container.querySelector('#btnSaveSettings');
      saveBtn.disabled = true;

      const updated = structuredClone(s);
      updated.officeLat = Number(latIn.value) || s.officeLat;
      updated.officeLng = Number(lngIn.value) || s.officeLng;
      updated.geofenceRadiusMeters = Number(radIn.value) || 250;
      updated.enforceGeofence = container.querySelector('#setEnforce').value === 'true';
      updated.checkoutToleranceHours = Number(container.querySelector('#setTolerance').value) || 2;
      updated.workDaysPerMonth = Number(container.querySelector('#setWorkDays').value) || 26;

      updated.percetakan.startTime = container.querySelector('#setPStart').value || '07:30';
      updated.percetakan.minOutTime = container.querySelector('#setPMinOut').value || '15:00';
      updated.percetakan.maxOutTime = container.querySelector('#setPMaxOut').value || '17:00';
      updated.percetakan.hardCoverRatePerPcs = Number(container.querySelector('#setHardRate').value) || 0;
      updated.percetakan.softCoverRatePerPcs = Number(container.querySelector('#setSoftRate').value) || 0;
      updated.percetakan.hourlyOvertimeRate = Number(container.querySelector('#setPHourRate').value) || 0;

      updated.live.defaultBaseSalary = Number(container.querySelector('#setLiveBase').value) || 1200000;
      updated.live.overtimeHourlyRate = Number(container.querySelector('#setLiveOT').value) || 7692;
      updated.live.shifts.forEach((sh, i) => {
        sh.start = container.querySelector(`#shiftStart_${i}`).value || sh.start;
        sh.end = container.querySelector(`#shiftEnd_${i}`).value || sh.end;
      });

      try {
        await saveCompanySettingsRecord(updated);
        ctx.toast('Semua pengaturan & titik lokasi kantor berhasil disimpan!', 'success');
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
