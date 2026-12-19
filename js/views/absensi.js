/**
 * Halaman Absensi Selfie Kamera Langsung + Live Maps Lokasi Perangkat Real-Time + Omset Live + Lembur
 */

import {
  getState,
  todayISO,
  formatRupiah,
  getEmployeeById,
  isLiveEmployee,
  ensureMonthLoaded,
  getCheckoutDeadlineDate,
  getPercetakanMinOutDate,
  runAutoCheckoutEngine,
  createAttendanceCheckIn,
  completeAttendanceCheckOut
} from '../store.js';
import {
  getReliableLocation,
  LiveLocationWatcher,
  calculateDistanceMeters,
  getGoogleMapsUrl,
  reverseGeocodeAddress,
  createInteractiveMap
} from '../geo.js';
import { LiveCameraController } from '../camera.js';
import { resolvePhotoUrl } from '../supabaseClient.js';
import { exportToExcel } from '../export.js';

const cameraCtrl = new LiveCameraController();
const liveWatcher = new LiveLocationWatcher();
let activeMapCtrl = null;

export function cleanupAbsensi() {
  cameraCtrl.stop();
  liveWatcher.stop();
  if (activeMapCtrl) {
    activeMapCtrl.destroy();
    activeMapCtrl = null;
  }
}

export function renderAbsensi(container, ctx) {
  cleanupAbsensi();
  const state = getState();
  const today = todayISO(0);

  const isAdmin = ctx.activeUser.role === 'ADMIN';

  // KHUSUS AKUN OWNER/ADMIN: Hanya Monitoring & Verifikasi Rekap Absensi Karyawan (tanpa form absen/kamera/GPS)
  if (isAdmin) {
    let filterEmp = 'ALL';
    let filterMonth = today.slice(0, 7);

    function drawAdminMonitoring() {
      const st = getState();
      const filteredRows = [...st.attendance]
        .filter((a) => (!filterMonth ? true : (a.date || '').startsWith(filterMonth)))
        .filter((a) => (filterEmp === 'ALL' ? true : a.employeeId === filterEmp))
        .sort((a, b) => (b.checkInTime || '').localeCompare(a.checkInTime || ''));

      const todayRows = st.attendance.filter((a) => a.date === today);
      const activeWorking = todayRows.filter((a) => !a.checkOutTime).length;
      const halfDays = filteredRows.filter((a) => a.status === 'SETENGAH_HARI' || a.dayWeight === 0.5).length;

      container.innerHTML = `
        <div class="stack">
          <div class="grid grid-4">
            <div class="card">
              <div class="kpi-label">Absen Hari Ini (${today})</div>
              <div class="kpi-value">${todayRows.length}</div>
              <div class="kpi-hint">Sedang bekerja: <strong>${activeWorking}</strong></div>
            </div>
            <div class="card">
              <div class="kpi-label">Total Catatan Periode Ini</div>
              <div class="kpi-value">${filteredRows.length}</div>
              <div class="kpi-hint">Bulan ${filterMonth || 'Semua'}</div>
            </div>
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
                <div class="card-sub">Akun Owner khusus memantau foto selfie watermark, koordinat Maps, dan omset Live karyawan</div>
              </div>
              <div class="row">
                <input type="month" id="monMonth" class="form-control" style="width:auto;" value="${filterMonth}" />
                <select id="monEmp" class="form-control" style="width:auto;">
                  <option value="ALL">Semua Karyawan</option>
                  ${st.employees
                    .filter((e) => e.role !== 'ADMIN')
                    .map((e) => `<option value="${e.id}" ${filterEmp === e.id ? 'selected' : ''}>${e.name} (${e.division})</option>`)
                    .join('')}
                </select>
                <button id="btnCheckAutoCheckout" class="btn btn-secondary btn-sm">🔄 Cek Auto-Checkout</button>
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
                    filteredRows.length === 0
                      ? `<tr><td colspan="9" style="text-align:center;padding:28px;color:var(--text-muted);">Belum ada data absensi karyawan pada filter ini.</td></tr>`
                      : filteredRows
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
                            const photosHtml =
                              a.checkInPhoto || a.checkOutPhoto
                                ? `<div class="row" style="gap:5px;">
                                    ${a.checkInPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkInPhoto)}" data-preview-title="Selfie Masuk — ${e?.name || ''}">🖼️ Masuk</button>` : ''}
                                    ${a.checkOutPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkOutPhoto)}" data-preview-title="Selfie Pulang — ${e?.name || ''}">🖼️ Pulang</button>` : ''}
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
                                <td>${a.checkInTime ? a.checkInTime.slice(11, 16) : '-'}</td>
                                <td>${a.checkOutTime ? a.checkOutTime.slice(11, 16) : '-'}</td>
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

      container.querySelector('#monMonth')?.addEventListener('change', async (e) => {
        filterMonth = e.target.value;
        try {
          if (filterMonth) await ensureMonthLoaded(filterMonth);
        } catch (err) {
          ctx.toast(err.message || 'Gagal memuat data bulan tersebut.', 'error');
        }
        drawAdminMonitoring();
      });
      container.querySelector('#monEmp')?.addEventListener('change', (e) => {
        filterEmp = e.target.value;
        drawAdminMonitoring();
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
            drawAdminMonitoring();
          } else {
            ctx.toast('Semua absensi aktif masih dalam batas waktu normal.', 'success');
          }
        } catch (err) {
          ctx.toast(err.message || 'Gagal menjalankan cek auto-checkout.', 'error');
        }
      });

      container.querySelector('#btnExportAbsen')?.addEventListener('click', () => {
        exportToExcel({
          filename: `Rekap_Absensi_LGS_GRAFIS_${filterMonth || today}`,
          sheetName: 'Absensi',
          title: 'REKAP ABSENSI KARYAWAN — LGS GRAFIS',
          headers: ['Tanggal', 'Nama', 'Mode', 'Divisi', 'Shift', 'Jam Masuk', 'Jam Pulang', 'Bobot Hari', 'Status', 'Alamat Masuk', 'Omset Shopee', 'Omset TikTok', 'Keterangan'],
          rows: filteredRows.map((a) => {
            const e = getEmployeeById(a.employeeId);
            return [
              a.date,
              e ? e.name : a.employeeId,
              a.mode,
              a.division,
              a.shiftId ? `Shift ${a.shiftId}` : '-',
              a.checkInTime ? a.checkInTime.slice(11, 16) : '-',
              a.checkOutTime ? a.checkOutTime.slice(11, 16) : '-',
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
    const settings = state.settings;

    const pMinOut = settings.percetakan.minOutTime || '15:00';
    const pMaxOut = settings.percetakan.maxOutTime || '17:00';

    // Mode pengembangan: pengetatan jam pulang dilonggarkan agar bebas tes Masuk & Pulang kapan saja
    const isPercetakanTooEarlyToCheckout = false;

    const deadlineText = openSession
      ? getCheckoutDeadlineDate(openSession).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : '';

    const historyRows = [...state.attendance]
      .filter((a) => (ctx.activeUser.role === 'EMPLOYEE' ? a.employeeId === emp?.id : true))
      .sort((a, b) => (b.checkInTime || '').localeCompare(a.checkInTime || ''));

    container.innerHTML = `
      <div class="stack">
        <div class="alert alert-info">
          <span>🧪</span>
          <div>
            <strong>Mode Uji Pengembangan Aktif:</strong>
            Pengetatan jam pulang sementara <strong>dilonggarkan</strong> agar Anda bisa langsung mengetes <strong>Absen Masuk &amp; Absen Pulang kapan saja</strong>.
            Karyawan yang berhalangan hadir juga dapat klik <strong>📝 Ajukan Izin / Tidak Masuk</strong>.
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
                      ? `Jadwal Percetakan: Masuk ${settings.percetakan.startTime} • Pulang ${pMinOut} s/d maks ${pMaxOut}`
                      : `Jadwal Live (${emp?.division || '-'}): 3 Shift @ 6 jam • Wajib isi Omset Shopee &amp; TikTok setelah foto selfie saat Pulang`
                  }
                </div>
              </div>
            `
            }

            ${
              isCheckOutMode
                ? `
              <div class="alert alert-success">
                <span>✅</span>
                <div>
                  Sudah <strong>Absen Masuk</strong> pada <strong>${openSession.checkInTime.slice(11, 16)}</strong>
                  ${openSession.shiftId ? `(Shift ${openSession.shiftId})` : ''}.
                  Anda dapat langsung melakukan <strong>Absen Pulang</strong> kapan saja (Mode Pengujian Pengembangan).
                </div>
              </div>
            `
                : finishedToday.length > 0 && !isLiveEmp
                ? `
              <div class="alert alert-success">
                <span>✅</span>
                <div>Absensi hari ini sudah tercatat (${finishedToday[0].checkInTime.slice(11, 16)} – ${finishedToday[0].checkOutTime.slice(11, 16)}). Anda masih bisa mengetes absen sesi baru lagi.</div>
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

              <div id="gpsAddressLine" style="font-size:12.5px;font-weight:600;color:#063954;margin-bottom:4px;">
                📍 Mendeteksi lokasi sebenarnya perangkat Anda...
              </div>
              <div id="gpsDetailText" style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">
                Pin biru = posisi perangkat Anda saat ini • Pin hijau = titik kantor LGS GRAFIS.
              </div>
              <div id="gpsLowAccWarn" class="alert alert-warn hidden" style="margin-bottom:10px;font-size:11.5px;padding:8px 10px;">
                <span>⚠️</span>
                <div>Akurasi perangkat saat ini masih lebar (umum pada laptop tanpa chip GPS karena memakai estimasi jaringan Wi-Fi/IP). Untuk akurasi presisi meteran, gunakan HP dengan GPS aktif atau aktifkan <strong>Location Services</strong> di perangkat.</div>
              </div>

              <div class="row">
                <button id="btnGetLocation" class="btn btn-primary btn-sm" ${!emp || (isPercetakanTooEarlyToCheckout && ctx.activeUser.role === 'EMPLOYEE') ? 'disabled' : ''}>🔒 Kunci Lokasi Perangkat</button>
                <button id="btnRecalibrateGps" class="btn btn-secondary btn-sm">🔄 Kalibrasi Ulang</button>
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
                <div class="card-title">Langkah 2: Foto Selfie Kamera Langsung</div>
                <div class="card-sub">Hanya kamera langsung • Tidak ada tombol upload file</div>
              </div>
              <span id="camStatusBadge" class="badge badge-slate">Kamera Mati</span>
            </div>

            <div class="camera-stage" id="cameraStage">
              <video id="liveVideo" class="mirrored hidden" autoplay playsinline muted></video>
              <img id="capturedPreview" class="hidden" alt="Hasil Selfie Absensi" />
              <div id="cameraPlaceholder" class="camera-placeholder">
                <div style="font-size:38px;margin-bottom:8px;">📷</div>
                <div style="font-weight:600;color:#e0f2fe;">Kamera Belum Aktif</div>
                <div style="font-size:12px;margin-top:4px;">Klik <strong>Kunci Lokasi Perangkat</strong> di sebelah kiri, lalu klik <strong>Buka Kamera</strong>.</div>
              </div>
              <div id="camLiveOverlay" class="camera-overlay-info hidden">
                <span id="overlayTime">--:--:--</span>
                <span id="overlayCoords">GPS belum terkunci</span>
              </div>
            </div>

            <div class="row" style="justify-content:center;">
              <button id="btnStartCam" class="btn btn-secondary" disabled>📷 Buka Kamera</button>
              <button id="btnCapturePhoto" class="btn btn-primary hidden">📸 Ambil Foto Selfie</button>
              <button id="btnRetakePhoto" class="btn btn-secondary hidden">🔄 Ulangi Foto</button>
            </div>

            ${
              isLiveEmp
                ? `
              <!-- STEP 3 (KHUSUS KARYAWAN LIVE): Input Omset Akhir Live Shopee & TikTok (Aktif setelah Foto Selfie) -->
              <div id="liveOmsetPanel" class="omset-panel ${isCheckOutMode ? 'locked' : 'info-mode'}">
                <div class="row-between" style="margin-bottom:8px;gap:8px;">
                  <div>
                    <div style="font-weight:800;font-size:13.5px;color:#063954;">
                      🎥 Langkah 3: Omset Akhir Live (Shopee &amp; TikTok)
                    </div>
                    <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                      Studio <strong>${emp.division}</strong>${openSession?.shiftId ? ` • Shift ${openSession.shiftId}` : ''}
                    </div>
                  </div>
                  <span id="omsetStatusBadge" class="badge ${isCheckOutMode ? 'badge-amber' : 'badge-slate'}">
                    ${isCheckOutMode ? '🔒 Foto Selfie Dulu' : '🔒 Aktif Saat Absen Pulang'}
                  </span>
                </div>

                <div id="omsetLockHint" class="omset-hint">
                  ${
                    isCheckOutMode
                      ? 'Ambil foto selfie terlebih dahulu di Langkah 2. Kolom input Omset Shopee &amp; TikTok akan otomatis aktif setelah foto selfie berhasil diambil.'
                      : 'Form input Omset Shopee &amp; TikTok ini khusus untuk laporan akhir live — otomatis aktif saat Anda melakukan <strong>Absen Pulang</strong> setelah berhasil mengambil foto selfie.'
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
                          const photosHtml =
                            a.checkInPhoto || a.checkOutPhoto
                              ? `<div class="row" style="gap:5px;">
                                  ${a.checkInPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkInPhoto)}" data-preview-title="Selfie Masuk — ${e?.name || ''}">🖼️ Masuk</button>` : ''}
                                  ${a.checkOutPhoto ? `<button class="btn btn-secondary btn-xs btn-view-photo" data-photo-path="${encodeURIComponent(a.checkOutPhoto)}" data-preview-title="Selfie Pulang — ${e?.name || ''}">🖼️ Pulang</button>` : ''}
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
                        <td>${a.checkInTime ? a.checkInTime.slice(11, 16) : '-'}</td>
                        <td>${a.checkOutTime ? a.checkOutTime.slice(11, 16) : '-'}</td>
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
        omsetBadge.textContent = active ? '✅ Aktif — Wajib Diisi' : '🔒 Foto Selfie Dulu';
      }
      if (omsetHint) {
        omsetHint.innerHTML = active
          ? 'Foto selfie berhasil! Silakan isi <strong>Omset Shopee &amp; TikTok</strong> akhir live (isi <strong>0</strong> jika belum ada omset), lalu klik Simpan Absen Pulang.'
          : 'Ambil foto selfie terlebih dahulu di Langkah 2. Kolom input Omset Shopee &amp; TikTok akan otomatis aktif setelah foto selfie berhasil diambil.';
      }
      updateOmsetPreview();
    }

    inputOmsetShopee?.addEventListener('input', updateOmsetPreview);
    inputOmsetTiktok?.addEventListener('input', updateOmsetPreview);

    // Inisialisasi Peta Interaktif Leaflet
    activeMapCtrl = createInteractiveMap(mapEl, {
      officeLat: Number(settings.officeLat),
      officeLng: Number(settings.officeLng),
      geofenceRadius: Number(settings.geofenceRadiusMeters || 250),
      draggableOffice: false
    });

    async function applyLiveFixToUI(fix, { isLocked = false, forceCenter = false } = {}) {
      const dist = calculateDistanceMeters(
        fix.lat,
        fix.lng,
        Number(settings.officeLat),
        Number(settings.officeLng)
      );
      const radius = Number(settings.geofenceRadiusMeters || 250);
      const insideFence = dist <= radius;

      if (activeMapCtrl) {
        activeMapCtrl.setUserLocation(fix.lat, fix.lng, fix.accuracy, forceCenter);
      }

      btnOpenMaps.href = getGoogleMapsUrl(fix.lat, fix.lng);
      btnOpenMaps.classList.remove('hidden');

      if (fix.accuracy > 300) {
        gpsLowAccWarn.classList.remove('hidden');
      } else {
        gpsLowAccWarn.classList.add('hidden');
      }

      // Ambil alamat asli perangkat (reverse geocoding)
      const addr = await reverseGeocodeAddress(fix.lat, fix.lng);
      const enriched = { ...fix, distanceMeters: dist, insideFence, address: addr || '' };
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
          Jarak ke Kantor LGS GRAFIS: <strong>${dist.toLocaleString('id-ID')} meter</strong> — klik <strong>Kunci Lokasi Perangkat</strong> untuk lanjut foto.
        `;
      } else {
        lockedLocation = enriched;
        if (settings.enforceGeofence && !insideFence) {
          gpsPanel.className = 'gps-panel err';
          gpsBadge.className = 'badge badge-red';
          gpsBadge.textContent = `Di Luar Radius (${dist}m)`;
          gpsDetail.innerHTML = `
            Koordinat: <strong>${fix.lat}, ${fix.lng}</strong> (±${fix.accuracy}m • ${fix.source})<br/>
            Jarak ke Kantor: <strong>${dist.toLocaleString('id-ID')} meter</strong> (batas maksimal: ${radius}m).
          `;
          btnStartCam.disabled = true;
          ctx.toast(`Lokasi Anda ${dist}m dari kantor (maks ${radius}m).`, 'error');
        } else {
          gpsPanel.className = 'gps-panel ok';
          gpsBadge.className = 'badge badge-green';
          gpsBadge.textContent = `🔒 Terkunci (±${fix.accuracy}m)`;
          gpsDetail.innerHTML = `
            Koordinat Terkunci: <strong>${fix.lat}, ${fix.lng}</strong> (${fix.source})<br/>
            Jarak ke Kantor: <strong>${dist.toLocaleString('id-ID')} meter</strong>
            ${insideFence ? '<span class="badge badge-green" style="margin-left:6px;">Dalam Radius</span>' : '<span class="badge badge-amber" style="margin-left:6px;">Geofence Fleksibel</span>'}
          `;
          overlayCoords.textContent = `${fix.lat}, ${fix.lng} (±${fix.accuracy}m)`;
          btnStartCam.disabled = false;
          ctx.toast('Lokasi nyata perangkat berhasil dikunci! Lanjut buka kamera selfie.', 'success');
        }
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

    // STEP 1: Kunci Lokasi Perangkat Real-Time
    btnGetLoc?.addEventListener('click', async () => {
      btnGetLoc.disabled = true;
      btnGetLoc.textContent = '⏳ Mengunci Lokasi...';
      gpsPanel.className = 'gps-panel warn';
      gpsBadge.className = 'badge badge-amber';
      gpsBadge.textContent = 'Menyaring GPS...';

      try {
        // Selalu ambil bacaan segar anti-cache (atau pakai live fix yang sudah sangat tajam < 35m & baru < 5 detik)
        let fixToLock = liveDeviceFix;
        const isFreshSharp =
          fixToLock &&
          fixToLock.accuracy <= 35 &&
          Date.now() - (fixToLock.timestamp || 0) < 5000;

        if (!isFreshSharp) {
          fixToLock = await getReliableLocation({
            onProgress: (msg) => {
              gpsDetail.textContent = msg;
            },
            onSample: (s) => {
              if (activeMapCtrl) activeMapCtrl.setUserLocation(s.lat, s.lng, s.accuracy, true);
            }
          });
        }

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

    // STEP 2: Buka Kamera Langsung
    btnStartCam?.addEventListener('click', async () => {
      try {
        btnStartCam.disabled = true;
        btnStartCam.textContent = '⏳ Membuka Kamera...';
        await cameraCtrl.start(videoEl, 'user');
        placeholderEl.classList.add('hidden');
        previewEl.classList.add('hidden');
        videoEl.classList.remove('hidden');
        overlayEl.classList.remove('hidden');
        btnStartCam.classList.add('hidden');
        btnCapture.classList.remove('hidden');
        btnRetake.classList.add('hidden');
        camBadge.className = 'badge badge-blue';
        camBadge.textContent = '● Live Camera Aktif';
      } catch (err) {
        btnStartCam.disabled = false;
        btnStartCam.textContent = '📷 Buka Kamera';
        ctx.toast(err.message, 'error');
      }
    });

    btnCapture?.addEventListener('click', () => {
      try {
        const empNow = getSelectedEmp();
        capturedPhotoDataUrl = cameraCtrl.captureWithWatermark({
          employeeName: empNow.name,
          division: empNow.division,
          typeLabel: isCheckOutMode ? 'ABSEN PULANG' : 'ABSEN MASUK',
          location: lockedLocation,
          distanceText: `${lockedLocation?.distanceMeters ?? 0}m`
        });
        cameraCtrl.stop();
        videoEl.classList.add('hidden');
        overlayEl.classList.add('hidden');
        previewEl.src = capturedPhotoDataUrl;
        previewEl.classList.remove('hidden');
        btnCapture.classList.add('hidden');
        btnRetake.classList.remove('hidden');
        camBadge.className = 'badge badge-green';
        camBadge.textContent = '✅ Foto Siap';
        btnSubmit.disabled = false;

        if (isCheckOutMode && isLiveEmp) {
          setOmsetInputsActive(true);
          ctx.toast('Foto selfie siap! Kolom Omset Shopee & TikTok sekarang aktif — silakan diisi.', 'success');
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
        await cameraCtrl.start(videoEl, 'user');
        previewEl.classList.add('hidden');
        videoEl.classList.remove('hidden');
        overlayEl.classList.remove('hidden');
        btnRetake.classList.add('hidden');
        btnCapture.classList.remove('hidden');
        camBadge.className = 'badge badge-blue';
        camBadge.textContent = '● Live Camera Aktif';
      } catch (err) {
        ctx.toast(err.message, 'error');
      }
    });

    btnSubmit?.addEventListener('click', async () => {
      if (!lockedLocation || !capturedPhotoDataUrl) {
        ctx.toast('Pastikan Lokasi GPS sudah dikunci dan Foto Selfie sudah diambil!', 'error');
        return;
      }

      const empNow = getSelectedEmp();
      const note = container.querySelector('#absenNote')?.value.trim() || '';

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

          // Mode pengembangan: absen pulang manual selalu dicatat HADIR penuh kapan saja
          const passedDeadline = false;

          await completeAttendanceCheckOut({
            session: openSession,
            location: lockedLocation,
            photoDataUrl: capturedPhotoDataUrl,
            liveRevenue: liveRev,
            passedDeadline,
            extraNote: note
          });

          ctx.toast('Absen Pulang berhasil disimpan!', 'success');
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
            a.checkInTime ? a.checkInTime.slice(11, 16) : '-',
            a.checkOutTime ? a.checkOutTime.slice(11, 16) : '-',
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
