/**
 * Store Data LGS GRAFIS — Dual Mode (Supabase Cloud Postgres + Fallback Demo Lokal)
 * Aturan Absen Percetakan (DIKUNCI SISTEM):
 * - Absen Masuk: baru bisa dilakukan mulai pukul 07:00 pagi (s/d 17:00).
 * - Absen Pulang: baru bisa dilakukan setelah lewat pukul 15:00, batas maksimal pukul 17:00.
 * - Jika belum absen pulang setelah pukul 17:00 -> Auto-Checkout otomatis & tercatat ½ Hari (0.5)
 *   yang otomatis memotong perhitungan gaji di hari tersebut.
 * Aturan Live Media Sosial (LGS GRAFIS & NAYLLA ID):
 * - 3 Shift @ 6 jam, toleransi maksimal 2 jam setelah jam selesai shift -> jika tidak absen pulang,
 *   Auto-Checkout otomatis & tercatat ½ Hari (0.5).
 */

import { getSupabaseClient, uploadSelfieDataUrl } from './supabaseClient.js';
import { DEFAULT_THEME_ID, getSavedLocalTheme } from './themes.js';

export const PERCETAKAN_LOCKED_SCHEDULE = Object.freeze({
  startTime: '07:00',
  minOutTime: '15:00',
  maxOutTime: '17:00'
});

const STORAGE_KEY = 'lgs_grafis_payroll_db_v3';

export const YASIN_TYPES = [
  '1. YASIN 128',
  '2. YASIN ARAB 68',
  '3. YASIN MINI 64'
];

export const DESIGN_STATUSES = [
  { id: '1. KIRIM', label: '1. KIRIM', color: 'badge-green' },
  { id: '2. CETAK', label: '2. CETAK', color: 'badge-blue' },
  { id: '3. FINISHING', label: '3. FINISHING', color: 'badge-purple' },
  { id: '4. PERIKSA', label: '4. PERIKSA', color: 'badge-amber' },
  { id: '5. BELUM DESAIN', label: '5. BELUM DESAIN', color: 'badge-slate' },
  { id: '6. ACC', label: '6. ACC', color: 'badge-green' },
  { id: '7. REVISI', label: '7. REVISI', color: 'badge-amber' },
  { id: '8. DATA BELUM LENGKAP', label: '8. DATA BELUM LENGKAP', color: 'badge-red' },
  { id: '9. CANCEL', label: '9. CANCEL', color: 'badge-red' }
];

export const CASHFLOW_CATEGORIES = {
  IN: [
    'Pemasukan Orderan Yasin',
    'Pencairan Shopee / TikTok',
    'Setoran Tunai / COD',
    'Modal / Top-up Kas',
    'Pemasukan Lainnya'
  ],
  OUT: [
    'Belanja Bahan Percetakan',
    'Operasional Studio Live',
    'Iklan / Ads Shopee & TikTok',
    'Packing & Ekspedisi',
    'Listrik / Internet / Sewa',
    'Pembayaran Gaji / Payroll',
    'Konsumsi & Transport',
    'Pengeluaran Lainnya'
  ]
};

export function todayISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentMonthISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function uid(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatRupiah(num) {
  const n = Math.round(Number(num) || 0);
  return 'Rp ' + n.toLocaleString('id-ID');
}

export function formatLocalTimeHHMM(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) {
    return String(isoStr).slice(11, 16) || '-';
  }
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function createInitialData() {
  return {
    settings: {
      companyName: 'LGS GRAFIS',
      appTheme: getSavedLocalTheme() || DEFAULT_THEME_ID,
      officeLabel: 'Kantor Pusat LGS GRAFIS',
      officeLat: -6.917464,
      officeLng: 107.619123,
      officeLocationLocked: false,
      officeLockedAt: null,
      geofenceRadiusMeters: 1000,
      enforceGeofence: true,
      blockFakeGps: true,
      maxGpsAccuracyMeters: 250,
      checkoutToleranceHours: 2,
      workDaysPerMonth: 26,
      percetakan: {
        startTime: PERCETAKAN_LOCKED_SCHEDULE.startTime,
        minOutTime: PERCETAKAN_LOCKED_SCHEDULE.minOutTime,
        maxOutTime: PERCETAKAN_LOCKED_SCHEDULE.maxOutTime,
        scheduleLocked: true,
        payCycle: 'BIWEEKLY',
        hardCoverRatePerPcs: 500,
        softCoverRatePerPcs: 5,
        hourlyOvertimeRate: 10000
      },
      live: {
        defaultBaseSalary: 1200000,
        overtimeHourlyRate: 7692,
        shifts: [
          { id: 1, name: 'Shift 1', start: '06:00', end: '12:00', hours: 6 },
          { id: 2, name: 'Shift 2', start: '12:00', end: '18:00', hours: 6 },
          { id: 3, name: 'Shift 3', start: '18:00', end: '24:00', hours: 6 }
        ]
      }
    },
    // Data karyawan mulai kosong bersih (diinput langsung oleh Owner)
    employees: [],
    attendance: [],
    overtimes: [],
    loans: [],
    leaveRequests: [],
    cashflowEntries: [],
    payrollBonuses: {},
    orders: []
  };
}

let cloudMode = false;
let currentAuthUid = null;
let readOnlyMode = false;
let cashflowTableMissing = false;
const loadedMonths = new Set();
const employeeMap = new Map();
let state = loadLocalState();
rebuildEmployeeIndex();

export function setReadOnlyMode(enabled) {
  readOnlyMode = Boolean(enabled);
}

export function isReadOnlyMode() {
  return readOnlyMode;
}

function assertWritable() {
  if (readOnlyMode) {
    throw new Error('Mode pantau hanya-baca: tidak dapat mengubah data.');
  }
}

function rebuildEmployeeIndex() {
  employeeMap.clear();
  (state.employees || []).forEach((e) => {
    if (e && e.id) employeeMap.set(e.id, e);
  });
}

function loadLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createInitialData();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw);
    // Kunci aturan jam Percetakan: Masuk >= 07:00, Pulang 15:00 - 17:00
    if (parsed?.settings?.percetakan) {
      parsed.settings.percetakan.startTime = PERCETAKAN_LOCKED_SCHEDULE.startTime;
      parsed.settings.percetakan.minOutTime = PERCETAKAN_LOCKED_SCHEDULE.minOutTime;
      parsed.settings.percetakan.maxOutTime = PERCETAKAN_LOCKED_SCHEDULE.maxOutTime;
      parsed.settings.percetakan.scheduleLocked = true;
    }
    // Migrasi kecil bila belum ada pengaturan geofence 1km / anti-fake GPS / tema
    if (parsed?.settings) {
      if (!parsed.settings.appTheme) parsed.settings.appTheme = getSavedLocalTheme() || DEFAULT_THEME_ID;
      if (parsed.settings.officeLabel === undefined) parsed.settings.officeLabel = 'Kantor Pusat LGS GRAFIS';
      if (parsed.settings.officeLocationLocked === undefined) parsed.settings.officeLocationLocked = false;
      if (parsed.settings.officeLockedAt === undefined) parsed.settings.officeLockedAt = null;
      if (parsed.settings.blockFakeGps === undefined) parsed.settings.blockFakeGps = true;
      if (parsed.settings.maxGpsAccuracyMeters === undefined) parsed.settings.maxGpsAccuracyMeters = 250;
    }
    // Migrasi kecil bila belum ada leaveRequests / cashflowEntries
    if (!Array.isArray(parsed.leaveRequests)) {
      parsed.leaveRequests = [];
    }
    if (!Array.isArray(parsed.cashflowEntries)) {
      parsed.cashflowEntries = [];
    }
    return parsed;
  } catch {
    return createInitialData();
  }
}

export function isCloudMode() {
  return cloudMode;
}

export function isCashflowTableMissing() {
  return cashflowTableMissing;
}

export function setCloudMode(enabled, authUid = null) {
  cloudMode = Boolean(enabled);
  currentAuthUid = authUid;
  cashflowTableMissing = false;
  loadedMonths.clear();
  if (!cloudMode) {
    state = loadLocalState();
    rebuildEmployeeIndex();
  }
}

export function getState() {
  return state;
}

export function saveState() {
  if (!cloudMode) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
}

export function resetDemoData() {
  state = createInitialData();
  rebuildEmployeeIndex();
  saveState();
  return state;
}

export function exportDatabaseJSON() {
  return JSON.stringify(state, null, 2);
}

export function importDatabaseJSON(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  if (!parsed || !Array.isArray(parsed.employees) || !parsed.settings) {
    throw new Error('Format file backup JSON tidak valid.');
  }
  if (!Array.isArray(parsed.leaveRequests)) parsed.leaveRequests = [];
  if (!Array.isArray(parsed.cashflowEntries)) parsed.cashflowEntries = [];
  state = parsed;
  rebuildEmployeeIndex();
  saveState();
}

export function getEmployeeById(id) {
  if (!id) return null;
  const cached = employeeMap.get(id);
  if (cached) return cached;
  const found = (state.employees || []).find((e) => e.id === id) || null;
  if (found) employeeMap.set(id, found);
  return found;
}

export function isLiveEmployee(emp) {
  if (!emp) return false;
  const mode = String(emp.mode || '').trim().toUpperCase();
  const division = String(emp.division || '').trim().toUpperCase();
  return mode === 'LIVE' || division === 'LGS GRAFIS' || division === 'NAYLLA ID';
}

// ============================================================================
// MAPPER SUPABASE <-> FRONTEND STATE
// ============================================================================

function mapSettingsFromRow(r) {
  const def = createInitialData().settings;
  if (!r) return def;
  return {
    companyName: r.company_name || def.companyName,
    appTheme: r.app_theme || getSavedLocalTheme() || DEFAULT_THEME_ID,
    officeLabel: r.office_label || def.officeLabel,
    officeLat: Number(r.office_lat ?? def.officeLat),
    officeLng: Number(r.office_lng ?? def.officeLng),
    officeLocationLocked: Boolean(r.office_location_locked),
    officeLockedAt: r.office_locked_at || null,
    geofenceRadiusMeters: Number(r.geofence_radius_meters ?? def.geofenceRadiusMeters),
    enforceGeofence: r.enforce_geofence !== undefined ? Boolean(r.enforce_geofence) : def.enforceGeofence,
    blockFakeGps: r.block_fake_gps !== undefined ? Boolean(r.block_fake_gps) : def.blockFakeGps,
    maxGpsAccuracyMeters: Number(r.max_gps_accuracy_meters ?? def.maxGpsAccuracyMeters),
    checkoutToleranceHours: Number(r.live_checkout_tolerance_hours ?? 2),
    workDaysPerMonth: Number(r.work_days_per_month ?? 26),
    percetakan: {
      startTime: PERCETAKAN_LOCKED_SCHEDULE.startTime,
      minOutTime: PERCETAKAN_LOCKED_SCHEDULE.minOutTime,
      maxOutTime: PERCETAKAN_LOCKED_SCHEDULE.maxOutTime,
      scheduleLocked: true,
      payCycle: r.percetakan_pay_cycle || 'BIWEEKLY',
      hardCoverRatePerPcs: Number(r.percetakan_hard_cover_rate ?? 500),
      softCoverRatePerPcs: Number(r.percetakan_soft_cover_rate ?? 5),
      hourlyOvertimeRate: Number(r.percetakan_hourly_overtime_rate ?? 10000)
    },
    live: {
      defaultBaseSalary: Number(r.live_default_base_salary ?? 1200000),
      overtimeHourlyRate: Number(r.live_overtime_hourly_rate ?? 7692),
      shifts: Array.isArray(r.live_shifts) ? r.live_shifts : def.live.shifts
    }
  };
}

function mapEmployeeFromRow(r) {
  return {
    id: r.id,
    authUserId: r.auth_user_id,
    role: r.role || 'EMPLOYEE',
    name: r.name,
    username: r.username || (r.email ? r.email.split('@')[0] : ''),
    mode: r.mode,
    division: r.division,
    norek: r.norek || '',
    email: r.email || '',
    phone: r.phone || '',
    baseSalary: Number(r.base_salary) || 0,
    payCycle: r.pay_cycle || 'BIWEEKLY',
    payDate: r.pay_date || '',
    active: r.active !== false
  };
}

function mapAttendanceFromRow(r) {
  const isLiveRow =
    String(r.mode || '').trim().toUpperCase() === 'LIVE' ||
    r.division === 'LGS GRAFIS' ||
    r.division === 'NAYLLA ID';
  const hasRevenue = Number(r.shopee_revenue) > 0 || Number(r.tiktok_revenue) > 0;
  return {
    id: r.id,
    employeeId: r.employee_id,
    date: r.date,
    mode: isLiveRow ? 'LIVE' : r.mode,
    division: r.division,
    shiftId: r.shift_id,
    checkInTime: r.check_in_time,
    checkOutTime: r.check_out_time,
    checkInLoc: r.check_in_loc,
    checkOutLoc: r.check_out_loc,
    checkInPhoto: r.check_in_photo_path,
    checkOutPhoto: r.check_out_photo_path,
    autoCheckout: Boolean(r.auto_checkout),
    dayWeight: Number(r.day_weight ?? 1),
    status: r.status,
    liveRevenue:
      (isLiveRow && r.check_out_time) || hasRevenue
        ? { shopee: Number(r.shopee_revenue) || 0, tiktok: Number(r.tiktok_revenue) || 0 }
        : null,
    note: r.note || ''
  };
}

export function isLiveOvertimeType(overtimeType) {
  const t = String(overtimeType || '').toUpperCase();
  return t === 'LIVE_SESI_1' || t === 'LIVE_SESI_2' || t === 'LIVE_SESI_3' || t === 'LIVE_HOURLY';
}

function mapOvertimeFromRow(r) {
  const isLiveOt = isLiveOvertimeType(r.overtime_type) || String(r.mode || '').toUpperCase() === 'LIVE';
  const hasRevenue = Number(r.shopee_revenue) > 0 || Number(r.tiktok_revenue) > 0;
  return {
    id: r.id,
    employeeId: r.employee_id,
    date: r.date,
    mode: isLiveOt ? 'LIVE' : r.mode,
    division: r.division || '',
    shiftId: r.shift_id || null,
    overtimeType: r.overtime_type,
    quantity: Number(r.quantity) || 0,
    unit: r.unit,
    rate: Number(r.rate) || 0,
    totalPay: Number(r.total_pay) || 0,
    checkInTime: r.check_in_time || null,
    checkOutTime: r.check_out_time || null,
    checkInLoc: r.check_in_loc || null,
    checkOutLoc: r.check_out_loc || null,
    checkInPhoto: r.check_in_photo_path || null,
    checkOutPhoto: r.check_out_photo_path || null,
    liveRevenue:
      (isLiveOt && r.check_out_time) || hasRevenue
        ? { shopee: Number(r.shopee_revenue) || 0, tiktok: Number(r.tiktok_revenue) || 0 }
        : null,
    note: r.note || '',
    status: r.status
  };
}

function mapLoanFromRow(r) {
  return {
    id: r.id,
    employeeId: r.employee_id,
    date: r.date,
    amount: Number(r.amount) || 0,
    deductPerPeriod: Number(r.deduct_per_period) || 0,
    remaining: Number(r.remaining) || 0,
    note: r.note || '',
    status: r.status
  };
}

function mapOrderFromRow(r) {
  return {
    id: r.id,
    pemesan: r.pemesan,
    jenisYasin: r.jenis_yasin,
    cover: r.cover || '',
    jumlah: Number(r.jumlah) || 0,
    statusDesain: r.status_desain,
    namaAlamat: r.nama_alamat || '',
    orderMasuk: r.order_masuk,
    ketData: r.ket_data || ''
  };
}

function mapLeaveFromRow(r) {
  return {
    id: r.id,
    employeeId: r.employee_id,
    date: r.date,
    endDate: r.end_date || r.date,
    daysCount: Number(r.days_count) || 1,
    leaveType: r.leave_type || 'IZIN',
    reason: r.reason || '',
    status: r.status || 'PENDING',
    adminNote: r.admin_note || ''
  };
}

function mapCashflowFromRow(r) {
  return {
    id: r.id,
    date: r.date,
    entryType: r.entry_type === 'IN' ? 'IN' : 'OUT',
    category: r.category || 'Lainnya',
    division: r.division || 'UMUM',
    paymentMethod: r.payment_method || 'TUNAI',
    amount: Number(r.amount) || 0,
    description: r.description || '',
    sourceRole: r.source_role === 'EMPLOYEE' ? 'EMPLOYEE' : 'ADMIN',
    employeeId: r.employee_id || null,
    createdByName: r.created_by_name || '',
    status: r.status || 'APPROVED',
    adminNote: r.admin_note || '',
    createdAt: r.created_at || new Date().toISOString()
  };
}

function getMonthBounds(monthStr) {
  const [y, m] = String(monthStr || currentMonthISO()).split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}

function shiftMonthISO(monthStr, deltaMonths) {
  const [y, m] = String(monthStr || currentMonthISO()).split('-').map(Number);
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Helper paginasi otomatis untuk menembus batas 1.000 baris default PostgREST Supabase
 * (krusial untuk 100+ karyawan: ~2.600 baris absensi/bulan).
 */
async function fetchRowsPaginated(buildQuery, { pageSize = 1000, maxPages = 10, optional = false } = {}) {
  const all = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const res = await buildQuery().range(from, to);
    if (res.error) {
      if (optional) return { data: [], error: res.error, missing: true };
      throw res.error;
    }
    const batch = res.data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: all, error: null, missing: false };
}

function mergeById(existingArr, incomingArr) {
  const map = new Map();
  (existingArr || []).forEach((item) => map.set(item.id, item));
  (incomingArr || []).forEach((item) => map.set(item.id, item));
  return Array.from(map.values());
}

/**
 * Muat data dari Supabase sesuai hak akses RLS user aktif.
 * Menggunakan jendela 2 bulan terakhir + paginasi penuh agar skala 100+ karyawan tidak terpotong limit 500/1000 baris.
 */
export async function syncFromSupabase(isAdmin = false) {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase belum terkonfigurasi.');

  const curMonth = currentMonthISO();
  const prevMonth = shiftMonthISO(curMonth, -1);
  const windowStart = getMonthBounds(prevMonth).start;

  const [setRes, empRes, attRes, otRes, loanRes, bonusRes, ordRes, leaveRes, cfRes] = await Promise.all([
    sb.from('company_settings').select('*').eq('id', 1).maybeSingle(),
    fetchRowsPaginated(() => sb.from('employees').select('*').order('created_at', { ascending: true }), {
      pageSize: 500,
      maxPages: 5
    }),
    fetchRowsPaginated(
      () => sb.from('attendance').select('*').gte('date', windowStart).order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 12 }
    ),
    fetchRowsPaginated(
      () => sb.from('overtimes').select('*').gte('date', windowStart).order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 8 }
    ),
    fetchRowsPaginated(() => sb.from('loans').select('*').order('date', { ascending: false }), {
      pageSize: 1000,
      maxPages: 5
    }),
    fetchRowsPaginated(() => sb.from('payroll_bonuses').select('*'), {
      pageSize: 1000,
      maxPages: 8
    }),
    isAdmin
      ? fetchRowsPaginated(() => sb.from('orders').select('*').order('order_masuk', { ascending: false }), {
          pageSize: 1000,
          maxPages: 5
        })
      : Promise.resolve({ data: [], error: null }),
    fetchRowsPaginated(
      () => sb.from('leave_requests').select('*').gte('date', windowStart).order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 5, optional: true }
    ),
    fetchRowsPaginated(
      () => sb.from('cashflow_entries').select('*').gte('date', windowStart).order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 8, optional: true }
    )
  ]);

  if (setRes.error) throw setRes.error;

  cashflowTableMissing = Boolean(cfRes.missing);

  const bonusesMap = {};
  (bonusRes.data || []).forEach((b) => {
    bonusesMap[`${b.period_key}_${b.employee_id}`] = {
      amount: Number(b.amount) || 0,
      note: b.note || ''
    };
  });

  const mappedEmployees = (empRes.data || [])
    .map(mapEmployeeFromRow)
    .filter((e) => e.role !== 'SUPER_ADMIN');

  if (readOnlyMode) {
    try {
      const actRes = await sb.rpc('get_accounts_activity');
      if (!actRes.error && Array.isArray(actRes.data)) {
        const actMap = new Map(actRes.data.map((r) => [r.employee_id, r]));
        mappedEmployees.forEach((emp) => {
          const act = actMap.get(emp.id);
          if (act) {
            emp.lastSignInAt = act.last_sign_in_at || null;
            emp.emailConfirmedAt = act.email_confirmed_at || null;
          }
        });
      }
    } catch {
      // opsional jika RPC belum dipasang
    }
  }

  state = {
    settings: mapSettingsFromRow(setRes.data),
    employees: mappedEmployees,
    attendance: (attRes.data || []).map(mapAttendanceFromRow),
    overtimes: (otRes.data || []).map(mapOvertimeFromRow),
    loans: (loanRes.data || []).map(mapLoanFromRow),
    leaveRequests: (leaveRes.data || []).map(mapLeaveFromRow),
    cashflowEntries: (cfRes.data || []).map(mapCashflowFromRow),
    payrollBonuses: bonusesMap,
    orders: (ordRes.data || []).map(mapOrderFromRow)
  };
  rebuildEmployeeIndex();
  loadedMonths.clear();
  loadedMonths.add(curMonth);
  loadedMonths.add(prevMonth);
  return state;
}

/**
 * Muat data bulan historis tertentu secara on-demand jika Admin membuka bulan lama (> 2 bulan lalu).
 */
export async function ensureMonthLoaded(monthStr) {
  if (!cloudMode || !monthStr || loadedMonths.has(monthStr)) return false;
  const sb = getSupabaseClient();
  if (!sb) return false;

  const { start, end } = getMonthBounds(monthStr);
  const [attRes, otRes, leaveRes, cfRes] = await Promise.all([
    fetchRowsPaginated(
      () =>
        sb
          .from('attendance')
          .select('*')
          .gte('date', start)
          .lte('date', end)
          .order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 6 }
    ),
    fetchRowsPaginated(
      () =>
        sb
          .from('overtimes')
          .select('*')
          .gte('date', start)
          .lte('date', end)
          .order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 4 }
    ),
    fetchRowsPaginated(
      () =>
        sb
          .from('leave_requests')
          .select('*')
          .gte('date', start)
          .lte('date', end)
          .order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 3, optional: true }
    ),
    fetchRowsPaginated(
      () =>
        sb
          .from('cashflow_entries')
          .select('*')
          .gte('date', start)
          .lte('date', end)
          .order('date', { ascending: false }),
      { pageSize: 1000, maxPages: 4, optional: true }
    )
  ]);

  state.attendance = mergeById(state.attendance, (attRes.data || []).map(mapAttendanceFromRow));
  state.overtimes = mergeById(state.overtimes, (otRes.data || []).map(mapOvertimeFromRow));
  state.leaveRequests = mergeById(state.leaveRequests, (leaveRes.data || []).map(mapLeaveFromRow));
  state.cashflowEntries = mergeById(state.cashflowEntries, (cfRes.data || []).map(mapCashflowFromRow));
  loadedMonths.add(monthStr);
  return true;
}

/**
 * Langganan Supabase Realtime tunggal + debounce 700ms untuk menu Arus Kas.
 * Dirancang aman untuk 100+ karyawan (debounce mencegah re-render bertubi-tubi saat jam pulang massal).
 */
export function subscribeCashflowRealtime({ isAdmin = false, onSynced, onStatus } = {}) {
  let debounceTimer = null;
  let pollTimer = null;
  let disposed = false;
  let channel = null;

  const triggerSync = (reason) => {
    if (disposed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      if (disposed) return;
      try {
        if (cloudMode) {
          await syncFromSupabase(isAdmin);
        } else {
          state = loadLocalState();
          rebuildEmployeeIndex();
        }
        if (!disposed && onSynced) onSynced({ reason, timestamp: new Date() });
      } catch {
        // biarkan UI tetap berjalan dengan state terakhir
      }
    }, 700);
  };

  if (cloudMode) {
    const sb = getSupabaseClient();
    if (sb) {
      const tables = isAdmin
        ? ['cashflow_entries', 'attendance', 'overtimes', 'loans', 'payroll_bonuses']
        : ['cashflow_entries'];

      channel = sb.channel(`lgs-aruskas-rt-${Date.now()}`);
      tables.forEach((tbl) => {
        channel.on('postgres_changes', { event: '*', schema: 'public', table: tbl }, (payload) => {
          triggerSync(`${tbl}:${payload.eventType}`);
        });
      });

      channel.subscribe((status) => {
        if (disposed) return;
        if (onStatus) onStatus(status);
      });

      // Fallback sinkronisasi ringan tiap 30 detik jika Realtime publication belum diaktifkan di Supabase
      pollTimer = setInterval(() => {
        if (!disposed && !document.hidden) triggerSync('poll');
      }, 30000);
    }
  } else {
    if (onStatus) onStatus('LOCAL_LIVE');
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY) triggerSync('local-storage');
    };
    window.addEventListener('storage', onStorage);
    return () => {
      disposed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('storage', onStorage);
    };
  }

  return () => {
    disposed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    if (pollTimer) clearInterval(pollTimer);
    if (channel) {
      const sb = getSupabaseClient();
      if (sb) sb.removeChannel(channel);
    }
  };
}

// ============================================================================
// OPERASI CRUD ASYNC (OTOMATIS SUPABASE CLOUD ATAU LOCAL DEMO)
// ============================================================================

export async function saveEmployeeRecord(payload, existingId = null) {
  assertWritable();
  const cleanUsername = String(payload.username || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');

  if (cloudMode) {
    const sb = getSupabaseClient();
    const row = {
      name: payload.name,
      username: cleanUsername || payload.email.split('@')[0].toLowerCase(),
      role: payload.role || 'EMPLOYEE',
      mode: payload.mode,
      division: payload.division,
      norek: payload.norek,
      email: payload.email.trim().toLowerCase(),
      phone: payload.phone,
      base_salary: payload.baseSalary,
      pay_cycle: payload.payCycle,
      pay_date: payload.payDate,
      active: payload.active !== false,
      updated_at: new Date().toISOString()
    };

    const res = existingId
      ? await sb.from('employees').update(row).eq('id', existingId).select().single()
      : await sb.from('employees').insert(row).select().single();
    if (res.error) throw res.error;

    const mapped = mapEmployeeFromRow(res.data);
    if (existingId) {
      const idx = state.employees.findIndex((e) => e.id === existingId);
      if (idx >= 0) state.employees[idx] = mapped;
    } else {
      state.employees.push(mapped);
    }
    rebuildEmployeeIndex();
    return mapped;
  }

  if (existingId) {
    const emp = state.employees.find((e) => e.id === existingId);
    if (emp) Object.assign(emp, { ...payload, username: cleanUsername });
    rebuildEmployeeIndex();
    saveState();
    return emp;
  }
  const created = { id: uid('emp'), role: 'EMPLOYEE', ...payload, username: cleanUsername };
  state.employees.push(created);
  rebuildEmployeeIndex();
  saveState();
  return created;
}

export async function deleteEmployeeRecord(id) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('employees').delete().eq('id', id);
    if (error) throw error;
  }
  state.employees = state.employees.filter((e) => e.id !== id);
  rebuildEmployeeIndex();
  saveState();
}

export async function clearAllNonAdminEmployees() {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.rpc('admin_clear_employees');
    if (error) {
      // Fallback langsung delete jika RPC belum dibuat
      const delRes = await sb.from('employees').delete().neq('role', 'ADMIN');
      if (delRes.error) throw delRes.error;
    }
    state.employees = state.employees.filter((e) => e.role === 'ADMIN');
    rebuildEmployeeIndex();
    state.attendance = state.attendance.filter((a) =>
      state.employees.some((e) => e.id === a.employeeId)
    );
    state.overtimes = state.overtimes.filter((o) =>
      state.employees.some((e) => e.id === o.employeeId)
    );
    state.loans = state.loans.filter((l) =>
      state.employees.some((e) => e.id === l.employeeId)
    );
    return Number(data) || 0;
  }

  const prevCount = state.employees.length;
  state.employees = [];
  state.attendance = [];
  state.overtimes = [];
  state.loans = [];
  state.payrollBonuses = {};
  saveState();
  return prevCount;
}

export async function createAttendanceCheckIn({ employee, date, shiftId, location, photoDataUrl, note }) {
  assertWritable();
  const now = new Date();
  const nowIso = now.toISOString();
  const effectiveMode = isLiveEmployee(employee) ? 'LIVE' : 'PERCETAKAN';

  // Kunci ketat aturan absensi Percetakan (tidak dapat dilewati dari sisi klien)
  if (effectiveMode === 'PERCETAKAN') {
    const lockCheck = getPercetakanCheckInStatus(date, now);
    if (!lockCheck.allowed) {
      throw new Error(lockCheck.reason);
    }
    const alreadyToday = state.attendance.find(
      (a) => a.employeeId === employee.id && a.date === date
    );
    if (alreadyToday) {
      throw new Error('🔒 Absensi Percetakan untuk tanggal hari ini sudah tercatat. Tidak dapat absen masuk dua kali dalam sehari.');
    }
  }

  if (cloudMode) {
    const sb = getSupabaseClient();
    const photoPath = await uploadSelfieDataUrl(photoDataUrl, currentAuthUid || employee.id, 'masuk');
    const { data, error } = await sb
      .from('attendance')
      .insert({
        employee_id: employee.id,
        date,
        mode: effectiveMode,
        division: employee.division,
        shift_id: shiftId,
        check_in_time: nowIso,
        check_in_loc: location,
        check_in_photo_path: photoPath,
        auto_checkout: false,
        day_weight: 1.0,
        status: 'SEDANG_BEKERJA',
        note
      })
      .select()
      .single();
    if (error) throw error;
    const mapped = mapAttendanceFromRow(data);
    state.attendance.unshift(mapped);
    return mapped;
  }

  const rec = {
    id: uid('att'),
    employeeId: employee.id,
    date,
    mode: effectiveMode,
    division: employee.division,
    shiftId,
    checkInTime: nowIso,
    checkOutTime: null,
    checkInLoc: location,
    checkOutLoc: null,
    checkInPhoto: photoDataUrl,
    checkOutPhoto: null,
    autoCheckout: false,
    dayWeight: 1,
    status: 'SEDANG_BEKERJA',
    liveRevenue: null,
    note
  };
  state.attendance.unshift(rec);
  saveState();
  return rec;
}

export async function completeAttendanceCheckOut({
  session,
  location,
  photoDataUrl,
  liveRevenue,
  passedDeadline,
  extraNote
}) {
  assertWritable();
  const now = new Date();
  const nowIso = now.toISOString();
  const effectiveMode = liveRevenue || isLiveEmployee(session) ? 'LIVE' : 'PERCETAKAN';

  // Kunci ketat aturan absen pulang Percetakan: baru dibuka setelah 15:00, batas 17:00 (lewat -> ½ Hari)
  let effectivePassedDeadline = Boolean(passedDeadline);
  let effectiveCheckOutIso = nowIso;
  let penaltyNote = '';

  if (effectiveMode === 'PERCETAKAN') {
    const outStatus = getPercetakanCheckOutStatus(session, now);
    if (outStatus.tooEarly) {
      throw new Error(outStatus.reason);
    }
    if (outStatus.passedDeadline) {
      effectivePassedDeadline = true;
      effectiveCheckOutIso = getCheckoutDeadlineDate(session).toISOString();
      penaltyNote = `Auto-absen sistem (melewati batas pulang ${PERCETAKAN_LOCKED_SCHEDULE.maxOutTime}) — tercatat ½ Hari`;
    }
  } else if (now > getCheckoutDeadlineDate(session)) {
    effectivePassedDeadline = true;
    penaltyNote = `Melewati batas toleransi pulang — tercatat ½ Hari`;
  }

  const combinedExtra = [extraNote, penaltyNote].filter(Boolean).join(' | ');
  const mergedNote = combinedExtra ? (session.note ? `${session.note} | ${combinedExtra}` : combinedExtra) : session.note;
  const dayWeight = effectivePassedDeadline ? 0.5 : 1;
  const status = effectivePassedDeadline ? 'SETENGAH_HARI' : 'HADIR';

  if (cloudMode) {
    const sb = getSupabaseClient();
    const photoPath = await uploadSelfieDataUrl(photoDataUrl, currentAuthUid || session.employeeId, 'pulang');
    const { data, error } = await sb
      .from('attendance')
      .update({
        mode: effectiveMode,
        check_out_time: effectiveCheckOutIso,
        check_out_loc: location,
        check_out_photo_path: photoPath,
        auto_checkout: effectivePassedDeadline,
        day_weight: dayWeight,
        status,
        shopee_revenue: liveRevenue ? liveRevenue.shopee : 0,
        tiktok_revenue: liveRevenue ? liveRevenue.tiktok : 0,
        note: mergedNote,
        updated_at: nowIso
      })
      .eq('id', session.id)
      .select()
      .single();
    if (error) throw error;
    const mapped = mapAttendanceFromRow(data);
    const idx = state.attendance.findIndex((a) => a.id === session.id);
    if (idx >= 0) state.attendance[idx] = mapped;
    return mapped;
  }

  session.mode = effectiveMode;
  session.checkOutTime = effectiveCheckOutIso;
  session.checkOutLoc = location;
  session.checkOutPhoto = photoDataUrl;
  session.liveRevenue = liveRevenue;
  session.autoCheckout = effectivePassedDeadline;
  session.dayWeight = dayWeight;
  session.status = status;
  session.note = mergedNote;
  saveState();
  return session;
}

export async function deleteAttendanceRecord(id) {
  assertWritable();
  if (!id) throw new Error('ID data absensi tidak ditemukan.');
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('attendance').delete().eq('id', id);
    if (error) throw error;
  }
  state.attendance = state.attendance.filter((a) => a.id !== id);
  saveState();
}

export async function updateAttendanceRecord(id, payload) {
  assertWritable();
  if (!id) throw new Error('ID data absensi tidak ditemukan.');
  const existing = state.attendance.find((a) => a.id === id);
  if (!existing) throw new Error('Data absensi tidak ditemukan.');

  const division = payload.division || existing.division || 'PERCETAKAN';
  const isLiveDiv = division === 'LGS GRAFIS' || division === 'NAYLLA ID';
  const effectiveMode = isLiveDiv ? 'LIVE' : 'PERCETAKAN';
  const effectiveShiftId = isLiveDiv ? (Number(payload.shiftId) || existing.shiftId || 1) : null;
  const status = payload.status || existing.status || 'HADIR';
  const allowedWeights = [0, 0.5, 1];
  const parsedWeight = Number(payload.dayWeight);
  const dayWeight = allowedWeights.includes(parsedWeight)
    ? parsedWeight
    : status === 'SETENGAH_HARI'
    ? 0.5
    : 1;
  const checkInTime = payload.checkInTime || existing.checkInTime || new Date().toISOString();
  const checkOutTime = status === 'SEDANG_BEKERJA' ? null : (payload.checkOutTime ?? existing.checkOutTime ?? null);
  const autoCheckout = status === 'SETENGAH_HARI' ? Boolean(payload.autoCheckout ?? existing.autoCheckout) : false;
  const shopeeRevenue = isLiveDiv ? Math.max(0, Math.round(Number(payload.shopeeRevenue) || 0)) : 0;
  const tiktokRevenue = isLiveDiv ? Math.max(0, Math.round(Number(payload.tiktokRevenue) || 0)) : 0;
  const date = payload.date || existing.date;
  const note = String(payload.note ?? existing.note ?? '').trim();

  if (cloudMode) {
    const sb = getSupabaseClient();
    const { data, error } = await sb
      .from('attendance')
      .update({
        date,
        mode: effectiveMode,
        division,
        shift_id: effectiveShiftId,
        check_in_time: checkInTime,
        check_out_time: checkOutTime,
        auto_checkout: autoCheckout,
        day_weight: dayWeight,
        status,
        shopee_revenue: shopeeRevenue,
        tiktok_revenue: tiktokRevenue,
        note,
        updated_at: new Date().toISOString()
      })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    const mapped = mapAttendanceFromRow(data);
    const idx = state.attendance.findIndex((a) => a.id === id);
    if (idx >= 0) state.attendance[idx] = mapped;
    return mapped;
  }

  existing.date = date;
  existing.mode = effectiveMode;
  existing.division = division;
  existing.shiftId = effectiveShiftId;
  existing.checkInTime = checkInTime;
  existing.checkOutTime = checkOutTime;
  existing.autoCheckout = autoCheckout;
  existing.dayWeight = dayWeight;
  existing.status = status;
  existing.liveRevenue = isLiveDiv ? { shopee: shopeeRevenue, tiktok: tiktokRevenue } : null;
  existing.note = note;
  saveState();
  return existing;
}

export async function createOvertimeRecord(payload) {
  assertWritable();
  const nowIso = new Date().toISOString();
  const hasCheckIn = Boolean(payload.checkInLoc || payload.photoDataUrl || payload.requireAttendance);

  if (cloudMode) {
    const sb = getSupabaseClient();
    let photoPath = null;
    if (payload.photoDataUrl) {
      photoPath = await uploadSelfieDataUrl(
        payload.photoDataUrl,
        currentAuthUid || payload.employeeId,
        'lembur_masuk'
      );
    }

    const row = {
      employee_id: payload.employeeId,
      date: payload.date,
      mode: payload.mode,
      division: payload.division || '',
      shift_id: payload.shiftId || null,
      overtime_type: payload.overtimeType,
      quantity: payload.quantity,
      unit: payload.unit,
      rate: payload.rate,
      total_pay: payload.totalPay,
      check_in_time: hasCheckIn ? nowIso : null,
      check_in_loc: payload.checkInLoc || null,
      check_in_photo_path: photoPath,
      note: payload.note || '',
      status: payload.status
    };

    const { data, error } = await sb.from('overtimes').insert(row).select().single();
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (
        msg.includes('column') ||
        msg.includes('overtime_type') ||
        error.code === 'PGRST204' ||
        error.code === '42703' ||
        error.code === '23514'
      ) {
        throw new Error(
          'Kolom Absensi Lembur / Live Sesi 1-3 belum dipasang di Supabase. Jalankan file supabase/add_overtime_live_attendance.sql di SQL Editor Supabase terlebih dahulu.'
        );
      }
      throw error;
    }
    const mapped = mapOvertimeFromRow(data);
    state.overtimes.unshift(mapped);
    return mapped;
  }

  const created = {
    id: uid('ot'),
    employeeId: payload.employeeId,
    date: payload.date,
    mode: payload.mode,
    division: payload.division || '',
    shiftId: payload.shiftId || null,
    overtimeType: payload.overtimeType,
    quantity: payload.quantity,
    unit: payload.unit,
    rate: payload.rate,
    totalPay: payload.totalPay,
    checkInTime: hasCheckIn ? nowIso : null,
    checkOutTime: null,
    checkInLoc: payload.checkInLoc || null,
    checkOutLoc: null,
    checkInPhoto: payload.photoDataUrl || null,
    checkOutPhoto: null,
    liveRevenue: null,
    note: payload.note || '',
    status: payload.status
  };
  state.overtimes.unshift(created);
  saveState();
  return created;
}

export async function completeOvertimeCheckOut({
  overtime,
  location,
  photoDataUrl,
  liveRevenue,
  extraNote
}) {
  assertWritable();
  const nowIso = new Date().toISOString();
  const mergedNote = extraNote
    ? overtime.note
      ? `${overtime.note} | ${extraNote}`
      : extraNote
    : overtime.note || '';

  if (cloudMode) {
    const sb = getSupabaseClient();
    const photoPath = await uploadSelfieDataUrl(
      photoDataUrl,
      currentAuthUid || overtime.employeeId,
      'lembur_pulang'
    );
    const { data, error } = await sb
      .from('overtimes')
      .update({
        check_out_time: nowIso,
        check_out_loc: location,
        check_out_photo_path: photoPath,
        shopee_revenue: liveRevenue ? liveRevenue.shopee : 0,
        tiktok_revenue: liveRevenue ? liveRevenue.tiktok : 0,
        note: mergedNote,
        updated_at: nowIso
      })
      .eq('id', overtime.id)
      .select()
      .single();
    if (error) throw error;
    const mapped = mapOvertimeFromRow(data);
    const idx = state.overtimes.findIndex((o) => o.id === overtime.id);
    if (idx >= 0) state.overtimes[idx] = mapped;
    return mapped;
  }

  overtime.checkOutTime = nowIso;
  overtime.checkOutLoc = location;
  overtime.checkOutPhoto = photoDataUrl;
  overtime.liveRevenue = liveRevenue || null;
  overtime.note = mergedNote;
  saveState();
  return overtime;
}

export async function updateOvertimeStatus(id, status) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('overtimes')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw error;
  }
  const item = state.overtimes.find((o) => o.id === id);
  if (item) item.status = status;
  saveState();
}

export async function deleteOvertimeRecord(id) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('overtimes').delete().eq('id', id);
    if (error) throw error;
  }
  state.overtimes = state.overtimes.filter((o) => o.id !== id);
  saveState();
}

export async function createLoanRecord(payload) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { data, error } = await sb
      .from('loans')
      .insert({
        employee_id: payload.employeeId,
        date: payload.date,
        amount: payload.amount,
        deduct_per_period: payload.deductPerPeriod,
        remaining: payload.remaining,
        note: payload.note,
        status: payload.status
      })
      .select()
      .single();
    if (error) throw error;
    const mapped = mapLoanFromRow(data);
    state.loans.unshift(mapped);
    return mapped;
  }
  const created = { id: uid('loan'), ...payload };
  state.loans.unshift(created);
  saveState();
  return created;
}

export async function updateLoanBalance(loan, newRemaining) {
  assertWritable();
  const nextStatus = newRemaining <= 0 ? 'PAID' : 'ACTIVE';
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('loans')
      .update({
        remaining: newRemaining,
        status: nextStatus,
        updated_at: new Date().toISOString()
      })
      .eq('id', loan.id);
    if (error) throw error;
  }
  loan.remaining = newRemaining;
  loan.status = nextStatus;
  saveState();
}

export async function deleteLoanRecord(id) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('loans').delete().eq('id', id);
    if (error) throw error;
  }
  state.loans = state.loans.filter((l) => l.id !== id);
  saveState();
}

export async function savePayrollBonusRecord(periodKey, employeeId, amount, note) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('payroll_bonuses').upsert(
      {
        period_key: periodKey,
        employee_id: employeeId,
        amount,
        note,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'period_key,employee_id' }
    );
    if (error) throw error;
  }
  state.payrollBonuses[`${periodKey}_${employeeId}`] = { amount, note };
  saveState();
}

export async function saveOrderRecord(payload, existingId = null) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const row = {
      pemesan: payload.pemesan,
      jenis_yasin: payload.jenisYasin,
      cover: payload.cover,
      jumlah: payload.jumlah,
      status_desain: payload.statusDesain,
      nama_alamat: payload.namaAlamat,
      order_masuk: payload.orderMasuk,
      ket_data: payload.ketData,
      updated_at: new Date().toISOString()
    };
    const res = existingId
      ? await sb.from('orders').update(row).eq('id', existingId).select().single()
      : await sb.from('orders').insert(row).select().single();
    if (res.error) throw res.error;
    const mapped = mapOrderFromRow(res.data);
    if (existingId) {
      const idx = state.orders.findIndex((o) => o.id === existingId);
      if (idx >= 0) state.orders[idx] = mapped;
    } else {
      state.orders.unshift(mapped);
    }
    return mapped;
  }

  if (existingId) {
    const ord = state.orders.find((o) => o.id === existingId);
    if (ord) Object.assign(ord, payload);
    saveState();
    return ord;
  }
  const created = { id: uid('ord'), ...payload };
  state.orders.unshift(created);
  saveState();
  return created;
}

export async function deleteOrderRecord(id) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('orders').delete().eq('id', id);
    if (error) throw error;
  }
  state.orders = state.orders.filter((o) => o.id !== id);
  saveState();
}

export async function createLeaveRequestRecord(payload) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { data, error } = await sb
      .from('leave_requests')
      .insert({
        employee_id: payload.employeeId,
        date: payload.date,
        end_date: payload.endDate || payload.date,
        days_count: payload.daysCount || 1,
        leave_type: payload.leaveType || 'IZIN',
        reason: payload.reason,
        status: payload.status || 'PENDING',
        admin_note: payload.adminNote || ''
      })
      .select()
      .single();
    if (error) {
      if (String(error.message || '').toLowerCase().includes('leave_requests')) {
        throw new Error(
          'Tabel pengajuan izin belum dibuat di Supabase. Jalankan file supabase/add_leave_requests.sql di SQL Editor Supabase terlebih dahulu.'
        );
      }
      throw error;
    }
    const mapped = mapLeaveFromRow(data);
    state.leaveRequests.unshift(mapped);
    return mapped;
  }

  const created = { id: uid('lv'), ...payload };
  state.leaveRequests.unshift(created);
  saveState();
  return created;
}

export async function updateLeaveRequestStatus(id, status, adminNote = '') {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('leave_requests')
      .update({
        status,
        admin_note: adminNote,
        updated_at: new Date().toISOString()
      })
      .eq('id', id);
    if (error) throw error;
  }
  const item = state.leaveRequests.find((l) => l.id === id);
  if (item) {
    item.status = status;
    item.adminNote = adminNote;
  }
  saveState();
}

export async function deleteLeaveRequestRecord(id) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('leave_requests').delete().eq('id', id);
    if (error) throw error;
  }
  state.leaveRequests = state.leaveRequests.filter((l) => l.id !== id);
  saveState();
}

export async function createCashflowEntry(payload) {
  assertWritable();
  const row = {
    date: payload.date || todayISO(0),
    entry_type: payload.entryType === 'IN' ? 'IN' : 'OUT',
    category: String(payload.category || 'Lainnya').trim(),
    division: payload.division || 'UMUM',
    payment_method: payload.paymentMethod || 'TUNAI',
    amount: Math.max(1, Math.round(Number(payload.amount) || 0)),
    description: String(payload.description || '').trim(),
    source_role: payload.sourceRole === 'EMPLOYEE' ? 'EMPLOYEE' : 'ADMIN',
    employee_id: payload.employeeId || null,
    created_by_name: String(payload.createdByName || '').trim(),
    status: payload.status || (payload.sourceRole === 'EMPLOYEE' ? 'PENDING' : 'APPROVED'),
    admin_note: String(payload.adminNote || '').trim()
  };

  if (cloudMode) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.from('cashflow_entries').insert(row).select().single();
    if (error) {
      if (String(error.message || '').toLowerCase().includes('cashflow_entries')) {
        cashflowTableMissing = true;
        throw new Error(
          'Tabel Arus Kas belum dibuat di Supabase. Jalankan file supabase/add_cashflow_and_scale_100.sql di SQL Editor Supabase terlebih dahulu.'
        );
      }
      throw error;
    }
    cashflowTableMissing = false;
    const mapped = mapCashflowFromRow(data);
    if (!Array.isArray(state.cashflowEntries)) state.cashflowEntries = [];
    state.cashflowEntries.unshift(mapped);
    return mapped;
  }

  const created = {
    id: uid('cf'),
    date: row.date,
    entryType: row.entry_type,
    category: row.category,
    division: row.division,
    paymentMethod: row.payment_method,
    amount: row.amount,
    description: row.description,
    sourceRole: row.source_role,
    employeeId: row.employee_id,
    createdByName: row.created_by_name,
    status: row.status,
    adminNote: row.admin_note,
    createdAt: new Date().toISOString()
  };
  if (!Array.isArray(state.cashflowEntries)) state.cashflowEntries = [];
  state.cashflowEntries.unshift(created);
  saveState();
  return created;
}

export async function updateCashflowStatus(id, status, adminNote = '') {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('cashflow_entries')
      .update({
        status,
        admin_note: adminNote,
        updated_at: new Date().toISOString()
      })
      .eq('id', id);
    if (error) throw error;
  }
  const item = (state.cashflowEntries || []).find((c) => c.id === id);
  if (item) {
    item.status = status;
    item.adminNote = adminNote;
  }
  saveState();
}

export async function deleteCashflowEntry(id) {
  assertWritable();
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb.from('cashflow_entries').delete().eq('id', id);
    if (error) throw error;
  }
  state.cashflowEntries = (state.cashflowEntries || []).filter((c) => c.id !== id);
  saveState();
}

export async function saveCompanySettingsRecord(s) {
  assertWritable();
  // Pastikan aturan jam Percetakan selalu terkunci: 07:00, 15:00, 17:00
  s.percetakan.startTime = PERCETAKAN_LOCKED_SCHEDULE.startTime;
  s.percetakan.minOutTime = PERCETAKAN_LOCKED_SCHEDULE.minOutTime;
  s.percetakan.maxOutTime = PERCETAKAN_LOCKED_SCHEDULE.maxOutTime;
  s.percetakan.scheduleLocked = true;
  if (!s.appTheme) s.appTheme = getSavedLocalTheme() || DEFAULT_THEME_ID;

  let migrationNeeded = false;
  if (cloudMode) {
    const sb = getSupabaseClient();
    const basePayload = {
      company_name: s.companyName,
      office_lat: s.officeLat,
      office_lng: s.officeLng,
      geofence_radius_meters: s.geofenceRadiusMeters,
      enforce_geofence: s.enforceGeofence,
      work_days_per_month: s.workDaysPerMonth,
      percetakan_start_time: PERCETAKAN_LOCKED_SCHEDULE.startTime,
      percetakan_min_out_time: PERCETAKAN_LOCKED_SCHEDULE.minOutTime,
      percetakan_max_out_time: PERCETAKAN_LOCKED_SCHEDULE.maxOutTime,
      percetakan_hard_cover_rate: s.percetakan.hardCoverRatePerPcs,
      percetakan_soft_cover_rate: s.percetakan.softCoverRatePerPcs,
      percetakan_hourly_overtime_rate: s.percetakan.hourlyOvertimeRate,
      live_default_base_salary: s.live.defaultBaseSalary,
      live_overtime_hourly_rate: s.live.overtimeHourlyRate,
      live_checkout_tolerance_hours: s.checkoutToleranceHours,
      live_shifts: s.live.shifts,
      updated_at: new Date().toISOString()
    };
    const extendedPayload = {
      ...basePayload,
      office_label: s.officeLabel || 'Kantor Pusat LGS GRAFIS',
      office_location_locked: Boolean(s.officeLocationLocked),
      office_locked_at: s.officeLocationLocked ? s.officeLockedAt || new Date().toISOString() : null,
      block_fake_gps: s.blockFakeGps !== false,
      max_gps_accuracy_meters: Number(s.maxGpsAccuracyMeters) || 250
    };
    const fullPayload = {
      ...extendedPayload,
      app_theme: s.appTheme
    };

    const { error } = await sb.from('company_settings').update(fullPayload).eq('id', 1);
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (msg.includes('column') || error.code === 'PGRST204' || error.code === '42703') {
        // Coba tanpa app_theme dulu (jika kolom geofence sudah ada tapi app_theme belum dimigrasi)
        const retryExt = await sb.from('company_settings').update(extendedPayload).eq('id', 1);
        if (retryExt.error) {
          const fallback = await sb.from('company_settings').update(basePayload).eq('id', 1);
          if (fallback.error) throw fallback.error;
        }
        migrationNeeded = true;
      } else {
        throw error;
      }
    }
  }
  state.settings = s;
  saveState();
  return { migrationNeeded };
}

export async function saveAppThemeSetting(themeId) {
  assertWritable();
  const nextSettings = structuredClone(state.settings);
  nextSettings.appTheme = themeId || DEFAULT_THEME_ID;

  let cloudSynced = !cloudMode;
  let migrationNeeded = false;

  if (cloudMode) {
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('company_settings')
      .update({ app_theme: nextSettings.appTheme, updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (msg.includes('column') || error.code === 'PGRST204' || error.code === '42703') {
        migrationNeeded = true;
      } else {
        throw error;
      }
    } else {
      cloudSynced = true;
    }
  }

  state.settings = nextSettings;
  saveState();
  return { cloudSynced, migrationNeeded };
}

// ============================================================================
// ATURAN JADWAL & DEADLINE AUTO-CHECKOUT (DIKUNCI)
// - Percetakan:
//     * Absen Masuk: >= 07:00 (dan <= 17:00)
//     * Absen Pulang: > 15:00 s/d 17:00
//     * Lewat 17:00 belum absen pulang -> Auto-Checkout otomatis & ½ Hari (0.5)
// - Live Media Sosial: Jam selesai shift + toleransi 2 jam
// ============================================================================

export function getPercetakanCheckInStartDate(dateISO) {
  const [y, m, d] = String(dateISO || todayISO(0)).split('-').map(Number);
  const [sh, sm] = PERCETAKAN_LOCKED_SCHEDULE.startTime.split(':').map(Number);
  return new Date(y, m - 1, d, sh, sm, 0, 0);
}

export function getPercetakanMinOutDate(attRecord) {
  const [y, m, d] = String(attRecord?.date || todayISO(0)).split('-').map(Number);
  const [mh, mm] = PERCETAKAN_LOCKED_SCHEDULE.minOutTime.split(':').map(Number);
  return new Date(y, m - 1, d, mh, mm, 0, 0);
}

export function getCheckoutDeadlineDate(attRecord) {
  const settings = state.settings;
  const [y, m, d] = String(attRecord?.date || todayISO(0)).split('-').map(Number);

  if (attRecord.mode === 'PERCETAKAN') {
    const [mh, mm] = PERCETAKAN_LOCKED_SCHEDULE.maxOutTime.split(':').map(Number);
    return new Date(y, m - 1, d, mh, mm, 0, 0);
  }

  // Live Media Sosial: selesai shift + toleransi maksimal 2 jam
  const tolHours = Number(settings.checkoutToleranceHours ?? 2);
  const shift =
    settings.live.shifts.find((s) => s.id === Number(attRecord.shiftId)) || settings.live.shifts[0];
  const [eh, em] = shift.end.split(':').map(Number);
  const deadline = new Date(y, m - 1, d, eh, em, 0, 0);
  deadline.setHours(deadline.getHours() + tolHours);
  return deadline;
}

export function getPercetakanCheckInStatus(dateISO = todayISO(0), now = new Date()) {
  const startDt = getPercetakanCheckInStartDate(dateISO);
  const endDt = getCheckoutDeadlineDate({ date: dateISO, mode: 'PERCETAKAN' });
  const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  if (now < startDt) {
    return {
      allowed: false,
      state: 'TOO_EARLY',
      reason: `🔒 Absen Masuk Percetakan baru bisa dilakukan mulai pukul ${PERCETAKAN_LOCKED_SCHEDULE.startTime} pagi (saat ini pukul ${nowHHMM}).`
    };
  }
  if (now > endDt) {
    return {
      allowed: false,
      state: 'CLOSED',
      reason: `🔒 Batas jam absen Percetakan hari ini (${PERCETAKAN_LOCKED_SCHEDULE.startTime} – ${PERCETAKAN_LOCKED_SCHEDULE.maxOutTime}) telah berakhir.`
    };
  }
  return { allowed: true, state: 'OPEN', reason: '' };
}

export function getPercetakanCheckOutStatus(attRecord, now = new Date()) {
  if (!attRecord || attRecord.mode !== 'PERCETAKAN') {
    return { allowed: true, tooEarly: false, passedDeadline: false, state: 'OPEN', reason: '' };
  }
  const minOutDt = getPercetakanMinOutDate(attRecord);
  const maxOutDt = getCheckoutDeadlineDate(attRecord);
  const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  if (now < minOutDt) {
    return {
      allowed: false,
      tooEarly: true,
      passedDeadline: false,
      state: 'TOO_EARLY',
      reason: `🔒 Absen Pulang Percetakan baru bisa dilakukan setelah pukul ${PERCETAKAN_LOCKED_SCHEDULE.minOutTime} (saat ini pukul ${nowHHMM}). Batas absen pulang sampai pukul ${PERCETAKAN_LOCKED_SCHEDULE.maxOutTime}.`
    };
  }
  if (now > maxOutDt) {
    return {
      allowed: false,
      tooEarly: false,
      passedDeadline: true,
      state: 'EXPIRED',
      reason: `⏰ Batas Absen Pulang Percetakan (${PERCETAKAN_LOCKED_SCHEDULE.maxOutTime}) telah lewat. Aplikasi otomatis melakukan absen pulang & mencatat kehadiran ½ Hari.`
    };
  }
  return {
    allowed: true,
    tooEarly: false,
    passedDeadline: false,
    state: 'OPEN',
    reason: ''
  };
}

/**
 * Jalankan Auto-Checkout:
 * - Di mode Supabase: memanggil RPC `public.run_auto_checkout()` di server Postgres lalu refresh tabel attendance
 * - Di mode Lokal: memproses langsung di state lokal
 */
export async function runAutoCheckoutEngine() {
  if (readOnlyMode) return 0;
  if (cloudMode) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.rpc('run_auto_checkout');
    if (error) throw error;
    const count = Number(data) || 0;
    if (count > 0) {
      const windowStart = getMonthBounds(shiftMonthISO(currentMonthISO(), -1)).start;
      const attRes = await fetchRowsPaginated(
        () => sb.from('attendance').select('*').gte('date', windowStart).order('date', { ascending: false }),
        { pageSize: 1000, maxPages: 12 }
      );
      if (!attRes.error && attRes.data) {
        state.attendance = attRes.data.map(mapAttendanceFromRow);
      }
    }
    return count;
  }

  const now = new Date();
  let updatedCount = 0;

  state.attendance.forEach((att) => {
    if (att.checkInTime && !att.checkOutTime) {
      const deadline = getCheckoutDeadlineDate(att);
      if (now > deadline) {
        att.checkOutTime = deadline.toISOString();
        att.autoCheckout = true;
        att.dayWeight = 0.5;
        att.status = 'SETENGAH_HARI';
        const reason =
          att.mode === 'PERCETAKAN'
            ? `Auto-absen sistem (belum absen pulang sampai batas ${PERCETAKAN_LOCKED_SCHEDULE.maxOutTime}) — tercatat ½ Hari`
            : `Auto-absen sistem (melewati toleransi ${state.settings.checkoutToleranceHours} jam setelah shift) — tercatat ½ Hari`;
        att.note = (att.note ? att.note + ' | ' : '') + reason;
        updatedCount++;
      }
    }
  });

  if (updatedCount > 0) {
    saveState();
  }
  return updatedCount;
}
