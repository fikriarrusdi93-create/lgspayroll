/**
 * Halaman Lembur Karyawan — LGS GRAFIS (Terintegrasi Supabase Cloud & Demo Lokal)
 */

import {
  getState,
  todayISO,
  formatRupiah,
  getEmployeeById,
  createOvertimeRecord,
  updateOvertimeStatus,
  deleteOvertimeRecord
} from '../store.js';

const OVERTIME_LABELS = {
  HARD_COVER: 'Hard Cover (per pcs)',
  SOFT_COVER: 'Soft Cover (per pcs)',
  PERCETAKAN_HOURLY: 'Percetakan (per jam)',
  LIVE_HOURLY: 'Live Normal (per jam)'
};

export function renderLembur(container, ctx) {
  const isEmployee = ctx.activeUser.role === 'EMPLOYEE';
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  const showAdminActions = !isEmployee && !isReadOnly;
  let statusFilter = 'ALL';

  function draw() {
    const state = getState();
    const rows = [...state.overtimes]
      .filter((o) => (isEmployee ? o.employeeId === ctx.activeUser.employeeId : true))
      .filter((o) => (statusFilter === 'ALL' ? true : o.status === statusFilter))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const totalApproved = rows
      .filter((o) => o.status === 'APPROVED')
      .reduce((s, o) => s + (Number(o.totalPay) || 0), 0);

    container.innerHTML = `
      <div class="stack">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">⏱ Manajemen &amp; Tombol Lembur</div>
              <div class="card-sub">
                Tarif Admin — Live: <strong>${formatRupiah(state.settings.live.overtimeHourlyRate)}/jam</strong> •
                Hard Cover: <strong>${formatRupiah(state.settings.percetakan.hardCoverRatePerPcs)}/pcs</strong> •
                Soft Cover: <strong>${formatRupiah(state.settings.percetakan.softCoverRatePerPcs)}/pcs</strong>
              </div>
            </div>
            ${!isReadOnly ? '<button id="btnAddOvertime" class="btn btn-primary btn-sm">＋ Ajukan / Input Lembur</button>' : ''}
          </div>

          <div class="row-between" style="margin-bottom:14px;">
            <div class="chip-bar">
              <button class="chip ${statusFilter === 'ALL' ? 'active' : ''}" data-st="ALL">Semua</button>
              <button class="chip ${statusFilter === 'PENDING' ? 'active' : ''}" data-st="PENDING">⏳ Menunggu ACC</button>
              <button class="chip ${statusFilter === 'APPROVED' ? 'active' : ''}" data-st="APPROVED">✅ Disetujui</button>
              <button class="chip ${statusFilter === 'REJECTED' ? 'active' : ''}" data-st="REJECTED">❌ Ditolak</button>
            </div>
            <div class="badge badge-green" style="font-size:12.5px;padding:6px 12px;">Total Lembur Disetujui: ${formatRupiah(totalApproved)}</div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Karyawan</th>
                  <th>Jenis Lembur</th>
                  <th class="num">Jumlah</th>
                  <th class="num">Honor / Satuan</th>
                  <th class="num">Total Honor</th>
                  <th>Status</th>
                  <th>Keterangan</th>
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
                          const stBadge =
                            o.status === 'APPROVED'
                              ? '<span class="badge badge-green">Disetujui</span>'
                              : o.status === 'REJECTED'
                              ? '<span class="badge badge-red">Ditolak</span>'
                              : '<span class="badge badge-amber">Menunggu ACC</span>';
                          return `
                      <tr>
                        <td>${o.date}</td>
                        <td><strong>${emp ? emp.name : o.employeeId}</strong><br/><span style="font-size:11px;color:var(--text-muted);">${emp?.division || o.mode}</span></td>
                        <td><span class="badge badge-blue">${OVERTIME_LABELS[o.overtimeType] || o.overtimeType}</span></td>
                        <td class="num">${Number(o.quantity).toLocaleString('id-ID')} ${o.unit}</td>
                        <td class="num">${formatRupiah(o.rate)}</td>
                        <td class="num" style="color:var(--primary);">${formatRupiah(o.totalPay)}</td>
                        <td>${stBadge}</td>
                        <td style="font-size:12px;color:#475569;">${o.note || '-'}</td>
                        ${
                          showAdminActions
                            ? `<td>
                              <div class="row" style="gap:5px;flex-wrap:nowrap;">
                                ${o.status !== 'APPROVED' ? `<button class="btn btn-success btn-xs" data-acc="${o.id}">✓ ACC</button>` : ''}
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

    container.querySelectorAll('[data-st]').forEach((b) => {
      b.addEventListener('click', () => {
        statusFilter = b.getAttribute('data-st');
        draw();
      });
    });

    container.querySelector('#btnAddOvertime')?.addEventListener('click', () => openOvertimeModal());

    container.querySelectorAll('[data-acc]').forEach((b) => {
      b.addEventListener('click', async () => {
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

  function openOvertimeModal(preEmpId) {
    const state = getState();
    const defaultEmp =
      preEmpId || (isEmployee ? ctx.activeUser.employeeId : state.employees[0]?.id || '');

    const bodyHtml = `
      <form id="otForm" class="form-grid">
        <div class="form-group">
          <label class="form-label">Karyawan *</label>
          <select name="employeeId" id="otEmp" class="form-control" ${isEmployee ? 'disabled' : ''}>
            ${state.employees
              .filter((e) => e.active !== false)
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
          <label class="form-label">Pilihan Mode Perhitungan Lembur *</label>
          <select name="overtimeType" id="otType" class="form-control"></select>
        </div>
        <div class="form-group">
          <label class="form-label" id="otQtyLabel">Jumlah (Pcs / Jam) *</label>
          <input type="number" name="quantity" id="otQty" class="form-control" min="0.5" step="0.5" value="1" required />
        </div>
        <div class="form-group">
          <label class="form-label">Honor per Satuan (Rp) ${isEmployee ? '(Diatur Admin)' : '*'}</label>
          <input type="number" name="rate" id="otRate" class="form-control" min="0" ${isEmployee ? 'readonly' : ''} required />
        </div>
        <div class="form-group full">
          <div class="alert alert-info" style="justify-content:space-between;align-items:center;">
            <span>Estimasi Total Honor Lembur:</span>
            <strong id="otPreviewTotal" style="font-size:17px;">Rp 0</strong>
          </div>
        </div>
        <div class="form-group full">
          <label class="form-label">Keterangan Pekerjaan Lembur</label>
          <input type="text" name="note" class="form-control" placeholder="Contoh: Finishing 100 pcs Hard Cover / Ganti shift live..." />
        </div>
      </form>
    `;

    ctx.openModal({
      title: '⏱ Input / Ajukan Lembur',
      bodyHtml,
      footerHtml: `
        <button class="btn btn-secondary" id="mCancel">Batal</button>
        <button class="btn btn-primary" id="mSave">Simpan Lembur</button>
      `,
      onMount: (modalEl) => {
        const empSel = modalEl.querySelector('#otEmp');
        const typeSel = modalEl.querySelector('#otType');
        const qtyIn = modalEl.querySelector('#otQty');
        const rateIn = modalEl.querySelector('#otRate');
        const qtyLabel = modalEl.querySelector('#otQtyLabel');
        const totalEl = modalEl.querySelector('#otPreviewTotal');

        function populateTypes() {
          const emp = getEmployeeById(empSel.value);
          if (emp?.mode === 'LIVE') {
            typeSel.innerHTML = `<option value="LIVE_HOURLY">Live — Hitungan Normal per Jam (${formatRupiah(state.settings.live.overtimeHourlyRate)}/jam)</option>`;
          } else {
            typeSel.innerHTML = `
              <option value="HARD_COVER">Percetakan — Hard Cover (per pcs • ${formatRupiah(state.settings.percetakan.hardCoverRatePerPcs)}/pcs)</option>
              <option value="SOFT_COVER">Percetakan — Soft Cover (per pcs • ${formatRupiah(state.settings.percetakan.softCoverRatePerPcs)}/pcs)</option>
              <option value="PERCETAKAN_HOURLY">Percetakan — Per Jam (${formatRupiah(state.settings.percetakan.hourlyOvertimeRate)}/jam)</option>
            `;
          }
          syncRate();
        }

        function syncRate() {
          const t = typeSel.value;
          if (t === 'HARD_COVER') {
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

        empSel.addEventListener('change', populateTypes);
        typeSel.addEventListener('change', syncRate);
        qtyIn.addEventListener('input', calcPreview);
        rateIn.addEventListener('input', calcPreview);
        populateTypes();

        modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
        modalEl.querySelector('#mSave').addEventListener('click', async () => {
          const emp = getEmployeeById(empSel.value);
          const fd = new FormData(modalEl.querySelector('#otForm'));
          const qty = Number(qtyIn.value) || 0;
          const rate = Number(rateIn.value) || 0;
          if (qty <= 0) {
            ctx.toast('Jumlah lembur harus lebih dari 0.', 'error');
            return;
          }
          const t = typeSel.value;
          const saveBtn = modalEl.querySelector('#mSave');
          saveBtn.disabled = true;
          try {
            await createOvertimeRecord({
              employeeId: emp.id,
              date: String(fd.get('date')) || todayISO(0),
              mode: emp.mode,
              overtimeType: t,
              quantity: qty,
              unit: t === 'HARD_COVER' || t === 'SOFT_COVER' ? 'pcs' : 'jam',
              rate,
              totalPay: Math.round(qty * rate),
              note: String(fd.get('note') || '').trim(),
              status: isEmployee ? 'PENDING' : 'APPROVED'
            });
            ctx.closeModal();
            ctx.toast(
              isEmployee
                ? 'Pengajuan lembur terkirim, menunggu persetujuan Admin.'
                : 'Data lembur tersimpan & otomatis masuk Payroll.',
              'success'
            );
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
  if (ctx.routeParams?.openModal && !isReadOnly) {
    openOvertimeModal(ctx.routeParams.employeeId);
  }
}
