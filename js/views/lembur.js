/**
 * Halaman Lembur & Absensi Lembur Karyawan — LGS GRAFIS
 * - Pilihan Lembur Live: Sesi 1, Sesi 2, Sesi 3 (serta Live per jam & Percetakan Hard/Soft Cover)
 * - Karyawan WAJIB Absen Masuk & Absen Keluar Lembur dengan perlakuan seperti Karyawan Live:
 *   • Absen Masuk Lembur: Kunci GPS (maks. 1 km + Anti-Fake GPS) + Kamera Depan (Selfie)
 *   • Absen Keluar Lembur: Kunci GPS (maks. 1 km + Anti-Fake GPS) + Kamera Belakang (otomatis, tanpa opsi ganti kamera, tanpa mirror)
 *     untuk memotret Dashboard Hasil Live + Wajib isi Omset Shopee & TikTok (khusus Lembur Live)
 * - Admin dapat memverifikasi foto, lokasi Maps, omset, & ACC/Tolak lembur; Mode Pantau hanya baca-saja.
 */

import {
  getState,
  todayISO,
  formatRupiah,
  getEmployeeById,
  isLiveEmployee,
  isLiveOvertimeType,
  createOvertimeRecord,
  completeOvertimeCheckOut,
  updateOvertimeStatus,
  deleteOvertimeRecord
} from '../store.js';
import {
  getReliableLocation,
  calculateDistanceMeters,
  getGoogleMapsUrl,
  reverseGeocodeAddress,
  saveVerifiedLocationFix
} from '../geo.js';
import { LiveCameraController } from '../camera.js';
import { resolvePhotoUrl } from '../supabaseClient.js';

const otCameraCtrl = new LiveCameraController();

export function cleanupLembur() {
  otCameraCtrl.stop();
}

const OVERTIME_LABELS = {
  LIVE_SESI_1: 'Live — Sesi 1',
  LIVE_SESI_2: 'Live — Sesi 2',
  LIVE_SESI_3: 'Live — Sesi 3',
  LIVE_HOURLY: 'Live Normal (per jam)',
  HARD_COVER: 'Hard Cover (per pcs)',
  SOFT_COVER: 'Soft Cover (per pcs)',
  PERCETAKAN_HOURLY: 'Percetakan (per jam)'
};

function getShiftInfoForType(state, overtimeType) {
  const shifts = state.settings?.live?.shifts || [
    { id: 1, name: 'Shift 1', start: '06:00', end: '12:00', hours: 6 },
    { id: 2, name: 'Shift 2', start: '12:00', end: '18:00', hours: 6 },
    { id: 3, name: 'Shift 3', start: '18:00', end: '24:00', hours: 6 }
  ];
  if (overtimeType === 'LIVE_SESI_1') return shifts[0] || { id: 1, name: 'Sesi 1', start: '06:00', end: '12:00', hours: 6 };
  if (overtimeType === 'LIVE_SESI_2') return shifts[1] || { id: 2, name: 'Sesi 2', start: '12:00', end: '18:00', hours: 6 };
  if (overtimeType === 'LIVE_SESI_3') return shifts[2] || { id: 3, name: 'Sesi 3', start: '18:00', end: '24:00', hours: 6 };
  return null;
}

function getOvertimeDisplayLabel(state, o) {
  const sh = getShiftInfoForType(state, o.overtimeType);
  if (sh) {
    return `${OVERTIME_LABELS[o.overtimeType]} (${sh.start}–${sh.end})`;
  }
  return OVERTIME_LABELS[o.overtimeType] || o.overtimeType;
}

function renderTrustPill(loc) {
  if (!loc) return '';
  if (loc.mockSuspected) {
    return '<span class="badge badge-red" style="font-size:10px;margin-left:4px;">🚫 Indikasi Fake GPS</span>';
  }
  if (typeof loc.trustScore === 'number' && loc.trustScore < 75) {
    return `<span class="badge badge-amber" style="font-size:10px;margin-left:4px;">⚠️ GPS ${loc.trustScore}%</span>`;
  }
  if (loc.serverValidated || typeof loc.trustScore === 'number') {
    return '<span class="badge badge-green" style="font-size:10px;margin-left:4px;">🛡️ Valid</span>';
  }
  return '';
}

export function renderLembur(container, ctx) {
  cleanupLembur();
  const isEmployee = ctx.activeUser.role === 'EMPLOYEE';
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  const showAdminActions = !isEmployee && !isReadOnly;
  let statusFilter = 'ALL';

  function getOpenEmployeeOvertime(state, empId) {
    if (!empId) return null;
    const today = todayISO(0);
    const yesterday = todayISO(-1);
    return (
      (state.overtimes || []).find(
        (o) =>
          o.employeeId === empId &&
          o.checkInTime &&
          !o.checkOutTime &&
          (o.date === today || o.date === yesterday)
      ) || null
    );
  }

  function draw() {
    cleanupLembur();
    const state = getState();
    const settings = state.settings;
    const activeRadiusMeters = Number(settings.geofenceRadiusMeters || 1000);
    const maxAccMeters = Number(settings.maxGpsAccuracyMeters || 250);
    const blockFakeGps = settings.blockFakeGps !== false;
    const myEmp = isEmployee ? getEmployeeById(ctx.activeUser.employeeId) : null;
    const openOvertime = isEmployee ? getOpenEmployeeOvertime(state, ctx.activeUser.employeeId) : null;
    const isCheckOutMode = Boolean(openOvertime);
    const openIsLiveOt = openOvertime ? isLiveOvertimeType(openOvertime.overtimeType) : false;

    const shifts = settings.live?.shifts || [
      { id: 1, name: 'Shift 1', start: '06:00', end: '12:00', hours: 6 },
      { id: 2, name: 'Shift 2', start: '12:00', end: '18:00', hours: 6 },
      { id: 3, name: 'Shift 3', start: '18:00', end: '24:00', hours: 6 }
    ];

    const rows = [...state.overtimes]
      .filter((o) => (isEmployee ? o.employeeId === ctx.activeUser.employeeId : true))
      .filter((o) => (statusFilter === 'ALL' ? true : o.status === statusFilter))
      .sort((a, b) => (b.checkInTime || b.date || '').localeCompare(a.checkInTime || a.date || ''));

    const totalApproved = rows
      .filter((o) => o.status === 'APPROVED')
      .reduce((s, o) => s + (Number(o.totalPay) || 0), 0);

    const activeOvertimeCount = rows.filter((o) => o.checkInTime && !o.checkOutTime).length;

    const myIsLive = isLiveEmployee(myEmp);
    const defaultStudio = myEmp?.division === 'NAYLLA ID' ? 'NAYLLA ID' : 'LGS GRAFIS';

    const employeeAttendancePanelHtml = isEmployee
      ? `
        <div class="grid grid-2">
          <!-- KOLOM 1: Detail Lembur + Kunci Lokasi GPS (Maks. 1 KM + Anti-Fake GPS) -->
          <div class="card stack">
            <div class="row-between">
              <div>
                <div class="card-title">
                  ${isCheckOutMode ? '🏁 Absen Keluar / Selesai Lembur' : '🚀 Ajukan &amp; Absen Masuk Lembur'}
                </div>
                <div class="card-sub">
                  ${
                    isCheckOutMode
                      ? 'Wajib Kunci GPS (maks. 1 km) + Kamera Belakang (Dashboard Hasil Live) + Omset'
                      : 'Pilih Live Sesi 1 / Sesi 2 / Sesi 3 (atau lembur lainnya), kunci GPS &amp; ambil foto masuk'
                  }
                </div>
              </div>
              <span class="badge ${isCheckOutMode ? 'badge-amber' : 'badge-blue'}">
                ${isCheckOutMode ? '⏱ Sedang Lembur' : '📅 ' + todayISO(0)}
              </span>
            </div>

            ${
              isCheckOutMode
                ? `
              <div class="alert alert-success">
                <span>✅</span>
                <div>
                  <strong>Sedang Lembur Aktif:</strong> ${getOvertimeDisplayLabel(state, openOvertime)}
                  ${openOvertime.division ? `• Studio <strong>${openOvertime.division}</strong>` : ''}<br/>
                  Masuk lembur pukul <strong>${openOvertime.checkInTime.slice(11, 16)}</strong>
                  • Estimasi Honor: <strong>${formatRupiah(openOvertime.totalPay)}</strong> (${openOvertime.quantity} ${openOvertime.unit}).
                </div>
              </div>
            `
                : `
              <div class="form-grid">
                <div class="form-group full">
                  <label class="form-label" for="otEmpType">Pilihan Mode &amp; Sesi Lembur *</label>
                  <select id="otEmpType" class="form-control">
                    <optgroup label="🎥 Lembur Live Media Sosial (Wajib Absen Masuk &amp; Foto Dashboard Keluar)">
                      <option value="LIVE_SESI_1">🎥 Live — Sesi 1 (${shifts[0]?.start || '06:00'}–${shifts[0]?.end || '12:00'} • ${shifts[0]?.hours || 6} Jam)</option>
                      <option value="LIVE_SESI_2">🎥 Live — Sesi 2 (${shifts[1]?.start || '12:00'}–${shifts[1]?.end || '18:00'} • ${shifts[1]?.hours || 6} Jam)</option>
                      <option value="LIVE_SESI_3">🎥 Live — Sesi 3 (${shifts[2]?.start || '18:00'}–${shifts[2]?.end || '24:00'} • ${shifts[2]?.hours || 6} Jam)</option>
                      <option value="LIVE_HOURLY">🎥 Live Normal — Per Jam (${formatRupiah(settings.live.overtimeHourlyRate)}/jam)</option>
                    </optgroup>
                    ${
                      !myIsLive
                        ? `
                      <optgroup label="🖨️ Lembur Percetakan">
                        <option value="HARD_COVER">Percetakan — Hard Cover (${formatRupiah(settings.percetakan.hardCoverRatePerPcs)}/pcs)</option>
                        <option value="SOFT_COVER">Percetakan — Soft Cover (${formatRupiah(settings.percetakan.softCoverRatePerPcs)}/pcs)</option>
                        <option value="PERCETAKAN_HOURLY">Percetakan — Per Jam (${formatRupiah(settings.percetakan.hourlyOvertimeRate)}/jam)</option>
                      </optgroup>
                    `
                        : ''
                    }
                  </select>
                </div>

                <div class="form-group" id="otStudioWrap">
                  <label class="form-label" for="otEmpStudio">Studio Live *</label>
                  <select id="otEmpStudio" class="form-control">
                    <option value="LGS GRAFIS" ${defaultStudio === 'LGS GRAFIS' ? 'selected' : ''}>1. Studio LGS GRAFIS</option>
                    <option value="NAYLLA ID" ${defaultStudio === 'NAYLLA ID' ? 'selected' : ''}>2. Studio NAYLLA ID</option>
                  </select>
                </div>

                <div class="form-group">
                  <label class="form-label" id="otEmpQtyLabel" for="otEmpQty">Durasi Lembur (Jam) *</label>
                  <input type="number" id="otEmpQty" class="form-control" min="0.5" step="0.5" value="${shifts[0]?.hours || 6}" required />
                </div>

                <div class="form-group full">
                  <div class="alert alert-info" style="justify-content:space-between;align-items:center;padding:9px 12px;">
                    <span>Estimasi Honor Lembur (<span id="otEmpRateText">${formatRupiah(settings.live.overtimeHourlyRate)}/jam</span>):</span>
                    <strong id="otEmpTotalText" style="font-size:15px;">${formatRupiah((shifts[0]?.hours || 6) * (settings.live.overtimeHourlyRate || 0))}</strong>
                  </div>
                </div>
              </div>
            `
            }

            <!-- LANGKAH 1: Kunci Lokasi GPS (Maks. 1 KM + Anti-Fake GPS) -->
            <div id="otGpsPanel" class="gps-panel">
              <div class="row-between" style="margin-bottom:6px;">
                <strong style="font-size:13px;">Langkah 1: Kunci Lokasi GPS Lembur (Maks. ${activeRadiusMeters.toLocaleString('id-ID')}m)</strong>
                <span id="otGpsBadge" class="badge badge-amber">Belum Dikunci</span>
              </div>
              <div id="otGpsAddr" style="font-size:12px;font-weight:600;color:#063954;margin-bottom:4px;">
                📍 Klik tombol di bawah untuk memverifikasi lokasi nyata perangkat (🛡️ Anti-Fake GPS aktif).
              </div>
              <div id="otGpsDetail" style="font-size:11.5px;color:var(--text-muted);margin-bottom:10px;">
                Wajib berada maksimal <strong>${activeRadiusMeters.toLocaleString('id-ID')} meter</strong> dari ${settings.officeLabel || 'Pusat Kantor'}.
              </div>
              <div class="row">
                <button type="button" id="btnOtLockGps" class="btn btn-primary btn-sm">🔒 Kunci Lokasi GPS Lembur</button>
                <a id="btnOtMaps" href="#" target="_blank" rel="noopener" class="btn btn-secondary btn-sm hidden">🗺️ Google Maps</a>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="otEmpNote">${isCheckOutMode ? 'Catatan Akhir Lembur (Opsional)' : 'Keterangan Lembur (Opsional)'}</label>
              <input type="text" id="otEmpNote" class="form-control" placeholder="${isCheckOutMode ? 'Misal: Sesi lembur selesai lancar...' : 'Misal: Ganti shift / tambah jam live...'}" />
            </div>
          </div>

          <!-- KOLOM 2: Kamera Langsung (Masuk = Depan/Selfie, Keluar = WAJIB Kamera Belakang tanpa opsi switch!) -->
          <div class="card stack">
            <div class="row-between">
              <div>
                <div class="card-title">
                  ${
                    isCheckOutMode
                      ? openIsLiveOt
                        ? 'Langkah 2: Foto Dashboard Hasil Live (Kamera Belakang)'
                        : 'Langkah 2: Foto Bukti Selesai Lembur (Kamera Belakang)'
                      : 'Langkah 2: Foto Selfie Masuk Lembur'
                  }
                </div>
                <div class="card-sub">
                  ${
                    isCheckOutMode
                      ? 'Kamera belakang otomatis terbuka (tanpa opsi ganti kamera &amp; tanpa mirror)'
                      : 'Kamera depan langsung • Tanpa tombol upload galeri'
                  }
                </div>
              </div>
              <span id="otCamBadge" class="badge ${isCheckOutMode ? 'badge-amber' : 'badge-slate'}">
                ${isCheckOutMode ? '📷 Kamera Belakang' : 'Kamera Mati'}
              </span>
            </div>

            ${
              isCheckOutMode && openIsLiveOt
                ? `
              <div class="alert alert-info" style="font-size:12px;padding:9px 12px;">
                <span>📊</span>
                <div>
                  <strong>Wajib Foto Dashboard Hasil Live:</strong> Kamera otomatis memakai <strong>Kamera Belakang</strong> tanpa opsi ganti kamera. Arahkan jelas ke layar hasil omset Live Shopee &amp; TikTok.
                </div>
              </div>
            `
                : ''
            }

            <div class="camera-stage">
              <video id="otLiveVideo" class="${isCheckOutMode ? '' : 'mirrored'} hidden" autoplay playsinline muted></video>
              <img id="otCapturedPreview" class="hidden" alt="Foto Absensi Lembur" />
              <div id="otCamPlaceholder" class="camera-placeholder">
                <div style="font-size:36px;margin-bottom:8px;">${isCheckOutMode ? '📊' : '📷'}</div>
                <div style="font-weight:600;color:#e0f2fe;">
                  ${isCheckOutMode ? 'Kamera Belakang Belum Aktif' : 'Kamera Selfie Belum Aktif'}
                </div>
                <div style="font-size:12px;margin-top:4px;">
                  Klik <strong>Kunci Lokasi GPS Lembur</strong> terlebih dahulu, lalu buka kamera.
                </div>
              </div>
              <div id="otCamOverlay" class="camera-overlay-info hidden">
                <span id="otOverlayTime">--:--:--</span>
                <span id="otOverlayCoords">GPS belum terkunci</span>
              </div>
            </div>

            <div class="row" style="justify-content:center;">
              <button type="button" id="btnOtStartCam" class="btn btn-secondary" disabled>
                ${isCheckOutMode ? '📷 Buka Kamera Belakang' : '📷 Buka Kamera Selfie'}
              </button>
              <button type="button" id="btnOtCapture" class="btn btn-primary hidden">
                ${isCheckOutMode ? (openIsLiveOt ? '📸 Potret Dashboard Live' : '📸 Ambil Foto Bukti') : '📸 Ambil Foto Selfie'}
              </button>
              <button type="button" id="btnOtRetake" class="btn btn-secondary hidden">
                ${isCheckOutMode ? '🔄 Ulangi Foto' : '🔄 Ulangi Selfie'}
              </button>
            </div>

            ${
              isCheckOutMode && openIsLiveOt
                ? `
              <!-- LANGKAH 3 (KHUSUS KELUAR LEMBUR LIVE): Wajib Isi Omset Shopee & TikTok setelah Foto Dashboard -->
              <div id="otOmsetPanel" class="omset-panel locked">
                <div class="row-between" style="margin-bottom:8px;gap:8px;">
                  <div>
                    <div style="font-weight:800;font-size:13.5px;color:#063954;">
                      🎥 Langkah 3: Omset Hasil Lembur Live (Shopee &amp; TikTok)
                    </div>
                    <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                      ${getOvertimeDisplayLabel(state, openOvertime)} • Studio <strong>${openOvertime.division || defaultStudio}</strong>
                    </div>
                  </div>
                  <span id="otOmsetBadge" class="badge badge-amber">🔒 Foto Dashboard Dulu</span>
                </div>

                <div id="otOmsetHint" class="omset-hint">
                  Potret layar <strong>Dashboard Hasil Live</strong> dengan Kamera Belakang terlebih dahulu di Langkah 2. Kolom Omset Shopee &amp; TikTok akan otomatis terbuka setelah foto berhasil diambil.
                </div>

                <div class="form-grid" style="margin-top:10px;">
                  <div class="form-group">
                    <label class="form-label" for="otOmsetShopee">🟠 Omset Shopee (Rp) *</label>
                    <input type="number" inputmode="numeric" id="otOmsetShopee" class="form-control" min="0" step="1000" placeholder="Contoh: 1500000 (isi 0 jika kosong)" disabled required />
                    <div id="otPreviewShopee" class="form-hint">Rp 0</div>
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="otOmsetTiktok">⚫ Omset TikTok (Rp) *</label>
                    <input type="number" inputmode="numeric" id="otOmsetTiktok" class="form-control" min="0" step="1000" placeholder="Contoh: 2100000 (isi 0 jika kosong)" disabled required />
                    <div id="otPreviewTiktok" class="form-hint">Rp 0</div>
                  </div>
                </div>

                <div class="omset-total-bar">
                  <span>Total Omset Lembur Live</span>
                  <strong id="otOmsetTotal">Rp 0</strong>
                </div>
              </div>
            `
                : ''
            }

            <button type="button" id="btnOtSubmit" class="btn ${isCheckOutMode ? 'btn-danger' : 'btn-success'} btn-lg btn-block" disabled>
              ${isCheckOutMode ? '🏁 SIMPAN ABSEN KELUAR LEMBUR' : '✅ SIMPAN ABSEN MASUK LEMBUR'}
            </button>
          </div>
        </div>
      `
      : '';

    container.innerHTML = `
      <div class="stack">
        ${employeeAttendancePanelHtml}

        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">⏱ Rekap &amp; Verifikasi Lembur Karyawan</div>
              <div class="card-sub">
                Tarif Admin — Live Sesi 1/2/3 &amp; Live/Jam: <strong>${formatRupiah(settings.live.overtimeHourlyRate)}/jam</strong> •
                Hard Cover: <strong>${formatRupiah(settings.percetakan.hardCoverRatePerPcs)}/pcs</strong> •
                Soft Cover: <strong>${formatRupiah(settings.percetakan.softCoverRatePerPcs)}/pcs</strong>
              </div>
            </div>
            ${
              showAdminActions
                ? '<button id="btnAddOvertimeAdmin" class="btn btn-primary btn-sm">＋ Input Lembur Manual</button>'
                : ''
            }
          </div>

          <div class="row-between" style="margin-bottom:14px;">
            <div class="chip-bar">
              <button class="chip ${statusFilter === 'ALL' ? 'active' : ''}" data-st="ALL">Semua</button>
              <button class="chip ${statusFilter === 'PENDING' ? 'active' : ''}" data-st="PENDING">⏳ Menunggu ACC</button>
              <button class="chip ${statusFilter === 'APPROVED' ? 'active' : ''}" data-st="APPROVED">✅ Disetujui</button>
              <button class="chip ${statusFilter === 'REJECTED' ? 'active' : ''}" data-st="REJECTED">❌ Ditolak</button>
            </div>
            <div class="row" style="gap:6px;">
              ${activeOvertimeCount > 0 ? `<span class="badge badge-blue" style="font-size:12px;padding:6px 10px;">🔵 Sedang Lembur: ${activeOvertimeCount}</span>` : ''}
              <div class="badge badge-green" style="font-size:12.5px;padding:6px 12px;">Total Lembur Disetujui: ${formatRupiah(totalApproved)}</div>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Karyawan</th>
                  <th>Jenis / Sesi</th>
                  <th>Absen Masuk–Keluar</th>
                  <th>Foto &amp; Lokasi GPS</th>
                  <th class="num">Jumlah &amp; Honor</th>
                  <th>Omset Live / Ket.</th>
                  <th>Status</th>
                  ${showAdminActions ? '<th>Aksi Admin</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${
                  rows.length === 0
                    ? `<tr><td colspan="${showAdminActions ? 9 : 8}" style="text-align:center;padding:24px;color:var(--text-muted);">Belum ada data lembur.</td></tr>`
                    : rows
                        .map((o) => {
                          const emp = getEmployeeById(o.employeeId);
                          const isLiveOt = isLiveOvertimeType(o.overtimeType);
                          const isRunningNow = Boolean(o.checkInTime && !o.checkOutTime);
                          const stBadge =
                            o.status === 'APPROVED'
                              ? '<span class="badge badge-green">Disetujui</span>'
                              : o.status === 'REJECTED'
                              ? '<span class="badge badge-red">Ditolak</span>'
                              : '<span class="badge badge-amber">Menunggu ACC</span>';

                          const attHtml = o.checkInTime
                            ? `
                              <div style="font-size:12px;white-space:nowrap;">
                                <strong>${o.checkInTime.slice(11, 16)}</strong> –
                                ${
                                  o.checkOutTime
                                    ? `<strong>${o.checkOutTime.slice(11, 16)}</strong>`
                                    : '<span class="badge badge-blue">Sedang Lembur</span>'
                                }
                              </div>
                            `
                            : '<span style="font-size:11.5px;color:var(--text-muted);">Input Manual</span>';

                          const photosHtml =
                            o.checkInPhoto || o.checkOutPhoto
                              ? `<div class="row" style="gap:4px;margin-bottom:4px;">
                                  ${o.checkInPhoto ? `<button class="btn btn-secondary btn-xs btn-ot-photo" data-photo-path="${encodeURIComponent(o.checkInPhoto)}" data-preview-title="Selfie Masuk Lembur — ${emp?.name || ''}">🖼️ Masuk</button>` : ''}
                                  ${o.checkOutPhoto ? `<button class="btn btn-secondary btn-xs btn-ot-photo" data-photo-path="${encodeURIComponent(o.checkOutPhoto)}" data-preview-title="${isLiveOt ? 'Foto Dashboard Lembur Live (Kamera Belakang)' : 'Foto Selesai Lembur'} — ${emp?.name || ''}">${isLiveOt ? '📊 Dashboard' : '🖼️ Keluar'}</button>` : ''}
                                </div>`
                              : '';

                          const locInHtml = o.checkInLoc
                            ? `<div style="font-size:11px;"><a href="${getGoogleMapsUrl(o.checkInLoc.lat, o.checkInLoc.lng)}" target="_blank" rel="noopener" style="color:var(--primary);font-weight:600;text-decoration:none;">📍 Masuk (${o.checkInLoc.distanceMeters ?? '?'}m)</a>${renderTrustPill(o.checkInLoc)}</div>`
                            : '';
                          const locOutHtml = o.checkOutLoc
                            ? `<div style="font-size:11px;margin-top:2px;"><a href="${getGoogleMapsUrl(o.checkOutLoc.lat, o.checkOutLoc.lng)}" target="_blank" rel="noopener" style="color:var(--success);font-weight:600;text-decoration:none;">🏁 Keluar (${o.checkOutLoc.distanceMeters ?? '?'}m)</a>${renderTrustPill(o.checkOutLoc)}</div>`
                            : '';
                          const photoLocCell =
                            photosHtml || locInHtml || locOutHtml
                              ? `${photosHtml}${locInHtml}${locOutHtml}`
                              : '<span style="font-size:11.5px;color:var(--text-muted);">-</span>';

                          const revNoteHtml = o.liveRevenue
                            ? `<div style="font-size:11.5px;">Shopee: <strong>${formatRupiah(o.liveRevenue.shopee)}</strong><br/>TikTok: <strong>${formatRupiah(o.liveRevenue.tiktok)}</strong>${o.note ? `<div style="color:#475569;margin-top:2px;">${o.note}</div>` : ''}</div>`
                            : `<span style="font-size:12px;color:#475569;">${o.note || '-'}</span>`;

                          return `
                      <tr>
                        <td style="white-space:nowrap;">${o.date}</td>
                        <td>
                          <strong>${emp ? emp.name : o.employeeId}</strong><br/>
                          <span style="font-size:11px;color:var(--text-muted);">${o.division || emp?.division || o.mode}</span>
                        </td>
                        <td>
                          <span class="badge ${isLiveOt ? 'badge-purple' : 'badge-blue'}">${getOvertimeDisplayLabel(state, o)}</span>
                        </td>
                        <td>${attHtml}</td>
                        <td>${photoLocCell}</td>
                        <td class="num" style="white-space:nowrap;">
                          <div style="color:var(--primary);font-weight:800;">${formatRupiah(o.totalPay)}</div>
                          <div style="font-size:11px;color:var(--text-muted);">${Number(o.quantity).toLocaleString('id-ID')} ${o.unit} × ${formatRupiah(o.rate)}</div>
                        </td>
                        <td>${revNoteHtml}</td>
                        <td>${stBadge}</td>
                        ${
                          showAdminActions
                            ? `<td>
                              <div class="row" style="gap:5px;flex-wrap:nowrap;">
                                ${o.status !== 'APPROVED' ? `<button class="btn btn-success btn-xs" data-acc="${o.id}" data-running="${isRunningNow ? '1' : '0'}">✓ ACC</button>` : ''}
                                ${o.status !== 'REJECTED' ? `<button class="btn btn-warning btn-xs" data-rej="${o.id}">✕ Tolak</button>` : ''}
                                <button class="btn btn-danger btn-xs" data-del="${o.id}">🗑️</button>
                              </div>
                            </td>`
                            : ''
                        }
                      </tr>
                    `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    // =========================================================================
    // LOGIKA PANEL ABSEN MASUK & KELUAR LEMBUR KARYAWAN
    // =========================================================================
    if (isEmployee) {
      let lockedLocation = null;
      let capturedPhotoDataUrl = null;

      const typeSel = container.querySelector('#otEmpType');
      const studioWrap = container.querySelector('#otStudioWrap');
      const studioSel = container.querySelector('#otEmpStudio');
      const qtyIn = container.querySelector('#otEmpQty');
      const qtyLabel = container.querySelector('#otEmpQtyLabel');
      const rateText = container.querySelector('#otEmpRateText');
      const totalText = container.querySelector('#otEmpTotalText');
      const noteIn = container.querySelector('#otEmpNote');

      const gpsPanel = container.querySelector('#otGpsPanel');
      const gpsBadge = container.querySelector('#otGpsBadge');
      const gpsAddr = container.querySelector('#otGpsAddr');
      const gpsDetail = container.querySelector('#otGpsDetail');
      const btnLockGps = container.querySelector('#btnOtLockGps');
      const btnMaps = container.querySelector('#btnOtMaps');

      const videoEl = container.querySelector('#otLiveVideo');
      const previewEl = container.querySelector('#otCapturedPreview');
      const placeholderEl = container.querySelector('#otCamPlaceholder');
      const overlayEl = container.querySelector('#otCamOverlay');
      const overlayTime = container.querySelector('#otOverlayTime');
      const overlayCoords = container.querySelector('#otOverlayCoords');
      const camBadge = container.querySelector('#otCamBadge');
      const btnStartCam = container.querySelector('#btnOtStartCam');
      const btnCapture = container.querySelector('#btnOtCapture');
      const btnRetake = container.querySelector('#btnOtRetake');
      const btnSubmit = container.querySelector('#btnOtSubmit');

      const omsetPanel = container.querySelector('#otOmsetPanel');
      const omsetBadge = container.querySelector('#otOmsetBadge');
      const omsetHint = container.querySelector('#otOmsetHint');
      const omsetShopee = container.querySelector('#otOmsetShopee');
      const omsetTiktok = container.querySelector('#otOmsetTiktok');
      const previewShopee = container.querySelector('#otPreviewShopee');
      const previewTiktok = container.querySelector('#otPreviewTiktok');
      const omsetTotal = container.querySelector('#otOmsetTotal');

      const getRateForType = (t) => {
        if (t === 'HARD_COVER') return settings.percetakan.hardCoverRatePerPcs;
        if (t === 'SOFT_COVER') return settings.percetakan.softCoverRatePerPcs;
        if (t === 'PERCETAKAN_HOURLY') return settings.percetakan.hourlyOvertimeRate;
        return settings.live.overtimeHourlyRate;
      };

      const syncTypeFields = () => {
        if (!typeSel) return;
        const t = typeSel.value;
        const isLive = isLiveOvertimeType(t);
        const shift = getShiftInfoForType(state, t);
        if (studioWrap) studioWrap.classList.toggle('hidden', !isLive);
        const rate = getRateForType(t);
        if (shift) {
          qtyIn.value = shift.hours || 6;
          qtyIn.step = '0.5';
          qtyLabel.textContent = `Durasi ${OVERTIME_LABELS[t]} (Jam) *`;
          rateText.textContent = `${formatRupiah(rate)}/jam`;
        } else if (t === 'HARD_COVER') {
          qtyIn.step = '1';
          if (Number(qtyIn.value) === 6) qtyIn.value = 10;
          qtyLabel.textContent = 'Jumlah Hard Cover (Pcs) *';
          rateText.textContent = `${formatRupiah(rate)}/pcs`;
        } else if (t === 'SOFT_COVER') {
          qtyIn.step = '1';
          if (Number(qtyIn.value) === 6) qtyIn.value = 100;
          qtyLabel.textContent = 'Jumlah Soft Cover (Pcs) *';
          rateText.textContent = `${formatRupiah(rate)}/pcs`;
        } else {
          qtyIn.step = '0.5';
          qtyLabel.textContent = 'Durasi Lembur (Jam) *';
          rateText.textContent = `${formatRupiah(rate)}/jam`;
        }
        syncTotal();
      };

      const syncTotal = () => {
        if (!typeSel || !qtyIn || !totalText) return;
        const qty = Math.max(0, Number(qtyIn.value) || 0);
        const rate = getRateForType(typeSel.value);
        totalText.textContent = formatRupiah(Math.round(qty * rate));
      };

      typeSel?.addEventListener('change', syncTypeFields);
      qtyIn?.addEventListener('input', syncTotal);
      if (typeSel) syncTypeFields();

      const updateOmsetPreview = () => {
        if (!isCheckOutMode || !openIsLiveOt) return;
        const sh = Math.max(0, Number(omsetShopee?.value) || 0);
        const tt = Math.max(0, Number(omsetTiktok?.value) || 0);
        if (previewShopee) previewShopee.textContent = formatRupiah(sh);
        if (previewTiktok) previewTiktok.textContent = formatRupiah(tt);
        if (omsetTotal) omsetTotal.textContent = formatRupiah(sh + tt);
      };

      const setOmsetActive = (active) => {
        if (!isCheckOutMode || !openIsLiveOt || !omsetPanel) return;
        if (omsetShopee) omsetShopee.disabled = !active;
        if (omsetTiktok) omsetTiktok.disabled = !active;
        omsetPanel.classList.toggle('unlocked', active);
        omsetPanel.classList.toggle('locked', !active);
        if (omsetBadge) {
          omsetBadge.className = active ? 'badge badge-green' : 'badge badge-amber';
          omsetBadge.textContent = active ? '✅ Aktif — Wajib Diisi' : '🔒 Foto Dashboard Dulu';
        }
        if (omsetHint) {
          omsetHint.innerHTML = active
            ? 'Foto Dashboard Hasil Live berhasil diambil! Silakan isi <strong>Omset Shopee &amp; TikTok</strong> (isi <strong>0</strong> jika kosong), lalu klik Simpan Absen Keluar Lembur.'
            : 'Potret layar <strong>Dashboard Hasil Live</strong> dengan Kamera Belakang terlebih dahulu di Langkah 2.';
        }
        updateOmsetPreview();
      };

      omsetShopee?.addEventListener('input', updateOmsetPreview);
      omsetTiktok?.addEventListener('input', updateOmsetPreview);

      const overlayTimer = setInterval(() => {
        if (!document.body.contains(overlayTime)) {
          clearInterval(overlayTimer);
          return;
        }
        overlayTime.textContent = new Date().toLocaleTimeString('id-ID');
      }, 1000);

      // LANGKAH 1: Kunci Lokasi GPS (Maks. 1 KM + Anti-Fake GPS)
      btnLockGps?.addEventListener('click', async () => {
        btnLockGps.disabled = true;
        btnLockGps.textContent = '⏳ Memverifikasi GPS...';
        gpsPanel.className = 'gps-panel warn';
        gpsBadge.className = 'badge badge-amber';
        gpsBadge.textContent = '🛡️ Cek Keaslian GPS...';

        try {
          const fix = await getReliableLocation({
            verifyAntiFake: true,
            maxAccuracyMeters: maxAccMeters,
            onProgress: (msg) => {
              gpsDetail.textContent = msg;
            }
          });

          const dist = calculateDistanceMeters(
            fix.lat,
            fix.lng,
            Number(settings.officeLat),
            Number(settings.officeLng)
          );
          const insideFence = dist <= activeRadiusMeters;
          const addr = await reverseGeocodeAddress(fix.lat, fix.lng);
          const enriched = {
            ...fix,
            distanceMeters: dist,
            insideFence,
            address: addr || ''
          };

          btnMaps.href = getGoogleMapsUrl(fix.lat, fix.lng);
          btnMaps.classList.remove('hidden');
          gpsAddr.textContent = addr ? `📍 ${addr}` : `📍 ${fix.lat}, ${fix.lng}`;

          if (blockFakeGps && enriched.mockSuspected) {
            lockedLocation = null;
            gpsPanel.className = 'gps-panel err';
            gpsBadge.className = 'badge badge-red';
            gpsBadge.textContent = '🚫 Indikasi Fake GPS';
            gpsDetail.innerHTML = `<strong>Ditolak Anti-Fake GPS:</strong> ${enriched.mockReason || 'Anomali sinyal GPS palsu.'}`;
            btnStartCam.disabled = true;
            ctx.toast(`Ditolak Anti-Fake GPS: ${enriched.mockReason || 'lokasi palsu terdeteksi'}.`, 'error');
            return;
          }

          if (settings.enforceGeofence && blockFakeGps && enriched.accuracy > maxAccMeters) {
            lockedLocation = null;
            gpsPanel.className = 'gps-panel err';
            gpsBadge.className = 'badge badge-red';
            gpsBadge.textContent = `Akurasi Terlalu Lebar (±${enriched.accuracy}m)`;
            gpsDetail.innerHTML = `Akurasi ±${enriched.accuracy}m melebihi batas ±${maxAccMeters}m. Aktifkan GPS presisi tinggi dan matikan VPN/Fake GPS.`;
            btnStartCam.disabled = true;
            ctx.toast(`Akurasi GPS terlalu lebar (±${enriched.accuracy}m, maks ±${maxAccMeters}m).`, 'error');
            return;
          }

          if (settings.enforceGeofence && !insideFence) {
            lockedLocation = null;
            gpsPanel.className = 'gps-panel err';
            gpsBadge.className = 'badge badge-red';
            gpsBadge.textContent = `Di Luar Radius (${dist.toLocaleString('id-ID')}m)`;
            gpsDetail.innerHTML = `Jarak ke ${settings.officeLabel || 'Pusat Kantor'}: <strong>${dist.toLocaleString('id-ID')}m</strong> (maks. <strong>${activeRadiusMeters.toLocaleString('id-ID')}m</strong>).`;
            btnStartCam.disabled = true;
            ctx.toast(`Lokasi Anda ${dist.toLocaleString('id-ID')}m dari pusat kantor (maks ${activeRadiusMeters.toLocaleString('id-ID')}m).`, 'error');
            return;
          }

          lockedLocation = enriched;
          saveVerifiedLocationFix(enriched);
          gpsPanel.className = 'gps-panel ok';
          gpsBadge.className = 'badge badge-green';
          gpsBadge.textContent = `🔒 Terkunci (±${fix.accuracy}m)`;
          gpsDetail.innerHTML = `
            Jarak ke ${settings.officeLabel || 'Pusat Kantor'}: <strong>${dist.toLocaleString('id-ID')} meter</strong>
            <span class="badge badge-green" style="margin-left:4px;">🛡️ GPS Asli (${enriched.trustScore ?? 100}%)</span>
          `;
          overlayCoords.textContent = `${fix.lat}, ${fix.lng} (±${fix.accuracy}m • ${dist}m)`;
          btnStartCam.disabled = false;
          ctx.toast(
            isCheckOutMode
              ? 'GPS lembur terverifikasi! Lanjut buka Kamera Belakang untuk foto keluar lembur.'
              : 'GPS lembur terverifikasi! Lanjut buka Kamera Selfie untuk masuk lembur.',
            'success'
          );
        } catch (err) {
          gpsPanel.className = 'gps-panel err';
          gpsBadge.className = 'badge badge-red';
          gpsBadge.textContent = 'Gagal GPS';
          gpsDetail.textContent = err.message;
          ctx.toast(err.message, 'error');
        } finally {
          btnLockGps.disabled = false;
          btnLockGps.textContent = '🔒 Kunci Ulang Lokasi GPS';
        }
      });

      // LANGKAH 2: Kamera Langsung (Masuk = Depan 'user', Keluar = WAJIB Belakang 'environment' tanpa opsi!)
      const targetFacing = isCheckOutMode ? 'environment' : 'user';

      btnStartCam?.addEventListener('click', async () => {
        try {
          btnStartCam.disabled = true;
          btnStartCam.textContent = isCheckOutMode ? '⏳ Membuka Kamera Belakang...' : '⏳ Membuka Kamera...';
          await otCameraCtrl.start(videoEl, targetFacing, { strictRearOnMobile: isCheckOutMode });
          placeholderEl.classList.add('hidden');
          previewEl.classList.add('hidden');
          videoEl.classList.remove('hidden');
          overlayEl.classList.remove('hidden');
          btnStartCam.classList.add('hidden');
          btnCapture.classList.remove('hidden');
          btnRetake.classList.add('hidden');
          camBadge.className = 'badge badge-blue';
          camBadge.textContent = isCheckOutMode ? '● Kamera Belakang Aktif' : '● Kamera Selfie Aktif';
        } catch (err) {
          btnStartCam.disabled = false;
          btnStartCam.textContent = isCheckOutMode ? '📷 Buka Kamera Belakang' : '📷 Buka Kamera Selfie';
          ctx.toast(err.message, 'error');
        }
      });

      btnCapture?.addEventListener('click', () => {
        try {
          const otTypeNow = isCheckOutMode ? openOvertime.overtimeType : typeSel?.value || 'LIVE_SESI_1';
          const otLabelShort = OVERTIME_LABELS[otTypeNow] || otTypeNow;
          capturedPhotoDataUrl = otCameraCtrl.captureWithWatermark({
            employeeName: myEmp?.name || ctx.activeUser.label,
            division: isCheckOutMode
              ? openOvertime.division || myEmp?.division || ''
              : isLiveOvertimeType(otTypeNow)
              ? studioSel?.value || defaultStudio
              : myEmp?.division || 'PERCETAKAN',
            typeLabel: isCheckOutMode
              ? `KELUAR LEMBUR • ${otLabelShort}`
              : `MASUK LEMBUR • ${otLabelShort}`,
            location: lockedLocation,
            distanceText: `${lockedLocation?.distanceMeters ?? 0}m`,
            highRes: isCheckOutMode
          });
          otCameraCtrl.stop();
          videoEl.classList.add('hidden');
          overlayEl.classList.add('hidden');
          previewEl.src = capturedPhotoDataUrl;
          previewEl.classList.remove('hidden');
          btnCapture.classList.add('hidden');
          btnRetake.classList.remove('hidden');
          camBadge.className = 'badge badge-green';
          camBadge.textContent = isCheckOutMode ? '✅ Foto Keluar Siap' : '✅ Selfie Masuk Siap';
          btnSubmit.disabled = false;

          if (isCheckOutMode && openIsLiveOt) {
            setOmsetActive(true);
            ctx.toast('Foto Dashboard Lembur siap! Silakan isi Omset Shopee & TikTok.', 'success');
            setTimeout(() => {
              omsetPanel?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              omsetShopee?.focus();
            }, 120);
          }
        } catch (err) {
          ctx.toast(err.message, 'error');
        }
      });

      btnRetake?.addEventListener('click', async () => {
        capturedPhotoDataUrl = null;
        btnSubmit.disabled = true;
        setOmsetActive(false);
        try {
          await otCameraCtrl.start(videoEl, targetFacing, { strictRearOnMobile: isCheckOutMode });
          previewEl.classList.add('hidden');
          videoEl.classList.remove('hidden');
          overlayEl.classList.remove('hidden');
          btnRetake.classList.add('hidden');
          btnCapture.classList.remove('hidden');
          camBadge.className = 'badge badge-blue';
          camBadge.textContent = isCheckOutMode ? '● Kamera Belakang Aktif' : '● Kamera Selfie Aktif';
        } catch (err) {
          ctx.toast(err.message, 'error');
        }
      });

      // SIMPAN ABSEN MASUK / KELUAR LEMBUR
      btnSubmit?.addEventListener('click', async () => {
        if (!lockedLocation || !capturedPhotoDataUrl) {
          ctx.toast('Pastikan Lokasi GPS sudah dikunci dan Foto Kamera sudah diambil!', 'error');
          return;
        }

        const noteVal = (noteIn?.value || '').trim();
        btnSubmit.disabled = true;
        const origText = btnSubmit.textContent;
        btnSubmit.textContent = '⏳ Menyimpan absensi lembur...';

        try {
          if (isCheckOutMode) {
            let liveRev = null;
            if (openIsLiveOt) {
              const shRaw = String(omsetShopee?.value ?? '').trim();
              const ttRaw = String(omsetTiktok?.value ?? '').trim();
              if (shRaw === '' || ttRaw === '') {
                omsetPanel?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                if (shRaw === '') omsetShopee?.focus();
                else omsetTiktok?.focus();
                throw new Error('Wajib mengisi Omset Shopee dan Omset TikTok (isi 0 jika belum ada omset) saat Absen Keluar Lembur Live!');
              }
              const shNum = Number(shRaw);
              const ttNum = Number(ttRaw);
              if (!Number.isFinite(shNum) || !Number.isFinite(ttNum) || shNum < 0 || ttNum < 0) {
                throw new Error('Nominal Omset Shopee & TikTok harus angka valid (minimal 0).');
              }
              liveRev = { shopee: Math.round(shNum), tiktok: Math.round(ttNum) };
            }

            await completeOvertimeCheckOut({
              overtime: openOvertime,
              location: lockedLocation,
              photoDataUrl: capturedPhotoDataUrl,
              liveRevenue: liveRev,
              extraNote: noteVal
            });
            ctx.toast('Absen Keluar Lembur berhasil disimpan! Menunggu ACC Admin.', 'success');
          } else {
            const otType = typeSel?.value || 'LIVE_SESI_1';
            const isLiveOt = isLiveOvertimeType(otType);
            const shift = getShiftInfoForType(state, otType);
            const qty = Number(qtyIn?.value) || 0;
            if (qty <= 0) {
              throw new Error('Durasi / jumlah lembur harus lebih dari 0.');
            }
            const rate = getRateForType(otType);
            await createOvertimeRecord({
              employeeId: ctx.activeUser.employeeId,
              date: todayISO(0),
              mode: isLiveOt ? 'LIVE' : 'PERCETAKAN',
              division: isLiveOt ? studioSel?.value || defaultStudio : myEmp?.division || 'PERCETAKAN',
              shiftId: shift ? shift.id : null,
              overtimeType: otType,
              quantity: qty,
              unit: otType === 'HARD_COVER' || otType === 'SOFT_COVER' ? 'pcs' : 'jam',
              rate,
              totalPay: Math.round(qty * rate),
              checkInLoc: lockedLocation,
              photoDataUrl: capturedPhotoDataUrl,
              requireAttendance: true,
              note: noteVal,
              status: 'PENDING'
            });
            ctx.toast('Absen Masuk Lembur tercatat! Jangan lupa Absen Keluar saat lembur selesai.', 'success');
          }
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menyimpan absensi lembur.', 'error');
          btnSubmit.disabled = false;
          btnSubmit.textContent = origText;
        }
      });
    }

    // Listeners filter & foto & aksi Admin
    container.querySelectorAll('[data-st]').forEach((b) => {
      b.addEventListener('click', () => {
        statusFilter = b.getAttribute('data-st');
        draw();
      });
    });

    container.querySelector('#btnAddOvertimeAdmin')?.addEventListener('click', () => openAdminOvertimeModal());

    container.querySelectorAll('.btn-ot-photo').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const rawPath = decodeURIComponent(btn.getAttribute('data-photo-path') || '');
        const title = btn.getAttribute('data-preview-title') || 'Foto Absensi Lembur';
        ctx.openModal({
          title,
          bodyHtml: '<div style="text-align:center;padding:24px;color:var(--text-muted);">⏳ Memuat foto...</div>'
        });
        try {
          const url = await resolvePhotoUrl(rawPath);
          if (!url) throw new Error('Foto tidak ditemukan atau akses ditolak.');
          ctx.openModal({
            title,
            bodyHtml: `<img src="${url}" style="width:100%;border-radius:10px;" alt="Foto Lembur" />`
          });
        } catch (err) {
          ctx.openModal({
            title,
            bodyHtml: `<div class="alert alert-danger">${err.message}</div>`
          });
        }
      });
    });

    container.querySelectorAll('[data-acc]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (b.getAttribute('data-running') === '1') {
          if (!confirm('Karyawan ini belum melakukan Absen Keluar Lembur. Tetap ACC sekarang?')) return;
        }
        try {
          await updateOvertimeStatus(b.getAttribute('data-acc'), 'APPROVED');
          ctx.toast('Lembur disetujui & masuk kalkulasi Payroll.', 'success');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menyetujui lembur.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-rej]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await updateOvertimeStatus(b.getAttribute('data-rej'), 'REJECTED');
          ctx.toast('Pengajuan lembur ditolak.', 'warn');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menolak lembur.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        const id = b.getAttribute('data-del');
        if (confirm('Hapus catatan lembur ini?')) {
          try {
            await deleteOvertimeRecord(id);
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menghapus lembur.', 'error');
          }
        }
      });
    });
  }

  // Modal Input Lembur Manual khusus Admin (tetap mendukung Live Sesi 1/2/3 & Percetakan)
  function openAdminOvertimeModal(preEmpId) {
    const state = getState();
    const activeNonAdmin = state.employees.filter((e) => e.active !== false && e.role !== 'ADMIN' && e.role !== 'SUPER_ADMIN');
    const defaultEmp = preEmpId || activeNonAdmin[0]?.id || '';
    const shifts = state.settings.live?.shifts || [
      { id: 1, name: 'Shift 1', start: '06:00', end: '12:00', hours: 6 },
      { id: 2, name: 'Shift 2', start: '12:00', end: '18:00', hours: 6 },
      { id: 3, name: 'Shift 3', start: '18:00', end: '24:00', hours: 6 }
    ];

    const bodyHtml = `
      <form id="otForm" class="form-grid">
        <div class="form-group">
          <label class="form-label">Karyawan *</label>
          <select name="employeeId" id="otEmp" class="form-control">
            ${activeNonAdmin
              .map(
                (e) =>
                  `<option value="${e.id}" ${e.id === defaultEmp ? 'selected' : ''}>${e.name} (${e.mode === 'LIVE' ? e.division : 'Percetakan'})</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Tanggal Lembur *</label>
          <input type="date" name="date" class="form-control" value="${todayISO(0)}" required />
        </div>
        <div class="form-group full">
          <label class="form-label">Pilihan Mode / Sesi Lembur *</label>
          <select name="overtimeType" id="otType" class="form-control">
            <optgroup label="🎥 Live Media Sosial">
              <option value="LIVE_SESI_1">Live — Sesi 1 (${shifts[0]?.start || '06:00'}–${shifts[0]?.end || '12:00'} • ${shifts[0]?.hours || 6} Jam)</option>
              <option value="LIVE_SESI_2">Live — Sesi 2 (${shifts[1]?.start || '12:00'}–${shifts[1]?.end || '18:00'} • ${shifts[1]?.hours || 6} Jam)</option>
              <option value="LIVE_SESI_3">Live — Sesi 3 (${shifts[2]?.start || '18:00'}–${shifts[2]?.end || '24:00'} • ${shifts[2]?.hours || 6} Jam)</option>
              <option value="LIVE_HOURLY">Live Normal — Per Jam (${formatRupiah(state.settings.live.overtimeHourlyRate)}/jam)</option>
            </optgroup>
            <optgroup label="🖨️ Percetakan">
              <option value="HARD_COVER">Percetakan — Hard Cover (${formatRupiah(state.settings.percetakan.hardCoverRatePerPcs)}/pcs)</option>
              <option value="SOFT_COVER">Percetakan — Soft Cover (${formatRupiah(state.settings.percetakan.softCoverRatePerPcs)}/pcs)</option>
              <option value="PERCETAKAN_HOURLY">Percetakan — Per Jam (${formatRupiah(state.settings.percetakan.hourlyOvertimeRate)}/jam)</option>
            </optgroup>
          </select>
        </div>
        <div class="form-group full" id="otAdminStudioWrap">
          <label class="form-label">Studio Live</label>
          <select name="division" id="otAdminStudio" class="form-control">
            <option value="LGS GRAFIS">1. Studio LGS GRAFIS</option>
            <option value="NAYLLA ID">2. Studio NAYLLA ID</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" id="otQtyLabel">Jumlah (Pcs / Jam) *</label>
          <input type="number" name="quantity" id="otQty" class="form-control" min="0.5" step="0.5" value="${shifts[0]?.hours || 6}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Honor per Satuan (Rp) *</label>
          <input type="number" name="rate" id="otRate" class="form-control" min="0" required />
        </div>
        <div class="form-group full">
          <div class="alert alert-info" style="justify-content:space-between;align-items:center;">
            <span>Estimasi Total Honor Lembur:</span>
            <strong id="otPreviewTotal" style="font-size:17px;">Rp 0</strong>
          </div>
        </div>
        <div class="form-group full">
          <label class="form-label">Keterangan Pekerjaan Lembur</label>
          <input type="text" name="note" class="form-control" placeholder="Contoh: Lembur Sesi 2 / Finishing Hard Cover..." />
        </div>
      </form>
    `;

    ctx.openModal({
      title: '⏱ Input Lembur Manual (Admin)',
      bodyHtml,
      footerHtml: `
        <button class="btn btn-secondary" id="mCancel">Batal</button>
        <button class="btn btn-primary" id="mSave">Simpan Lembur</button>
      `,
      onMount: (modalEl) => {
        const empSel = modalEl.querySelector('#otEmp');
        const typeSel = modalEl.querySelector('#otType');
        const studioWrap = modalEl.querySelector('#otAdminStudioWrap');
        const studioSel = modalEl.querySelector('#otAdminStudio');
        const qtyIn = modalEl.querySelector('#otQty');
        const rateIn = modalEl.querySelector('#otRate');
        const qtyLabel = modalEl.querySelector('#otQtyLabel');
        const totalEl = modalEl.querySelector('#otPreviewTotal');

        function syncEmpDefaults() {
          const emp = getEmployeeById(empSel.value);
          if (emp?.division === 'NAYLLA ID') studioSel.value = 'NAYLLA ID';
          else studioSel.value = 'LGS GRAFIS';
          if (emp?.mode === 'PERCETAKAN' && isLiveOvertimeType(typeSel.value)) {
            typeSel.value = 'HARD_COVER';
          } else if (emp?.mode === 'LIVE' && !isLiveOvertimeType(typeSel.value)) {
            typeSel.value = 'LIVE_SESI_1';
          }
          syncRate();
        }

        function syncRate() {
          const t = typeSel.value;
          const isLive = isLiveOvertimeType(t);
          const sh = getShiftInfoForType(state, t);
          studioWrap.classList.toggle('hidden', !isLive);
          if (sh) {
            rateIn.value = state.settings.live.overtimeHourlyRate;
            qtyIn.value = sh.hours || 6;
            qtyIn.step = '0.5';
            qtyLabel.textContent = `Durasi ${OVERTIME_LABELS[t]} (Jam) *`;
          } else if (t === 'HARD_COVER') {
            rateIn.value = state.settings.percetakan.hardCoverRatePerPcs;
            qtyLabel.textContent = 'Jumlah Hard Cover (Pcs) *';
            qtyIn.step = '1';
          } else if (t === 'SOFT_COVER') {
            rateIn.value = state.settings.percetakan.softCoverRatePerPcs;
            qtyLabel.textContent = 'Jumlah Soft Cover (Pcs) *';
            qtyIn.step = '1';
          } else if (t === 'PERCETAKAN_HOURLY') {
            rateIn.value = state.settings.percetakan.hourlyOvertimeRate;
            qtyLabel.textContent = 'Durasi Lembur (Jam) *';
            qtyIn.step = '0.5';
          } else {
            rateIn.value = state.settings.live.overtimeHourlyRate;
            qtyLabel.textContent = 'Durasi Lembur Live (Jam) *';
            qtyIn.step = '0.5';
          }
          calcPreview();
        }

        function calcPreview() {
          const q = Number(qtyIn.value) || 0;
          const r = Number(rateIn.value) || 0;
          totalEl.textContent = formatRupiah(q * r);
        }

        empSel.addEventListener('change', syncEmpDefaults);
        typeSel.addEventListener('change', syncRate);
        qtyIn.addEventListener('input', calcPreview);
        rateIn.addEventListener('input', calcPreview);
        syncEmpDefaults();

        modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
        modalEl.querySelector('#mSave').addEventListener('click', async () => {
          const emp = getEmployeeById(empSel.value);
          if (!emp) return;
          const fd = new FormData(modalEl.querySelector('#otForm'));
          const qty = Number(qtyIn.value) || 0;
          const rate = Number(rateIn.value) || 0;
          if (qty <= 0) {
            ctx.toast('Jumlah lembur harus lebih dari 0.', 'error');
            return;
          }
          const t = typeSel.value;
          const isLive = isLiveOvertimeType(t);
          const sh = getShiftInfoForType(state, t);
          const saveBtn = modalEl.querySelector('#mSave');
          saveBtn.disabled = true;
          try {
            await createOvertimeRecord({
              employeeId: emp.id,
              date: String(fd.get('date')) || todayISO(0),
              mode: isLive ? 'LIVE' : 'PERCETAKAN',
              division: isLive ? studioSel.value : emp.division || 'PERCETAKAN',
              shiftId: sh ? sh.id : null,
              overtimeType: t,
              quantity: qty,
              unit: t === 'HARD_COVER' || t === 'SOFT_COVER' ? 'pcs' : 'jam',
              rate,
              totalPay: Math.round(qty * rate),
              note: String(fd.get('note') || '').trim(),
              status: 'APPROVED'
            });
            ctx.closeModal();
            ctx.toast('Data lembur tersimpan & otomatis masuk Payroll.', 'success');
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menyimpan lembur.', 'error');
            saveBtn.disabled = false;
          }
        });
      }
    });
  }

  draw();
  if (ctx.routeParams?.openModal && showAdminActions) {
    openAdminOvertimeModal(ctx.routeParams.employeeId);
  }
}
