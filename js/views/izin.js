/**
 * Halaman Pengajuan Tidak Masuk / Izin / Sakit / Cuti — LGS GRAFIS
 * - Karyawan dapat mengajukan tidak masuk kerja (pilih jenis, tanggal mulai–selesai, dan alasan)
 * - Admin/Owner dapat menyetujui (ACC) atau menolak dengan catatan
 */

import {
  getState,
  todayISO,
  getEmployeeById,
  createLeaveRequestRecord,
  updateLeaveRequestStatus,
  deleteLeaveRequestRecord
} from '../store.js';

const LEAVE_TYPES = {
  IZIN: { label: 'Izin Tidak Masuk', badge: 'badge-blue' },
  SAKIT: { label: 'Sakit', badge: 'badge-amber' },
  CUTI: { label: 'Cuti / Keperluan Keluarga', badge: 'badge-purple' }
};

function calcDaysBetween(startStr, endStr) {
  if (!startStr || !endStr) return 1;
  const s = new Date(startStr + 'T00:00:00');
  const e = new Date(endStr + 'T00:00:00');
  const diff = Math.round((e - s) / 86400000) + 1;
  return Math.max(1, diff);
}

export function renderIzin(container, ctx) {
  const isEmployee = ctx.activeUser.role === 'EMPLOYEE';
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  let statusFilter = 'ALL';

  function draw() {
    const state = getState();
    const list = [...(state.leaveRequests || [])]
      .filter((l) => (isEmployee ? l.employeeId === ctx.activeUser.employeeId : true))
      .filter((l) => (statusFilter === 'ALL' ? true : l.status === statusFilter))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const pendingCount = (state.leaveRequests || []).filter((l) =>
      (isEmployee ? l.employeeId === ctx.activeUser.employeeId : true) && l.status === 'PENDING'
    ).length;

    container.innerHTML = `
      <div class="stack">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">📝 Pengajuan Tidak Masuk / Izin / Sakit</div>
              <div class="card-sub">
                ${
                  isEmployee
                    ? 'Ajukan izin tidak masuk kerja agar langsung tercatat ke Admin/Owner'
                    : 'Kelola & setujui pengajuan izin atau sakit dari seluruh karyawan'
                }
              </div>
            </div>
            ${!isReadOnly ? '<button id="btnAddLeave" class="btn btn-primary btn-sm">＋ Ajukan Tidak Masuk / Izin</button>' : ''}
          </div>

          <div class="row-between" style="margin-bottom:14px;">
            <div class="chip-bar">
              <button class="chip ${statusFilter === 'ALL' ? 'active' : ''}" data-st="ALL">Semua</button>
              <button class="chip ${statusFilter === 'PENDING' ? 'active' : ''}" data-st="PENDING">⏳ Menunggu ACC (${pendingCount})</button>
              <button class="chip ${statusFilter === 'APPROVED' ? 'active' : ''}" data-st="APPROVED">✅ Disetujui</button>
              <button class="chip ${statusFilter === 'REJECTED' ? 'active' : ''}" data-st="REJECTED">❌ Ditolak</button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tanggal Izin</th>
                  <th>Durasi</th>
                  <th>Karyawan</th>
                  <th>Jenis</th>
                  <th>Alasan Tidak Masuk</th>
                  <th>Status</th>
                  <th>Catatan Admin</th>
                  ${!isReadOnly ? '<th>Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${
                  list.length === 0
                    ? `<tr><td colspan="${isReadOnly ? 7 : 8}" style="text-align:center;padding:28px;color:var(--text-muted);">Belum ada pengajuan izin / tidak masuk.</td></tr>`
                    : list
                        .map((item) => {
                          const emp = getEmployeeById(item.employeeId);
                          const lt = LEAVE_TYPES[item.leaveType] || LEAVE_TYPES.IZIN;
                          const stBadge =
                            item.status === 'APPROVED'
                              ? '<span class="badge badge-green">Disetujui</span>'
                              : item.status === 'REJECTED'
                              ? '<span class="badge badge-red">Ditolak</span>'
                              : '<span class="badge badge-amber">Menunggu ACC</span>';
                          const dateText =
                            item.endDate && item.endDate !== item.date
                              ? `${item.date} s/d ${item.endDate}`
                              : item.date;

                          return `
                      <tr>
                        <td style="white-space:nowrap;"><strong>${dateText}</strong></td>
                        <td><span class="badge badge-slate">${item.daysCount || 1} Hari</span></td>
                        <td>
                          <strong>${emp ? emp.name : item.employeeId}</strong>
                          <div style="font-size:11px;color:var(--text-muted);">${emp?.division || ''}</div>
                        </td>
                        <td><span class="badge ${lt.badge}">${lt.label}</span></td>
                        <td style="max-width:260px;">${item.reason || '-'}</td>
                        <td>${stBadge}</td>
                        <td style="font-size:12px;color:#475569;">${item.adminNote || '-'}</td>
                        ${
                          !isReadOnly
                            ? `<td>
                          <div class="row" style="gap:5px;flex-wrap:nowrap;">
                            ${
                              !isEmployee
                                ? `
                                  ${item.status !== 'APPROVED' ? `<button class="btn btn-success btn-xs" data-acc="${item.id}">✓ ACC</button>` : ''}
                                  ${item.status !== 'REJECTED' ? `<button class="btn btn-warning btn-xs" data-rej="${item.id}">✕ Tolak</button>` : ''}
                                  <button class="btn btn-danger btn-xs" data-del="${item.id}">🗑️</button>
                                `
                                : item.status === 'PENDING'
                                ? `<button class="btn btn-danger btn-xs" data-del="${item.id}">Batalkan</button>`
                                : '<span style="font-size:11px;color:var(--text-muted);">-</span>'
                            }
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

    container.querySelector('#btnAddLeave')?.addEventListener('click', () => openLeaveModal());

    container.querySelectorAll('[data-acc]').forEach((b) => {
      b.addEventListener('click', async () => {
        const note = prompt('Catatan persetujuan (opsional, boleh dikosongkan):', 'Disetujui Admin') ?? '';
        try {
          await updateLeaveRequestStatus(b.getAttribute('data-acc'), 'APPROVED', note.trim());
          ctx.toast('Pengajuan izin disetujui.', 'success');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menyetujui izin.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-rej]').forEach((b) => {
      b.addEventListener('click', async () => {
        const note = prompt('Alasan penolakan (opsional):', '') ?? '';
        try {
          await updateLeaveRequestStatus(b.getAttribute('data-rej'), 'REJECTED', note.trim());
          ctx.toast('Pengajuan izin ditolak.', 'warn');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menolak izin.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('Hapus / batalkan pengajuan izin ini?')) return;
        try {
          await deleteLeaveRequestRecord(b.getAttribute('data-del'));
          ctx.toast('Pengajuan izin dihapus.', 'warn');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal menghapus pengajuan izin.', 'error');
        }
      });
    });
  }

  function openLeaveModal(preEmpId) {
    const state = getState();
    const defaultEmp =
      preEmpId || (isEmployee ? ctx.activeUser.employeeId : state.employees[0]?.id || '');

    if (!defaultEmp) {
      ctx.toast('Belum ada data karyawan terdaftar.', 'error');
      return;
    }

    const today = todayISO(0);
    const bodyHtml = `
      <form id="leaveForm" class="form-grid">
        <div class="form-group">
          <label class="form-label">Karyawan *</label>
          <select name="employeeId" id="lvEmp" class="form-control" ${isEmployee ? 'disabled' : ''}>
            ${state.employees
              .filter((e) => e.active !== false)
              .map(
                (e) =>
                  `<option value="${e.id}" ${e.id === defaultEmp ? 'selected' : ''}>${e.name} (${e.division})</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Jenis Pengajuan *</label>
          <select name="leaveType" class="form-control">
            <option value="IZIN">Izin Tidak Masuk</option>
            <option value="SAKIT">Sakit</option>
            <option value="CUTI">Cuti / Keperluan Keluarga</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Dari Tanggal *</label>
          <input type="date" name="date" id="lvStart" class="form-control" value="${today}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Sampai Tanggal *</label>
          <input type="date" name="endDate" id="lvEnd" class="form-control" value="${today}" required />
        </div>
        <div class="form-group full">
          <div class="alert alert-info" style="justify-content:space-between;align-items:center;">
            <span>Total Durasi Tidak Masuk:</span>
            <strong id="lvDaysText" style="font-size:15px;">1 Hari</strong>
          </div>
        </div>
        <div class="form-group full">
          <label class="form-label">Alasan Tidak Masuk / Keterangan *</label>
          <textarea name="reason" class="form-control" rows="3" required placeholder="Jelaskan alasan tidak dapat masuk kerja..."></textarea>
        </div>
      </form>
    `;

    ctx.openModal({
      title: '📝 Ajukan Tidak Masuk / Izin',
      bodyHtml,
      footerHtml: `
        <button class="btn btn-secondary" id="mCancel">Batal</button>
        <button class="btn btn-primary" id="mSave">Kirim Pengajuan</button>
      `,
      onMount: (modalEl) => {
        const startIn = modalEl.querySelector('#lvStart');
        const endIn = modalEl.querySelector('#lvEnd');
        const daysEl = modalEl.querySelector('#lvDaysText');

        const syncDays = () => {
          if (endIn.value < startIn.value) endIn.value = startIn.value;
          daysEl.textContent = `${calcDaysBetween(startIn.value, endIn.value)} Hari`;
        };
        startIn.addEventListener('change', syncDays);
        endIn.addEventListener('change', syncDays);

        modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
        modalEl.querySelector('#mSave').addEventListener('click', async () => {
          const form = modalEl.querySelector('#leaveForm');
          const fd = new FormData(form);
          const empId = isEmployee ? ctx.activeUser.employeeId : String(modalEl.querySelector('#lvEmp').value);
          const reason = String(fd.get('reason') || '').trim();
          const startDate = String(fd.get('date')) || today;
          const endDate = String(fd.get('endDate')) || startDate;

          if (!reason) {
            ctx.toast('Alasan tidak masuk wajib diisi.', 'error');
            return;
          }

          const saveBtn = modalEl.querySelector('#mSave');
          saveBtn.disabled = true;
          try {
            await createLeaveRequestRecord({
              employeeId: empId,
              date: startDate,
              endDate: endDate < startDate ? startDate : endDate,
              daysCount: calcDaysBetween(startDate, endDate),
              leaveType: String(fd.get('leaveType') || 'IZIN'),
              reason,
              status: isEmployee ? 'PENDING' : 'APPROVED',
              adminNote: isEmployee ? '' : 'Diinput langsung oleh Admin'
            });
            ctx.closeModal();
            ctx.toast(
              isEmployee
                ? 'Pengajuan izin berhasil dikirim! Menunggu persetujuan Admin.'
                : 'Data izin karyawan berhasil dicatat.',
              'success'
            );
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal mengirim pengajuan izin.', 'error');
            saveBtn.disabled = false;
          }
        });
      }
    });
  }

  draw();
  if (ctx.routeParams?.openModal && !isReadOnly) {
    openLeaveModal(ctx.routeParams.employeeId);
  }
}
