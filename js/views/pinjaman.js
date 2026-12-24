/**
 * Halaman Pinjaman / Kasbon Karyawan — LGS GRAFIS (Terintegrasi Supabase Cloud & Demo Lokal)
 */

import {
  getState,
  todayISO,
  formatRupiah,
  getEmployeeById,
  createLoanRecord,
  updateLoanBalance,
  deleteLoanRecord
} from '../store.js';

export function renderPinjaman(container, ctx) {
  const isEmployee = ctx.activeUser.role === 'EMPLOYEE';
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  const canEdit = !isEmployee && !isReadOnly;

  function draw() {
    const state = getState();
    const list = [...state.loans]
      .filter((l) => (isEmployee ? l.employeeId === ctx.activeUser.employeeId : true))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const totalRemaining = list
      .filter((l) => l.status === 'ACTIVE')
      .reduce((s, l) => s + (Number(l.remaining) || 0), 0);

    container.innerHTML = `
      <div class="stack">
        <div class="alert alert-info">
          <span>💳</span>
          <div>
            <strong>Potong Gaji Otomatis:</strong> Setiap pinjaman berstatus <strong>Aktif</strong> akan otomatis memotong akumulasi gaji karyawan sebesar <em>Potongan per Gajian</em> pada modul Payroll.
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">🏦 Daftar Pinjaman / Kasbon Karyawan</div>
              <div class="card-sub">Total sisa pinjaman aktif: <strong style="color:var(--danger);">${formatRupiah(totalRemaining)}</strong></div>
            </div>
            ${canEdit ? '<button id="btnAddLoan" class="btn btn-primary btn-sm">＋ Input Pinjaman Baru</button>' : ''}
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Karyawan</th>
                  <th class="num">Total Pinjaman</th>
                  <th class="num">Potong / Gajian</th>
                  <th class="num">Sisa Pinjaman</th>
                  <th>Status</th>
                  <th>Keterangan</th>
                  ${canEdit ? '<th>Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${
                  list.length === 0
                    ? `<tr><td colspan="${canEdit ? 8 : 7}" style="text-align:center;padding:24px;color:var(--text-muted);">Tidak ada data pinjaman.</td></tr>`
                    : list
                        .map((l) => {
                          const emp = getEmployeeById(l.employeeId);
                          const stBadge =
                            l.status === 'PAID' || l.remaining <= 0
                              ? '<span class="badge badge-green">Lunas</span>'
                              : '<span class="badge badge-amber">Aktif (Auto-Potong)</span>';
                          return `
                      <tr>
                        <td>${l.date}</td>
                        <td><strong>${emp ? emp.name : l.employeeId}</strong><br/><span style="font-size:11px;color:var(--text-muted);">${emp?.division || ''}</span></td>
                        <td class="num">${formatRupiah(l.amount)}</td>
                        <td class="num">${formatRupiah(l.deductPerPeriod)}</td>
                        <td class="num" style="color:${l.remaining > 0 ? 'var(--danger)' : 'var(--success)'};">${formatRupiah(l.remaining)}</td>
                        <td>${stBadge}</td>
                        <td style="font-size:12px;color:#475569;">${l.note || '-'}</td>
                        ${
                          canEdit
                            ? `<td>
                              <div class="row" style="gap:5px;flex-wrap:nowrap;">
                                ${l.remaining > 0 ? `<button class="btn btn-success btn-xs" data-pay="${l.id}">💸 Potong/Bayar</button>` : ''}
                                <button class="btn btn-danger btn-xs" data-del="${l.id}">🗑️</button>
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

    container.querySelector('#btnAddLoan')?.addEventListener('click', openAddLoanModal);

    container.querySelectorAll('[data-pay]').forEach((b) => {
      b.addEventListener('click', async () => {
        const loan = state.loans.find((l) => l.id === b.getAttribute('data-pay'));
        if (!loan) return;
        const suggest = Math.min(loan.remaining, loan.deductPerPeriod || loan.remaining);
        const input = prompt(
          `Masukkan nominal cicilan / potongan gaji untuk mengurangi sisa pinjaman (${formatRupiah(loan.remaining)}):`,
          String(suggest)
        );
        if (input === null) return;
        const pay = Math.max(0, Number(input) || 0);
        if (pay <= 0) return;
        try {
          const newRem = Math.max(0, loan.remaining - pay);
          await updateLoanBalance(loan, newRem);
          ctx.toast(`Pembayaran ${formatRupiah(pay)} dicatat. Sisa: ${formatRupiah(newRem)}.`, 'success');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal memperbarui pinjaman.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        const id = b.getAttribute('data-del');
        if (confirm('Hapus data pinjaman ini?')) {
          try {
            await deleteLoanRecord(id);
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menghapus pinjaman.', 'error');
          }
        }
      });
    });
  }

  function openAddLoanModal() {
    const state = getState();
    const bodyHtml = `
      <form id="loanForm" class="form-grid">
        <div class="form-group">
          <label class="form-label">Karyawan *</label>
          <select name="employeeId" class="form-control">
            ${state.employees
              .filter((e) => e.active !== false)
              .map((e) => `<option value="${e.id}">${e.name} (${e.division})</option>`)
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Tanggal Pinjaman *</label>
          <input type="date" name="date" class="form-control" value="${todayISO(0)}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Nominal Pinjaman (Rp) *</label>
          <input type="number" name="amount" id="loanAmt" class="form-control" min="10000" step="10000" placeholder="300000" required />
        </div>
        <div class="form-group">
          <label class="form-label">Potongan per Gajian (Rp) *</label>
          <input type="number" name="deductPerPeriod" id="loanDeduct" class="form-control" min="10000" step="10000" placeholder="Kosongkan = potong langsung lunas" />
          <div class="form-hint">Otomatis dipotong di akumulasi gaji sampai lunas.</div>
        </div>
        <div class="form-group full">
          <label class="form-label">Keterangan</label>
          <input type="text" name="note" class="form-control" placeholder="Keperluan pinjaman / kasbon..." />
        </div>
      </form>
    `;

    ctx.openModal({
      title: '🏦 Input Pinjaman Karyawan',
      bodyHtml,
      footerHtml: `
        <button class="btn btn-secondary" id="mCancel">Batal</button>
        <button class="btn btn-primary" id="mSave">Simpan Pinjaman</button>
      `,
      onMount: (modalEl) => {
        const amtIn = modalEl.querySelector('#loanAmt');
        const dedIn = modalEl.querySelector('#loanDeduct');
        amtIn.addEventListener('change', () => {
          if (!dedIn.value) dedIn.value = amtIn.value;
        });

        modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
        modalEl.querySelector('#mSave').addEventListener('click', async () => {
          const fd = new FormData(modalEl.querySelector('#loanForm'));
          const amount = Number(fd.get('amount')) || 0;
          if (amount <= 0) {
            ctx.toast('Nominal pinjaman wajib lebih dari 0.', 'error');
            return;
          }
          const deduct = Number(fd.get('deductPerPeriod')) || amount;
          const saveBtn = modalEl.querySelector('#mSave');
          saveBtn.disabled = true;
          try {
            await createLoanRecord({
              employeeId: String(fd.get('employeeId')),
              date: String(fd.get('date')) || todayISO(0),
              amount,
              deductPerPeriod: Math.min(amount, deduct),
              remaining: amount,
              note: String(fd.get('note') || '').trim(),
              status: 'ACTIVE'
            });
            ctx.closeModal();
            ctx.toast('Pinjaman dicatat & akan otomatis dipotong di Payroll.', 'success');
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menyimpan pinjaman.', 'error');
            saveBtn.disabled = false;
          }
        });
      }
    });
  }

  draw();
}
