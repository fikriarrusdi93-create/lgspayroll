/**
 * Halaman Arus Kas Real-Time — LGS GRAFIS
 * - Menggabungkan otomatis data inputan Karyawan (Omset Live Shopee/TikTok, Lembur ACC, Input Kas Karyawan)
 *   dan data inputan Admin (Kas Masuk/Keluar Operasional, Pencairan & Cicilan Kasbon, Bonus Owner, Proyeksi Payroll)
 * - Terhubung ke Supabase Realtime (single channel + debounce 700ms) + paginasi 50 baris/halaman (siap 100+ karyawan)
 */

import {
  getState,
  isCloudMode,
  todayISO,
  currentMonthISO,
  formatRupiah,
  getEmployeeById,
  isLiveEmployee,
  isCashflowTableMissing,
  CASHFLOW_CATEGORIES,
  ensureMonthLoaded,
  syncFromSupabase,
  subscribeCashflowRealtime,
  createCashflowEntry,
  updateCashflowStatus,
  deleteCashflowEntry
} from '../store.js';
import { calculateAllPayroll } from '../payroll.js';
import { exportToExcel } from '../export.js';

let activeUnsubscribe = null;

export function cleanupArusKas() {
  if (typeof activeUnsubscribe === 'function') {
    activeUnsubscribe();
    activeUnsubscribe = null;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseBonusPeriodMonth(periodKey) {
  const m = String(periodKey || '').match(/^(\d{4}-\d{2})_/);
  return m ? m[1] : null;
}

/**
 * Susun buku besar transaksi gabungan (Karyawan + Admin) untuk 1 bulan terpilih.
 */
function buildUnifiedCashflowLedger(state, monthStr, { isEmployee, employeeId }) {
  const rows = [];

  // 1. OMSET LIVE SHOPEE & TIKTOK (Inputan Karyawan Live saat Absen Pulang)
  (state.attendance || []).forEach((a) => {
    if (!a.date || !a.date.startsWith(monthStr)) return;
    if (isEmployee && a.employeeId !== employeeId) return;
    if (!a.liveRevenue) return;

    const emp = getEmployeeById(a.employeeId);
    const empName = emp ? emp.name : a.employeeId;
    const sh = Number(a.liveRevenue.shopee) || 0;
    const tt = Number(a.liveRevenue.tiktok) || 0;
    const shiftLabel = a.shiftId ? `Shift ${a.shiftId}` : 'Sesi Live';
    const timeLabel = a.checkOutTime ? a.checkOutTime.slice(11, 16) : '';

    if (sh > 0) {
      rows.push({
        id: `att_sh_${a.id}`,
        date: a.date,
        time: timeLabel,
        entryType: 'IN',
        sourceRole: 'EMPLOYEE',
        sourceOrigin: 'ABSEN_LIVE',
        sourceBadge: '👤 Karyawan • Omset Live',
        category: 'Omset Live Shopee',
        division: a.division || 'LGS GRAFIS',
        paymentMethod: 'EWALLET',
        amount: sh,
        actorName: empName,
        description: `Shopee Live ${a.division || ''} (${shiftLabel})${a.note ? ` — ${a.note}` : ''}`,
        status: 'APPROVED',
        editable: false
      });
    }
    if (tt > 0) {
      rows.push({
        id: `att_tt_${a.id}`,
        date: a.date,
        time: timeLabel,
        entryType: 'IN',
        sourceRole: 'EMPLOYEE',
        sourceOrigin: 'ABSEN_LIVE',
        sourceBadge: '👤 Karyawan • Omset Live',
        category: 'Omset Live TikTok',
        division: a.division || 'LGS GRAFIS',
        paymentMethod: 'EWALLET',
        amount: tt,
        actorName: empName,
        description: `TikTok Live ${a.division || ''} (${shiftLabel})${a.note ? ` — ${a.note}` : ''}`,
        status: 'APPROVED',
        editable: false
      });
    }
  });

  // 1b. OMSET LEMBUR LIVE SHOPEE & TIKTOK (Inputan Karyawan saat Absen Keluar Lembur Live)
  (state.overtimes || []).forEach((o) => {
    if (!o.date || !o.date.startsWith(monthStr)) return;
    if (isEmployee && o.employeeId !== employeeId) return;
    if (!o.liveRevenue) return;

    const emp = getEmployeeById(o.employeeId);
    const empName = emp ? emp.name : o.employeeId;
    const sh = Number(o.liveRevenue.shopee) || 0;
    const tt = Number(o.liveRevenue.tiktok) || 0;
    const shiftLabel = o.shiftId ? `Lembur Sesi ${o.shiftId}` : 'Lembur Live';
    const timeLabel = o.checkOutTime ? o.checkOutTime.slice(11, 16) : '';
    const divLabel = o.division || emp?.division || 'LGS GRAFIS';

    if (sh > 0) {
      rows.push({
        id: `ot_sh_${o.id}`,
        date: o.date,
        time: timeLabel,
        entryType: 'IN',
        sourceRole: 'EMPLOYEE',
        sourceOrigin: 'ABSEN_LIVE',
        sourceBadge: '👤 Karyawan • Omset Lembur Live',
        category: 'Omset Live Shopee',
        division: divLabel,
        paymentMethod: 'EWALLET',
        amount: sh,
        actorName: empName,
        description: `Shopee ${shiftLabel} ${divLabel}${o.note ? ` — ${o.note}` : ''}`,
        status: 'APPROVED',
        editable: false
      });
    }
    if (tt > 0) {
      rows.push({
        id: `ot_tt_${o.id}`,
        date: o.date,
        time: timeLabel,
        entryType: 'IN',
        sourceRole: 'EMPLOYEE',
        sourceOrigin: 'ABSEN_LIVE',
        sourceBadge: '👤 Karyawan • Omset Lembur Live',
        category: 'Omset Live TikTok',
        division: divLabel,
        paymentMethod: 'EWALLET',
        amount: tt,
        actorName: empName,
        description: `TikTok ${shiftLabel} ${divLabel}${o.note ? ` — ${o.note}` : ''}`,
        status: 'APPROVED',
        editable: false
      });
    }
  });

  // 2. INPUTAN KAS MANUAL KARYAWAN & ADMIN (Tabel cashflow_entries)
  (state.cashflowEntries || []).forEach((c) => {
    if (!c.date || !c.date.startsWith(monthStr)) return;
    if (isEmployee && c.employeeId !== employeeId) return;

    const emp = c.employeeId ? getEmployeeById(c.employeeId) : null;
    const actorName = c.createdByName || emp?.name || (c.sourceRole === 'ADMIN' ? 'Admin / Owner' : 'Karyawan');
    const timeLabel = c.createdAt ? String(c.createdAt).slice(11, 16) : '';

    rows.push({
      id: c.id,
      rawId: c.id,
      date: c.date,
      time: timeLabel,
      entryType: c.entryType,
      sourceRole: c.sourceRole,
      sourceOrigin: 'MANUAL_CASHFLOW',
      sourceBadge: c.sourceRole === 'EMPLOYEE' ? '👤 Karyawan • Input Kas' : '👑 Admin • Input Kas',
      category: c.category,
      division: c.division || 'UMUM',
      paymentMethod: c.paymentMethod || 'TUNAI',
      amount: Number(c.amount) || 0,
      actorName,
      description: c.description || '-',
      adminNote: c.adminNote || '',
      status: c.status || 'APPROVED',
      editable: true
    });
  });

  // 3. LEMBUR KARYAWAN (Inputan Karyawan, ACC oleh Admin)
  if (!isEmployee) {
    (state.overtimes || []).forEach((o) => {
      if (!o.date || !o.date.startsWith(monthStr)) return;
      if (o.status === 'REJECTED') return;
      const amt = Number(o.totalPay) || 0;
      if (amt <= 0) return;
      const emp = getEmployeeById(o.employeeId);

      rows.push({
        id: `ot_${o.id}`,
        date: o.date,
        time: '',
        entryType: 'OUT',
        sourceRole: 'EMPLOYEE',
        sourceOrigin: 'LEMBUR',
        sourceBadge: '👤 Karyawan • Lembur',
        category: 'Upah Lembur Karyawan',
        division: emp?.division || (o.mode === 'LIVE' ? 'LGS GRAFIS' : 'PERCETAKAN'),
        paymentMethod: 'TRANSFER',
        amount: amt,
        actorName: emp ? emp.name : o.employeeId,
        description: `${o.overtimeType} (${o.quantity} ${o.unit} × ${formatRupiah(o.rate)})${o.note ? ` — ${o.note}` : ''}`,
        status: o.status === 'APPROVED' ? 'APPROVED' : 'PENDING',
        editable: false
      });
    });

    // 4. PINJAMAN / KASBON KARYAWAN (Inputan Admin -> Kas Keluar; Cicilan/Potongan -> Kas Masuk)
    (state.loans || []).forEach((l) => {
      if (!l.date || !l.date.startsWith(monthStr)) return;
      const emp = getEmployeeById(l.employeeId);
      const empName = emp ? emp.name : l.employeeId;
      const amt = Number(l.amount) || 0;
      const paid = Math.max(0, amt - (Number(l.remaining) || 0));

      if (amt > 0) {
        rows.push({
          id: `loan_out_${l.id}`,
          date: l.date,
          time: '',
          entryType: 'OUT',
          sourceRole: 'ADMIN',
          sourceOrigin: 'KASBON',
          sourceBadge: '👑 Admin • Kasbon',
          category: 'Pencairan Pinjaman / Kasbon',
          division: emp?.division || 'UMUM',
          paymentMethod: 'TUNAI',
          amount: amt,
          actorName: empName,
          description: `Kasbon ${empName}${l.note ? ` — ${l.note}` : ''}`,
          status: 'APPROVED',
          editable: false
        });
      }

      if (paid > 0) {
        rows.push({
          id: `loan_in_${l.id}`,
          date: l.date,
          time: '',
          entryType: 'IN',
          sourceRole: 'ADMIN',
          sourceOrigin: 'KASBON_BAYAR',
          sourceBadge: '👑 Admin • Cicilan Kasbon',
          category: 'Pengembalian / Potong Kasbon',
          division: emp?.division || 'UMUM',
          paymentMethod: 'TRANSFER',
          amount: paid,
          actorName: empName,
          description: `Pembayaran/potongan kasbon ${empName} (Sisa: ${formatRupiah(l.remaining)})`,
          status: 'APPROVED',
          editable: false
        });
      }
    });

    // 5. BONUS OWNER PER PERIODE (Inputan Admin di Payroll)
    Object.entries(state.payrollBonuses || {}).forEach(([compositeKey, val]) => {
      if (compositeKey.startsWith('ABSENT_')) return;
      const bonusMonth = parseBonusPeriodMonth(compositeKey);
      if (bonusMonth !== monthStr) return;
      const amt = Number(val?.amount) || 0;
      if (amt <= 0) return;

      const parts = compositeKey.split('_');
      const empId = parts.slice(2).join('_');
      const emp = getEmployeeById(empId);
      const periodLabel = parts[1] || 'FULL';

      rows.push({
        id: `bonus_${compositeKey}`,
        date: `${monthStr}-01`,
        time: '',
        entryType: 'OUT',
        sourceRole: 'ADMIN',
        sourceOrigin: 'BONUS',
        sourceBadge: '👑 Admin • Bonus Payroll',
        category: 'Bonus Karyawan',
        division: emp?.division || 'UMUM',
        paymentMethod: 'TRANSFER',
        amount: amt,
        actorName: emp ? emp.name : empId,
        description: `Bonus Periode ${periodLabel} — ${emp ? emp.name : empId}${val?.note ? ` (${val.note})` : ''}`,
        status: 'APPROVED',
        editable: false
      });
    });
  }

  // Hitung Saldo Berjalan (Running Balance) secara kronologis dari terlama ke terbaru untuk transaksi sah/ACC
  rows.sort((a, b) => {
    const cmpDate = (a.date || '').localeCompare(b.date || '');
    if (cmpDate !== 0) return cmpDate;
    const cmpTime = (a.time || '').localeCompare(b.time || '');
    if (cmpTime !== 0) return cmpTime;
    return String(a.id).localeCompare(String(b.id));
  });

  let running = 0;
  let seq = 0;
  rows.forEach((r) => {
    seq += 1;
    r.seqNo = seq;
    if (r.status === 'APPROVED') {
      running += r.entryType === 'IN' ? r.amount : -r.amount;
      r.runningBalance = running;
    } else {
      r.runningBalance = null;
    }
  });

  // Tampilkan terbaru di atas agar cepat dipantau secara real-time (dengan nomor & saldo berjalan kronologis tetap akurat)
  rows.reverse();

  return rows;
}

export function renderArusKas(container, ctx) {
  cleanupArusKas();

  const isAdmin = ctx.activeUser.role === 'ADMIN';
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  const isEmployee = !isAdmin;
  const PAGE_SIZE = 50;

  let monthFilter = currentMonthISO();
  let typeFilter = 'ALL'; // ALL | IN | OUT
  let sourceFilter = 'ALL'; // ALL | EMPLOYEE | ADMIN
  let divisionFilter = 'ALL'; // ALL | UMUM | PERCETAKAN | LGS GRAFIS | NAYLLA ID
  let statusFilter = isAdmin ? 'APPROVED' : 'ALL'; // APPROVED | PENDING | ALL
  let searchQuery = '';
  let currentPage = 1;
  let realtimeState = 'CONNECTING';
  let lastUpdatedText = new Date().toLocaleTimeString('id-ID');

  function getRealtimeBadgeHtml() {
    if (realtimeState === 'SUBSCRIBED') {
      return `<span class="rt-pill rt-live"><span class="rt-dot"></span> LIVE REAL-TIME • ${lastUpdatedText}</span>`;
    }
    if (realtimeState === 'LOCAL_LIVE') {
      return `<span class="rt-pill rt-live"><span class="rt-dot"></span> REAL-TIME LOKAL • ${lastUpdatedText}</span>`;
    }
    return `<span class="rt-pill rt-sync">● AUTO-SYNC • ${lastUpdatedText}</span>`;
  }

  function updateRealtimePillOnly() {
    const pillSlot = container.querySelector('#cfRealtimeSlot');
    if (pillSlot) pillSlot.innerHTML = getRealtimeBadgeHtml();
  }

  function draw() {
    const state = getState();
    const myEmp = isEmployee ? getEmployeeById(ctx.activeUser.employeeId) : null;
    const allRows = buildUnifiedCashflowLedger(state, monthFilter, {
      isEmployee,
      employeeId: ctx.activeUser.employeeId
    });

    const approvedRows = allRows.filter((r) => r.status === 'APPROVED');
    const pendingCashflowEntries = allRows.filter(
      (r) => r.sourceOrigin === 'MANUAL_CASHFLOW' && r.status === 'PENDING'
    );
    const pendingOvertimeRows = allRows.filter(
      (r) => r.sourceOrigin === 'LEMBUR' && r.status === 'PENDING'
    );

    const totalIn = approvedRows.filter((r) => r.entryType === 'IN').reduce((s, r) => s + r.amount, 0);
    const totalOut = approvedRows.filter((r) => r.entryType === 'OUT').reduce((s, r) => s + r.amount, 0);
    const netCash = totalIn - totalOut;

    const inFromEmployee = approvedRows
      .filter((r) => r.entryType === 'IN' && r.sourceRole === 'EMPLOYEE')
      .reduce((s, r) => s + r.amount, 0);
    const inFromAdmin = approvedRows
      .filter((r) => r.entryType === 'IN' && r.sourceRole === 'ADMIN')
      .reduce((s, r) => s + r.amount, 0);
    const outFromEmployee = approvedRows
      .filter((r) => r.entryType === 'OUT' && r.sourceRole === 'EMPLOYEE')
      .reduce((s, r) => s + r.amount, 0);
    const outFromAdmin = approvedRows
      .filter((r) => r.entryType === 'OUT' && r.sourceRole === 'ADMIN')
      .reduce((s, r) => s + r.amount, 0);

    // Breakdown per kategori utama (Admin)
    const inShopee = approvedRows
      .filter((r) => r.category === 'Omset Live Shopee')
      .reduce((s, r) => s + r.amount, 0);
    const inTiktok = approvedRows
      .filter((r) => r.category === 'Omset Live TikTok')
      .reduce((s, r) => s + r.amount, 0);
    const inManualAdmin = approvedRows
      .filter((r) => r.entryType === 'IN' && r.sourceOrigin === 'MANUAL_CASHFLOW' && r.sourceRole === 'ADMIN')
      .reduce((s, r) => s + r.amount, 0);
    const inManualEmp = approvedRows
      .filter((r) => r.entryType === 'IN' && r.sourceOrigin === 'MANUAL_CASHFLOW' && r.sourceRole === 'EMPLOYEE')
      .reduce((s, r) => s + r.amount, 0);
    const inLoanPaid = approvedRows
      .filter((r) => r.sourceOrigin === 'KASBON_BAYAR')
      .reduce((s, r) => s + r.amount, 0);

    const outManualAdmin = approvedRows
      .filter((r) => r.entryType === 'OUT' && r.sourceOrigin === 'MANUAL_CASHFLOW' && r.sourceRole === 'ADMIN')
      .reduce((s, r) => s + r.amount, 0);
    const outManualEmp = approvedRows
      .filter((r) => r.entryType === 'OUT' && r.sourceOrigin === 'MANUAL_CASHFLOW' && r.sourceRole === 'EMPLOYEE')
      .reduce((s, r) => s + r.amount, 0);
    const outOvertime = approvedRows
      .filter((r) => r.sourceOrigin === 'LEMBUR')
      .reduce((s, r) => s + r.amount, 0);
    const outLoan = approvedRows
      .filter((r) => r.sourceOrigin === 'KASBON')
      .reduce((s, r) => s + r.amount, 0);
    const outBonus = approvedRows
      .filter((r) => r.sourceOrigin === 'BONUS')
      .reduce((s, r) => s + r.amount, 0);

    // Proyeksi Gaji Pokok (Admin) — memakai gaji pokok setelah potongan tidak masuk/½ hari agar tidak dobel hitung lembur & bonus
    let estBaseSalaryAfterDeduction = 0;
    let estPayrollNet = 0;
    if (isAdmin) {
      const payrollRows = calculateAllPayroll(monthFilter, 'FULL', 'ALL');
      estPayrollNet = payrollRows.reduce((s, r) => s + r.netPay, 0);
      estBaseSalaryAfterDeduction = payrollRows.reduce(
        (s, r) => s + Math.max(0, r.basePeriodSalary - r.totalAttendanceDeduction),
        0
      );
    }
    const projectedAfterSalary = netCash - estBaseSalaryAfterDeduction;

    // Filter tabel mutasi
    const q = searchQuery.trim().toLowerCase();
    const filtered = allRows.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && r.entryType !== typeFilter) return false;
      if (sourceFilter !== 'ALL' && r.sourceRole !== sourceFilter) return false;
      if (divisionFilter !== 'ALL' && r.division !== divisionFilter) return false;
      if (q) {
        const hay = `${r.actorName} ${r.category} ${r.description} ${r.division} ${r.sourceBadge}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const startIdx = (currentPage - 1) * PAGE_SIZE;
    const pageRows = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    const pendingTotalNominal = pendingCashflowEntries.reduce((s, r) => s + r.amount, 0);
    const pendingOtNominal = pendingOvertimeRows.reduce((s, r) => s + r.amount, 0);

    const pct = (val, denom) => (denom > 0 ? Math.min(100, Math.round((val / denom) * 100)) : 0);

    container.innerHTML = `
      <div class="stack">
        <!-- Header Status Real-Time + Tombol Input Cepat -->
        <div class="card" style="background:linear-gradient(135deg,#062f4f 0%,#0369a1 52%,#059669 100%);color:#fff;border:none;">
          <div class="row-between" style="gap:12px;">
            <div>
              <div class="row" style="gap:8px;margin-bottom:4px;">
                <span id="cfRealtimeSlot">${getRealtimeBadgeHtml()}</span>
                <span style="font-size:11.5px;color:#d1fae5;font-weight:600;">Periode ${monthFilter}</span>
              </div>
              <h2 style="font-size:20px;font-weight:800;margin:0;">
                ${isAdmin ? '📒 Buku Kas Umum — Real-Time (Karyawan + Admin)' : '🧾 Input Setoran & Pengeluaran Operasional'}
              </h2>
              <p style="font-size:12px;color:#e0f2fe;margin-top:3px;">
                ${
                  isAdmin
                    ? 'Pencatatan Debet (Masuk), Kredit (Keluar), dan Saldo Berjalan otomatis dari Omset Live Shopee & TikTok, Lembur, Kasbon, Bonus, serta inputan Kas Karyawan & Admin.'
                    : 'Catat setoran tunai/COD atau belanja operasional harian Anda. Inputan otomatis masuk ke Buku Kas Umum Owner untuk diverifikasi.'
                }
              </p>
            </div>
            <div class="row" style="gap:8px;">
              ${
                !isReadOnly
                  ? `
                <button id="btnAddCashIn" class="btn btn-sm" style="background:#ecfdf5;color:#065f46;border-color:#6ee7b7;font-weight:700;">
                  ＋ ${isAdmin ? 'Kas Masuk' : 'Lapor Setoran'}
                </button>
                <button id="btnAddCashOut" class="btn btn-sm" style="background:#fef2f2;color:#991b1b;border-color:#fca5a5;font-weight:700;">
                  − ${isAdmin ? 'Kas Keluar' : 'Lapor Pengeluaran'}
                </button>
              `
                  : ''
              }
              <button id="btnManualRefreshCf" class="btn btn-sm" style="background:rgba(255,255,255,0.18);color:#fff;border-color:rgba(255,255,255,0.35);">
                🔄 Sync
              </button>
            </div>
          </div>
        </div>

        ${
          isCashflowTableMissing()
            ? `
          <div class="alert alert-warn">
            <span>⚠️</span>
            <div>
              <strong>Tabel <code>cashflow_entries</code> belum dibuat di Supabase:</strong>
              Data arus kas otomatis (Omset Live Shopee/TikTok, Lembur, Kasbon, Bonus) <strong>tetap tampil normal</strong>.
              Untuk mengaktifkan input transaksi manual Admin &amp; Karyawan + index skala 100 karyawan, jalankan skrip
              <strong><code>supabase/add_cashflow_and_scale_100.sql</code></strong> di Supabase Dashboard → SQL Editor.
            </div>
          </div>
        `
            : ''
        }

        ${
          isAdmin && (pendingCashflowEntries.length > 0 || pendingOvertimeRows.length > 0)
            ? `
          <div class="alert alert-warn" style="justify-content:space-between;align-items:center;">
            <div class="row" style="gap:10px;align-items:flex-start;">
              <span>🔔</span>
              <div>
                <strong>Menunggu Verifikasi Admin:</strong>
                ${
                  pendingCashflowEntries.length > 0
                    ? `<strong>${pendingCashflowEntries.length}</strong> inputan kas karyawan (${formatRupiah(pendingTotalNominal)})`
                    : ''
                }
                ${pendingCashflowEntries.length > 0 && pendingOvertimeRows.length > 0 ? ' • ' : ''}
                ${
                  pendingOvertimeRows.length > 0
                    ? `<strong>${pendingOvertimeRows.length}</strong> lembur pending (${formatRupiah(pendingOtNominal)})`
                    : ''
                }
              </div>
            </div>
            ${
              pendingCashflowEntries.length > 0
                ? `<button id="btnQuickPendingFilter" class="btn btn-warning btn-xs">Lihat ${pendingCashflowEntries.length} Pending →</button>`
                : ''
            }
          </div>
        `
            : ''
        }

        ${
          isAdmin
            ? `
          <!-- 4 KARTU KPI ARUS KAS ADMIN -->
          <div class="grid grid-4">
            <div class="card">
              <div class="kpi-label">▲ Total Kas Masuk (Sah)</div>
              <div class="kpi-value" style="font-size:20px;color:var(--success);">${formatRupiah(totalIn)}</div>
              <div class="kpi-hint">Karyawan: <strong>${formatRupiah(inFromEmployee)}</strong> • Admin: <strong>${formatRupiah(inFromAdmin)}</strong></div>
            </div>
            <div class="card">
              <div class="kpi-label">▼ Total Kas Keluar (Sah)</div>
              <div class="kpi-value" style="font-size:20px;color:var(--danger);">${formatRupiah(totalOut)}</div>
              <div class="kpi-hint">Karyawan: <strong>${formatRupiah(outFromEmployee)}</strong> • Admin: <strong>${formatRupiah(outFromAdmin)}</strong></div>
            </div>
            <div class="card" style="background:${netCash >= 0 ? '#ecfdf5' : '#fef2f2'};border-color:${netCash >= 0 ? '#6ee7b7' : '#fca5a5'};">
              <div class="kpi-label" style="color:${netCash >= 0 ? '#065f46' : '#991b1b'};">💰 Saldo Arus Kas Bersih</div>
              <div class="kpi-value" style="font-size:20px;color:${netCash >= 0 ? '#059669' : '#dc2626'};">${netCash < 0 ? '- ' : ''}${formatRupiah(Math.abs(netCash))}</div>
              <div class="kpi-hint">${approvedRows.length} transaksi sah tercatat bulan ini</div>
            </div>
            <div class="card">
              <div class="kpi-label">🧮 Proyeksi Setelah Gaji Pokok</div>
              <div class="kpi-value" style="font-size:20px;color:${projectedAfterSalary >= 0 ? 'var(--primary)' : 'var(--danger)'};">${projectedAfterSalary < 0 ? '- ' : ''}${formatRupiah(Math.abs(projectedAfterSalary))}</div>
              <div class="kpi-hint">Est. Gaji Pokok: <strong>${formatRupiah(estBaseSalaryAfterDeduction)}</strong> (Net Payroll: ${formatRupiah(estPayrollNet)})</div>
            </div>
          </div>

          <!-- BREAKDOWN SUMBER KAS MASUK VS KAS KELUAR -->
          <div class="grid grid-2">
            <div class="card">
              <div class="card-header">
                <div>
                  <div class="card-title">📥 Rincian Sumber Kas Masuk</div>
                  <div class="card-sub">Gabungan inputan Karyawan Live &amp; pemasukan Admin</div>
                </div>
                <span class="badge badge-green">${formatRupiah(totalIn)}</span>
              </div>
              <div class="bar-chart">
                <div>
                  <div class="bar-row-head"><span>🟠 Omset Live Shopee (Karyawan)</span><span>${formatRupiah(inShopee)} (${pct(inShopee, totalIn)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(inShopee, totalIn)}%;background:#ee4d2d;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>⚫ Omset Live TikTok (Karyawan)</span><span>${formatRupiah(inTiktok)} (${pct(inTiktok, totalIn)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(inTiktok, totalIn)}%;background:#0f172a;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>👑 Pemasukan Manual Admin</span><span>${formatRupiah(inManualAdmin)} (${pct(inManualAdmin, totalIn)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(inManualAdmin, totalIn)}%;background:#059669;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>👤 Setoran / Kas Masuk Karyawan (ACC)</span><span>${formatRupiah(inManualEmp)} (${pct(inManualEmp, totalIn)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(inManualEmp, totalIn)}%;background:#0284c7;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>🏦 Cicilan / Potongan Kasbon</span><span>${formatRupiah(inLoanPaid)} (${pct(inLoanPaid, totalIn)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(inLoanPaid, totalIn)}%;background:#0d9488;"></div></div>
                </div>
              </div>
            </div>

            <div class="card">
              <div class="card-header">
                <div>
                  <div class="card-title">📤 Rincian Sumber Kas Keluar</div>
                  <div class="card-sub">Operasional Admin, Karyawan, Lembur ACC, Kasbon &amp; Bonus</div>
                </div>
                <span class="badge badge-red">${formatRupiah(totalOut)}</span>
              </div>
              <div class="bar-chart">
                <div>
                  <div class="bar-row-head"><span>👑 Pengeluaran Manual Admin</span><span>${formatRupiah(outManualAdmin)} (${pct(outManualAdmin, totalOut)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(outManualAdmin, totalOut)}%;background:#dc2626;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>👤 Pengeluaran Operasional Karyawan (ACC)</span><span>${formatRupiah(outManualEmp)} (${pct(outManualEmp, totalOut)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(outManualEmp, totalOut)}%;background:#f97316;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>⏱️ Upah Lembur Karyawan (ACC)</span><span>${formatRupiah(outOvertime)} (${pct(outOvertime, totalOut)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(outOvertime, totalOut)}%;background:#d97706;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>🏦 Pencairan Kasbon / Pinjaman</span><span>${formatRupiah(outLoan)} (${pct(outLoan, totalOut)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(outLoan, totalOut)}%;background:#7c3aed;"></div></div>
                </div>
                <div>
                  <div class="bar-row-head"><span>🎁 Bonus Owner (Payroll)</span><span>${formatRupiah(outBonus)} (${pct(outBonus, totalOut)}%)</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct(outBonus, totalOut)}%;background:#0284c7;"></div></div>
                </div>
              </div>
            </div>
          </div>
        `
            : `
          <!-- RINGKASAN PRIBADI KARYAWAN -->
          <div class="grid grid-3">
            <div class="card">
              <div class="kpi-label">📥 Total Pemasukan / Omset Saya (ACC)</div>
              <div class="kpi-value" style="font-size:20px;color:var(--success);">${formatRupiah(totalIn)}</div>
              <div class="kpi-hint">${isLiveEmployee(myEmp) ? 'Termasuk Omset Live Shopee & TikTok + Setoran ACC' : 'Setoran / pemasukan operasional disetujui'}</div>
            </div>
            <div class="card">
              <div class="kpi-label">📤 Pengeluaran Operasional Saya (ACC)</div>
              <div class="kpi-value" style="font-size:20px;color:var(--danger);">${formatRupiah(totalOut)}</div>
              <div class="kpi-hint">Belanja operasional yang sudah disetujui Admin</div>
            </div>
            <div class="card">
              <div class="kpi-label">⏳ Menunggu Verifikasi Admin</div>
              <div class="kpi-value" style="font-size:20px;color:#d97706;">${pendingCashflowEntries.length} Item</div>
              <div class="kpi-hint">Total: ${formatRupiah(pendingTotalNominal)}</div>
            </div>
          </div>
        `
        }

        <!-- TABEL MUTASI ARUS KAS (TERPAGINASI 50 BARIS/HALAMAN — SIAP 100+ KARYAWAN) -->
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">📒 ${isAdmin ? 'Tabel Buku Kas Umum (BKU — Real-Time)' : 'Riwayat Inputan Kas & Omset Saya'}</div>
              <div class="card-sub">Menampilkan <strong>${filtered.length}</strong> transaksi pada filter aktif (Halaman ${currentPage} dari ${totalPages})</div>
            </div>
            <div class="row" style="gap:6px;">
              <input type="month" id="cfMonth" class="form-control" style="width:auto;" value="${monthFilter}" />
              <select id="cfType" class="form-control" style="width:auto;">
                <option value="ALL" ${typeFilter === 'ALL' ? 'selected' : ''}>Semua Arus</option>
                <option value="IN" ${typeFilter === 'IN' ? 'selected' : ''}>▲ Debet / Masuk</option>
                <option value="OUT" ${typeFilter === 'OUT' ? 'selected' : ''}>▼ Kredit / Keluar</option>
              </select>
              ${
                isAdmin
                  ? `
                <select id="cfSource" class="form-control" style="width:auto;">
                  <option value="ALL" ${sourceFilter === 'ALL' ? 'selected' : ''}>Semua Sumber</option>
                  <option value="EMPLOYEE" ${sourceFilter === 'EMPLOYEE' ? 'selected' : ''}>👤 Inputan Karyawan</option>
                  <option value="ADMIN" ${sourceFilter === 'ADMIN' ? 'selected' : ''}>👑 Inputan Admin</option>
                </select>
                <select id="cfDivision" class="form-control" style="width:auto;">
                  <option value="ALL" ${divisionFilter === 'ALL' ? 'selected' : ''}>Semua Divisi</option>
                  <option value="UMUM" ${divisionFilter === 'UMUM' ? 'selected' : ''}>Umum</option>
                  <option value="PERCETAKAN" ${divisionFilter === 'PERCETAKAN' ? 'selected' : ''}>Percetakan</option>
                  <option value="LGS GRAFIS" ${divisionFilter === 'LGS GRAFIS' ? 'selected' : ''}>Studio LGS GRAFIS</option>
                  <option value="NAYLLA ID" ${divisionFilter === 'NAYLLA ID' ? 'selected' : ''}>Studio NAYLLA ID</option>
                </select>
              `
                  : ''
              }
              <select id="cfStatus" class="form-control" style="width:auto;">
                <option value="APPROVED" ${statusFilter === 'APPROVED' ? 'selected' : ''}>✅ Sah / ACC</option>
                <option value="PENDING" ${statusFilter === 'PENDING' ? 'selected' : ''}>⏳ Menunggu ACC</option>
                <option value="ALL" ${statusFilter === 'ALL' ? 'selected' : ''}>Semua Status</option>
              </select>
              ${
                isAdmin
                  ? `<button id="btnPrintBku" class="btn btn-secondary btn-sm">🖨️ Cetak BKU</button>
                     <button id="btnExportCf" class="btn btn-success btn-sm">📥 Export Excel</button>`
                  : ''
              }
            </div>
          </div>

          <div class="row-between" style="margin-bottom:12px;">
            <input type="text" id="cfSearch" class="form-control" style="max-width:340px;" placeholder="🔍 Cari karyawan, kategori, uraian..." value="${escapeHtml(searchQuery)}" />
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>No</th>
                  <th>Tanggal</th>
                  <th>Uraian / Sumber</th>
                  <th class="num">Debet (Masuk)</th>
                  <th class="num">Kredit (Keluar)</th>
                  <th class="num">Saldo Berjalan</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${
                  pageRows.length === 0
                    ? `<tr><td colspan="8" style="text-align:center;padding:28px;color:var(--text-muted);">Belum ada mutasi Buku Kas Umum untuk filter ini.</td></tr>`
                    : pageRows
                        .map((r) => {
                          const statusBadge =
                            r.status === 'APPROVED'
                              ? '<span class="badge badge-green">Sah / ACC</span>'
                              : r.status === 'PENDING'
                              ? '<span class="badge badge-amber">Menunggu ACC</span>'
                              : '<span class="badge badge-red">Ditolak</span>';
                          const canApprove = !isReadOnly && isAdmin && r.editable && r.status === 'PENDING';
                          const canDelete =
                            !isReadOnly &&
                            r.editable &&
                            (isAdmin || (isEmployee && r.sourceRole === 'EMPLOYEE' && r.status === 'PENDING'));
                          const saldoHtml =
                            r.runningBalance === null
                              ? '<span style="color:var(--text-muted);font-weight:500;">—</span>'
                              : `<span style="color:${r.runningBalance >= 0 ? '#0369a1' : 'var(--danger)'};">${r.runningBalance < 0 ? '- ' : ''}${formatRupiah(Math.abs(r.runningBalance))}</span>`;

                          return `
                            <tr>
                              <td style="font-size:12px;color:var(--text-muted);font-weight:700;">#${r.seqNo}</td>
                              <td style="white-space:nowrap;">
                                <strong>${r.date}</strong>
                                ${r.time ? `<div style="font-size:10.5px;color:var(--text-muted);">${r.time}</div>` : ''}
                              </td>
                              <td style="max-width:310px;">
                                <div class="row" style="gap:5px;margin-bottom:2px;">
                                  <span style="font-size:11px;font-weight:700;color:${r.sourceRole === 'EMPLOYEE' ? '#0369a1' : '#065f46'};">${r.sourceBadge}</span>
                                  <span class="badge badge-slate">${escapeHtml(r.division)}</span>
                                  <span style="font-size:10.5px;color:var(--text-muted);">${escapeHtml(r.paymentMethod)}</span>
                                </div>
                                <div><strong>${escapeHtml(r.category)}</strong> — <span style="font-size:12px;">${escapeHtml(r.actorName)}</span></div>
                                <div style="font-size:11.5px;color:#475569;margin-top:2px;">${escapeHtml(r.description)}</div>
                                ${r.adminNote ? `<div style="font-size:11px;color:#0369a1;margin-top:2px;">Catatan Admin: ${escapeHtml(r.adminNote)}</div>` : ''}
                              </td>
                              <td class="num" style="color:var(--success);white-space:nowrap;">
                                ${r.entryType === 'IN' ? formatRupiah(r.amount) : '<span style="color:#cbd5e1;">-</span>'}
                              </td>
                              <td class="num" style="color:var(--danger);white-space:nowrap;">
                                ${r.entryType === 'OUT' ? formatRupiah(r.amount) : '<span style="color:#cbd5e1;">-</span>'}
                              </td>
                              <td class="num" style="white-space:nowrap;">${saldoHtml}</td>
                              <td>${statusBadge}</td>
                              <td>
                                <div class="row" style="gap:4px;flex-wrap:nowrap;">
                                  ${canApprove ? `<button class="btn btn-success btn-xs" data-cf-acc="${r.rawId}" title="Setujui masuk Buku Kas Umum">✓ ACC</button>` : ''}
                                  ${canApprove ? `<button class="btn btn-danger btn-xs" data-cf-rej="${r.rawId}" title="Tolak inputan">✕</button>` : ''}
                                  ${canDelete ? `<button class="btn btn-secondary btn-xs" data-cf-del="${r.rawId}" title="Hapus transaksi">🗑️</button>` : ''}
                                  ${!canApprove && !canDelete ? `<span style="font-size:11px;color:var(--text-muted);">${isReadOnly ? 'Lihat Saja' : 'Otomatis'}</span>` : ''}
                                </div>
                              </td>
                            </tr>
                          `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>

          ${
            filtered.length > PAGE_SIZE
              ? `
            <div class="row-between" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
              <span style="font-size:12px;color:var(--text-muted);">
                Menampilkan ${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, filtered.length)} dari ${filtered.length} transaksi
              </span>
              <div class="row" style="gap:6px;">
                <button id="cfPrevPage" class="btn btn-secondary btn-xs" ${currentPage <= 1 ? 'disabled' : ''}>◀ Sebelumnya</button>
                <span style="font-size:12px;font-weight:700;padding:0 6px;">${currentPage} / ${totalPages}</span>
                <button id="cfNextPage" class="btn btn-secondary btn-xs" ${currentPage >= totalPages ? 'disabled' : ''}>Berikutnya ▶</button>
              </div>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    // Listeners filter
    container.querySelector('#cfMonth')?.addEventListener('change', async (e) => {
      monthFilter = e.target.value || currentMonthISO();
      currentPage = 1;
      try {
        await ensureMonthLoaded(monthFilter);
      } catch (err) {
        ctx.toast(err.message || 'Gagal memuat data bulan tersebut.', 'error');
      }
      draw();
    });

    container.querySelector('#cfType')?.addEventListener('change', (e) => {
      typeFilter = e.target.value;
      currentPage = 1;
      draw();
    });

    container.querySelector('#cfSource')?.addEventListener('change', (e) => {
      sourceFilter = e.target.value;
      currentPage = 1;
      draw();
    });

    container.querySelector('#cfDivision')?.addEventListener('change', (e) => {
      divisionFilter = e.target.value;
      currentPage = 1;
      draw();
    });

    container.querySelector('#cfStatus')?.addEventListener('change', (e) => {
      statusFilter = e.target.value;
      currentPage = 1;
      draw();
    });

    container.querySelector('#cfSearch')?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      currentPage = 1;
      draw();
      const inp = container.querySelector('#cfSearch');
      inp?.focus();
      inp?.setSelectionRange(searchQuery.length, searchQuery.length);
    });

    container.querySelector('#btnQuickPendingFilter')?.addEventListener('click', () => {
      statusFilter = 'PENDING';
      sourceFilter = 'EMPLOYEE';
      currentPage = 1;
      draw();
    });

    container.querySelector('#cfPrevPage')?.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        draw();
      }
    });

    container.querySelector('#cfNextPage')?.addEventListener('click', () => {
      if (currentPage < totalPages) {
        currentPage++;
        draw();
      }
    });

    // Tombol Input Kas Masuk / Keluar
    container.querySelector('#btnAddCashIn')?.addEventListener('click', () => openCashflowModal('IN'));
    container.querySelector('#btnAddCashOut')?.addEventListener('click', () => openCashflowModal('OUT'));

    // Sync Manual
    container.querySelector('#btnManualRefreshCf')?.addEventListener('click', async () => {
      const btn = container.querySelector('#btnManualRefreshCf');
      if (btn) btn.disabled = true;
      try {
        if (isCloudMode()) {
          await syncFromSupabase(isAdmin);
          await ensureMonthLoaded(monthFilter);
        }
        lastUpdatedText = new Date().toLocaleTimeString('id-ID');
        ctx.toast('Data Arus Kas terbaru berhasil disinkronkan.', 'success');
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal menyinkronkan data.', 'error');
        if (btn) btn.disabled = false;
      }
    });

    // Approval Admin
    container.querySelectorAll('[data-cf-acc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-cf-acc');
        try {
          await updateCashflowStatus(id, 'APPROVED', 'Disetujui Admin');
          ctx.toast('Transaksi disetujui & langsung masuk saldo Arus Kas!', 'success');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menyetujui transaksi.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-cf-rej]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-cf-rej');
        const reason = prompt('Alasan penolakan (opsional):', '') ?? '';
        try {
          await updateCashflowStatus(id, 'REJECTED', reason);
          ctx.toast('Transaksi ditolak.', 'warn');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menolak transaksi.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-cf-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-cf-del');
        if (!confirm('Hapus catatan transaksi kas ini?')) return;
        try {
          await deleteCashflowEntry(id);
          ctx.toast('Transaksi kas dihapus.', 'warn');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menghapus transaksi.', 'error');
        }
      });
    });

    // Cetak Buku Kas Umum (A4 / PDF siap tanda tangan Owner)
    container.querySelector('#btnPrintBku')?.addEventListener('click', () => {
      const chrono = [...filtered].reverse();
      const sumDebet = chrono.filter((r) => r.entryType === 'IN').reduce((s, r) => s + r.amount, 0);
      const sumKredit = chrono.filter((r) => r.entryType === 'OUT').reduce((s, r) => s + r.amount, 0);
      const sumSaldo = sumDebet - sumKredit;
      const win = window.open('', '_blank', 'width=960,height=720');
      if (!win) {
        ctx.toast('Popup diblokir browser. Izinkan popup untuk mencetak Buku Kas Umum.', 'warn');
        return;
      }
      win.document.write(`<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8" />
        <title>Buku Kas Umum — ${state.settings.companyName} (${monthFilter})</title>
        <style>
          body { font-family: Arial, sans-serif; color: #0f172a; padding: 24px; font-size: 12px; }
          h1 { margin: 0; font-size: 18px; }
          .sub { color: #475569; margin: 4px 0 16px; }
          table { width: 100%; border-collapse: collapse; margin-top: 10px; }
          th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; }
          th { background: #f1f5f9; text-align: left; font-size: 11px; text-transform: uppercase; }
          .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
          .tot td { background: #f8fafc; font-weight: 700; }
          .sign { margin-top: 32px; display: flex; justify-content: flex-end; }
          .sign-box { text-align: center; width: 220px; }
          @media print { .no-print { display: none; } }
        </style></head><body>
        <div class="no-print" style="margin-bottom:12px;">
          <button onclick="window.print()" style="padding:8px 16px;background:#0369a1;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">🖨️ Cetak / Simpan PDF</button>
        </div>
        <h1>BUKU KAS UMUM (BKU) — ${escapeHtml(state.settings.companyName)}</h1>
        <div class="sub">Periode: <strong>${escapeHtml(monthFilter)}</strong> • Dicetak: ${new Date().toLocaleString('id-ID')}</div>
        <table>
          <thead>
            <tr>
              <th>No</th><th>Tanggal</th><th>Sumber / Divisi</th><th>Uraian</th>
              <th class="num">Debet (Masuk)</th><th class="num">Kredit (Keluar)</th><th class="num">Saldo Berjalan</th>
            </tr>
          </thead>
          <tbody>
            ${chrono
              .map(
                (r, i) => `<tr>
                  <td>${i + 1}</td>
                  <td style="white-space:nowrap;">${escapeHtml(r.date)}</td>
                  <td>${escapeHtml(r.sourceRole === 'EMPLOYEE' ? 'Karyawan' : 'Admin')} • ${escapeHtml(r.division)}</td>
                  <td><strong>${escapeHtml(r.category)}</strong> (${escapeHtml(r.actorName)})<br/>${escapeHtml(r.description)}</td>
                  <td class="num">${r.entryType === 'IN' ? formatRupiah(r.amount) : '-'}</td>
                  <td class="num">${r.entryType === 'OUT' ? formatRupiah(r.amount) : '-'}</td>
                  <td class="num">${r.runningBalance === null ? '-' : (r.runningBalance < 0 ? '- ' : '') + formatRupiah(Math.abs(r.runningBalance))}</td>
                </tr>`
              )
              .join('')}
            <tr class="tot">
              <td colspan="4" style="text-align:right;">TOTAL PERIODE ${escapeHtml(monthFilter)}</td>
              <td class="num">${formatRupiah(sumDebet)}</td>
              <td class="num">${formatRupiah(sumKredit)}</td>
              <td class="num">${sumSaldo < 0 ? '- ' : ''}${formatRupiah(Math.abs(sumSaldo))}</td>
            </tr>
          </tbody>
        </table>
        <div class="sign"><div class="sign-box">
          <div>Mengetahui, Owner / Admin</div>
          <div style="height:64px;"></div>
          <div><strong>(${escapeHtml(ctx.activeUser.label || 'Owner LGS GRAFIS')})</strong></div>
        </div></div>
      </body></html>`);
      win.document.close();
    });

    // Export Excel (Admin — Format Buku Kas Umum kronologis)
    container.querySelector('#btnExportCf')?.addEventListener('click', () => {
      const chrono = [...filtered].reverse();
      exportToExcel({
        filename: `Buku_Kas_Umum_LGS_GRAFIS_${monthFilter}`,
        sheetName: 'Buku Kas Umum',
        title: `BUKU KAS UMUM (BKU) — LGS GRAFIS (${monthFilter})`,
        headers: ['No', 'Tanggal', 'Sumber', 'Penginput', 'Kategori', 'Divisi', 'Metode', 'Uraian', 'Debet (Masuk)', 'Kredit (Keluar)', 'Saldo Berjalan', 'Status'],
        rows: chrono.map((r, i) => [
          i + 1,
          r.date,
          r.sourceRole === 'EMPLOYEE' ? 'Karyawan' : 'Admin',
          r.actorName,
          r.category,
          r.division,
          r.paymentMethod,
          r.description,
          r.entryType === 'IN' ? r.amount : 0,
          r.entryType === 'OUT' ? r.amount : 0,
          r.runningBalance === null ? '' : r.runningBalance,
          r.status
        ])
      });
      ctx.toast('File Excel Buku Kas Umum berhasil diunduh.', 'success');
    });
  }

  function openCashflowModal(defaultType = 'IN') {
    const myEmp = isEmployee ? getEmployeeById(ctx.activeUser.employeeId) : null;
    const defaultDiv = myEmp?.division || 'UMUM';

    const buildCategoryOptions = (dir) =>
      (CASHFLOW_CATEGORIES[dir] || CASHFLOW_CATEGORIES.OUT)
        .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
        .join('');

    const bodyHtml = `
      <form id="cfForm" class="form-grid">
        <div class="form-group">
          <label class="form-label">Jenis Arus Kas *</label>
          <select name="entryType" id="cfFormType" class="form-control">
            <option value="IN" ${defaultType === 'IN' ? 'selected' : ''}>▲ Kas Masuk (Pemasukan / Setoran)</option>
            <option value="OUT" ${defaultType === 'OUT' ? 'selected' : ''}>▼ Kas Keluar (Pengeluaran / Belanja)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Tanggal Transaksi *</label>
          <input type="date" name="date" class="form-control" value="${todayISO(0)}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Kategori *</label>
          <select name="category" id="cfFormCategory" class="form-control">
            ${buildCategoryOptions(defaultType)}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Divisi / Unit *</label>
          <select name="division" class="form-control">
            <option value="UMUM" ${defaultDiv === 'UMUM' ? 'selected' : ''}>Umum / Kantor</option>
            <option value="PERCETAKAN" ${defaultDiv === 'PERCETAKAN' ? 'selected' : ''}>Percetakan</option>
            <option value="LGS GRAFIS" ${defaultDiv === 'LGS GRAFIS' ? 'selected' : ''}>Studio 1 — LGS GRAFIS</option>
            <option value="NAYLLA ID" ${defaultDiv === 'NAYLLA ID' ? 'selected' : ''}>Studio 2 — NAYLLA ID</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Metode Pembayaran *</label>
          <select name="paymentMethod" class="form-control">
            <option value="TUNAI">💵 Tunai / Cash</option>
            <option value="TRANSFER">🏦 Transfer Bank</option>
            <option value="EWALLET">📱 E-Wallet / Saldo Marketplace</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Nominal (Rp) *</label>
          <input type="number" inputmode="numeric" name="amount" id="cfFormAmount" class="form-control" min="100" step="1000" placeholder="Contoh: 250000" required />
          <div id="cfFormAmountPreview" class="form-hint">Rp 0</div>
        </div>
        <div class="form-group full">
          <label class="form-label">Keterangan Detail *</label>
          <textarea name="description" class="form-control" rows="2" required placeholder="Contoh: DP Yasin 150 pcs a.n. Ibu Sari / Beli lakban & plastik packing studio..."></textarea>
        </div>
        ${
          isEmployee
            ? `
          <div class="form-group full">
            <div class="alert alert-info" style="margin:0;">
              <span>ℹ️</span>
              <div>Inputan Anda akan tercatat dengan status <strong>Menunggu ACC</strong> dan langsung muncul di dashboard Arus Kas Admin secara real-time.</div>
            </div>
          </div>
        `
            : ''
        }
      </form>
    `;

    ctx.openModal({
      title:
        defaultType === 'IN'
          ? isAdmin
            ? '▲ Input Kas Masuk (Admin)'
            : '▲ Lapor Setoran / Kas Masuk (Karyawan)'
          : isAdmin
          ? '▼ Input Kas Keluar (Admin)'
          : '▼ Lapor Pengeluaran Operasional (Karyawan)',
      bodyHtml,
      footerHtml: `
        <button class="btn btn-secondary" id="mCancel">Batal</button>
        <button class="btn btn-primary" id="mSave">💾 Simpan Transaksi Kas</button>
      `,
      onMount: (modalEl) => {
        const typeSel = modalEl.querySelector('#cfFormType');
        const catSel = modalEl.querySelector('#cfFormCategory');
        const amtIn = modalEl.querySelector('#cfFormAmount');
        const amtPrev = modalEl.querySelector('#cfFormAmountPreview');

        typeSel.addEventListener('change', () => {
          catSel.innerHTML = buildCategoryOptions(typeSel.value);
        });
        amtIn.addEventListener('input', () => {
          amtPrev.textContent = formatRupiah(Math.max(0, Number(amtIn.value) || 0));
        });

        modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
        modalEl.querySelector('#mSave').addEventListener('click', async () => {
          const fd = new FormData(modalEl.querySelector('#cfForm'));
          const amount = Math.round(Number(fd.get('amount')) || 0);
          const description = String(fd.get('description') || '').trim();
          if (amount <= 0) {
            ctx.toast('Nominal wajib lebih dari Rp 0.', 'error');
            return;
          }
          if (!description) {
            ctx.toast('Mohon isi keterangan transaksi.', 'error');
            return;
          }

          const saveBtn = modalEl.querySelector('#mSave');
          saveBtn.disabled = true;
          saveBtn.textContent = '⏳ Menyimpan...';
          try {
            await createCashflowEntry({
              date: String(fd.get('date')) || todayISO(0),
              entryType: String(fd.get('entryType') || defaultType),
              category: String(fd.get('category') || 'Lainnya'),
              division: String(fd.get('division') || defaultDiv),
              paymentMethod: String(fd.get('paymentMethod') || 'TUNAI'),
              amount,
              description,
              sourceRole: isAdmin ? 'ADMIN' : 'EMPLOYEE',
              employeeId: ctx.activeUser.employeeId || null,
              createdByName: ctx.activeUser.label || (isAdmin ? 'Admin / Owner' : 'Karyawan'),
              status: isAdmin ? 'APPROVED' : 'PENDING'
            });
            lastUpdatedText = new Date().toLocaleTimeString('id-ID');
            ctx.closeModal();
            ctx.toast(
              isAdmin
                ? 'Transaksi Arus Kas berhasil disimpan & langsung terakumulasi!'
                : 'Laporan kas terkirim ke Admin secara real-time (menunggu ACC).',
              'success'
            );
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menyimpan transaksi kas.', 'error');
            saveBtn.disabled = false;
            saveBtn.textContent = '💾 Simpan Transaksi Kas';
          }
        });
      }
    });
  }

  // Aktifkan langganan Realtime (otomatis bersih saat pindah halaman)
  activeUnsubscribe = subscribeCashflowRealtime({
    isAdmin,
    onStatus: (st) => {
      realtimeState = st;
      updateRealtimePillOnly();
    },
    onSynced: () => {
      lastUpdatedText = new Date().toLocaleTimeString('id-ID');
      // Jangan timpa input jika modal sedang terbuka atau user sedang mengetik di kotak pencarian
      const modalOpen = !document.getElementById('modalOverlay')?.classList.contains('hidden');
      const isSearching = document.activeElement?.id === 'cfSearch';
      if (!modalOpen && !isSearching) {
        draw();
      } else {
        updateRealtimePillOnly();
      }
    }
  });

  draw();
}
