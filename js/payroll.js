/**
 * Mesin Perhitungan Payroll LGS GRAFIS
 * - Standar hari kerja: 26 hari / bulan (atau sesuai Pengaturan Admin).
 *   Upah per 1 hari = Gaji Pokok 1 Bulan ÷ 26 hari (contoh: Rp 2.200.000 ÷ 26 = Rp 84.615/hari).
 * - Setiap 1 hari tidak masuk kerja otomatis memotong 1 hari gaji (Gaji ÷ 26).
 * - Setiap 1 kejadian ½ Hari (Auto-Checkout) memotong 0,5 hari gaji.
 * - Periode Bulan Penuh = target 26 hari kerja; Periode 2 Mingguan (P1 / P2) = target 13 hari kerja.
 * - Lembur (APPROVED) & Bonus/Lain-lain Owner menambah gaji; Pinjaman aktif otomatis memotong gaji.
 */

import { getState, getCheckoutDeadlineDate } from './store.js';

export function getDateRangeForPeriod(monthStr, periodType = 'FULL') {
  const [y, m] = monthStr.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const pad = (n) => String(n).padStart(2, '0');

  if (periodType === 'P1') {
    return {
      start: `${y}-${pad(m)}-01`,
      end: `${y}-${pad(m)}-15`,
      label: `Periode 1 (1–15 ${monthNameID(m)} ${y})`,
      key: `${monthStr}_P1`,
      factor: 0.5
    };
  }
  if (periodType === 'P2') {
    return {
      start: `${y}-${pad(m)}-16`,
      end: `${y}-${pad(m)}-${pad(lastDay)}`,
      label: `Periode 2 (16–${lastDay} ${monthNameID(m)} ${y})`,
      key: `${monthStr}_P2`,
      factor: 0.5
    };
  }
  return {
    start: `${y}-${pad(m)}-01`,
    end: `${y}-${pad(m)}-${pad(lastDay)}`,
    label: `Bulan Penuh (${monthNameID(m)} ${y})`,
    key: `${monthStr}`,
    factor: 1
  };
}

export function monthNameID(monthNum) {
  const names = [
    '', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  return names[monthNum] || '';
}

export function calculateEmployeePayroll(emp, monthStr, periodType = 'FULL') {
  const state = getState();
  const range = getDateRangeForPeriod(monthStr, periodType);
  const workDaysPerMonth = Number(state.settings.workDaysPerMonth || 26);
  const expectedWorkDays = Math.round(workDaysPerMonth * range.factor); // 26 hari (FULL) atau 13 hari (P1/P2)

  const baseMonthlySalary = Number(emp.baseSalary) || 0;
  const dailyRateExact = baseMonthlySalary / workDaysPerMonth;
  const dailyRate = Math.round(dailyRateExact);
  const basePeriodSalary = Math.round(baseMonthlySalary * range.factor);

  // Filter absensi karyawan dalam periode
  const attList = state.attendance.filter(
    (a) => a.employeeId === emp.id && a.date >= range.start && a.date <= range.end
  );

  // Hitung per tanggal unik (jika melewati batas pulang 17:00 / toleransi shift, otomatis dihitung ½ Hari)
  const now = new Date();
  const dayMap = new Map();
  attList.forEach((a) => {
    const prev = dayMap.get(a.date);
    const expiredOpenSession = Boolean(a.checkInTime && !a.checkOutTime && now > getCheckoutDeadlineDate(a));
    const isHalfDay =
      a.dayWeight === 0.5 ||
      a.autoCheckout ||
      a.status === 'SETENGAH_HARI' ||
      expiredOpenSession;
    const weight = isHalfDay ? 0.5 : 1;
    if (!prev || weight < prev.weight) {
      dayMap.set(a.date, {
        weight,
        workingNow: !a.checkOutTime && !expiredOpenSession
      });
    }
  });

  let fullDays = 0;
  let workingNow = 0;
  let halfDays = 0;
  dayMap.forEach((v) => {
    if (v.weight === 0.5) {
      halfDays++;
    } else if (v.workingNow) {
      workingNow++;
    } else {
      fullDays++;
    }
  });

  const totalPresentRecords = fullDays + workingNow + halfDays;
  const effectiveDays = fullDays + workingNow + halfDays * 0.5;

  // Informasi jumlah hari izin/sakit disetujui pada periode ini
  const approvedLeaveDays = (state.leaveRequests || [])
    .filter(
      (l) =>
        l.employeeId === emp.id &&
        l.status === 'APPROVED' &&
        l.date >= range.start &&
        l.date <= range.end
    )
    .reduce((sum, l) => sum + (Number(l.daysCount) || 1), 0);

  // Hari tidak masuk:
  // 1. Jika Admin sudah mengisi kotak Tidak Masuk (tersimpan di key ABSENT_<periodKey>), pakai angka tersebut.
  // 2. Jika belum diisi manual, otomatis menggunakan jumlah hari Izin/Tidak Masuk yang disetujui (tidak langsung memotong hari yang belum berjalan).
  const absentStorageKey = `ABSENT_${range.key}_${emp.id}`;
  const manualAbsentObj = state.payrollBonuses[absentStorageKey];
  const hasManualAbsent = manualAbsentObj !== undefined && manualAbsentObj !== null;
  const autoMissingFromTarget = Math.max(0, expectedWorkDays - totalPresentRecords);
  const absentDays = hasManualAbsent
    ? Math.max(0, Number(manualAbsentObj.amount) || 0)
    : approvedLeaveDays;

  const absentDeduction =
    absentDays >= expectedWorkDays ? basePeriodSalary : Math.round(absentDays * dailyRateExact);

  // Potongan ½ hari (Auto-Checkout) memotong 0,5 hari gaji
  const halfDayDeduction = Math.round(halfDays * 0.5 * dailyRateExact);

  // Lembur yang sudah APPROVED pada periode ini
  const approvedOvertimes = state.overtimes.filter(
    (o) =>
      o.employeeId === emp.id &&
      o.status === 'APPROVED' &&
      o.date >= range.start &&
      o.date <= range.end
  );
  const overtimePay = approvedOvertimes.reduce((sum, o) => sum + (Number(o.totalPay) || 0), 0);

  // Bonus / Lain-lain dari Owner
  const bonusKey = `${range.key}_${emp.id}`;
  const fallbackBonusKey = `${monthStr}_${emp.id}`;
  const bonusObj =
    state.payrollBonuses[bonusKey] ||
    (periodType === 'FULL' ? state.payrollBonuses[fallbackBonusKey] : null) ||
    { amount: 0, note: '' };
  const ownerBonus = Number(bonusObj.amount) || 0;

  // Pinjaman aktif (potong otomatis)
  const activeLoans = state.loans.filter(
    (l) => l.employeeId === emp.id && l.status === 'ACTIVE' && Number(l.remaining) > 0
  );
  const loanDeduction = activeLoans.reduce((sum, l) => {
    const deduct = Math.min(Number(l.remaining) || 0, Number(l.deductPerPeriod) || Number(l.remaining) || 0);
    return sum + deduct;
  }, 0);
  const totalRemainingLoan = activeLoans.reduce((sum, l) => sum + (Number(l.remaining) || 0), 0);

  // Omset Live (jika karyawan Live)
  let totalShopee = 0;
  let totalTiktok = 0;
  attList.forEach((a) => {
    if (a.liveRevenue) {
      totalShopee += Number(a.liveRevenue.shopee) || 0;
      totalTiktok += Number(a.liveRevenue.tiktok) || 0;
    }
  });

  const grossPay = basePeriodSalary + overtimePay + ownerBonus;
  const totalAttendanceDeduction = absentDeduction + halfDayDeduction;
  const totalDeductions = totalAttendanceDeduction + loanDeduction;
  const netPay = Math.max(0, grossPay - totalDeductions);

  return {
    employee: emp,
    range,
    workDaysPerMonth,
    expectedWorkDays,
    baseMonthlySalary,
    basePeriodSalary,
    dailyRate,
    attendanceCount: totalPresentRecords,
    fullDays,
    workingNow,
    halfDays,
    absentDays,
    hasManualAbsent,
    autoMissingFromTarget,
    approvedLeaveDays,
    effectiveDays,
    absentDeduction,
    halfDayDeduction,
    totalAttendanceDeduction,
    overtimeCount: approvedOvertimes.length,
    overtimePay,
    approvedOvertimes,
    ownerBonus,
    ownerBonusNote: bonusObj.note || '',
    activeLoans,
    loanDeduction,
    totalRemainingLoan,
    totalShopee,
    totalTiktok,
    totalLiveRevenue: totalShopee + totalTiktok,
    grossPay,
    totalDeductions,
    netPay
  };
}

export function calculateAllPayroll(monthStr, periodType = 'FULL', modeFilter = 'ALL') {
  const state = getState();
  return state.employees
    .filter((e) => e.active !== false && e.role !== 'ADMIN' && e.role !== 'SUPER_ADMIN')
    .filter((e) => (modeFilter === 'ALL' ? true : e.mode === modeFilter))
    .map((emp) => calculateEmployeePayroll(emp, monthStr, periodType));
}
