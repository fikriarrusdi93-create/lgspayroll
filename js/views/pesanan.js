/**
 * Rekap Pesanan Percetakan Yasin — LGS GRAFIS (Terintegrasi Supabase Cloud & Demo Lokal)
 */

import {
  getState,
  todayISO,
  YASIN_TYPES,
  DESIGN_STATUSES,
  saveOrderRecord,
  deleteOrderRecord
} from '../store.js';
import { exportToExcel } from '../export.js';

export function renderPesanan(container, ctx) {
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  let statusFilter = ctx.routeParams?.statusFilter || 'ALL';
  let searchQuery = '';

  function getStatusBadgeClass(statusId) {
    return DESIGN_STATUSES.find((s) => s.id === statusId)?.color || 'badge-slate';
  }

  function draw() {
    const state = getState();
    const filtered = state.orders.filter((o) => {
      const matchStatus = statusFilter === 'ALL' ? true : o.statusDesain === statusFilter;
      const q = searchQuery.toLowerCase();
      const matchQuery =
        !q ||
        o.pemesan.toLowerCase().includes(q) ||
        o.cover.toLowerCase().includes(q) ||
        o.namaAlamat.toLowerCase().includes(q) ||
        o.ketData.toLowerCase().includes(q);
      return matchStatus && matchQuery;
    });

    const totalPcs = filtered.reduce((s, o) => s + (Number(o.jumlah) || 0), 0);

    container.innerHTML = `
      <div class="stack">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">📦 Rekap Pesanan Percetakan (Status Orderan Yasin)</div>
              <div class="card-sub">Menampilkan <strong>${filtered.length}</strong> pesanan • Total <strong>${totalPcs.toLocaleString('id-ID')} pcs</strong> • Ubah status langsung dari tabel</div>
            </div>
            <div class="row">
              <button id="btnExportOrders" class="btn btn-success btn-sm">📥 Export Excel Orderan</button>
              ${!isReadOnly ? '<button id="btnAddOrder" class="btn btn-primary btn-sm">＋ Input Pesanan Baru</button>' : ''}
            </div>
          </div>

          <div class="row-between" style="margin-bottom:12px;">
            <input type="text" id="orderSearch" class="form-control" style="max-width:320px;" placeholder="🔍 Cari pemesan, alamat, cover, keterangan..." value="${searchQuery}" />
          </div>

          <div class="chip-bar" style="margin-bottom:14px;">
            <button class="chip ${statusFilter === 'ALL' ? 'active' : ''}" data-st="ALL">Semua (${state.orders.length})</button>
            ${DESIGN_STATUSES.map((st) => {
              const cnt = state.orders.filter((o) => o.statusDesain === st.id).length;
              return `<button class="chip ${statusFilter === st.id ? 'active' : ''}" data-st="${st.id}">${st.label} (${cnt})</button>`;
            }).join('')}
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>NO</th>
                  <th>PEMESAN</th>
                  <th>JENIS YASIN</th>
                  <th>COVER</th>
                  <th class="num">JUMLAH</th>
                  <th>STATUS DESAIN</th>
                  <th>NAMA ALAMAT</th>
                  <th>ORDER MASUK</th>
                  <th>KET. DATA</th>
                  ${!isReadOnly ? '<th>AKSI</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${
                  filtered.length === 0
                    ? `<tr><td colspan="${isReadOnly ? 9 : 10}" style="text-align:center;padding:24px;color:var(--text-muted);">Belum ada pesanan untuk filter ini.</td></tr>`
                    : filtered
                        .map(
                          (o, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${o.pemesan}</strong></td>
                    <td><span class="badge badge-blue">${o.jenisYasin}</span></td>
                    <td>${o.cover}</td>
                    <td class="num">${Number(o.jumlah).toLocaleString('id-ID')}</td>
                    <td>
                      ${
                        !isReadOnly
                          ? `<select class="form-control inline-status-sel" data-order-id="${o.id}" style="padding:5px 8px;font-size:12px;min-width:170px;font-weight:700;">
                              ${DESIGN_STATUSES.map(
                                (st) => `<option value="${st.id}" ${o.statusDesain === st.id ? 'selected' : ''}>${st.label}</option>`
                              ).join('')}
                            </select>
                            <div style="margin-top:4px;"><span class="badge ${getStatusBadgeClass(o.statusDesain)}">${o.statusDesain}</span></div>`
                          : `<span class="badge ${getStatusBadgeClass(o.statusDesain)}">${o.statusDesain}</span>`
                      }
                    </td>
                    <td style="max-width:190px;">${o.namaAlamat}</td>
                    <td style="white-space:nowrap;">${o.orderMasuk}</td>
                    <td style="max-width:200px;font-size:12px;color:#475569;">${o.ketData || '-'}</td>
                    ${
                      !isReadOnly
                        ? `<td>
                            <div class="row" style="gap:5px;flex-wrap:nowrap;">
                              <button class="btn btn-secondary btn-xs" data-edit="${o.id}">✏️</button>
                              <button class="btn btn-danger btn-xs" data-del="${o.id}">🗑️</button>
                            </div>
                          </td>`
                        : ''
                    }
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

    container.querySelector('#orderSearch')?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      draw();
      const inp = container.querySelector('#orderSearch');
      inp?.focus();
      inp?.setSelectionRange(searchQuery.length, searchQuery.length);
    });

    container.querySelectorAll('[data-st]').forEach((btn) => {
      btn.addEventListener('click', () => {
        statusFilter = btn.getAttribute('data-st');
        draw();
      });
    });

    container.querySelectorAll('.inline-status-sel').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const ord = state.orders.find((o) => o.id === sel.getAttribute('data-order-id'));
        if (!ord) return;
        try {
          await saveOrderRecord({ ...ord, statusDesain: sel.value }, ord.id);
          ctx.toast(`Status pesanan "${ord.pemesan}" diubah menjadi ${sel.value}.`, 'success');
          draw();
        } catch (err) {
          ctx.toast(err.message || 'Gagal memperbarui status.', 'error');
        }
      });
    });

    container.querySelector('#btnAddOrder')?.addEventListener('click', () => openOrderForm(null));

    container.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ord = state.orders.find((o) => o.id === btn.getAttribute('data-edit'));
        if (ord) openOrderForm(ord);
      });
    });

    container.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del');
        const ord = state.orders.find((o) => o.id === id);
        if (ord && confirm(`Hapus pesanan dari "${ord.pemesan}"?`)) {
          try {
            await deleteOrderRecord(id);
            ctx.toast('Pesanan dihapus.', 'warn');
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menghapus pesanan.', 'error');
          }
        }
      });
    });

    container.querySelector('#btnExportOrders')?.addEventListener('click', () => {
      exportToExcel({
        filename: `Status_Orderan_LGS_GRAFIS_${todayISO(0)}`,
        sheetName: 'Status Orderan',
        title: 'REKAP STATUS ORDERAN YASIN — LGS GRAFIS',
        headers: ['NO', 'PEMESAN', 'JENIS YASIN', 'COVER', 'JUMLAH', 'STATUS DESAIN', 'NAMA ALAMAT', 'ORDER MASUK', 'KET. DATA'],
        rows: filtered.map((o, idx) => [
          idx + 1,
          o.pemesan,
          o.jenisYasin,
          o.cover,
          o.jumlah,
          o.statusDesain,
          o.namaAlamat,
          o.orderMasuk,
          o.ketData
        ])
      });
      ctx.toast('File Excel Status Orderan siap dikirim!', 'success');
    });
  }

  function openOrderForm(ord) {
    const isEdit = Boolean(ord);
    const bodyHtml = `
      <form id="orderForm" class="form-grid">
        <div class="form-group full">
          <label class="form-label">Nama Pemesan *</label>
          <input type="text" name="pemesan" class="form-control" value="${ord?.pemesan || ''}" required placeholder="Contoh: Hj. Aminah / Toko Shopee..." />
        </div>
        <div class="form-group">
          <label class="form-label">Jenis Yasin *</label>
          <select name="jenisYasin" class="form-control">
            ${YASIN_TYPES.map((t) => `<option value="${t}" ${ord?.jenisYasin === t ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Cover *</label>
          <input type="text" name="cover" class="form-control" value="${ord?.cover || ''}" required placeholder="Hard Cover Bludru / Soft Cover..." />
        </div>
        <div class="form-group">
          <label class="form-label">Jumlah (Pcs) *</label>
          <input type="number" name="jumlah" class="form-control" min="1" value="${ord?.jumlah || 100}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Status Desain *</label>
          <select name="statusDesain" class="form-control">
            ${DESIGN_STATUSES.map(
              (st) => `<option value="${st.id}" ${(ord?.statusDesain || '5. BELUM DESAIN') === st.id ? 'selected' : ''}>${st.label}</option>`
            ).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Tanggal Order Masuk</label>
          <input type="date" name="orderMasuk" class="form-control" value="${ord?.orderMasuk || todayISO(0)}" />
        </div>
        <div class="form-group">
          <label class="form-label">Nama Alamat</label>
          <input type="text" name="namaAlamat" class="form-control" value="${ord?.namaAlamat || ''}" placeholder="Alamat pengiriman..." />
        </div>
        <div class="form-group full">
          <label class="form-label">Keterangan Data (KET. DATA)</label>
          <textarea name="ketData" class="form-control" rows="2" placeholder="Catatan foto, daftar keluarga, resi, revisi...">${ord?.ketData || ''}</textarea>
        </div>
      </form>
    `;

    ctx.openModal({
      title: isEdit ? 'Edit Pesanan Percetakan' : 'Input Pesanan Baru',
      bodyHtml,
      footerHtml: `
        <button class="btn btn-secondary" id="mCancel">Batal</button>
        <button class="btn btn-primary" id="mSave">Simpan Pesanan</button>
      `,
      onMount: (modalEl) => {
        modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
        modalEl.querySelector('#mSave').addEventListener('click', async () => {
          const fd = new FormData(modalEl.querySelector('#orderForm'));
          const pemesan = String(fd.get('pemesan') || '').trim();
          if (!pemesan) {
            ctx.toast('Nama pemesan wajib diisi.', 'error');
            return;
          }
          const payload = {
            pemesan,
            jenisYasin: String(fd.get('jenisYasin')),
            cover: String(fd.get('cover') || '').trim(),
            jumlah: Number(fd.get('jumlah')) || 0,
            statusDesain: String(fd.get('statusDesain')),
            namaAlamat: String(fd.get('namaAlamat') || '').trim(),
            orderMasuk: String(fd.get('orderMasuk')) || todayISO(0),
            ketData: String(fd.get('ketData') || '').trim()
          };
          const saveBtn = modalEl.querySelector('#mSave');
          saveBtn.disabled = true;
          try {
            await saveOrderRecord(payload, isEdit ? ord.id : null);
            ctx.toast(isEdit ? 'Pesanan diperbarui.' : 'Pesanan baru berhasil ditambahkan.', 'success');
            ctx.closeModal();
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menyimpan pesanan.', 'error');
            saveBtn.disabled = false;
          }
        });
      }
    });
  }

  draw();
}
