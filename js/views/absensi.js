/**
 * Halaman Absensi Selfie Kamera Langsung + Live Maps Lokasi Perangkat Real-Time + Omset Live + Lembur
 */

import {
  getState,
  todayISO,
  formatRupiah,
  formatLocalTimeHHMM,
  getEmployeeById,
  isLiveEmployee,
  ensureMonthLoaded,
  PERCETAKAN_LOCKED_SCHEDULE,
  getCheckoutDeadlineDate,
  getPercetakanCheckInStatus,
  getPercetakanCheckOutStatus,
  runAutoCheckoutEngine,
  createAttendanceCheckIn,
  completeAttendanceCheckOut,
  updateAttendanceRecord,
  deleteAttendanceRecord
} from '../store.js';
import {
  getReliableLocation,
  LiveLocationWatcher,
  calculateDistanceMeters,
  getGoogleMapsUrl,
  reverseGeocodeAddress,
  createInteractiveMap,
  saveVerifiedLocationFix
} from '../geo.js';
import { LiveCameraController } from '../camera.js';
import { resolvePhotoUrl } from '../supabaseClient.js';
import { exportToExcel } from '../export.js';

const cameraCtrl = new LiveCameraController();
const liveWatcher = new LiveLocationWatcher();
let activeMapCtrl = null;
let scheduleWatchTimer = null;

export function cleanupAbsensi() {
  cameraCtrl.stop();
  liveWatcher.stop();
  if (scheduleWatchTimer) {
    clearInterval(scheduleWatchTimer);
    scheduleWatchTimer = null;
  }
  if (activeMapCtrl) {
    activeMapCtrl.destroy();
    activeMapCtrl = null;
  }
}

function shiftDateISO(dateISO, deltaDays) {
  const [y, m, d] = String(dateISO || todayISO(0)).split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function formatDateIndo(dateISO) {
  if (!dateISO) return '-';
  const [y, m, d] = String(dateISO).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return dateISO;
  return dt.toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
}

function buildLocalIsoFromDateAndTime(dateISO, hhmm, referenceIso = null) {
  if (!dateISO || !hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [y, m, d] = String(dateISO).split('-').map(Number);
  const [hh, mm] = String(hhmm).split(':').map(Number);
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (Number.isNaN(dt.getTime())) return null;
  if (referenceIso) {
    const refDt = new Date(referenceIso);
    if (!Number.isNaN(refDt.getTime()) && dt.getTime() < refDt.getTime()) {
      // Shift 3 melewati tengah malam (misal masuk 18:00, pulang 00:30 hari berikutnya)
      dt.setDate(dt.getDate() + 1);
    }
  }
  return dt.toISOString();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderAbsensi(container, ctx) {
  cleanupAbsensi();
  const state = getState();
  const today = todayISO(0);

  const isAdmin = ctx.activeUser.role === 'ADMIN';
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);

  // KHUSUS AKUN OWNER/ADMIN: Hanya Monitoring & Verifikasi Rekap Absensi Karyawan (tanpa form absen/kamera/GPS)
  if (isAdmin) {
    let filterMode = 'DATE'; // 'DATE' | 'MONTH'
    let filterDate = today;
    let filterMonth = today.slice(0, 7);
    let filterEmp = 'ALL';

    function openEditAttendanceModal(rec) {
      if (isReadOnly || !rec) return;
      const st = getState();
      const empRec = getEmployeeById(rec.employeeId);
      const empName = empRec ? empRec.name : rec.employeeId;
      const initialDivision = rec.division || empRec?.division || 'PERCETAKAN';
      const initialIsLive =
        rec.mode === 'LIVE' || initialDivision === 'LGS GRAFIS' || initialDivision === 'NAYLLA ID';
      const initialInHHMM = rec.checkInTime ? formatLocalTimeHHMM(rec.checkInTime) : '07:00';
      const initialOutHHMM = rec.checkOutTime ? formatLocalTimeHHMM(rec.checkOutTime) : '';
      const initialShopee = Number(rec.liveRevenue?.shopee) || 0;
      const initialTiktok = Number(rec.liveRevenue?.tiktok) || 0;
      const shifts = st.settings?.live?.shifts || [
        { id: 1, name: 'Shift 1', start: '06:00', end: '12:00', hours: 6 },
        { id: 2, name: 'Shift 2', start: '12:00', end: '18:00', hours: 6 },
        { id: 3, name: 'Shift 3', start: '18:00', end: '24:00', hours: 6 }
      ];

      ctx.openModal({
        title: `✏️ Koreksi Absensi — ${empName}`,
        bodyHtml: `
          <div class="alert alert-info" style="margin-bottom:12px;font-size:12px;">
            <span>🛠️</span>
            <div>
              <strong>Intervensi Admin:</strong> Koreksi data absensi, jam masuk/pulang, status kehadiran, atau nominal <strong>Omset Hasil Live</strong> jika karyawan salah input. Perubahan otomatis tersinkron ke <strong>Laporan Sesi Live</strong> &amp; <strong>Payroll</strong>.
            </div>
          </div>

          <form id="formEditAttendance" class="stack" style="gap:10px;">
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="editAttDate">Tanggal Absensi *</label>
                <input type="date" id="editAttDate" class="form-control" value="${escapeHtml(rec.date)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="editAttDivision">Divisi / Studio *</label>
                <select id="editAttDivision" class="form-control">
                  <option value="PERCETAKAN" ${initialDivision === 'PERCETAKAN' ? 'selected' : ''}>Percetakan</option>
                  <option value="LGS GRAFIS" ${initialDivision === 'LGS GRAFIS' ? 'selected' : ''}>Live — Studio LGS GRAFIS</option>
                  <option value="NAYLLA ID" ${initialDivision === 'NAYLLA ID' ? 'selected' : ''}>Live — Studio NAYLLA ID</option>
                </select>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="editAttIn">Jam Masuk *</label>
                <input type="time" id="editAttIn" class="form-control" value="${initialInHHMM !== '-' ? initialInHHMM : '07:00'}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="editAttOut">Jam Pulang</label>
                <input type="time" id="editAttOut" class="form-control" value="${initialOutHHMM !== '-' ? initialOutHHMM : ''}" ${rec.status === 'SEDANG_BEKERJA' ? 'disabled' : ''} />
                <div class="form-hint" id="editOutHint">${rec.status === 'SEDANG_BEKERJA' ? 'Kosong karena status Sedang Bekerja' : 'Kosongkan jika belum pulang'}</div>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="editAttStatus">Status Kehadiran *</label>
                <select id="editAttStatus" class="form-control">
                  <option value="HADIR" ${rec.status === 'HADIR' ? 'selected' : ''}>✅ Hadir (1 Hari Penuh)</option>
                  <option value="SETENGAH_HARI" ${rec.status === 'SETENGAH_HARI' ? 'selected' : ''}>⚠️ ½ Hari (Setengah Hari)</option>
                  <option value="SEDANG_BEKERJA" ${rec.status === 'SEDANG_BEKERJA' ? 'selected' : ''}>🕒 Sedang Bekerja (Belum Pulang)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="editAttWeight">Bobot Hari (Payroll) *</label>
                <select id="editAttWeight" class="form-control">
                  <option value="1" ${Number(rec.dayWeight) === 1 ? 'selected' : ''}>1.0 Hari (Penuh)</option>
                  <option value="0.5" ${Number(rec.dayWeight) === 0.5 ? 'selected' : ''}>0.5 Hari (Setengah Hari)</option>
                  <option value="0" ${Number(rec.dayWeight) === 0 ? 'selected' : ''}>0.0 Hari (Tidak Dihitung)</option>
                </select>
              </div>
            </div>

            <div id="editLiveSection" class="omset-panel ${initialIsLive ? '' : 'hidden'}" style="padding:12px;">
              <div class="row-between" style="margin-bottom:8px;gap:8px;">
                <strong style="font-size:13px;">🎥 Koreksi Data &amp; Hasil Live (Shopee &amp; TikTok)</strong>
                ${
                  rec.checkOutPhoto
                    ? `<button type="button" id="btnEditPreviewDash" class="btn btn-secondary btn-xs">📊 Lihat Foto Dashboard</button>`
                    : ''
                }
              </div>

              <div class="form-group" style="margin-bottom:10px;">
                <label class="form-label" for="editAttShift">Sesi Shift Live</label>
                <select id="editAttShift" class="form-control">
                  ${shifts
                    .map(
                      (s) =>
                        `<option value="${s.id}" ${Number(rec.shiftId || 1) === Number(s.id) ? 'selected' : ''}>${s.name} (${s.start} – ${s.end})</option>`
                    )
                    .join('')}
                </select>
              </div>

              <div class="form-grid">
                <div class="form-group">
                  <label class="form-label" for="editAttShopee">🟠 Omset Shopee (Rp)</label>
                  <input type="number" inputmode="numeric" id="editAttShopee" class="form-control" min="0" step="1000" value="${initialShopee}" />
                  <div id="editShopeeRp" class="form-hint">${formatRupiah(initialShopee)}</div>
                </div>
                <div class="form-group">
                  <label class="form-label" for="editAttTiktok">⚫ Omset TikTok (Rp)</label>
                  <input type="number" inputmode="numeric" id="editAttTiktok" class="form-control" min="0" step="1000" value="${initialTiktok}" />
                  <div id="editTiktokRp" class="form-hint">${formatRupiah(initialTiktok)}</div>
                </div>
              </div>

              <div class="omset-total-bar" style="margin-top:8px;">
                <span>Total Omset Sesi Live</span>
                <strong id="editLiveTotalRp">${formatRupiah(initialShopee + initialTiktok)}</strong>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="editAttNote">Catatan / Keterangan Koreksi Admin</label>
              <textarea id="editAttNote" class="form-control" rows="2" placeholder="Misal: Koreksi Admin — perbaikan nominal omset Shopee / lupa absen pulang...">${escapeHtml(rec.note || '')}</textarea>
            </div>
          </form>
        `,
        footerHtml: `
          <button type="button" id="btnCancelEditAtt" class="btn btn-secondary btn-sm">Batal</button>
          <button type="button" id="btnSaveEditAtt" class="btn btn-primary btn-sm">💾 Simpan Koreksi</button>
        `,
        onMount: (card) => {
          const divEl = card.querySelector('#editAttDivision');
          const statusEl = card.querySelector('#editAttStatus');
          const weightEl = card.querySelector('#editAttWeight');
          const outEl = card.querySelector('#editAttOut');
          const outHintEl = card.querySelector('#editOutHint');
          const liveSec = card.querySelector('#editLiveSection');
          const shopeeEl = card.querySelector('#editAttShopee');
          const tiktokEl = card.querySelector('#editAttTiktok');
          const shopeeRpEl = card.querySelector('#editShopeeRp');
          const tiktokRpEl = card.querySelector('#editTiktokRp');
          const totalRpEl = card.querySelector('#editLiveTotalRp');

          const syncLivePreview = () => {
            const sh = Math.max(0, Number(shopeeEl?.value) || 0);
            const tt = Math.max(0, Number(tiktokEl?.value) || 0);
            if (shopeeRpEl) shopeeRpEl.textContent = formatRupiah(sh);
            if (tiktokRpEl) tiktokRpEl.textContent = formatRupiah(tt);
            if (totalRpEl) totalRpEl.textContent = formatRupiah(sh + tt);
          };

          divEl?.addEventListener('change', () => {
            const isLive = divEl.value === 'LGS GRAFIS' || divEl.value === 'NAYLLA ID';
            liveSec?.classList.toggle('hidden', !isLive);
          });

          statusEl?.addEventListener('change', () => {
            const val = statusEl.value;
            if (val === 'SEDANG_BEKERJA') {
              if (outEl) {
                outEl.value = '';
                outEl.disabled = true;
              }
              if (outHintEl) outHintEl.textContent = 'Kosong karena status Sedang Bekerja';
              if (weightEl) weightEl.value = '1';
            } else {
              if (outEl) {
                outEl.disabled = false;
                if (!outEl.value) {
                  outEl.value = divEl?.value === 'PERCETAKAN' ? '17:00' : formatLocalTimeHHMM(new Date().toISOString());
                }
              }
              if (outHintEl) outHintEl.textContent = 'Isi jam pulang aktual';
              if (weightEl) weightEl.value = val === 'SETENGAH_HARI' ? '0.5' : '1';
            }
          });

          shopeeEl?.addEventListener('input', syncLivePreview);
          tiktokEl?.addEventListener('input', syncLivePreview);

          card.querySelector('#btnEditPreviewDash')?.addEventListener('click', async () => {
            if (!rec.checkOutPhoto) return;
            try {
              const url = await resolvePhotoUrl(rec.checkOutPhoto);
              if (!url) throw new Error('Foto tidak ditemukan.');
              window.open(url, '_blank', 'noopener');
            } catch (err) {
              ctx.toast(err.message || 'Gagal membuka foto dashboard.', 'error');
            }
          });

          card.querySelector('#btnCancelEditAtt')?.addEventListener('click', () => ctx.closeModal());

          card.querySelector('#btnSaveEditAtt')?.addEventListener('click', async (ev) => {
            const saveBtn = ev.currentTarget;
            const dateVal = card.querySelector('#editAttDate')?.value;
            const divisionVal = divEl?.value || 'PERCETAKAN';
            const isLive = divisionVal === 'LGS GRAFIS' || divisionVal === 'NAYLLA ID';
            const shiftVal = isLive ? Number(card.querySelector('#editAttShift')?.value || 1) : null;
            const inVal = card.querySelector('#editAttIn')?.value;
            const outVal = outEl?.value;
            const statusVal = statusEl?.value || 'HADIR';
            const weightVal = Number(weightEl?.value ?? 1);
            const shopeeVal = isLive ? Math.max(0, Math.round(Number(shopeeEl?.value) || 0)) : 0;
            const tiktokVal = isLive ? Math.max(0, Math.round(Number(tiktokEl?.value) || 0)) : 0;
            const noteVal = card.querySelector('#editAttNote')?.value || '';

            if (!dateVal || !inVal) {
              ctx.toast('Tanggal dan Jam Masuk wajib diisi.', 'error');
              return;
            }
            if (statusVal !== 'SEDANG_BEKERJA' && !outVal) {
              ctx.toast('Jam Pulang wajib diisi untuk status Hadir / ½ Hari.', 'error');
              return;
            }

            const checkInIso = buildLocalIsoFromDateAndTime(dateVal, inVal);
            const checkOutIso =
              statusVal === 'SEDANG_BEKERJA'
                ? null
                : buildLocalIsoFromDateAndTime(dateVal, outVal, isLive ? checkInIso : null);

            saveBtn.disabled = true;
            saveBtn.textContent = '⏳ Menyimpan...';
            try {
              await updateAttendanceRecord(rec.id, {
                date: dateVal,
                division: divisionVal,
                shiftId: shiftVal,
                checkInTime: checkInIso,
                checkOutTime: checkOutIso,
                status: statusVal,
                dayWeight: weightVal,
                autoCheckout: false,
                shopeeRevenue: shopeeVal,
                tiktokRevenue: tiktokVal,
                note: noteVal
              });
              ctx.closeModal();
              ctx.toast(`Koreksi absensi ${empName} (${dateVal}) berhasil disimpan.`, 'success');
              drawAdminMonitoring();
            } catch (err) {
              ctx.toast(err.message || 'Gagal menyimpan koreksi absensi.', 'error');
              saveBtn.disabled = false;
              saveBtn.textContent = '💾 Simpan Koreksi';
            }
          });
        }
      });
    }

    function openMissingEmployeesModal(targetDate, missingEmps, st) {
      const leaveOnDate = (empId) =>
        (st.leaveRequests || []).find(
          (l) =>
            l.employeeId === empId &&
            l.status !== 'REJECTED' &&
            l.date <= targetDate &&
            (l.endDate || l.date) >= targetDate
        );

      ctx.openModal({
        title: `📋 Karyawan Belum Absen — ${formatDateIndo(targetDate)}`,
        bodyHtml:
          missingEmps.length === 0
            ? `<div class="alert alert-success"><span>✅</span><div>Semua karyawan aktif sudah melakukan absensi pada tanggal <strong>${targetDate}</strong>.</div></div>`
            : `
              <div class="alert alert-warn" style="margin-bottom:10px;font-size:12px;">
                <span>ℹ️</span>
                <div>Total <strong>${missingEmps.length} karyawan aktif</strong> belum tercatat absen pada <strong>${targetDate}</strong>.</div>
              </div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Nama Karyawan</th>
                      <th>Divisi</th>
                      <th>Status Izin</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${missingEmps
                      .map((e) => {
                        const lv = leaveOnDate(e.id);
                        const lvBadge = lv
                          ? `<span class="badge ${lv.status === 'APPROVED' ? 'badge-blue' : 'badge-amber'}">${lv.leaveType} (${lv.status})</span>`
                          : '<span class="badge badge-red">Tanpa Keterangan</span>';
                        return `
                          <tr>
                            <td><strong>${escapeHtml(e.name)}</strong></td>
                            <td>${escapeHtml(e.division)}</td>
                            <td>${lvBadge}</td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            `,
        footerHtml: `<button type="button" id="btnCloseMissingModal" class="btn btn-secondary btn-sm">Tutup</button>`,
        onMount: (card) => {
          card.querySelector('#btnCloseMissingModal')?.addEventListener('click', () => ctx.closeModal());
        }
      });
    }

    function drawAdminMonitoring() {
      const st = getState();
      const filteredRows = [...st.attendance]
        .filter((a) => {
          if (filterMode === 'DATE') {
            return !filterDate ? true : a.date === filterDate;
          }
          return !filterMonth ? true : (a.date || '').startsWith(filterMonth);
        })
        .filter((a) => (filterEmp === 'ALL' ? true : a.employeeId === filterEmp))
        .sort((a, b) => (b.checkInTime || '').localeCompare(a.checkInTime || ''));

      const activeNonAdmins = st.employees.filter((e) => e.role !== 'ADMIN' && e.active !== false);
      const activeDateRows = st.attendance.filter((a) => a.date === (filterMode === 'DATE' ? filterDate : today));
      const activeWorking = activeDateRows.filter((a) => !a.checkOutTime).length;
      const presentEmpIdsOnDate = new Set(activeDateRows.map((a) => a.employeeId));
      const missingEmpsOnDate = activeNonAdmins.filter((e) => !presentEmpIdsOnDate.has(e.id));
      const halfDays = filteredRows.filter((a) => a.status === 'SETENGAH_HARI' || a.dayWeight === 0.5).length;

      container.innerHTML = `
        <div class="stack">
          <div class="grid grid-4">
            <div class="card">
              <div class="kpi-label">${filterMode === 'DATE' ? `Absen (${formatDateIndo(filterDate)})` : `Absen Hari Ini (${today})`}</div>
              <div class="kpi-value">${activeDateRows.length}</div>
              <div class="kpi-hint">Sedang bekerja: <strong>${activeWorking}</strong></div>
            </div>
            ${
              filterMode === 'DATE'
                ? `
              <div class="card">
                <div class="kpi-label">Belum Absen (${filterDate})</div>
                <div class="kpi-value" style="color:${missingEmpsOnDate.length > 0 ? 'var(--warning, #d97706)' : 'var(--success)'};">${missingEmpsOnDate.length}</div>
                <div class="kpi-hint">
                  Dari ${activeNonAdmins.length} karyawan aktif •
                  <button type="button" id="btnShowMissingEmp" class="btn btn-secondary btn-xs" style="padding:2px 7px;margin-left:4px;">Lihat Daftar</button>
                </div>
              </div>
            `
                : `
              <div class="card">
                <div class="kpi-label">Total Catatan Periode Ini</div>
                <div class="kpi-value">${filteredRows.length}</div>
                <div class="kpi-hint">Bulan ${filterMonth || 'Semua'}</div>
              </div>
            `
            }
            <div class="card">
              <div class="kpi-label">Hadir Penuh</div>
              <div class="kpi-value" style="color:var(--success);">${filteredRows.filter((a) => a.status === 'HADIR').length}</div>
              <div class="kpi-hint">Selesai absen masuk &amp; pulang</div>
            </div>
            <div class="card">
              <div class="kpi-label">Tercatat ½ Hari</div>
              <div class="kpi-value" style="color:${halfDays > 0 ? 'var(--danger)' : 'var(--success)'};">${halfDays}</div>
              <div class="kpi-hint">Otomatis disesuaikan ke Payroll</div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">📋 Monitoring &amp; Verifikasi Absensi Karyawan</div>
                <div class="card-sub">Kontrol absen per tanggal/bulanan, cek foto selfie watermark, lokasi Maps, dan koreksi hasil Live</div>
              </div>
              <div class="row" style="flex-wrap:wrap;gap:6px;">
                <select id="monFilterMode" class="form-control" style="width:auto;" aria-label="Mode Filter Absensi">
                  <option value="DATE" ${filterMode === 'DATE' ? 'selected' : ''}>📅 Cek Per Tanggal</option>
                  <option value="MONTH" ${filterMode === 'MONTH' ? 'selected' : ''}>🗓️ Rekap Per Bulan</option>
                </select>
                ${
                  filterMode === 'DATE'
                    ? `
                  <div class="row" style="gap:4px;">
                    <button type="button" id="btnPrevDate" class="btn btn-secondary btn-sm" title="Tanggal Sebelumnya">◀</button>
                    <input type="date" id="monDate" class="form-control" style="width:auto;" value="${filterDate}" />
                    <button type="button" id="btnNextDate" class="btn btn-secondary btn-sm" title="Tanggal Berikutnya">▶</button>
                    <button type="button" id="btnTodayDate" class="btn btn-secondary btn-sm" ${filterDate === today ? 'disabled' : ''}>Hari Ini</button>
                  </div>
                `
                    : `<input type="month" id="monMonth" class="form-control" style="width:auto;" value="${filterMonth}" />`
                }
                <select id="monEmp" class="form-control" style="width:auto;">
                  <option value="ALL">Semua Karyawan</option>
                  ${st.employees
                    .filter((e) => e.role !== 'ADMIN')
                    .map((e) => `<option value="${e.id}" ${filterEmp === e.id ? 'selected' : ''}>${e.name} (${e.division})</option>`)
                    .join('')}
                </select>
                ${!isReadOnly ? '<button id="btnCheckAutoCheckout" class="btn btn-secondary btn-sm">🔄 Cek Auto-Checkout</button>' : ''}
                <button id="btnExportAbsen" class="btn btn-success btn-sm">📥 Export Excel</button>
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Karyawan</th>
                    <th>Divisi / Shift</th>
                    <th>Masuk</th>
                    <th>Pulang</th>
                    <th>Bobot &amp; Status</th>
                    <th>Foto Selfie</th>
                    <th>Lokasi Maps</th>
                    <th>Omset / Ket.</th>
                    ${!isReadOnly ? '<th>Aksi</th>' : ''}
                  </tr>
                </thead>
                <tbody>
                  ${
                    filteredRows.length === 0
                      ? `<tr><td colspan="${!isReadOnly ? 10 : 9}" style="text-align:center;padding:28px;color:var(--text-muted);">
                          Belum ada data absensi karyawan pada ${filterMode === 'DATE' ? `tanggal <strong>${filterDate}</strong>` : `bulan <strong>${filterMonth}</strong>`}.
                          ${
                            filterMode === 'DATE'
                              ? `<div style="margin-top:10px;"><button type="button" id="btnSwitchToMonth" class="btn btn-secondary btn-xs">🗓️ Tampilkan Rekap 1 Bulan</button></div>`
                              : ''
                          }
                        </td></tr>`
                      : filteredRows
                          .map((a) => {
                            const e = getEmployeeById(a.employeeId);
                            const badge =
                              a.status === 'SETENGAH_HARI'
                                ? `<span class="badge badge-red">½ Hari${a.autoCheckout ? ' (Auto)' : ''}</span>`
                                : a.status === 'SEDANG_BEKERJA'
                                ? '<span class="badge badge-blue">Sedang Bekerja</span>'
                                : `<span class="badge badge-green">${Number(a.dayWeight) === 1 ? '1 Hari Penuh' : `${a.dayWeight} Hari`}</span>`;
                            const renderTrustPill = (loc) => {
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
                            };
                            const mapsLinkIn = a.checkInLoc
                              ? `<a href="${getGoogleMapsUrl(a.checkInLoc.lat, a.checkInLoc.lng)}" target="_blank" rel="noopener" style="color:var(--primary);font-weight:600;text-decoration:none;">📍 Masuk (${a.checkInLoc.distanceMeters ?? '?'}m)</a>${renderTrustPill(a.checkInLoc)}${a.checkInLoc.address ? `<div style="font-size:10.5px;color:var(--text-muted);max-width:190px;">${a.checkInLoc.address}</div>` : ''}`
                              : '-';
                            const mapsLinkOut = a.checkOutLoc
                              ? `<div style="margin-top:3px;"><a href="${getGoogleMapsUrl(a.checkOutLoc.lat, a.checkOutLoc.lng)}" target="_blank" rel="noopener" style="color:var(--success);font-weight:600;text-decoration:none;">🏁 Pulang (${a.checkOutLoc.distanceMeters ?? '?'}m)</a>${renderTrustPill(a.checkOutLoc)}</div>`
                              : '';
                            const isLiveRow = a.mode === 'LIVE' || a.division === 'LGS GRAFIS' || a.division === 'NAYLLA ID';
                            const photosHtml =
                              a.checkInPhoto || a.checkOutPhoto
                                ? `<div class="row" style="gap:5px;">
                                    ${a.checkInPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkInPhoto)}" data-preview-title="Selfie Masuk — ${e?.name || ''}">🖼️ Masuk</button>` : ''}
                                    ${a.checkOutPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkOutPhoto)}" data-preview-title="${isLiveRow ? 'Foto Dashboard Hasil Live (Kamera Belakang)' : 'Selfie Pulang'} — ${e?.name || ''}">${isLiveRow ? '📊 Dashboard' : '🖼️ Pulang'}</button>` : ''}
                                   </div>`
                                : '<span style="color:var(--text-muted);font-size:11.5px;">-</span>';
                            const omsetHtml = a.liveRevenue
                              ? `<div style="font-size:11.5px;">Shopee: <strong>${formatRupiah(a.liveRevenue.shopee)}</strong><br/>TikTok: <strong>${formatRupiah(a.liveRevenue.tiktok)}</strong>${a.note ? `<div style="color:var(--text-muted);margin-top:2px;">${escapeHtml(a.note)}</div>` : ''}</div>`
                              : `<span style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(a.note || '-')}</span>`;

                            return `
                              <tr>
                                <td>${a.date}</td>
                                <td><strong>${escapeHtml(e ? e.name : a.employeeId)}</strong></td>
                                <td>${escapeHtml(a.division)}${a.shiftId ? `<br/><span class="badge badge-purple">Shift ${a.shiftId}</span>` : ''}</td>
                                <td>${formatLocalTimeHHMM(a.checkInTime)}</td>
                                <td>${formatLocalTimeHHMM(a.checkOutTime)}</td>
                                <td>${badge}</td>
                                <td>${photosHtml}</td>
                                <td style="font-size:12px;">${mapsLinkIn}${mapsLinkOut}</td>
                                <td>${omsetHtml}</td>
                                ${
                                  !isReadOnly
                                    ? `<td>
                                         <div class="row" style="gap:5px;flex-wrap:nowrap;">
                                           <button class="btn btn-warning btn-xs btn-edit-att" data-att-id="${a.id}" title="Koreksi / Edit data absensi ini">✏️ Edit</button>
                                           <button class="btn btn-danger btn-xs btn-delete-att" data-att-id="${a.id}" title="Hapus data absensi ini">🗑️ Hapus</button>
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

      const loadMonthIfNeeded = async (monthStr) => {
        if (!monthStr) return;
        try {
          await ensureMonthLoaded(monthStr);
        } catch (err) {
          ctx.toast(err.message || 'Gagal memuat data bulan tersebut.', 'error');
        }
      };

      container.querySelector('#monFilterMode')?.addEventListener('change', async (e) => {
        filterMode = e.target.value;
        if (filterMode === 'DATE') {
          await loadMonthIfNeeded(filterDate.slice(0, 7));
        } else {
          filterMonth = filterDate ? filterDate.slice(0, 7) : filterMonth;
          await loadMonthIfNeeded(filterMonth);
        }
        drawAdminMonitoring();
      });

      container.querySelector('#monDate')?.addEventListener('change', async (e) => {
        if (!e.target.value) return;
        filterDate = e.target.value;
        filterMonth = filterDate.slice(0, 7);
        await loadMonthIfNeeded(filterMonth);
        drawAdminMonitoring();
      });

      container.querySelector('#btnPrevDate')?.addEventListener('click', async () => {
        filterDate = shiftDateISO(filterDate, -1);
        filterMonth = filterDate.slice(0, 7);
        await loadMonthIfNeeded(filterMonth);
        drawAdminMonitoring();
      });

      container.querySelector('#btnNextDate')?.addEventListener('click', async () => {
        filterDate = shiftDateISO(filterDate, 1);
        filterMonth = filterDate.slice(0, 7);
        await loadMonthIfNeeded(filterMonth);
        drawAdminMonitoring();
      });

      container.querySelector('#btnTodayDate')?.addEventListener('click', async () => {
        filterDate = today;
        filterMonth = today.slice(0, 7);
        await loadMonthIfNeeded(filterMonth);
        drawAdminMonitoring();
      });

      container.querySelector('#btnSwitchToMonth')?.addEventListener('click', async () => {
        filterMode = 'MONTH';
        filterMonth = filterDate ? filterDate.slice(0, 7) : today.slice(0, 7);
        await loadMonthIfNeeded(filterMonth);
        drawAdminMonitoring();
      });

      container.querySelector('#btnShowMissingEmp')?.addEventListener('click', () => {
        openMissingEmployeesModal(filterDate, missingEmpsOnDate, st);
      });

      container.querySelector('#monMonth')?.addEventListener('change', async (e) => {
        filterMonth = e.target.value;
        await loadMonthIfNeeded(filterMonth);
        drawAdminMonitoring();
      });
      container.querySelector('#monEmp')?.addEventListener('change', (e) => {
        filterEmp = e.target.value;
        drawAdminMonitoring();
      });

      container.querySelectorAll('.btn-edit-att').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (isReadOnly) return;
          const attId = btn.getAttribute('data-att-id');
          const rec = getState().attendance.find((item) => item.id === attId);
          if (rec) openEditAttendanceModal(rec);
        });
      });

      container.querySelectorAll('.btn-view-photo').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const rawPath = decodeURIComponent(btn.getAttribute('data-photo-path') || '');
          const title = btn.getAttribute('data-preview-title') || 'Foto Selfie Absensi';
          ctx.openModal({
            title,
            bodyHtml: `<div style="text-align:center;padding:24px;color:var(--text-muted);">⏳ Memuat foto selfie...</div>`
          });
          try {
            const url = await resolvePhotoUrl(rawPath);
            if (!url) throw new Error('Foto tidak ditemukan atau akses ditolak.');
            ctx.openModal({
              title,
              bodyHtml: `<img src="${url}" style="width:100%;border-radius:10px;" alt="Foto Selfie" />`
            });
          } catch (err) {
            ctx.openModal({
              title,
              bodyHtml: `<div class="alert alert-danger">${err.message}</div>`
            });
          }
        });
      });

      container.querySelectorAll('.btn-delete-att').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (isReadOnly) return;
          const attId = btn.getAttribute('data-att-id');
          const rec = getState().attendance.find((item) => item.id === attId);
          if (!rec) return;
          const empRec = getEmployeeById(rec.employeeId);
          const empName = empRec ? empRec.name : rec.employeeId;
          const statusLabel =
            rec.status === 'SETENGAH_HARI'
              ? '½ Hari (Auto)'
              : rec.status === 'SEDANG_BEKERJA'
              ? 'Sedang Bekerja'
              : '1 Hari Penuh';

          ctx.openModal({
            title: '🗑️ Konfirmasi Hapus Absensi',
            bodyHtml: `
              <div class="alert alert-danger" style="margin-bottom:12px;">
                <span>⚠️</span>
                <div>
                  <strong>Data absensi akan dihapus permanen!</strong><br/>
                  Penghapusan ini juga otomatis memengaruhi rekap kehadiran, omset Live (jika ada), dan perhitungan gaji pada periode terkait.
                </div>
              </div>
              <div class="cred-card">
                <div class="cred-row"><span>Karyawan</span><strong>${empName}</strong></div>
                <div class="cred-row"><span>Tanggal</span><strong>${rec.date}</strong></div>
                <div class="cred-row"><span>Divisi / Shift</span><strong>${rec.division}${rec.shiftId ? ` (Shift ${rec.shiftId})` : ''}</strong></div>
                <div class="cred-row"><span>Masuk / Pulang</span><strong>${formatLocalTimeHHMM(rec.checkInTime)} – ${formatLocalTimeHHMM(rec.checkOutTime)}</strong></div>
                <div class="cred-row"><span>Status</span><strong>${statusLabel}</strong></div>
              </div>
            `,
            footerHtml: `
              <button type="button" id="btnCancelDelAtt" class="btn btn-secondary btn-sm">Batal</button>
              <button type="button" id="btnConfirmDelAtt" class="btn btn-danger btn-sm">🗑️ Ya, Hapus Absensi</button>
            `,
            onMount: (card) => {
              card.querySelector('#btnCancelDelAtt')?.addEventListener('click', () => ctx.closeModal());
              card.querySelector('#btnConfirmDelAtt')?.addEventListener('click', async (ev) => {
                const confirmBtn = ev.currentTarget;
                confirmBtn.disabled = true;
                confirmBtn.textContent = '⏳ Menghapus...';
                try {
                  await deleteAttendanceRecord(attId);
                  ctx.closeModal();
                  ctx.toast(`Data absensi ${empName} (${rec.date}) berhasil dihapus.`, 'success');
                  drawAdminMonitoring();
                } catch (err) {
                  ctx.toast(err.message || 'Gagal menghapus data absensi.', 'error');
                  confirmBtn.disabled = false;
                  confirmBtn.textContent = '🗑️ Ya, Hapus Absensi';
                }
              });
            }
          });
        });
      });

      container.querySelector('#btnCheckAutoCheckout')?.addEventListener('click', async () => {
        try {
          const count = await runAutoCheckoutEngine();
          if (count > 0) {
            ctx.toast(`${count} absensi melewati batas pulang di-auto-checkout menjadi ½ Hari.`, 'warn');
            drawAdminMonitoring();
          } else {
            ctx.toast('Semua absensi aktif masih dalam batas waktu normal.', 'success');
          }
        } catch (err) {
          ctx.toast(err.message || 'Gagal menjalankan cek auto-checkout.', 'error');
        }
      });

      container.querySelector('#btnExportAbsen')?.addEventListener('click', () => {
        const exportLabel = filterMode === 'DATE' ? filterDate : filterMonth || today;
        exportToExcel({
          filename: `Rekap_Absensi_LGS_GRAFIS_${exportLabel}`,
          sheetName: 'Absensi',
          title: `REKAP ABSENSI KARYAWAN — LGS GRAFIS (${exportLabel})`,
          headers: ['Tanggal', 'Nama', 'Mode', 'Divisi', 'Shift', 'Jam Masuk', 'Jam Pulang', 'Bobot Hari', 'Status', 'Alamat Masuk', 'Omset Shopee', 'Omset TikTok', 'Keterangan'],
          rows: filteredRows.map((a) => {
            const e = getEmployeeById(a.employeeId);
            return [
              a.date,
              e ? e.name : a.employeeId,
              a.mode,
              a.division,
              a.shiftId ? `Shift ${a.shiftId}` : '-',
              formatLocalTimeHHMM(a.checkInTime),
              formatLocalTimeHHMM(a.checkOutTime),
              a.dayWeight,
              a.status,
              a.checkInLoc?.address || (a.checkInLoc ? `${a.checkInLoc.lat}, ${a.checkInLoc.lng}` : '-'),
              a.liveRevenue ? a.liveRevenue.shopee : 0,
              a.liveRevenue ? a.liveRevenue.tiktok : 0,
              a.note || ''
            ];
          })
        });
        ctx.toast('File Excel Rekap Absensi berhasil diunduh.', 'success');
      });
    }

    drawAdminMonitoring();
    if (!isReadOnly) {
      const hasExpired = getState().attendance.some(
        (a) => a.checkInTime && !a.checkOutTime && new Date() > getCheckoutDeadlineDate(a)
      );
      if (hasExpired) {
        runAutoCheckoutEngine()
          .then((count) => {
            if (count > 0 && document.body.contains(container)) {
              ctx.toast(`⏰ ${count} absensi melewati batas pulang otomatis tercatat ½ Hari.`, 'warn');
              drawAdminMonitoring();
            }
          })
          .catch(() => {});
      }
    }
    return;
  }

  const defaultEmpId = ctx.activeUser.employeeId || state.employees[0]?.id || '';

  let selectedEmpId = ctx.routeParams?.employeeId || defaultEmpId;
  let liveDeviceFix = null; // update real-time dari GPS perangkat
  let lockedLocation = null; // titik yang dikunci untuk absen
  let capturedPhotoDataUrl = null;

  function getSelectedEmp() {
    return getEmployeeById(selectedEmpId) || state.employees[0] || null;
  }

  function getOpenSession(empId) {
    const yesterday = todayISO(-1);
    return (
      state.attendance.find((a) => a.employeeId === empId && a.date === today && !a.checkOutTime) ||
      state.attendance.find((a) => a.employeeId === empId && a.date === yesterday && !a.checkOutTime)
    );
  }

  function getTodayFinishedSessions(empId) {
    return state.attendance.filter((a) => a.employeeId === empId && a.date === today && a.checkOutTime);
  }

  function draw() {
    cleanupAbsensi();
    liveDeviceFix = null;
    lockedLocation = null;
    capturedPhotoDataUrl = null;

    const emp = getSelectedEmp();
    const isLiveEmp = isLiveEmployee(emp);
    const openSession = emp ? getOpenSession(emp.id) : null;
    const finishedToday = emp ? getTodayFinishedSessions(emp.id) : [];
    const isCheckOutMode = Boolean(openSession);
    const requiresRearCamera = isLiveEmp && isCheckOutMode;
    const settings = state.settings;
    const activeRadiusMeters = Number(settings.geofenceRadiusMeters || 1000);
    const maxAccMeters = Number(settings.maxGpsAccuracyMeters || 250);
    const blockFakeGps = settings.blockFakeGps !== false;

    const pStart = PERCETAKAN_LOCKED_SCHEDULE.startTime;
    const pMinOut = PERCETAKAN_LOCKED_SCHEDULE.minOutTime;
    const pMaxOut = PERCETAKAN_LOCKED_SCHEDULE.maxOutTime;
    const now = new Date();

    // Kunci ketat jadwal Percetakan: Masuk >= 07:00, Pulang 15:00 - 17:00, lewat 17:00 -> Auto ½ Hari
    const checkInStatus = !isLiveEmp && !isCheckOutMode
      ? getPercetakanCheckInStatus(today, now)
      : { allowed: true, state: 'OPEN', reason: '' };
    const checkOutStatus = !isLiveEmp && isCheckOutMode
      ? getPercetakanCheckOutStatus(openSession, now)
      : { allowed: true, tooEarly: false, passedDeadline: false, state: 'OPEN', reason: '' };

    const isAlreadyFinishedPercetakanToday = !isLiveEmp && !isCheckOutMode && finishedToday.length > 0;
    const isSessionExpired = Boolean(openSession && now > getCheckoutDeadlineDate(openSession));
    const isFormLocked =
      !emp ||
      isAlreadyFinishedPercetakanToday ||
      (!isCheckOutMode && !checkInStatus.allowed) ||
      (isCheckOutMode && !checkOutStatus.allowed) ||
      isSessionExpired;

    const lockReason = !emp
      ? 'Belum ada karyawan aktif.'
      : isAlreadyFinishedPercetakanToday
      ? finishedToday[0].status === 'SETENGAH_HARI' || finishedToday[0].autoCheckout
        ? `Absensi hari ini sudah ditutup otomatis oleh sistem pada batas ${pMaxOut} dengan status ½ Hari (memotong 0,5 hari gaji).`
        : `Absensi hari ini sudah selesai (${formatLocalTimeHHMM(finishedToday[0].checkInTime)} – ${formatLocalTimeHHMM(finishedToday[0].checkOutTime)}).`
      : !isCheckOutMode && !checkInStatus.allowed
      ? checkInStatus.reason
      : isCheckOutMode && !checkOutStatus.allowed
      ? checkOutStatus.reason
      : isSessionExpired
      ? 'Batas waktu absen pulang telah lewat. Sistem sedang memproses Auto-Checkout ½ Hari...'
      : '';

    const deadlineText = openSession
      ? getCheckoutDeadlineDate(openSession).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false })
      : pMaxOut;

    const historyRows = [...state.attendance]
      .filter((a) => (ctx.activeUser.role === 'EMPLOYEE' ? a.employeeId === emp?.id : true))
      .sort((a, b) => (b.checkInTime || '').localeCompare(a.checkInTime || ''));

    container.innerHTML = `
      <div class="stack">
        <div class="alert ${!isLiveEmp ? 'alert-info' : 'alert-info'}">
          <span>${!isLiveEmp ? '🔒' : '🎥'}</span>
          <div>
            ${
              !isLiveEmp
                ? `<strong>Aturan Absen Percetakan (Dikunci Sistem):</strong>
                   Absen Masuk dibuka mulai pukul <strong>${pStart} pagi</strong> • Absen Pulang baru bisa dilakukan setelah pukul <strong>${pMinOut}</strong> sampai batas pukul <strong>${pMaxOut}</strong>.
                   Jika belum absen pulang setelah <strong>${pMaxOut}</strong>, aplikasi <strong>otomatis absen sendiri</strong> dan tercatat masuk <strong>½ Hari</strong> (otomatis memotong 0,5 hari gaji hari ini).`
                : `<strong>Aturan Absen Live Media Sosial (${emp?.division || '-'}):</strong>
                   3 Shift @ 6 jam • Toleransi pulang maksimal <strong>${settings.checkoutToleranceHours} jam</strong> setelah shift selesai (lewat batas → otomatis <strong>½ Hari</strong>). Absen pulang wajib foto Dashboard Hasil Live &amp; isi Omset.`
            }
          </div>
        </div>

        <div class="grid grid-2">
          <!-- KOLOM 1: Live Maps Lokasi Perangkat + Kunci Lokasi + Shift/Omset -->
          <div class="card stack">
            <div class="row-between">
              <div>
                <div class="card-title">${isCheckOutMode ? '🏁 Absen Pulang' : '🚀 Absen Masuk Kerja'}</div>
                <div class="card-sub">Tanggal Hari Ini: <strong>${today}</strong></div>
              </div>
              <div class="row" style="gap:6px;">
                <button id="btnOpenIzinQuick" class="btn btn-secondary btn-sm">📝 Ajukan Izin</button>
                <button id="btnOpenLemburQuick" class="btn btn-warning btn-sm">⏱ Lembur</button>
              </div>
            </div>

            ${
              state.employees.length === 0
                ? `<div class="alert alert-warn"><span>⚠️</span><div>Belum ada karyawan terdaftar. Tambahkan karyawan di menu <strong>Master Karyawan</strong> terlebih dahulu.</div></div>`
                : `
              <div class="form-group">
                <label class="form-label">Karyawan</label>
                <select id="absenEmpSelect" class="form-control" ${ctx.activeUser.role === 'EMPLOYEE' ? 'disabled' : ''}>
                  ${state.employees
                    .filter((e) => e.active !== false)
                    .map(
                      (e) =>
                        `<option value="${e.id}" ${e.id === emp?.id ? 'selected' : ''}>${e.name} — ${isLiveEmployee(e) ? `Live (${e.division})` : 'Percetakan'}</option>`
                    )
                    .join('')}
                </select>
                <div class="form-hint">
                  ${
                    !isLiveEmp
                      ? `🔒 Jadwal Percetakan Terkunci: Masuk ≥ ${pStart} • Pulang ${pMinOut} s/d maks ${pMaxOut} (Lewat ${pMaxOut} → Auto ½ Hari)`
                      : `Jadwal Live (${emp?.division || '-'}): 3 Shift @ 6 jam • Absen Pulang wajib <strong>Kamera Belakang (foto Dashboard Hasil Live)</strong> &amp; isi Omset Shopee/TikTok`
                  }
                </div>
              </div>
            `
            }

            ${
              isCheckOutMode
                ? checkOutStatus.tooEarly
                  ? `
              <div class="alert alert-warn">
                <span>🔒</span>
                <div>
                  Sudah <strong>Absen Masuk</strong> pukul <strong>${formatLocalTimeHHMM(openSession.checkInTime)}</strong>.<br/>
                  <strong>Absen Pulang masih dikunci:</strong> baru dapat dilakukan setelah pukul <strong>${pMinOut}</strong> sampai batas pukul <strong>${pMaxOut}</strong>.
                </div>
              </div>
            `
                  : isSessionExpired || checkOutStatus.passedDeadline
                  ? `
              <div class="alert alert-danger">
                <span>⏰</span>
                <div>
                  <strong>Batas Absen Pulang (${deadlineText}) Sudah Lewat!</strong><br/>
                  Aplikasi sedang mencatat <strong>Auto-Absen Pulang</strong> dengan status <strong>½ Hari</strong> (memotong 0,5 hari gaji hari ini).
                </div>
              </div>
            `
                  : `
              <div class="alert alert-success">
                <span>✅</span>
                <div>
                  Sudah <strong>Absen Masuk</strong> pada <strong>${formatLocalTimeHHMM(openSession.checkInTime)}</strong>
                  ${openSession.shiftId ? `(Shift ${openSession.shiftId})` : ''}.
                  Jendela <strong>Absen Pulang</strong> terbuka sampai batas maksimal pukul <strong>${deadlineText}</strong> (lewat ${deadlineText} otomatis tercatat ½ Hari).
                </div>
              </div>
            `
                : isAlreadyFinishedPercetakanToday
                ? `
              <div class="alert ${finishedToday[0].status === 'SETENGAH_HARI' || finishedToday[0].autoCheckout ? 'alert-danger' : 'alert-success'}">
                <span>${finishedToday[0].status === 'SETENGAH_HARI' || finishedToday[0].autoCheckout ? '⚠️' : '✅'}</span>
                <div>
                  ${
                    finishedToday[0].status === 'SETENGAH_HARI' || finishedToday[0].autoCheckout
                      ? `<strong>Tercatat ½ Hari (Auto-Absen ${pMaxOut}):</strong> Masuk <strong>${formatLocalTimeHHMM(finishedToday[0].checkInTime)}</strong>, tidak absen pulang sampai batas <strong>${pMaxOut}</strong> sehingga sistem otomatis mencatat pulang <strong>½ Hari</strong> dan otomatis memotong perhitungan gaji hari ini.`
                      : `<strong>Absensi Hari Ini Selesai:</strong> Masuk <strong>${formatLocalTimeHHMM(finishedToday[0].checkInTime)}</strong> – Pulang <strong>${formatLocalTimeHHMM(finishedToday[0].checkOutTime)}</strong> (1 Hari Penuh).`
                  }
                </div>
              </div>
            `
                : !checkInStatus.allowed
                ? `
              <div class="alert alert-danger">
                <span>🔒</span>
                <div>
                  <strong>Absen Masuk Dikunci:</strong> ${checkInStatus.reason}
                </div>
              </div>
            `
                : ''
            }

            ${
              !isCheckOutMode && isLiveEmp
                ? `
              <div class="form-group">
                <label class="form-label">Pilih Sesi Shift Live (6 Jam/Sesi)</label>
                <select id="absenShiftSelect" class="form-control">
                  ${settings.live.shifts
                    .map((s) => `<option value="${s.id}">${s.name} (${s.start} – ${s.end} • ${s.hours} jam)</option>`)
                    .join('')}
                </select>
              </div>
            `
                : ''
            }

            <!-- STEP 1: Live Interactive Map & Kunci Lokasi -->
            <div id="gpsPanel" class="gps-panel">
              <div class="row-between" style="margin-bottom:8px;">
                <strong style="font-size:13.5px;">Langkah 1: Peta Lokasi Perangkat Real-Time</strong>
                <span id="gpsStatusBadge" class="badge badge-amber">📡 Mencari GPS...</span>
              </div>

              <!-- Peta Interaktif Leaflet -->
              <div id="absenLiveMap" class="live-map-box" style="margin-bottom:10px;"></div>

              <div id="gpsAddressLine" style="font-size:12.5px;font-weight:600;color:var(--text);margin-bottom:4px;">
                📍 Mendeteksi lokasi sebenarnya perangkat Anda...
              </div>
              <div id="gpsDetailText" style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">
                Pin biru = posisi perangkat Anda • Pin hijau = ${settings.officeLabel || 'Pusat Kantor LGS GRAFIS'} (maks. <strong>${activeRadiusMeters.toLocaleString('id-ID')} meter</strong> • 🛡️ Anti-Fake GPS aktif).
              </div>
              <div id="gpsLowAccWarn" class="alert alert-warn hidden" style="margin-bottom:10px;font-size:11.5px;padding:8px 10px;">
                <span>⚠️</span>
                <div>Akurasi perangkat melebihi batas (±${maxAccMeters}m). Pastikan GPS HP menyala (Mode Presisi Tinggi), matikan VPN / aplikasi Fake GPS, lalu klik <strong>Kalibrasi Ulang</strong>.</div>
              </div>

              <div class="row">
                <button id="btnGetLocation" class="btn btn-primary btn-sm" ${isFormLocked ? 'disabled' : ''}>${isFormLocked ? '🔒 Absen Terkunci' : '🔒 Kunci Lokasi Perangkat'}</button>
                <button id="btnRecalibrateGps" class="btn btn-secondary btn-sm" ${isFormLocked ? 'disabled' : ''}>🔄 Kalibrasi Ulang</button>
                <a id="btnOpenMaps" href="#" target="_blank" rel="noopener" class="btn btn-secondary btn-sm hidden">🗺️ Google Maps</a>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Catatan Tambahan (Opsional)</label>
              <input type="text" id="absenNote" class="form-control" placeholder="Misal: Kondisi mesin cetak / catatan sesi live..." />
            </div>
          </div>

          <!-- KOLOM 2: Langkah 2 — Kamera Langsung Anti-Upload -->
          <div class="card stack">
            <div class="row-between">
              <div>
                <div class="card-title">
                  ${requiresRearCamera ? 'Langkah 2: Foto Dashboard Hasil Live (Kamera Belakang)' : 'Langkah 2: Foto Selfie Kamera Langsung'}
                </div>
                <div class="card-sub">
                  ${
                    requiresRearCamera
                      ? 'Terkunci otomatis ke Kamera Belakang (tanpa opsi ganti kamera &amp; tanpa upload) untuk memotret Dashboard Hasil Live'
                      : 'Hanya kamera langsung • Tidak ada tombol upload file'
                  }
                </div>
              </div>
              <span id="camStatusBadge" class="badge ${requiresRearCamera ? 'badge-amber' : 'badge-slate'}">
                ${requiresRearCamera ? '📷 Kamera Belakang' : 'Kamera Mati'}
              </span>
            </div>

            ${
              requiresRearCamera
                ? `
              <div class="alert alert-info" style="font-size:12px;padding:9px 12px;">
                <span>📊</span>
                <div>
                  <strong>Wajib Foto Dashboard Hasil Live:</strong> Kamera yang terbuka otomatis adalah <strong>Kamera Belakang</strong> (tanpa mirror &amp; tanpa opsi ganti kamera). Arahkan dengan jelas ke layar hasil omset Live Shopee/TikTok.
                </div>
              </div>
            `
                : ''
            }

            <div class="camera-stage" id="cameraStage">
              <video id="liveVideo" class="${requiresRearCamera ? '' : 'mirrored'} hidden" autoplay playsinline muted></video>
              <img id="capturedPreview" class="hidden" alt="${requiresRearCamera ? 'Foto Dashboard Hasil Live' : 'Hasil Selfie Absensi'}" />
              <div id="cameraPlaceholder" class="camera-placeholder">
                <div style="font-size:38px;margin-bottom:8px;">${requiresRearCamera ? '📊' : '📷'}</div>
                <div style="font-weight:600;color:#e0f2fe;">
                  ${requiresRearCamera ? 'Kamera Belakang Belum Aktif' : 'Kamera Belum Aktif'}
                </div>
                <div style="font-size:12px;margin-top:4px;">
                  Klik <strong>Kunci Lokasi Perangkat</strong> di sebelah kiri, lalu klik <strong>${requiresRearCamera ? 'Buka Kamera Belakang' : 'Buka Kamera'}</strong>.
                </div>
              </div>
              <div id="camLiveOverlay" class="camera-overlay-info hidden">
                <span id="overlayTime">--:--:--</span>
                <span id="overlayCoords">GPS belum terkunci</span>
              </div>
            </div>

            <div class="row" style="justify-content:center;">
              <button id="btnStartCam" class="btn btn-secondary" disabled>
                ${requiresRearCamera ? '📷 Buka Kamera Belakang' : '📷 Buka Kamera'}
              </button>
              <button id="btnCapturePhoto" class="btn btn-primary hidden">
                ${requiresRearCamera ? '📸 Potret Dashboard Live' : '📸 Ambil Foto Selfie'}
              </button>
              <button id="btnRetakePhoto" class="btn btn-secondary hidden">
                ${requiresRearCamera ? '🔄 Ulangi Foto Dashboard' : '🔄 Ulangi Foto'}
              </button>
            </div>

            ${
              isLiveEmp
                ? `
              <!-- STEP 3 (KHUSUS KARYAWAN LIVE): Input Omset Akhir Live Shopee & TikTok (Aktif setelah Foto Dashboard) -->
              <div id="liveOmsetPanel" class="omset-panel ${isCheckOutMode ? 'locked' : 'info-mode'}">
                <div class="row-between" style="margin-bottom:8px;gap:8px;">
                  <div>
                    <div style="font-weight:800;font-size:13.5px;color:var(--text);">
                      🎥 Langkah 3: Omset Akhir Live (Shopee &amp; TikTok)
                    </div>
                    <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                      Studio <strong>${emp.division}</strong>${openSession?.shiftId ? ` • Shift ${openSession.shiftId}` : ''}
                    </div>
                  </div>
                  <span id="omsetStatusBadge" class="badge ${isCheckOutMode ? 'badge-amber' : 'badge-slate'}">
                    ${isCheckOutMode ? '🔒 Foto Dashboard Dulu' : '🔒 Aktif Saat Absen Pulang'}
                  </span>
                </div>

                <div id="omsetLockHint" class="omset-hint">
                  ${
                    isCheckOutMode
                      ? 'Potret layar <strong>Dashboard Hasil Live</strong> dengan Kamera Belakang terlebih dahulu di Langkah 2. Kolom input Omset Shopee &amp; TikTok akan otomatis aktif setelah foto berhasil diambil.'
                      : 'Form input Omset Shopee &amp; TikTok ini khusus untuk laporan akhir live — otomatis aktif saat Anda melakukan <strong>Absen Pulang</strong> setelah memotret Dashboard Hasil Live.'
                  }
                </div>

                <div class="form-grid" style="margin-top:10px;">
                  <div class="form-group">
                    <label class="form-label" for="inputOmsetShopee">🟠 Omset Shopee (Rp) ${isCheckOutMode ? '*' : ''}</label>
                    <input
                      type="number"
                      inputmode="numeric"
                      id="inputOmsetShopee"
                      class="form-control"
                      min="0"
                      step="1000"
                      placeholder="${isCheckOutMode ? 'Contoh: 2500000 (isi 0 jika kosong)' : 'Aktif saat Absen Pulang'}"
                      disabled
                      ${isCheckOutMode ? 'required' : ''}
                    />
                    <div id="previewShopeeRp" class="form-hint">${isCheckOutMode ? 'Rp 0' : 'Terkunci saat Absen Masuk'}</div>
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="inputOmsetTiktok">⚫ Omset TikTok (Rp) ${isCheckOutMode ? '*' : ''}</label>
                    <input
                      type="number"
                      inputmode="numeric"
                      id="inputOmsetTiktok"
                      class="form-control"
                      min="0"
                      step="1000"
                      placeholder="${isCheckOutMode ? 'Contoh: 3100000 (isi 0 jika kosong)' : 'Aktif saat Absen Pulang'}"
                      disabled
                      ${isCheckOutMode ? 'required' : ''}
                    />
                    <div id="previewTiktokRp" class="form-hint">${isCheckOutMode ? 'Rp 0' : 'Terkunci saat Absen Masuk'}</div>
                  </div>
                </div>

                ${
                  isCheckOutMode
                    ? `
                  <div id="omsetTotalBar" class="omset-total-bar">
                    <span>Total Omset Sesi Live</span>
                    <strong id="omsetTotalPreview">Rp 0</strong>
                  </div>
                `
                    : ''
                }
              </div>
            `
                : ''
            }

            <button id="btnSubmitAbsen" class="btn ${isCheckOutMode ? 'btn-danger' : 'btn-success'} btn-lg btn-block" disabled>
              ${isCheckOutMode ? '🏁 SIMPAN ABSEN PULANG SEKARANG' : '✅ SIMPAN ABSEN MASUK SEKARANG'}
            </button>
          </div>
        </div>

        <!-- Riwayat Absensi -->
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">📋 Riwayat Absensi &amp; Verifikasi Foto/Lokasi</div>
              <div class="card-sub">Klik tombol foto untuk melihat watermark waktu, koordinat &amp; alamat asli</div>
            </div>
            <div class="row">
              <button id="btnCheckAutoCheckout" class="btn btn-secondary btn-sm">🔄 Cek Auto-Checkout Sekarang</button>
              <button id="btnExportAbsen" class="btn btn-success btn-sm">📥 Export Excel</button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Karyawan</th>
                  <th>Divisi / Shift</th>
                  <th>Masuk</th>
                  <th>Pulang</th>
                  <th>Bobot &amp; Status</th>
                  <th>Foto Selfie</th>
                  <th>Lokasi Maps</th>
                  <th>Omset / Ket.</th>
                </tr>
              </thead>
              <tbody>
                ${
                  historyRows.length === 0
                    ? `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted);">Belum ada riwayat absensi.</td></tr>`
                    : historyRows
                        .map((a) => {
                          const e = getEmployeeById(a.employeeId);
                          const badge =
                            a.status === 'SETENGAH_HARI'
                              ? '<span class="badge badge-red">½ Hari (Auto)</span>'
                              : a.status === 'SEDANG_BEKERJA'
                              ? '<span class="badge badge-blue">Sedang Bekerja</span>'
                              : '<span class="badge badge-green">1 Hari Penuh</span>';
                          const mapsLinkIn = a.checkInLoc
                            ? `<a href="${getGoogleMapsUrl(a.checkInLoc.lat, a.checkInLoc.lng)}" target="_blank" rel="noopener" style="color:var(--primary);font-weight:600;text-decoration:none;">📍 Masuk (${a.checkInLoc.distanceMeters ?? '?'}m)</a>${a.checkInLoc.address ? `<div style="font-size:10.5px;color:var(--text-muted);max-width:170px;">${a.checkInLoc.address}</div>` : ''}`
                            : '-';
                          const mapsLinkOut = a.checkOutLoc
                            ? `<div style="margin-top:3px;"><a href="${getGoogleMapsUrl(a.checkOutLoc.lat, a.checkOutLoc.lng)}" target="_blank" rel="noopener" style="color:var(--success);font-weight:600;text-decoration:none;">🏁 Pulang (${a.checkOutLoc.distanceMeters ?? '?'}m)</a></div>`
                            : '';
                          const isLiveRow = a.mode === 'LIVE' || a.division === 'LGS GRAFIS' || a.division === 'NAYLLA ID';
                          const photosHtml =
                            a.checkInPhoto || a.checkOutPhoto
                              ? `<div class="row" style="gap:5px;">
                                  ${a.checkInPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkInPhoto)}" data-preview-title="Selfie Masuk — ${e?.name || ''}">🖼️ Masuk</button>` : ''}
                                  ${a.checkOutPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkOutPhoto)}" data-preview-title="${isLiveRow ? 'Foto Dashboard Hasil Live (Kamera Belakang)' : 'Selfie Pulang'} — ${e?.name || ''}">${isLiveRow ? '📊 Dashboard' : '🖼️ Pulang'}</button>` : ''}
                                 </div>`
                              : '<span style="color:var(--text-muted);font-size:11.5px;">-</span>';
                          const omsetHtml = a.liveRevenue
                            ? `<div style="font-size:11.5px;">Shopee: <strong>${formatRupiah(a.liveRevenue.shopee)}</strong><br/>TikTok: <strong>${formatRupiah(a.liveRevenue.tiktok)}</strong></div>`
                            : `<span style="font-size:11.5px;color:var(--text-muted);">${a.note || '-'}</span>`;

                          return `
                      <tr>
                        <td>${a.date}</td>
                        <td><strong>${e ? e.name : a.employeeId}</strong></td>
                        <td>${a.division}${a.shiftId ? `<br/><span class="badge badge-purple">Shift ${a.shiftId}</span>` : ''}</td>
                        <td>${formatLocalTimeHHMM(a.checkInTime)}</td>
                        <td>${formatLocalTimeHHMM(a.checkOutTime)}</td>
                        <td>${badge}</td>
                        <td>${photosHtml}</td>
                        <td style="font-size:12px;">${mapsLinkIn}${mapsLinkOut}</td>
                        <td>${omsetHtml}</td>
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

    const empSel = container.querySelector('#absenEmpSelect');
    empSel?.addEventListener('change', () => {
      selectedEmpId = empSel.value;
      draw();
    });

    container.querySelector('#btnOpenIzinQuick')?.addEventListener('click', () => {
      ctx.navigate('izin', { openModal: true, employeeId: selectedEmpId });
    });

    container.querySelector('#btnOpenLemburQuick')?.addEventListener('click', () => {
      ctx.navigate('lembur', { openModal: true, employeeId: selectedEmpId });
    });

    const mapEl = container.querySelector('#absenLiveMap');
    const gpsPanel = container.querySelector('#gpsPanel');
    const gpsBadge = container.querySelector('#gpsStatusBadge');
    const gpsAddrLine = container.querySelector('#gpsAddressLine');
    const gpsDetail = container.querySelector('#gpsDetailText');
    const gpsLowAccWarn = container.querySelector('#gpsLowAccWarn');
    const btnGetLoc = container.querySelector('#btnGetLocation');
    const btnRecalibrate = container.querySelector('#btnRecalibrateGps');
    const btnOpenMaps = container.querySelector('#btnOpenMaps');
    const btnStartCam = container.querySelector('#btnStartCam');
    const btnCapture = container.querySelector('#btnCapturePhoto');
    const btnRetake = container.querySelector('#btnRetakePhoto');
    const btnSubmit = container.querySelector('#btnSubmitAbsen');
    const videoEl = container.querySelector('#liveVideo');
    const previewEl = container.querySelector('#capturedPreview');
    const placeholderEl = container.querySelector('#cameraPlaceholder');
    const overlayEl = container.querySelector('#camLiveOverlay');
    const overlayCoords = container.querySelector('#overlayCoords');
    const overlayTime = container.querySelector('#overlayTime');
    const camBadge = container.querySelector('#camStatusBadge');
    const omsetPanel = container.querySelector('#liveOmsetPanel');
    const omsetBadge = container.querySelector('#omsetStatusBadge');
    const omsetHint = container.querySelector('#omsetLockHint');
    const inputOmsetShopee = container.querySelector('#inputOmsetShopee');
    const inputOmsetTiktok = container.querySelector('#inputOmsetTiktok');
    const previewShopeeRp = container.querySelector('#previewShopeeRp');
    const previewTiktokRp = container.querySelector('#previewTiktokRp');
    const omsetTotalPreview = container.querySelector('#omsetTotalPreview');

    function updateOmsetPreview() {
      if (!isCheckOutMode || !isLiveEmp) return;
      const sh = Math.max(0, Number(inputOmsetShopee?.value) || 0);
      const tt = Math.max(0, Number(inputOmsetTiktok?.value) || 0);
      if (previewShopeeRp) previewShopeeRp.textContent = formatRupiah(sh);
      if (previewTiktokRp) previewTiktokRp.textContent = formatRupiah(tt);
      if (omsetTotalPreview) omsetTotalPreview.textContent = formatRupiah(sh + tt);
    }

    function setOmsetInputsActive(active) {
      if (!isCheckOutMode || !isLiveEmp || !omsetPanel) return;
      if (inputOmsetShopee) inputOmsetShopee.disabled = !active;
      if (inputOmsetTiktok) inputOmsetTiktok.disabled = !active;
      omsetPanel.classList.toggle('unlocked', active);
      omsetPanel.classList.toggle('locked', !active);
      if (omsetBadge) {
        omsetBadge.className = active ? 'badge badge-green' : 'badge badge-amber';
        omsetBadge.textContent = active ? '✅ Aktif — Wajib Diisi' : '🔒 Foto Dashboard Dulu';
      }
      if (omsetHint) {
        omsetHint.innerHTML = active
          ? 'Foto Dashboard Hasil Live berhasil diambil! Silakan isi <strong>Omset Shopee &amp; TikTok</strong> sesuai layar Dashboard (isi <strong>0</strong> jika belum ada omset), lalu klik Simpan Absen Pulang.'
          : 'Potret layar <strong>Dashboard Hasil Live</strong> dengan Kamera Belakang terlebih dahulu di Langkah 2. Kolom input Omset Shopee &amp; TikTok akan otomatis aktif setelah foto berhasil diambil.';
      }
      updateOmsetPreview();
    }

    inputOmsetShopee?.addEventListener('input', updateOmsetPreview);
    inputOmsetTiktok?.addEventListener('input', updateOmsetPreview);

    // Inisialisasi Peta Interaktif Leaflet
    activeMapCtrl = createInteractiveMap(mapEl, {
      officeLat: Number(settings.officeLat),
      officeLng: Number(settings.officeLng),
      geofenceRadius: activeRadiusMeters,
      draggableOffice: false
    });

    async function applyLiveFixToUI(fix, { isLocked = false, forceCenter = false } = {}) {
      const dist = calculateDistanceMeters(
        fix.lat,
        fix.lng,
        Number(settings.officeLat),
        Number(settings.officeLng)
      );
      const radius = activeRadiusMeters;
      const insideFence = dist <= radius;

      if (activeMapCtrl) {
        activeMapCtrl.setUserLocation(fix.lat, fix.lng, fix.accuracy, forceCenter);
      }

      btnOpenMaps.href = getGoogleMapsUrl(fix.lat, fix.lng);
      btnOpenMaps.classList.remove('hidden');

      if (fix.accuracy > maxAccMeters) {
        gpsLowAccWarn.classList.remove('hidden');
      } else {
        gpsLowAccWarn.classList.add('hidden');
      }

      // Ambil alamat asli perangkat (reverse geocoding)
      const addr = await reverseGeocodeAddress(fix.lat, fix.lng);
      const enriched = {
        ...fix,
        distanceMeters: dist,
        insideFence,
        address: addr || '',
        trustScore: typeof fix.trustScore === 'number' ? fix.trustScore : 100,
        trustLevel: fix.trustLevel || 'VERIFIED',
        mockSuspected: Boolean(fix.mockSuspected),
        mockReason: fix.mockReason || '',
        securityFlags: Array.isArray(fix.securityFlags) ? fix.securityFlags : []
      };
      liveDeviceFix = enriched;

      if (!document.body.contains(gpsAddrLine)) return enriched;

      gpsAddrLine.textContent = addr
        ? `📍 ${addr}`
        : `📍 Koordinat Perangkat: ${fix.lat}, ${fix.lng}`;

      if (!isLocked) {
        gpsBadge.className = 'badge badge-blue';
        gpsBadge.textContent = `● Live (±${fix.accuracy}m)`;
        gpsDetail.innerHTML = `
          Koordinat Real-Time: <strong>${fix.lat}, ${fix.lng}</strong> (${fix.source})<br/>
          Jarak ke ${settings.officeLabel || 'Pusat Kantor'}: <strong>${dist.toLocaleString('id-ID')} meter</strong> (maks. ${radius.toLocaleString('id-ID')}m) — klik <strong>Kunci Lokasi Perangkat</strong> untuk verifikasi GPS &amp; lanjut foto.
        `;
      } else {
        // Lapis 1: Cek indikasi Fake GPS / lokasi palsu
        if (blockFakeGps && enriched.mockSuspected) {
          lockedLocation = null;
          gpsPanel.className = 'gps-panel err';
          gpsBadge.className = 'badge badge-red';
          gpsBadge.textContent = '🚫 Indikasi Fake GPS';
          gpsDetail.innerHTML = `
            <strong>Absensi diblokir oleh Proteksi Anti-Fake GPS:</strong><br/>
            ${enriched.mockReason || 'Terdeteksi anomali sinyal lokasi palsu.'}<br/>
            <span style="font-size:11px;">Matikan aplikasi Fake GPS / Mock Location / ekstensi spoofer, nyalakan GPS asli HP, lalu klik <strong>Kalibrasi Ulang</strong>.</span>
          `;
          btnStartCam.disabled = true;
          ctx.toast(`Ditolak Anti-Fake GPS: ${enriched.mockReason || 'lokasi palsu terdeteksi'}.`, 'error');
          return enriched;
        }

        // Lapis 2: Cek batas akurasi maksimal (tolak estimasi IP / VPN kasar saat geofence aktif)
        if (settings.enforceGeofence && blockFakeGps && enriched.accuracy > maxAccMeters) {
          lockedLocation = null;
          gpsPanel.className = 'gps-panel err';
          gpsBadge.className = 'badge badge-red';
          gpsBadge.textContent = `Akurasi Terlalu Lebar (±${enriched.accuracy}m)`;
          gpsDetail.innerHTML = `
            Akurasi sinyal saat ini <strong>±${enriched.accuracy} meter</strong> (batas maksimal ±${maxAccMeters} meter).<br/>
            <span style="font-size:11px;">Sinyal jaringan/VPN terlalu kasar untuk memverifikasi lokasi. Gunakan HP dengan GPS Presisi Tinggi aktif lalu klik <strong>Kalibrasi Ulang</strong>.</span>
          `;
          btnStartCam.disabled = true;
          ctx.toast(`Akurasi GPS terlalu lebar (±${enriched.accuracy}m, maks ±${maxAccMeters}m).`, 'error');
          return enriched;
        }

        // Lapis 3: Cek jarak maksimal 1 km dari pusat kantor
        if (settings.enforceGeofence && !insideFence) {
          lockedLocation = null;
          gpsPanel.className = 'gps-panel err';
          gpsBadge.className = 'badge badge-red';
          gpsBadge.textContent = `Di Luar Radius (${dist.toLocaleString('id-ID')}m)`;
          gpsDetail.innerHTML = `
            Koordinat: <strong>${fix.lat}, ${fix.lng}</strong> (±${fix.accuracy}m • ${fix.source})<br/>
            Jarak ke ${settings.officeLabel || 'Pusat Kantor'}: <strong>${dist.toLocaleString('id-ID')} meter</strong> (batas maksimal: <strong>${radius.toLocaleString('id-ID')} meter</strong>).
          `;
          btnStartCam.disabled = true;
          ctx.toast(`Lokasi Anda ${dist.toLocaleString('id-ID')}m dari pusat kantor (maks ${radius.toLocaleString('id-ID')}m).`, 'error');
          return enriched;
        }

        // Lolos seluruh verifikasi GPS!
        lockedLocation = enriched;
        saveVerifiedLocationFix(enriched);
        gpsPanel.className = 'gps-panel ok';
        gpsBadge.className = 'badge badge-green';
        gpsBadge.textContent = `🔒 Terkunci (±${fix.accuracy}m)`;
        const trustBadge =
          enriched.trustScore >= 75
            ? `<span class="badge badge-green" style="margin-left:6px;">🛡️ GPS Asli (${enriched.trustScore}%)</span>`
            : `<span class="badge badge-amber" style="margin-left:6px;">⚠️ Skor GPS ${enriched.trustScore}%</span>`;
        gpsDetail.innerHTML = `
          Koordinat Terkunci: <strong>${fix.lat}, ${fix.lng}</strong> (${fix.source})<br/>
          Jarak ke ${settings.officeLabel || 'Pusat Kantor'}: <strong>${dist.toLocaleString('id-ID')} meter</strong>
          ${insideFence ? '<span class="badge badge-green" style="margin-left:6px;">Dalam Radius</span>' : '<span class="badge badge-amber" style="margin-left:6px;">Geofence Fleksibel</span>'}
          ${trustBadge}
        `;
        overlayCoords.textContent = `${fix.lat}, ${fix.lng} (±${fix.accuracy}m • ${dist}m)`;
        btnStartCam.disabled = false;
        ctx.toast(
          requiresRearCamera
            ? 'Lokasi GPS terverifikasi! Lanjut buka Kamera Belakang untuk memotret Dashboard Hasil Live.'
            : 'Lokasi nyata perangkat terverifikasi! Lanjut buka kamera selfie.',
          'success'
        );
      }
      return enriched;
    }

    // Mulai pelacakan GPS nyata otomatis begitu halaman Absensi terbuka!
    function startLiveTracking() {
      liveWatcher.start({
        onUpdate: (fix) => {
          if (!lockedLocation) {
            applyLiveFixToUI(fix, { isLocked: false, forceCenter: false });
          } else if (activeMapCtrl) {
            activeMapCtrl.setUserLocation(fix.lat, fix.lng, fix.accuracy, false);
          }
        },
        onError: (err) => {
          if (!lockedLocation && document.body.contains(gpsBadge)) {
            gpsPanel.className = 'gps-panel err';
            gpsBadge.className = 'badge badge-red';
            gpsBadge.textContent = 'Gagal GPS';
            gpsAddrLine.textContent = '⚠️ Tidak dapat membaca lokasi perangkat';
            gpsDetail.textContent = err.message;
          }
        }
      });
    }
    startLiveTracking();

    const overlayTimer = setInterval(() => {
      if (!document.body.contains(overlayTime)) {
        clearInterval(overlayTimer);
        return;
      }
      overlayTime.textContent = new Date().toLocaleTimeString('id-ID');
    }, 1000);

    // Kalibrasi Ulang GPS (paksa restart watchPosition tanpa cache)
    btnRecalibrate?.addEventListener('click', async () => {
      lockedLocation = null;
      btnStartCam.disabled = true;
      btnRecalibrate.disabled = true;
      btnRecalibrate.textContent = '⏳ Mengkalibrasi...';
      gpsPanel.className = 'gps-panel warn';
      gpsBadge.className = 'badge badge-amber';
      gpsBadge.textContent = 'Kalibrasi GPS...';
      try {
        const freshFix = await getReliableLocation({
          onProgress: (msg) => {
            gpsDetail.textContent = msg;
          },
          onSample: (s) => {
            if (activeMapCtrl) activeMapCtrl.setUserLocation(s.lat, s.lng, s.accuracy, true);
          }
        });
        await applyLiveFixToUI(freshFix, { isLocked: false, forceCenter: true });
        ctx.toast(`Lokasi perangkat diperbarui (±${freshFix.accuracy}m).`, 'success');
      } catch (err) {
        gpsPanel.className = 'gps-panel err';
        gpsBadge.className = 'badge badge-red';
        gpsBadge.textContent = 'Gagal GPS';
        gpsDetail.textContent = err.message;
        ctx.toast(err.message, 'error');
      } finally {
        btnRecalibrate.disabled = false;
        btnRecalibrate.textContent = '🔄 Kalibrasi Ulang';
      }
    });

    // Jika ada sesi terbuka yang sudah melewati batas pulang (17:00 Percetakan / +2 jam Live), langsung auto-checkout!
    if (isSessionExpired && !isReadOnly) {
      runAutoCheckoutEngine()
        .then((count) => {
          if (count > 0 && document.body.contains(container)) {
            ctx.toast(`⏰ Batas pulang telah lewat! ${count} absensi otomatis ditutup & tercatat ½ Hari.`, 'warn');
            draw();
          }
        })
        .catch(() => {});
    }

    // Pemantau jadwal otomatis setiap 15 detik: buka kunci di 07:00/15:00 & auto-checkout otomatis lewat 17:00
    const initialLockStateKey = `${isCheckOutMode}_${checkInStatus.state}_${checkOutStatus.state}_${isSessionExpired}`;
    scheduleWatchTimer = setInterval(async () => {
      if (!document.body.contains(container)) {
        clearInterval(scheduleWatchTimer);
        scheduleWatchTimer = null;
        return;
      }
      const tickNow = new Date();
      if (openSession && tickNow > getCheckoutDeadlineDate(openSession) && !isReadOnly) {
        try {
          const count = await runAutoCheckoutEngine();
          if (count > 0) {
            ctx.toast(`⏰ Lewat batas pulang (${deadlineText})! Aplikasi otomatis absen pulang & mencatat ½ Hari.`, 'warn');
            draw();
            return;
          }
        } catch {
          // ignore transient network issue
        }
      }
      if (!isLiveEmp) {
        const nextIn = !isCheckOutMode ? getPercetakanCheckInStatus(today, tickNow).state : 'OPEN';
        const nextOut = isCheckOutMode ? getPercetakanCheckOutStatus(openSession, tickNow).state : 'OPEN';
        const nextExpired = Boolean(openSession && tickNow > getCheckoutDeadlineDate(openSession));
        const nextKey = `${isCheckOutMode}_${nextIn}_${nextOut}_${nextExpired}`;
        if (nextKey !== initialLockStateKey) {
          if (nextIn === 'OPEN' && checkInStatus.state === 'TOO_EARLY') {
            ctx.toast('✅ Sudah pukul 07:00 — Absen Masuk Percetakan kini dibuka!', 'success');
          } else if (nextOut === 'OPEN' && checkOutStatus.state === 'TOO_EARLY') {
            ctx.toast('✅ Sudah pukul 15:00 — Absen Pulang Percetakan kini dibuka sampai 17:00!', 'success');
          }
          draw();
        }
      }
    }, 15000);

    // STEP 1: Kunci Lokasi Perangkat Real-Time (Wajib verifikasi multi-sampel Anti-Fake GPS)
    btnGetLoc?.addEventListener('click', async () => {
      if (isFormLocked) {
        ctx.toast(lockReason || 'Absen sedang dikunci sesuai jadwal.', 'error');
        return;
      }
      btnGetLoc.disabled = true;
      btnGetLoc.textContent = '⏳ Memverifikasi GPS...';
      gpsPanel.className = 'gps-panel warn';
      gpsBadge.className = 'badge badge-amber';
      gpsBadge.textContent = '🛡️ Cek Keaslian GPS...';

      try {
        // Selalu ambil multi-sampel segar anti-cache untuk verifikasi Anti-Fake GPS & jarak 1 km
        const fixToLock = await getReliableLocation({
          verifyAntiFake: true,
          maxAccuracyMeters: maxAccMeters,
          onProgress: (msg) => {
            gpsDetail.textContent = msg;
          },
          onSample: (s) => {
            if (activeMapCtrl) activeMapCtrl.setUserLocation(s.lat, s.lng, s.accuracy, true);
          }
        });

        await applyLiveFixToUI(fixToLock, { isLocked: true, forceCenter: true });
      } catch (err) {
        gpsPanel.className = 'gps-panel err';
        gpsBadge.className = 'badge badge-red';
        gpsBadge.textContent = 'Gagal Akses Lokasi';
        gpsDetail.innerHTML = `<strong>Kendala:</strong> ${err.message}`;
        ctx.toast(err.message, 'error');
      } finally {
        btnGetLoc.disabled = false;
        btnGetLoc.textContent = '🔒 Kunci Ulang Lokasi';
      }
    });

    // STEP 2: Buka Kamera Langsung (Absen Pulang Live = WAJIB Kamera Belakang tanpa opsi switch!)
    const targetFacingMode = requiresRearCamera ? 'environment' : 'user';

    btnStartCam?.addEventListener('click', async () => {
      try {
        btnStartCam.disabled = true;
        btnStartCam.textContent = requiresRearCamera ? '⏳ Membuka Kamera Belakang...' : '⏳ Membuka Kamera...';
        await cameraCtrl.start(videoEl, targetFacingMode, { strictRearOnMobile: requiresRearCamera });
        placeholderEl.classList.add('hidden');
        previewEl.classList.add('hidden');
        videoEl.classList.remove('hidden');
        overlayEl.classList.remove('hidden');
        btnStartCam.classList.add('hidden');
        btnCapture.classList.remove('hidden');
        btnRetake.classList.add('hidden');
        camBadge.className = 'badge badge-blue';
        camBadge.textContent = requiresRearCamera ? '● Kamera Belakang Aktif' : '● Live Camera Aktif';
      } catch (err) {
        btnStartCam.disabled = false;
        btnStartCam.textContent = requiresRearCamera ? '📷 Buka Kamera Belakang' : '📷 Buka Kamera';
        ctx.toast(err.message, 'error');
      }
    });

    btnCapture?.addEventListener('click', () => {
      try {
        const empNow = getSelectedEmp();
        capturedPhotoDataUrl = cameraCtrl.captureWithWatermark({
          employeeName: empNow.name,
          division: empNow.division,
          typeLabel: requiresRearCamera
            ? 'ABSEN PULANG • DASHBOARD LIVE'
            : isCheckOutMode
            ? 'ABSEN PULANG'
            : 'ABSEN MASUK',
          location: lockedLocation,
          distanceText: `${lockedLocation?.distanceMeters ?? 0}m`,
          highRes: requiresRearCamera
        });
        cameraCtrl.stop();
        videoEl.classList.add('hidden');
        overlayEl.classList.add('hidden');
        previewEl.src = capturedPhotoDataUrl;
        previewEl.classList.remove('hidden');
        btnCapture.classList.add('hidden');
        btnRetake.classList.remove('hidden');
        camBadge.className = 'badge badge-green';
        camBadge.textContent = requiresRearCamera ? '✅ Foto Dashboard Siap' : '✅ Foto Siap';
        btnSubmit.disabled = false;

        if (isCheckOutMode && isLiveEmp) {
          setOmsetInputsActive(true);
          ctx.toast('Foto Dashboard Hasil Live siap! Kolom Omset Shopee & TikTok sekarang aktif — silakan diisi.', 'success');
          setTimeout(() => {
            omsetPanel?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            inputOmsetShopee?.focus();
          }, 120);
        }
      } catch (err) {
        ctx.toast(err.message, 'error');
      }
    });

    btnRetake?.addEventListener('click', async () => {
      capturedPhotoDataUrl = null;
      btnSubmit.disabled = true;
      setOmsetInputsActive(false);
      try {
        await cameraCtrl.start(videoEl, targetFacingMode, { strictRearOnMobile: requiresRearCamera });
        previewEl.classList.add('hidden');
        videoEl.classList.remove('hidden');
        overlayEl.classList.remove('hidden');
        btnRetake.classList.add('hidden');
        btnCapture.classList.remove('hidden');
        camBadge.className = 'badge badge-blue';
        camBadge.textContent = requiresRearCamera ? '● Kamera Belakang Aktif' : '● Live Camera Aktif';
      } catch (err) {
        ctx.toast(err.message, 'error');
      }
    });

    btnSubmit?.addEventListener('click', async () => {
      if (isFormLocked) {
        ctx.toast(lockReason || 'Absen sedang dikunci sesuai jadwal.', 'error');
        return;
      }
      if (!lockedLocation || !capturedPhotoDataUrl) {
        ctx.toast(
          requiresRearCamera
            ? 'Pastikan Lokasi GPS sudah dikunci dan Foto Dashboard Hasil Live sudah diambil dengan Kamera Belakang!'
            : 'Pastikan Lokasi GPS sudah dikunci dan Foto Selfie sudah diambil!',
          'error'
        );
        return;
      }

      const empNow = getSelectedEmp();
      const submitNow = new Date();
      const note = container.querySelector('#absenNote')?.value.trim() || '';

      // Validasi ulang jam terkunci tepat saat tombol Simpan ditekan
      if (!isLiveEmployee(empNow)) {
        if (!isCheckOutMode) {
          const recheckIn = getPercetakanCheckInStatus(today, submitNow);
          if (!recheckIn.allowed) {
            ctx.toast(recheckIn.reason, 'error');
            draw();
            return;
          }
        } else {
          const recheckOut = getPercetakanCheckOutStatus(openSession, submitNow);
          if (recheckOut.tooEarly) {
            ctx.toast(recheckOut.reason, 'error');
            draw();
            return;
          }
          if (recheckOut.passedDeadline) {
            ctx.toast(recheckOut.reason, 'warn');
            await runAutoCheckoutEngine().catch(() => {});
            draw();
            return;
          }
        }
      }

      btnSubmit.disabled = true;
      const origText = btnSubmit.textContent;
      btnSubmit.textContent = '⏳ Menyimpan & mengunggah foto...';

      try {
        if (isCheckOutMode) {
          let liveRev = null;
          if (isLiveEmployee(empNow)) {
            const shopeeRaw = String(inputOmsetShopee?.value ?? '').trim();
            const tiktokRaw = String(inputOmsetTiktok?.value ?? '').trim();
            if (shopeeRaw === '' || tiktokRaw === '') {
              omsetPanel?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              if (shopeeRaw === '') inputOmsetShopee?.focus();
              else inputOmsetTiktok?.focus();
              throw new Error('Wajib mengisi Omset Shopee dan Omset TikTok (isi 0 jika belum ada omset) saat Absen Pulang Live!');
            }
            const shopeeNum = Number(shopeeRaw);
            const tiktokNum = Number(tiktokRaw);
            if (!Number.isFinite(shopeeNum) || !Number.isFinite(tiktokNum) || shopeeNum < 0 || tiktokNum < 0) {
              throw new Error('Nominal Omset Shopee dan TikTok harus berupa angka valid (minimal 0).');
            }
            liveRev = {
              shopee: Math.round(shopeeNum),
              tiktok: Math.round(tiktokNum)
            };
          }

          const passedDeadline = submitNow > getCheckoutDeadlineDate(openSession);

          await completeAttendanceCheckOut({
            session: openSession,
            location: lockedLocation,
            photoDataUrl: capturedPhotoDataUrl,
            liveRevenue: liveRev,
            passedDeadline,
            extraNote: note
          });

          ctx.toast(
            passedDeadline
              ? '⏰ Melewati batas pulang — Absen Pulang dicatat ½ Hari (memotong 0,5 hari gaji).'
              : '✅ Absen Pulang berhasil disimpan (1 Hari Penuh)!',
            passedDeadline ? 'warn' : 'success'
          );
        } else {
          const shiftId =
            isLiveEmployee(empNow) ? Number(container.querySelector('#absenShiftSelect')?.value || 1) : null;

          await createAttendanceCheckIn({
            employee: empNow,
            date: today,
            shiftId,
            location: lockedLocation,
            photoDataUrl: capturedPhotoDataUrl,
            note
          });
          ctx.toast(`Absen Masuk ${empNow.name} berhasil dicatat!`, 'success');
        }
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal menyimpan absensi.', 'error');
        btnSubmit.disabled = false;
        btnSubmit.textContent = origText;
      }
    });

    container.querySelectorAll('.btn-view-photo').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const rawPath = decodeURIComponent(btn.getAttribute('data-photo-path') || '');
        const title = btn.getAttribute('data-preview-title') || 'Foto Selfie Absensi';
        ctx.openModal({
          title,
          bodyHtml: `<div style="text-align:center;padding:24px;color:var(--text-muted);">⏳ Memuat foto selfie...</div>`
        });
        try {
          const url = await resolvePhotoUrl(rawPath);
          if (!url) throw new Error('Foto tidak ditemukan atau akses ditolak.');
          ctx.openModal({
            title,
            bodyHtml: `<img src="${url}" style="width:100%;border-radius:10px;" alt="Foto Selfie" />`
          });
        } catch (err) {
          ctx.openModal({
            title,
            bodyHtml: `<div class="alert alert-danger">${err.message}</div>`
          });
        }
      });
    });

    container.querySelector('#btnCheckAutoCheckout')?.addEventListener('click', async () => {
      try {
        const count = await runAutoCheckoutEngine();
        if (count > 0) {
          ctx.toast(`${count} absensi melewati batas pulang di-auto-checkout menjadi ½ Hari.`, 'warn');
          draw();
        } else {
          ctx.toast('Semua absensi aktif masih dalam batas waktu normal.', 'success');
        }
      } catch (err) {
        ctx.toast(err.message || 'Gagal menjalankan cek auto-checkout.', 'error');
      }
    });

    container.querySelector('#btnExportAbsen')?.addEventListener('click', () => {
      exportToExcel({
        filename: `Rekap_Absensi_LGS_GRAFIS_${today}`,
        sheetName: 'Absensi',
        title: 'REKAP ABSENSI KARYAWAN — LGS GRAFIS',
        headers: ['Tanggal', 'Nama', 'Mode', 'Divisi', 'Shift', 'Jam Masuk', 'Jam Pulang', 'Bobot Hari', 'Status', 'Alamat Masuk', 'Omset Shopee', 'Omset TikTok', 'Keterangan'],
        rows: historyRows.map((a) => {
          const e = getEmployeeById(a.employeeId);
          return [
            a.date,
            e ? e.name : a.employeeId,
            a.mode,
            a.division,
            a.shiftId ? `Shift ${a.shiftId}` : '-',
            formatLocalTimeHHMM(a.checkInTime),
            formatLocalTimeHHMM(a.checkOutTime),
            a.dayWeight,
            a.status,
            a.checkInLoc?.address || (a.checkInLoc ? `${a.checkInLoc.lat}, ${a.checkInLoc.lng}` : '-'),
            a.liveRevenue ? a.liveRevenue.shopee : 0,
            a.liveRevenue ? a.liveRevenue.tiktok : 0,
            a.note || ''
          ];
        })
      });
      ctx.toast('File Excel Rekap Absensi berhasil diunduh.', 'success');
    });
  }

  draw();
}
