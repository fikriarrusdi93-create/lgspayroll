/**
 * Halaman Payroll & Slip Gaji — LGS GRAFIS
 * - Basis 26 Hari Kerja / Bulan (Gaji 1 Bulan ÷ 26 = Upah per 1 Hari Kerja)
 * - Kotak KPI khusus "Tidak Masuk" yang terisi otomatis Minus sesuai hari
 * - Kotak input Hari Tidak Masuk per karyawan (langsung memotong gaji & tersimpan ke Supabase Cloud)
 */

import {
  getState,
  currentMonthISO,
  formatRupiah,
  ensureMonthLoaded,
  getCheckoutDeadlineDate,
  runAutoCheckoutEngine,
  savePayrollBonusRecord,
  updateLoanBalance
} from '../store.js';
import { calculateAllPayroll, getDateRangeForPeriod } from '../payroll.js';
import { exportToExcel } from '../export.js';

export function renderPayrollView(container, ctx) {
  let selectedMonth = currentMonthISO();
  let periodType = 'FULL';
  let modeFilter = 'ALL';
  const isEmployee = ctx.activeUser.role === 'EMPLOYEE';
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  const canEdit = !isEmployee && !isReadOnly;

  function draw() {
    const state = getState();
    const range = getDateRangeForPeriod(selectedMonth, periodType);
    const workDays = Number(state.settings.workDaysPerMonth || 26);
    const targetDays = Math.round(workDays * range.factor);

    let rows = calculateAllPayroll(selectedMonth, periodType, modeFilter);
    if (isEmployee) {
      rows = rows.filter((r) => r.employee.id === ctx.activeUser.employeeId);
    }

    const sumBase = rows.reduce((s, r) => s + r.basePeriodSalary, 0);
    const sumOT = rows.reduce((s, r) => s + r.overtimePay, 0);
    const sumBonus = rows.reduce((s, r) => s + r.ownerBonus, 0);
    const sumAbsentDays = rows.reduce((s, r) => s + r.absentDays, 0);
    const sumAbsent = rows.reduce((s, r) => s + r.absentDeduction, 0);
    const sumHalf = rows.reduce((s, r) => s + r.halfDayDeduction, 0);
    const sumLoan = rows.reduce((s, r) => s + r.loanDeduction, 0);
    const sumNet = rows.reduce((s, r) => s + r.netPay, 0);

    container.innerHTML = `
      <div class="stack">
        <div class="alert alert-info">
          <span>🧮</span>
          <div>
            <strong>Rumus Gaji Otomatis (${workDays} Hari Kerja / Bulan):</strong>
            Gaji per 1 Hari = <strong>Gaji 1 Bulan ÷ ${workDays} Hari</strong> (contoh: Rp 2.200.000 ÷ ${workDays} = <strong>${formatRupiah(2200000 / workDays)}/hari</strong>).
            Isi kotak <strong>Tidak Masuk (Hari)</strong> di tabel (atau otomatis dari Izin ACC) untuk langsung memotong minus sesuai hari.
          </div>
        </div>

        <!-- 5 KOTAK KPI TERMASUK KOTAK KHUSUS TIDAK MASUK (MINUS SESUAI HARI) -->
        <div class="grid grid-5">
          <div class="card">
            <div class="kpi-label">Gaji Pokok Standar (${targetDays} Hr)</div>
            <div class="kpi-value" style="font-size:19px;">${formatRupiah(sumBase)}</div>
            <div class="kpi-hint">${range.label}</div>
          </div>

          <div class="card">
            <div class="kpi-label">Lembur + Bonus Owner</div>
            <div class="kpi-value" style="font-size:19px;color:var(--success);">+ ${formatRupiah(sumOT + sumBonus)}</div>
            <div class="kpi-hint">Lembur: ${formatRupiah(sumOT)} • Bonus: ${formatRupiah(sumBonus)}</div>
          </div>

          <!-- KOTAK KHUSUS TIDAK MASUK (MINUS SESUAI HARI) -->
          <div class="card" style="background:#fef2f2;border-color:#fca5a5;">
            <div class="kpi-label" style="color:#991b1b;">🚫 Tidak Masuk (Minus Hari)</div>
            <div class="kpi-value" style="font-size:19px;color:#dc2626;">${sumAbsent > 0 ? `- ${formatRupiah(sumAbsent)}` : '- Rp 0'}</div>
            <div class="kpi-hint" style="color:#b91c1c;font-weight:600;">Total: - ${sumAbsentDays} Hari Tidak Masuk</div>
          </div>

          <div class="card">
            <div class="kpi-label">Pot. ½ Hari &amp; Pinjaman</div>
            <div class="kpi-value" style="font-size:19px;color:#d97706;">${sumHalf + sumLoan > 0 ? `- ${formatRupiah(sumHalf + sumLoan)}` : 'Rp 0'}</div>
            <div class="kpi-hint">½ Hr: ${formatRupiah(sumHalf)} • Kasbon: ${formatRupiah(sumLoan)}</div>
          </div>

          <div class="card" style="background:var(--brand-gradient);color:#fff;border:none;">
            <div class="kpi-label" style="color:rgba(255,255,255,0.85);">Total Gaji Bersih</div>
            <div class="kpi-value" style="font-size:21px;color:#fff;">${formatRupiah(sumNet)}</div>
            <div class="kpi-hint" style="color:rgba(255,255,255,0.82);">${rows.length} karyawan</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">💰 Kalkulasi Payroll &amp; Slip Gaji</div>
              <div class="card-sub">Bulan Penuh = ${workDays} hari kerja • 2 Mingguan (P1/P2) = ${Math.round(workDays / 2)} hari kerja</div>
            </div>
            <div class="row">
              <input type="month" id="payMonth" class="form-control" style="width:auto;" value="${selectedMonth}" />
              <select id="payPeriod" class="form-control" style="width:auto;">
                <option value="FULL" ${periodType === 'FULL' ? 'selected' : ''}>Bulan Penuh (${workDays} Hari Kerja)</option>
                <option value="P1" ${periodType === 'P1' ? 'selected' : ''}>2 Mingguan — Periode 1 (${Math.round(workDays / 2)} Hari)</option>
                <option value="P2" ${periodType === 'P2' ? 'selected' : ''}>2 Mingguan — Periode 2 (${Math.round(workDays / 2)} Hari)</option>
              </select>
              ${
                !isEmployee
                  ? `<select id="payMode" class="form-control" style="width:auto;">
                      <option value="ALL" ${modeFilter === 'ALL' ? 'selected' : ''}>Semua Divisi</option>
                      <option value="PERCETAKAN" ${modeFilter === 'PERCETAKAN' ? 'selected' : ''}>Percetakan Saja</option>
                      <option value="LIVE" ${modeFilter === 'LIVE' ? 'selected' : ''}>Live Media Sosial Saja</option>
                    </select>
                    ${canEdit ? `<button id="btnAutoFillAbsent" class="btn btn-secondary btn-sm" title="Isi otomatis hari tidak masuk dari (Target Hari - Hadir) saat tutup buku akhir bulan">⚡ Tutup Buku (${targetDays} - Hadir)</button>` : ''}`
                  : ''
              }
              <button id="btnExportPayroll" class="btn btn-success btn-sm">📥 Export Excel</button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Karyawan / Norek</th>
                  <th>Kehadiran</th>
                  <th class="num">Gaji Pokok / Rate</th>
                  <th>Kotak Tidak Masuk (Hari)</th>
                  <th class="num">Minus Tidak Masuk</th>
                  <th class="num">Lembur &amp; Bonus</th>
                  <th class="num">Pot. ½ Hr &amp; Kasbon</th>
                  <th class="num">Gaji Bersih</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${
                  rows.length === 0
                    ? `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted);">Belum ada data karyawan untuk dihitung.</td></tr>`
                    : rows
                        .map(
                          (r) => `
                  <tr>
                    <td>
                      <strong>${r.employee.name}</strong>
                      <div><span class="badge ${r.employee.mode === 'PERCETAKAN' ? 'badge-blue' : 'badge-purple'}" style="margin-top:2px;">${r.employee.division}</span></div>
                      <div style="font-size:10.5px;color:var(--text-muted);font-family:monospace;margin-top:2px;">${r.employee.norek || '-'}</div>
                    </td>
                    <td style="font-size:12px;white-space:nowrap;">
                      <div>Hadir: <strong style="color:var(--success);">${r.effectiveDays} hr</strong></div>
                      ${r.halfDays > 0 ? `<span class="badge badge-red">½ Hari: ${r.halfDays}x</span>` : ''}
                      ${r.approvedLeaveDays > 0 ? `<span class="badge badge-amber" style="margin-top:2px;">Izin ACC: ${r.approvedLeaveDays} hr</span>` : ''}
                    </td>
                    <td class="num">
                      <div>${formatRupiah(r.basePeriodSalary)}</div>
                      <div style="font-size:10.5px;color:var(--text-muted);font-weight:500;">${formatRupiah(r.dailyRate)} / hari</div>
                    </td>
                    <td>
                      ${
                        canEdit
                          ? `<div class="row" style="gap:4px;flex-wrap:nowrap;">
                              <button class="btn btn-secondary btn-xs btn-abs-dec" data-emp="${r.employee.id}" title="Kurangi 1 hari">−</button>
                              <input type="number" class="form-control input-absent-days" data-emp="${r.employee.id}" min="0" max="${r.expectedWorkDays}" value="${r.absentDays}" style="width:62px;padding:5px 7px;text-align:center;font-weight:700;color:${r.absentDays > 0 ? '#dc2626' : '#0b2538'};" />
                              <button class="btn btn-secondary btn-xs btn-abs-inc" data-emp="${r.employee.id}" title="Tambah 1 hari tidak masuk">＋</button>
                             </div>
                             <div style="font-size:10.5px;color:var(--text-muted);margin-top:2px;">${r.absentDays > 0 ? `Minus ${r.absentDays} hari` : '0 hari tidak masuk'}</div>`
                          : `<strong style="color:${r.absentDays > 0 ? '#dc2626' : 'var(--text-muted)'};">${r.absentDays > 0 ? `- ${r.absentDays} Hari` : '0 Hari'}</strong>`
                      }
                    </td>
                    <td class="num" style="color:${r.absentDeduction > 0 ? 'var(--danger)' : 'var(--text-muted)'};">
                      ${r.absentDeduction > 0 ? `- ${formatRupiah(r.absentDeduction)}` : '- Rp 0'}
                      ${r.absentDays > 0 ? `<div style="font-size:10.5px;color:var(--text-muted);font-weight:500;">-${r.absentDays} × ${formatRupiah(r.dailyRate)}</div>` : ''}
                    </td>
                    <td class="num">
                      <div style="color:var(--success);">+ ${formatRupiah(r.overtimePay + r.ownerBonus)}</div>
                      <div style="font-size:10.5px;color:var(--text-muted);font-weight:500;">L: ${formatRupiah(r.overtimePay)} • B: ${formatRupiah(r.ownerBonus)}</div>
                      ${
                        canEdit
                          ? `<button class="btn btn-secondary btn-xs" style="margin-top:3px;" data-bonus="${r.employee.id}">✏️ Bonus</button>`
                          : ''
                      }
                    </td>
                    <td class="num" style="color:${r.halfDayDeduction + r.loanDeduction > 0 ? 'var(--danger)' : 'var(--text-muted)'};">
                      ${r.halfDayDeduction + r.loanDeduction > 0 ? `- ${formatRupiah(r.halfDayDeduction + r.loanDeduction)}` : 'Rp 0'}
                      ${r.halfDayDeduction > 0 ? `<div style="font-size:10.5px;color:var(--danger);font-weight:600;">½ Hari (${r.halfDays}×): −${formatRupiah(r.halfDayDeduction)}</div>` : ''}
                      ${r.totalRemainingLoan > 0 ? `<div style="font-size:10.5px;color:var(--text-muted);font-weight:500;">Kasbon: ${formatRupiah(r.loanDeduction)} (Sisa ${formatRupiah(r.totalRemainingLoan)})</div>` : ''}
                    </td>
                    <td class="num" style="font-size:15px;color:var(--primary);">${formatRupiah(r.netPay)}</td>
                    <td>
                      <div class="row" style="gap:5px;flex-wrap:nowrap;">
                        <button class="btn btn-primary btn-xs" data-slip="${r.employee.id}">🧾 Slip</button>
                        ${
                          canEdit && r.loanDeduction > 0
                            ? `<button class="btn btn-warning btn-xs" title="Eksekusi pengurangan saldo pinjaman setelah transfer gaji" data-settle-loan="${r.employee.id}">✓ Potong</button>`
                            : ''
                        }
                      </div>
                    </td>
                  </tr>
                `
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#payMonth')?.addEventListener('change', async (e) => {
      selectedMonth = e.target.value;
      try {
        await ensureMonthLoaded(selectedMonth);
      } catch (err) {
        ctx.toast(err.message || 'Gagal memuat data bulan tersebut.', 'error');
      }
      draw();
    });
    container.querySelector('#payPeriod')?.addEventListener('change', (e) => {
      periodType = e.target.value;
      draw();
    });
    container.querySelector('#payMode')?.addEventListener('change', (e) => {
      modeFilter = e.target.value;
      draw();
    });

    async function updateAbsentDaysForEmployee(empId, days) {
      const clamped = Math.max(0, Math.min(targetDays, Math.round(Number(days) || 0)));
      try {
        await savePayrollBonusRecord(
          `ABSENT_${range.key}`,
          empId,
          clamped,
          `Tidak masuk ${clamped} hari`
        );
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal menyimpan hari tidak masuk.', 'error');
      }
    }

    // Input kotak Tidak Masuk langsung per karyawan
    container.querySelectorAll('.input-absent-days').forEach((inp) => {
      inp.addEventListener('change', () => {
        updateAbsentDaysForEmployee(inp.getAttribute('data-emp'), inp.value);
      });
    });
    container.querySelectorAll('.btn-abs-dec').forEach((btn) => {
      btn.addEventListener('click', () => {
        const empId = btn.getAttribute('data-emp');
        const r = rows.find((x) => x.employee.id === empId);
        if (r) updateAbsentDaysForEmployee(empId, Math.max(0, r.absentDays - 1));
      });
    });
    container.querySelectorAll('.btn-abs-inc').forEach((btn) => {
      btn.addEventListener('click', () => {
        const empId = btn.getAttribute('data-emp');
        const r = rows.find((x) => x.employee.id === empId);
        if (r) updateAbsentDaysForEmployee(empId, Math.min(targetDays, r.absentDays + 1));
      });
    });

    // Tombol Tutup Buku Akhir Bulan: isi otomatis dari (Target Hari - Hadir)
    container.querySelector('#btnAutoFillAbsent')?.addEventListener('click', async () => {
      if (
        !confirm(
          `Isi otomatis kotak Tidak Masuk seluruh karyawan berdasarkan (${targetDays} Hari Target dikurangi Jumlah Hari Hadir)? Cocok digunakan saat tutup buku akhir periode.`
        )
      ) {
        return;
      }
      try {
        for (const r of rows) {
          await savePayrollBonusRecord(
            `ABSENT_${range.key}`,
            r.employee.id,
            r.autoMissingFromTarget,
            `Auto tutup buku (${targetDays} - ${r.attendanceCount} hadir)`
          );
        }
        ctx.toast('Hari tidak masuk otomatis dihitung dari rekap absensi.', 'success');
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal menghitung otomatis.', 'error');
      }
    });

    container.querySelectorAll('[data-bonus]').forEach((b) => {
      b.addEventListener('click', () => {
        const empId = b.getAttribute('data-bonus');
        const r = rows.find((x) => x.employee.id === empId);
        if (!r) return;
        ctx.openModal({
          title: `🎁 Bonus / Lain-lain Owner — ${r.employee.name}`,
          bodyHtml: `
            <div class="stack">
              <div class="form-group">
                <label class="form-label">Nominal Bonus Owner (Rp)</label>
                <input type="number" id="bonusAmt" class="form-control" min="0" step="10000" value="${r.ownerBonus}" />
              </div>
              <div class="form-group">
                <label class="form-label">Keterangan Bonus</label>
                <input type="text" id="bonusNote" class="form-control" value="${r.ownerBonusNote}" placeholder="Misal: Bonus kerajinan / omset melampaui target..." />
              </div>
            </div>
          `,
          footerHtml: `
            <button class="btn btn-secondary" id="mCancel">Batal</button>
            <button class="btn btn-primary" id="mSave">Simpan Bonus</button>
          `,
          onMount: (modalEl) => {
            modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
            modalEl.querySelector('#mSave').addEventListener('click', async () => {
              const saveBtn = modalEl.querySelector('#mSave');
              saveBtn.disabled = true;
              try {
                await savePayrollBonusRecord(
                  range.key,
                  empId,
                  Math.max(0, Number(modalEl.querySelector('#bonusAmt').value) || 0),
                  modalEl.querySelector('#bonusNote').value.trim()
                );
                ctx.closeModal();
                ctx.toast(`Bonus Owner untuk ${r.employee.name} diperbarui.`, 'success');
                draw();
              } catch (err) {
                ctx.toast(err.message || 'Gagal menyimpan bonus.', 'error');
                saveBtn.disabled = false;
              }
            });
          }
        });
      });
    });

    container.querySelectorAll('[data-settle-loan]').forEach((b) => {
      b.addEventListener('click', async () => {
        const empId = b.getAttribute('data-settle-loan');
        const r = rows.find((x) => x.employee.id === empId);
        if (!r || r.loanDeduction <= 0) return;
        if (!confirm(`Kurangi sisa pinjaman ${r.employee.name} sebesar ${formatRupiah(r.loanDeduction)} karena sudah dipotong di gajian periode ini?`)) {
          return;
        }
        try {
          for (const loan of r.activeLoans) {
            const deduct = Math.min(Number(loan.remaining), Number(loan.deductPerPeriod) || Number(loan.remaining));
            const newRem = Math.max(0, Number(loan.remaining) - deduct);
            await updateLoanBalance(loan, newRem);
          }
          ctx.toast(`Saldo pinjaman ${r.employee.name} berhasil dipotong otomatis.`, 'success');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal memotong saldo pinjaman.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-slip]').forEach((b) => {
      b.addEventListener('click', () => {
        const empId = b.getAttribute('data-slip');
        const r = rows.find((x) => x.employee.id === empId);
        if (!r) return;

        const slipHtml = `
          <div id="printArea" class="slip-box">
            <div style="display:flex;align-items:center;justify-content:center;gap:12px;border-bottom:2px solid #0b6e75;padding-bottom:10px;margin-bottom:14px;">
              <img src="./icons/logo-lgs.jpg" onerror="this.src='./icons/logo-fallback.svg'" class="lgs-logo-circle" alt="LGS GRAFIS" width="46" height="46" />
              <div style="text-align:left;">
                <div style="font-size:18px;font-weight:800;letter-spacing:1px;color:#063954;">${state.settings.companyName}</div>
                <div style="font-size:12px;color:#475569;">SLIP GAJI KARYAWAN — ${r.range.label}</div>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:12.5px;margin-bottom:14px;">
              <div><strong>Nama:</strong> ${r.employee.name}</div>
              <div><strong>Divisi:</strong> ${r.employee.division} (${r.employee.mode})</div>
              <div><strong>No. Rekening:</strong> ${r.employee.norek || '-'}</div>
              <div><strong>Rate / Hari:</strong> ${formatRupiah(r.dailyRate)} (Basis ${r.workDaysPerMonth} Hr)</div>
            </div>

            <div style="font-weight:700;font-size:12px;color:#059669;margin-top:8px;">PENERIMAAN</div>
            <div class="slip-line"><span>Gaji Pokok Standar (${r.expectedWorkDays} Hari Kerja @ ${formatRupiah(r.dailyRate)}/hr)</span><strong>${formatRupiah(r.basePeriodSalary)}</strong></div>
            <div class="slip-line"><span>Honor Lembur (${r.overtimeCount} transaksi ACC)</span><strong>${formatRupiah(r.overtimePay)}</strong></div>
            <div class="slip-line"><span>Lain-lain / Bonus Owner ${r.ownerBonusNote ? `(${r.ownerBonusNote})` : ''}</span><strong>${formatRupiah(r.ownerBonus)}</strong></div>

            <div style="font-weight:700;font-size:12px;color:#dc2626;margin-top:12px;">POTONGAN</div>
            <div class="slip-line"><span>Tidak Masuk (- ${r.absentDays} hari × ${formatRupiah(r.dailyRate)})</span><strong>- ${formatRupiah(r.absentDeduction)}</strong></div>
            <div class="slip-line"><span>Potongan ½ Hari / Auto-Checkout (${r.halfDays}x @ 0,5 × ${formatRupiah(r.dailyRate)})</span><strong>- ${formatRupiah(r.halfDayDeduction)}</strong></div>
            <div class="slip-line"><span>Potongan Pinjaman / Kasbon (Sisa sebelum potong: ${formatRupiah(r.totalRemainingLoan)})</span><strong>- ${formatRupiah(r.loanDeduction)}</strong></div>

            <div class="slip-total">
              <span>TOTAL GAJI BERSIH (TAKE HOME PAY)</span>
              <span>${formatRupiah(r.netPay)}</span>
            </div>
            ${
              r.employee.mode === 'LIVE'
                ? `<div style="margin-top:12px;padding:10px;background:#f3faf9;border-radius:8px;font-size:12px;">
                    <strong>Ringkasan Omset Live Periode Ini:</strong> Shopee ${formatRupiah(r.totalShopee)} • TikTok ${formatRupiah(r.totalTiktok)} • Total ${formatRupiah(r.totalLiveRevenue)}
                  </div>`
                : ''
            }
          </div>
        `;

        ctx.openModal({
          title: `Slip Gaji — ${r.employee.name}`,
          bodyHtml: slipHtml,
          footerHtml: `
            <button class="btn btn-secondary" id="mClose">Tutup</button>
            <button class="btn btn-primary" id="mPrint">🖨️ Cetak / Simpan PDF</button>
          `,
          onMount: (modalEl) => {
            modalEl.querySelector('#mClose').addEventListener('click', ctx.closeModal);
            modalEl.querySelector('#mPrint').addEventListener('click', () => window.print());
          }
        });
      });
    });

    container.querySelector('#btnExportPayroll')?.addEventListener('click', () => {
      exportToExcel({
        filename: `Payroll_LGS_GRAFIS_${selectedMonth}_${periodType}`,
        sheetName: 'Payroll',
        title: `REKAP PAYROLL LGS GRAFIS — ${range.label} (Basis ${workDays} Hari Kerja/Bulan)`,
        headers: [
          'NO', 'NAMA', 'MODE', 'DIVISI', 'NOREK', 'TARGET HARI', 'HADIR EFEKTIF', 'TIDAK MASUK (HARI)', '½ HARI',
          'GAJI / HARI', 'GAJI POKOK', 'LEMBUR', 'BONUS OWNER', 'MINUS TIDAK MASUK', 'POT. ½ HARI', 'POT. PINJAMAN', 'GAJI BERSIH'
        ],
        rows: rows.map((r, i) => [
          i + 1,
          r.employee.name,
          r.employee.mode,
          r.employee.division,
          r.employee.norek,
          r.expectedWorkDays,
          r.effectiveDays,
          r.absentDays,
          r.halfDays,
          r.dailyRate,
          r.basePeriodSalary,
          r.overtimePay,
          r.ownerBonus,
          -r.absentDeduction,
          -r.halfDayDeduction,
          -r.loanDeduction,
          r.netPay
        ])
      });
      ctx.toast('File Excel Payroll berhasil diunduh.', 'success');
    });
  }

  draw();
  if (!isReadOnly) {
    const hasExpired = getState().attendance.some(
      (a) => a.checkInTime && !a.checkOutTime && new Date() > getCheckoutDeadlineDate(a)
    );
    if (hasExpired) {
      runAutoCheckoutEngine()
        .then((count) => {
          if (count > 0 && document.body.contains(container)) {
            draw();
          }
        })
        .catch(() => {});
    }
  }
}
