/**
 * Dashboard Interaktif 1-Klik — LGS GRAFIS
 * Semua KPI Card & badge status dapat diklik untuk langsung menuju detail/filter terkait.
 */

import { getState, DESIGN_STATUSES, formatRupiah, todayISO, currentMonthISO, getEmployeeById } from '../store.js';
import { calculateAllPayroll } from '../payroll.js';

export function renderDashboard(container, ctx) {
  const state = getState();
  const today = todayISO(0);
  const month = currentMonthISO();

  const activeEmps = state.employees.filter((e) => e.active !== false && e.role !== 'ADMIN' && e.role !== 'SUPER_ADMIN');
  const percetakanEmps = activeEmps.filter((e) => e.mode === 'PERCETAKAN');
  const liveLgs = activeEmps.filter((e) => e.mode === 'LIVE' && e.division === 'LGS GRAFIS');
  const liveNaylla = activeEmps.filter((e) => e.mode === 'LIVE' && e.division === 'NAYLLA ID');

  const todayAtt = state.attendance.filter((a) => a.date === today);
  const monthAtt = state.attendance.filter((a) => a.date.startsWith(month));
  const halfDayCount = monthAtt.filter((a) => a.dayWeight === 0.5 || a.autoCheckout).length;

  // Omset Live bulan ini (Shopee vs TikTok, LGS vs NAYLLA ID)
  let omsetShopee = 0;
  let omsetTiktok = 0;
  let omsetLgs = 0;
  let omsetNaylla = 0;

  monthAtt.forEach((a) => {
    if (a.liveRevenue) {
      const sh = Number(a.liveRevenue.shopee) || 0;
      const tt = Number(a.liveRevenue.tiktok) || 0;
      omsetShopee += sh;
      omsetTiktok += tt;
      if (a.division === 'LGS GRAFIS') omsetLgs += sh + tt;
      if (a.division === 'NAYLLA ID') omsetNaylla += sh + tt;
    }
  });
  (state.overtimes || [])
    .filter((o) => (o.date || '').startsWith(month) && o.liveRevenue)
    .forEach((o) => {
      const emp = getEmployeeById(o.employeeId);
      const div = o.division || emp?.division || '';
      const sh = Number(o.liveRevenue.shopee) || 0;
      const tt = Number(o.liveRevenue.tiktok) || 0;
      omsetShopee += sh;
      omsetTiktok += tt;
      if (div === 'LGS GRAFIS') omsetLgs += sh + tt;
      if (div === 'NAYLLA ID') omsetNaylla += sh + tt;
    });
  const totalOmsetLive = omsetShopee + omsetTiktok;

  // Payroll bulan ini
  const payrollRows = calculateAllPayroll(month, 'FULL', 'ALL');
  const totalPayrollNet = payrollRows.reduce((s, r) => s + r.netPay, 0);
  const pendingOvertimes = state.overtimes.filter((o) => o.status === 'PENDING').length;
  const pendingLeaves = (state.leaveRequests || []).filter((l) => l.status === 'PENDING').length;
  const todayLeaves = (state.leaveRequests || []).filter(
    (l) => l.status === 'APPROVED' && l.date <= today && (l.endDate || l.date) >= today
  ).length;
  const totalActiveLoans = state.loans
    .filter((l) => l.status === 'ACTIVE' && l.remaining > 0)
    .reduce((s, l) => s + Number(l.remaining), 0);

  // Orderan Yasin
  const totalOrders = state.orders.length;
  const totalOrderPcs = state.orders.filter((o) => o.statusDesain !== '9. CANCEL').reduce((s, o) => s + (Number(o.jumlah) || 0), 0);
  const statusCounts = DESIGN_STATUSES.map((st) => ({
    ...st,
    count: state.orders.filter((o) => o.statusDesain === st.id).length
  }));

  const shopeePct = totalOmsetLive > 0 ? Math.round((omsetShopee / totalOmsetLive) * 100) : 0;
  const tiktokPct = totalOmsetLive > 0 ? 100 - shopeePct : 0;
  const lgsPct = totalOmsetLive > 0 ? Math.round((omsetLgs / totalOmsetLive) * 100) : 0;
  const nayllaPct = totalOmsetLive > 0 ? 100 - lgsPct : 0;

  const recentAtt = [...state.attendance]
    .sort((a, b) => (b.checkInTime || '').localeCompare(a.checkInTime || ''))
    .slice(0, 6);

  container.innerHTML = `
    <div class="stack">
      <!-- Quick Action Bar 1-Klik (Paduan Hijau & Biru + Logo LGS GRAFIS) -->
      <div class="card" style="background:linear-gradient(135deg,#062f4f 0%,#0284c7 52%,#059669 100%);color:#fff;border:none;">
        <div class="row-between">
          <div class="row" style="gap:14px;">
            <img src="./icons/logo-lgs.jpg" onerror="this.src='./icons/logo-fallback.svg'" class="lgs-logo-circle" alt="LGS GRAFIS" width="56" height="56" />
            <div>
              <div style="font-size:11.5px;color:#a7f3d0;font-weight:700;text-transform:uppercase;letter-spacing:0.7px;">Pusat Kendali 1-Klik • ${state.settings.companyName}</div>
              <h2 style="font-size:21px;font-weight:800;margin-top:2px;">Selamat Datang, ${ctx.activeUser.label}</h2>
              <p style="font-size:12.5px;color:#e0f2fe;margin-top:2px;">Kelola karyawan &amp; akun login, absensi GPS selfie, omset live 2 studio, payroll, dan orderan Yasin.</p>
            </div>
          </div>
          <div class="row">
            <button class="btn btn-sm" style="background:#fff;color:#063954;" data-nav="arusKas">📒 Buku Kas Umum</button>
            <button class="btn btn-sm" style="background:rgba(255,255,255,0.18);color:#fff;border-color:rgba(255,255,255,0.32);" data-nav="karyawan">👥 Karyawan</button>
            <button class="btn btn-sm" style="background:rgba(255,255,255,0.18);color:#fff;border-color:rgba(255,255,255,0.32);" data-nav="absensi">📋 Rekap Absensi</button>
            <button class="btn btn-sm" style="background:rgba(255,255,255,0.18);color:#fff;border-color:rgba(255,255,255,0.32);" data-nav="pesanan">📦 Orderan</button>
          </div>
        </div>
      </div>

      <!-- KPI Cards 1-Klik -->
      <div class="grid grid-4">
        <div class="kpi-card" data-nav="karyawan">
          <div class="kpi-top">
            <span class="kpi-label">Karyawan Aktif</span>
            <span class="kpi-icon" style="background:#dbeafe;color:#1d4ed8;">👥</span>
          </div>
          <div class="kpi-value">${activeEmps.length} Orang</div>
          <div class="kpi-hint">Percetakan: ${percetakanEmps.length} • LGS: ${liveLgs.length} • NAYLLA: ${liveNaylla.length}</div>
        </div>

        <div class="kpi-card" data-nav="absensi">
          <div class="kpi-top">
            <span class="kpi-label">Absensi Hari Ini</span>
            <span class="kpi-icon" style="background:#d1fae5;color:#059669;">📍</span>
          </div>
          <div class="kpi-value">${todayAtt.length} / ${activeEmps.length}</div>
          <div class="kpi-hint">Izin hari ini: <strong>${todayLeaves}</strong> • Auto ½ Hari: <strong style="color:${halfDayCount > 0 ? '#dc2626' : '#059669'}">${halfDayCount}x</strong></div>
        </div>

        <div class="kpi-card" data-nav="liveReport">
          <div class="kpi-top">
            <span class="kpi-label">Omset Live Bulan Ini</span>
            <span class="kpi-icon" style="background:#ffedd5;color:#ea580c;">🎥</span>
          </div>
          <div class="kpi-value" style="font-size:20px;">${formatRupiah(totalOmsetLive)}</div>
          <div class="kpi-hint">Shopee ${shopeePct}% • TikTok ${tiktokPct}%</div>
        </div>

        <div class="kpi-card" data-nav="payroll">
          <div class="kpi-top">
            <span class="kpi-label">Estimasi Payroll Bulan Ini</span>
            <span class="kpi-icon" style="background:#ede9fe;color:#7c3aed;">💳</span>
          </div>
          <div class="kpi-value" style="font-size:20px;">${formatRupiah(totalPayrollNet)}</div>
          <div class="kpi-hint">Pinjaman aktif: ${formatRupiah(totalActiveLoans)} ${pendingOvertimes > 0 ? `• <strong>${pendingOvertimes} lembur pending</strong>` : ''}</div>
        </div>
      </div>

      <!-- 2 Kolom Visual: Omset Live & Status Orderan Yasin -->
      <div class="grid grid-2">
        <!-- Grafik Omset Live -->
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">📊 Performa Omset Live (Shopee vs TikTok)</div>
              <div class="card-sub">Akumulasi seluruh sesi Live 2 Studio bulan ${month}</div>
            </div>
            <button class="btn btn-secondary btn-xs" data-nav="liveReport">Detail Sesi →</button>
          </div>
          <div class="bar-chart">
            <div>
              <div class="bar-row-head">
                <span>🟠 Shopee Live</span>
                <span>${formatRupiah(omsetShopee)} (${shopeePct}%)</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${shopeePct}%;background:#ee4d2d;"></div></div>
            </div>
            <div>
              <div class="bar-row-head">
                <span>⚫ TikTok Live</span>
                <span>${formatRupiah(omsetTiktok)} (${tiktokPct}%)</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${tiktokPct}%;background:#0f172a;"></div></div>
            </div>
            <hr style="border:none;border-top:1px dashed var(--border);margin:4px 0;" />
            <div>
              <div class="bar-row-head">
                <span>🏢 Studio LGS GRAFIS</span>
                <span>${formatRupiah(omsetLgs)} (${lgsPct}%)</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${lgsPct}%;background:#0284c7;"></div></div>
            </div>
            <div>
              <div class="bar-row-head">
                <span>✨ Studio NAYLLA ID</span>
                <span>${formatRupiah(omsetNaylla)} (${nayllaPct}%)</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${nayllaPct}%;background:#059669;"></div></div>
            </div>
          </div>
        </div>

        <!-- Ringkasan Orderan Percetakan Yasin 1-Klik -->
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">📦 Status Orderan Yasin (${totalOrders} Pesanan)</div>
              <div class="card-sub">Total volume aktif: <strong>${totalOrderPcs.toLocaleString('id-ID')} pcs</strong> — Klik status untuk memfilter</div>
            </div>
            <button class="btn btn-secondary btn-xs" data-nav="pesanan">Buka Rekap →</button>
          </div>
          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;">
            ${statusCounts
              .map(
                (st) => `
              <button class="card" data-order-filter="${st.id}" style="padding:10px;text-align:left;cursor:pointer;box-shadow:none;background:#f8fafc;">
                <div style="font-size:10.5px;font-weight:700;color:#475569;">${st.label}</div>
                <div style="font-size:20px;font-weight:800;margin-top:2px;color:#0f172a;">${st.count}</div>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      </div>

      <!-- Aktivitas Absensi Terbaru -->
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">🕒 Aktivitas Absensi Terbaru</div>
            <div class="card-sub">Termasuk deteksi otomatis ½ Hari jika lupa absen pulang &gt; 2 jam</div>
          </div>
          <div class="row">
            ${pendingLeaves > 0 ? `<button class="btn btn-primary btn-xs" data-nav="izin">📝 ${pendingLeaves} Izin Menunggu ACC</button>` : ''}
            ${pendingOvertimes > 0 ? `<button class="btn btn-warning btn-xs" data-nav="lembur">⏱ ${pendingOvertimes} Lembur Menunggu ACC</button>` : ''}
            <button class="btn btn-secondary btn-xs" data-nav="absensi">Lihat Semua →</button>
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
                <th>Status</th>
                <th>Omset / Catatan</th>
              </tr>
            </thead>
            <tbody>
              ${recentAtt
                .map((a) => {
                  const emp = getEmployeeById(a.employeeId);
                  const inTime = a.checkInTime ? a.checkInTime.slice(11, 16) : '-';
                  const outTime = a.checkOutTime ? a.checkOutTime.slice(11, 16) : '-';
                  const statusBadge =
                    a.status === 'SETENGAH_HARI'
                      ? '<span class="badge badge-red">½ Hari (Auto)</span>'
                      : a.status === 'SEDANG_BEKERJA'
                      ? '<span class="badge badge-blue">Sedang Bekerja</span>'
                      : '<span class="badge badge-green">Hadir Penuh</span>';
                  const rev = a.liveRevenue
                    ? `<span class="badge badge-shopee">S: ${formatRupiah(a.liveRevenue.shopee)}</span> <span class="badge badge-tiktok">T: ${formatRupiah(a.liveRevenue.tiktok)}</span>`
                    : `<span style="color:var(--text-muted);font-size:12px;">${a.note || '-'}</span>`;
                  return `
                    <tr>
                      <td>${a.date}</td>
                      <td><strong>${emp ? emp.name : a.employeeId}</strong></td>
                      <td>${a.division}${a.shiftId ? ` • Shift ${a.shiftId}` : ''}</td>
                      <td>${inTime}</td>
                      <td>${outTime}</td>
                      <td>${statusBadge}</td>
                      <td>${rev}</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  // Event 1-klik navigasi
  container.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => ctx.navigate(el.getAttribute('data-nav')));
  });

  // Event 1-klik filter status orderan
  container.querySelectorAll('[data-order-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.navigate('pesanan', { statusFilter: el.getAttribute('data-order-filter') });
    });
  });
}
