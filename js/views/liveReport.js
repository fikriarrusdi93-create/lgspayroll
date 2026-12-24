/**
 * Laporan Tiap Sesi Live — 2 Studio (LGS GRAFIS & NAYLLA ID), 3 Shift @ 6 Jam, Omset Shopee & TikTok
 */

import { getState, formatRupiah, getEmployeeById, currentMonthISO, ensureMonthLoaded } from '../store.js';
import { exportToExcel } from '../export.js';

export function renderLiveReport(container, ctx) {
  let monthFilter = currentMonthISO();
  let studioFilter = 'ALL'; // ALL | LGS GRAFIS | NAYLLA ID
  let shiftFilter = 'ALL'; // ALL | 1 | 2 | 3

  function draw() {
    const state = getState();
    const regularSessions = state.attendance
      .filter((a) => a.mode === 'LIVE')
      .map((a) => ({ ...a, isOvertime: false }));

    const overtimeLiveSessions = (state.overtimes || [])
      .filter((o) => o.mode === 'LIVE' && (o.checkInTime || o.liveRevenue))
      .map((o) => {
        const emp = getEmployeeById(o.employeeId);
        return {
          id: `ot_${o.id}`,
          employeeId: o.employeeId,
          date: o.date,
          mode: 'LIVE',
          division: o.division || emp?.division || 'LGS GRAFIS',
          shiftId: o.shiftId || null,
          checkInTime: o.checkInTime,
          checkOutTime: o.checkOutTime,
          liveRevenue: o.liveRevenue,
          note: o.note,
          isOvertime: true
        };
      });

    const sessions = [...regularSessions, ...overtimeLiveSessions]
      .filter((a) => (!monthFilter ? true : (a.date || '').startsWith(monthFilter)))
      .filter((a) => (studioFilter === 'ALL' ? true : a.division === studioFilter))
      .filter((a) => (shiftFilter === 'ALL' ? true : String(a.shiftId) === shiftFilter))
      .sort((a, b) => (b.date + (b.shiftId || '')).localeCompare(a.date + (a.shiftId || '')));

    const totalShopee = sessions.reduce((s, a) => s + (Number(a.liveRevenue?.shopee) || 0), 0);
    const totalTiktok = sessions.reduce((s, a) => s + (Number(a.liveRevenue?.tiktok) || 0), 0);
    const grandTotal = totalShopee + totalTiktok;

    const lgsTotal = sessions
      .filter((a) => a.division === 'LGS GRAFIS')
      .reduce((s, a) => s + (Number(a.liveRevenue?.shopee) || 0) + (Number(a.liveRevenue?.tiktok) || 0), 0);
    const nayllaTotal = sessions
      .filter((a) => a.division === 'NAYLLA ID')
      .reduce((s, a) => s + (Number(a.liveRevenue?.shopee) || 0) + (Number(a.liveRevenue?.tiktok) || 0), 0);

    container.innerHTML = `
      <div class="stack">
        <div class="grid grid-4">
          <div class="card">
            <div class="kpi-label">Total Omset Gabungan</div>
            <div class="kpi-value" style="font-size:20px;color:var(--primary);">${formatRupiah(grandTotal)}</div>
            <div class="kpi-hint">${sessions.length} Sesi Live tercatat</div>
          </div>
          <div class="card">
            <div class="kpi-label">🟠 Omset Shopee</div>
            <div class="kpi-value" style="font-size:20px;color:#ea580c;">${formatRupiah(totalShopee)}</div>
            <div class="kpi-hint">${grandTotal ? Math.round((totalShopee / grandTotal) * 100) : 0}% dari total</div>
          </div>
          <div class="card">
            <div class="kpi-label">⚫ Omset TikTok</div>
            <div class="kpi-value" style="font-size:20px;">${formatRupiah(totalTiktok)}</div>
            <div class="kpi-hint">${grandTotal ? Math.round((totalTiktok / grandTotal) * 100) : 0}% dari total</div>
          </div>
          <div class="card">
            <div class="kpi-label">Perbandingan 2 Studio</div>
            <div style="font-size:12.5px;margin-top:6px;">
              <div>🏢 LGS GRAFIS: <strong>${formatRupiah(lgsTotal)}</strong></div>
              <div>✨ NAYLLA ID: <strong>${formatRupiah(nayllaTotal)}</strong></div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">🎥 Laporan Tiap Sesi Live (Shopee &amp; TikTok)</div>
              <div class="card-sub">Data otomatis terisi saat Host Live melakukan Absen Pulang</div>
            </div>
            <div class="row">
              <input type="month" id="lrMonth" class="form-control" style="width:auto;" value="${monthFilter}" />
              <select id="lrStudio" class="form-control" style="width:auto;">
                <option value="ALL" ${studioFilter === 'ALL' ? 'selected' : ''}>Semua Studio</option>
                <option value="LGS GRAFIS" ${studioFilter === 'LGS GRAFIS' ? 'selected' : ''}>1. Studio LGS GRAFIS</option>
                <option value="NAYLLA ID" ${studioFilter === 'NAYLLA ID' ? 'selected' : ''}>2. Studio NAYLLA ID</option>
              </select>
              <select id="lrShift" class="form-control" style="width:auto;">
                <option value="ALL" ${shiftFilter === 'ALL' ? 'selected' : ''}>Semua Shift</option>
                <option value="1" ${shiftFilter === '1' ? 'selected' : ''}>Shift 1 (6 Jam)</option>
                <option value="2" ${shiftFilter === '2' ? 'selected' : ''}>Shift 2 (6 Jam)</option>
                <option value="3" ${shiftFilter === '3' ? 'selected' : ''}>Shift 3 (6 Jam)</option>
              </select>
              <button id="btnExportLive" class="btn btn-success btn-sm">📥 Export Excel</button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Studio</th>
                  <th>Shift</th>
                  <th>Host / Karyawan</th>
                  <th>Jam Absen</th>
                  <th class="num">Omset Shopee</th>
                  <th class="num">Omset TikTok</th>
                  <th class="num">Total Sesi</th>
                  <th>Catatan</th>
                </tr>
              </thead>
              <tbody>
                ${
                  sessions.length === 0
                    ? `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted);">Belum ada laporan sesi live pada filter ini.</td></tr>`
                    : sessions
                        .map((a) => {
                          const emp = getEmployeeById(a.employeeId);
                          const sh = Number(a.liveRevenue?.shopee) || 0;
                          const tt = Number(a.liveRevenue?.tiktok) || 0;
                          return `
                      <tr>
                        <td>${a.date}</td>
                        <td><span class="badge ${a.division === 'LGS GRAFIS' ? 'badge-blue' : 'badge-purple'}">${a.division}</span></td>
                        <td>
                          <span class="badge badge-slate">Shift ${a.shiftId || '-'}</span>
                          ${a.isOvertime ? '<br/><span class="badge badge-amber" style="margin-top:2px;">⏱ Lembur</span>' : ''}
                        </td>
                        <td><strong>${emp ? emp.name : a.employeeId}</strong></td>
                        <td>${a.checkInTime ? a.checkInTime.slice(11, 16) : '-'} – ${a.checkOutTime ? a.checkOutTime.slice(11, 16) : 'Aktif'}</td>
                        <td class="num" style="color:#ea580c;">${formatRupiah(sh)}</td>
                        <td class="num">${formatRupiah(tt)}</td>
                        <td class="num" style="color:var(--primary);">${formatRupiah(sh + tt)}</td>
                        <td style="font-size:12px;color:#475569;">${a.note || '-'}</td>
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

    container.querySelector('#lrMonth')?.addEventListener('change', async (e) => {
      monthFilter = e.target.value;
      try {
        if (monthFilter) await ensureMonthLoaded(monthFilter);
      } catch (err) {
        ctx.toast(err.message || 'Gagal memuat data bulan tersebut.', 'error');
      }
      draw();
    });
    container.querySelector('#lrStudio')?.addEventListener('change', (e) => {
      studioFilter = e.target.value;
      draw();
    });
    container.querySelector('#lrShift')?.addEventListener('change', (e) => {
      shiftFilter = e.target.value;
      draw();
    });

    container.querySelector('#btnExportLive')?.addEventListener('click', () => {
      exportToExcel({
        filename: `Laporan_Omset_Live_LGS_GRAFIS_${monthFilter}`,
        sheetName: 'Omset Live',
        title: `LAPORAN OMSET TIAP SESI LIVE — ${monthFilter}`,
        headers: ['Tanggal', 'Studio', 'Shift', 'Host', 'Masuk', 'Pulang', 'Omset Shopee', 'Omset TikTok', 'Total Omset', 'Catatan'],
        rows: sessions.map((a) => {
          const emp = getEmployeeById(a.employeeId);
          const sh = Number(a.liveRevenue?.shopee) || 0;
          const tt = Number(a.liveRevenue?.tiktok) || 0;
          return [
            a.date,
            a.division,
            `Shift ${a.shiftId || '-'}`,
            emp ? emp.name : a.employeeId,
            a.checkInTime ? a.checkInTime.slice(11, 16) : '-',
            a.checkOutTime ? a.checkOutTime.slice(11, 16) : '-',
            sh,
            tt,
            sh + tt,
            a.note || ''
          ];
        })
      });
      ctx.toast('File Excel Laporan Sesi Live berhasil diunduh.', 'success');
    });
  }

  draw();
}
