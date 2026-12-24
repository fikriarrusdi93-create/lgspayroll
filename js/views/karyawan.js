/**
 * Master Data Karyawan & Pembuatan Akses Login Otomatis — LGS GRAFIS
 * - Owner input karyawan baru → otomatis dibuatkan Username, Email & Password akses di Supabase Auth (tanpa logout Owner)
 * - Langsung tampil Kartu Akses + Panduan Install PWA yang bisa disalin atau dikirim via WhatsApp
 * - Dilengkapi hapus per karyawan & tombol hapus semua data karyawan non-Admin
 */

import {
  getState,
  isCloudMode,
  formatRupiah,
  saveEmployeeRecord,
  deleteEmployeeRecord,
  clearAllNonAdminEmployees,
  syncFromSupabase
} from '../store.js';
import { adminSetEmployeePassword } from '../supabaseClient.js';
import { exportToExcel } from '../export.js';

function slugifyUsername(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, '.')
    .slice(0, 22);
}

function generatePassword(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = 'Lgs';
  for (let i = 0; i < Math.max(5, len - 3); i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function formatWaPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('62')) return digits;
  return '62' + digits;
}

export function renderKaryawan(container, ctx) {
  const isReadOnly = Boolean(ctx.activeUser.isReadOnly);
  let modeFilter = 'ALL';

  function formatLastLogin(isoStr) {
    if (!isoStr) return 'Belum pernah login';
    try {
      return new Date(isoStr).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return isoStr;
    }
  }

  function draw() {
    const state = getState();
    const visibleEmployees = state.employees.filter((e) => e.role !== 'SUPER_ADMIN');
    const list = visibleEmployees.filter((e) => (modeFilter === 'ALL' ? true : e.mode === modeFilter));
    const nonAdminCount = visibleEmployees.filter((e) => e.role !== 'ADMIN').length;

    container.innerHTML = `
      <div class="stack">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">👥 Master Data Karyawan &amp; Akses Aplikasi</div>
              <div class="card-sub">Tambah karyawan baru sekaligus buatkan Username &amp; Password login + kartu akses siap kirim ke WhatsApp</div>
            </div>
            <div class="row">
              ${
                !isReadOnly && nonAdminCount > 0
                  ? `<button id="btnClearAllEmp" class="btn btn-danger btn-sm">🧹 Hapus Semua Karyawan (${nonAdminCount})</button>`
                  : ''
              }
              <button id="btnExportEmp" class="btn btn-secondary btn-sm">📥 Export Excel</button>
              ${!isReadOnly ? '<button id="btnAddEmp" class="btn btn-primary btn-sm">＋ Tambah Karyawan &amp; Akun</button>' : ''}
            </div>
          </div>

          <div class="chip-bar" style="margin-bottom:14px;">
            <button class="chip ${modeFilter === 'ALL' ? 'active' : ''}" data-filter="ALL">Semua (${visibleEmployees.length})</button>
            <button class="chip ${modeFilter === 'PERCETAKAN' ? 'active' : ''}" data-filter="PERCETAKAN">🖨️ Percetakan (${visibleEmployees.filter((e) => e.mode === 'PERCETAKAN').length})</button>
            <button class="chip ${modeFilter === 'LIVE' ? 'active' : ''}" data-filter="LIVE">🎥 Live Media Sosial (${visibleEmployees.filter((e) => e.mode === 'LIVE').length})</button>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>NO</th>
                  <th>NAMA</th>
                  <th>DIVISI / MODE</th>
                  <th>USERNAME &amp; EMAIL LOGIN</th>
                  <th>NOREK / NO HP</th>
                  <th class="num">BESARAN GAJI</th>
                  <th>TANGGAL GAJIAN</th>
                  <th>AKSI</th>
                </tr>
              </thead>
              <tbody>
                ${
                  list.length === 0
                    ? `<tr><td colspan="8" style="text-align:center;padding:32px;color:var(--text-muted);">
                        <div style="font-size:28px;margin-bottom:6px;">👥</div>
                        <strong>Belum ada data karyawan.</strong><br/>
                        Klik tombol <strong>＋ Tambah Karyawan &amp; Akun</strong> di atas untuk mulai menginput karyawan beserta akses loginnya.
                      </td></tr>`
                    : list
                        .map(
                          (emp, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td>
                      <strong>${emp.name}</strong>
                      ${emp.role === 'ADMIN' ? '<span class="badge badge-green" style="margin-left:4px;">OWNER/ADMIN</span>' : ''}
                    </td>
                    <td>
                      ${
                        emp.mode === 'PERCETAKAN'
                          ? '<span class="badge badge-blue">Percetakan</span>'
                          : emp.division === 'LGS GRAFIS'
                          ? '<span class="badge badge-purple">Live • 1. LGS GRAFIS</span>'
                          : '<span class="badge badge-amber">Live • 2. NAYLLA ID</span>'
                      }
                    </td>
                    <td>
                      <div style="font-weight:700;color:#0369a1;font-family:monospace;">@${emp.username || (emp.email ? emp.email.split('@')[0] : '-')}</div>
                      <div style="font-size:11.5px;color:var(--text-muted);">${emp.email || '-'}</div>
                      ${
                        isCloudMode()
                          ? emp.authUserId
                            ? '<span class="badge badge-green" style="margin-top:3px;">✓ Akun Login Aktif</span>'
                            : '<span class="badge badge-amber" style="margin-top:3px;">Belum Terhubung Auth</span>'
                          : ''
                      }
                      ${
                        isReadOnly && isCloudMode()
                          ? `<div style="font-size:10.5px;color:#475569;margin-top:3px;">Login terakhir: <strong>${formatLastLogin(emp.lastSignInAt)}</strong></div>`
                          : ''
                      }
                    </td>
                    <td>
                      <div style="font-family:monospace;font-size:12px;">${emp.norek || '-'}</div>
                      <div style="font-size:11.5px;color:var(--text-muted);">${emp.phone || '-'}</div>
                    </td>
                    <td class="num">${formatRupiah(emp.baseSalary)}</td>
                    <td>
                      ${emp.payDate || '-'}
                      <div style="font-size:11px;color:var(--text-muted);">${emp.payCycle === 'BIWEEKLY' ? '2 minggu sekali' : 'Bulanan'}</div>
                    </td>
                    <td>
                      <div class="row" style="gap:5px;flex-wrap:nowrap;">
                        ${
                          !isReadOnly && isCloudMode()
                            ? `<button class="btn ${emp.authUserId ? 'btn-secondary' : 'btn-warning'} btn-xs" title="Atur / Reset Password Login Karyawan" data-activate="${emp.id}">${emp.authUserId ? '🔒 Password' : '⚡ Buat Password'}</button>`
                            : ''
                        }
                        <button class="btn btn-secondary btn-xs" title="Lihat Cara Akses Aplikasi" data-guide="${emp.id}">🔑 Akses</button>
                        ${!isReadOnly ? `<button class="btn btn-secondary btn-xs" data-edit="${emp.id}">✏️</button>` : ''}
                        ${
                          !isReadOnly && emp.role !== 'ADMIN'
                            ? `<button class="btn btn-danger btn-xs" data-del="${emp.id}">🗑️</button>`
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

    container.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        modeFilter = btn.getAttribute('data-filter');
        draw();
      });
    });

    container.querySelector('#btnAddEmp')?.addEventListener('click', () => openEmployeeForm(null));

    container.querySelector('#btnClearAllEmp')?.addEventListener('click', async () => {
      if (
        !confirm(
          `Yakin ingin menghapus SEMUA data karyawan (${nonAdminCount} orang) beserta riwayat absensi/lembur/pinjamannya? Akun Owner/Admin tetap aman.`
        )
      ) {
        return;
      }
      try {
        await clearAllNonAdminEmployees();
        ctx.refreshUserSelector();
        ctx.toast('Semua data karyawan non-Admin berhasil dihapus bersih.', 'warn');
        draw();
      } catch (err) {
        ctx.toast(err.message || 'Gagal menghapus data karyawan.', 'error');
      }
    });

    container.querySelectorAll('[data-activate]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const emp = state.employees.find((e) => e.id === btn.getAttribute('data-activate'));
        if (!emp) return;
        const pwd = prompt(
          `Masukkan Password login (min. 6 karakter) untuk "${emp.name}" (${emp.email}) — langsung aktif tanpa verifikasi email:`,
          generatePassword(8)
        );
        if (!pwd || pwd.trim().length < 6) {
          if (pwd !== null) ctx.toast('Password minimal 6 karakter.', 'error');
          return;
        }
        try {
          await adminSetEmployeePassword(emp.id, pwd.trim());
          await syncFromSupabase(true);
          draw();
          const refreshed = getState().employees.find((e) => e.id === emp.id) || emp;
          showAccessGuideModal({
            emp: refreshed,
            password: pwd.trim(),
            isNew: true
          });
        } catch (err) {
          ctx.toast(err.message || 'Gagal mengatur password login karyawan.', 'error');
        }
      });
    });

    container.querySelectorAll('[data-guide]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emp = state.employees.find((e) => e.id === btn.getAttribute('data-guide'));
        if (emp) showAccessGuideModal({ emp, password: null, isNew: false });
      });
    });

    container.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emp = state.employees.find((e) => e.id === btn.getAttribute('data-edit'));
        if (emp) openEmployeeForm(emp);
      });
    });

    container.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del');
        const emp = state.employees.find((e) => e.id === id);
        if (!emp) return;
        if (confirm(`Hapus karyawan "${emp.name}" dari daftar?`)) {
          try {
            await deleteEmployeeRecord(id);
            ctx.refreshUserSelector();
            ctx.toast(`Karyawan ${emp.name} dihapus.`, 'warn');
            draw();
          } catch (err) {
            ctx.toast(err.message || 'Gagal menghapus karyawan.', 'error');
          }
        }
      });
    });

    container.querySelector('#btnExportEmp')?.addEventListener('click', () => {
      exportToExcel({
        filename: 'Master_Karyawan_LGS_GRAFIS',
        sheetName: 'Karyawan',
        title: 'DATA KARYAWAN — LGS GRAFIS',
        headers: ['NO', 'NAMA', 'USERNAME', 'EMAIL', 'ROLE', 'MODE', 'DIVISI', 'NOREK', 'NO HP', 'BESARAN GAJI', 'SIKLUS', 'TANGGAL GAJIAN'],
        rows: list.map((e, i) => [
          i + 1,
          e.name,
          e.username || '',
          e.email,
          e.role || 'EMPLOYEE',
          e.mode,
          e.division,
          e.norek,
          e.phone,
          e.baseSalary,
          e.payCycle === 'BIWEEKLY' ? '2 Minggu Sekali' : 'Bulanan',
          e.payDate
        ])
      });
      ctx.toast('Data karyawan berhasil diexport ke Excel.', 'success');
    });
  }

  function showAccessGuideModal({ emp, password, isNew, authWarning = '' }) {
    const appUrl = window.location.origin + window.location.pathname;
    const uname = emp.username || (emp.email ? emp.email.split('@')[0] : '-');
    const waText = [
      `*AKSES APLIKASI ABSENSI & PAYROLL LGS GRAFIS*`,
      ``,
      `Halo *${emp.name}* (${emp.mode === 'LIVE' ? `Live - ${emp.division}` : 'Percetakan'}),`,
      `Berikut akun login aplikasi LGS GRAFIS Anda:`,
      ``,
      `🌐 Link Aplikasi: ${appUrl}`,
      `👤 Username: ${uname}`,
      `📧 Email: ${emp.email}`,
      password ? `🔑 Password: ${password}` : `🔑 Password: (sesuai password yang diberikan Owner)`,
      ``,
      `*Cara Akses & Install di HP (PWA):*`,
      `1. Buka link di atas lewat Google Chrome (Android) atau Safari (iPhone).`,
      `2. Masukkan *Username* (atau Email) & *Password*, lalu centang *Simpan Login*.`,
      `3. Klik tombol *Install Aplikasi PWA* (atau menu browser -> Tambahkan ke Layar Utama) agar muncul ikon LGS GRAFIS di layar HP.`,
      `4. Izinkan akses *Lokasi GPS* & *Kamera* saat absen masuk/pulang.`
    ].join('\n');

    const waNumber = formatWaPhone(emp.phone);
    const waHref = `https://wa.me/${waNumber}?text=${encodeURIComponent(waText)}`;

    ctx.openModal({
      title: isNew ? `✅ Karyawan & Akun Akses Siap — ${emp.name}` : `🔑 Cara Akses Aplikasi — ${emp.name}`,
      bodyHtml: `
        <div class="stack">
          ${authWarning ? `<div class="alert alert-warn"><span>⚠️</span><div>${authWarning}</div></div>` : ''}
          <div class="cred-card">
            <div style="font-weight:800;font-size:14px;color:#0369a1;margin-bottom:8px;">📋 Detail Akses Login Karyawan</div>
            <div class="cred-row"><span>Link Aplikasi PWA</span><strong style="word-break:break-all;">${appUrl}</strong></div>
            <div class="cred-row"><span>Nama / Divisi</span><strong>${emp.name} (${emp.division})</strong></div>
            <div class="cred-row"><span>Username Login</span><strong style="font-family:monospace;color:#059669;">${uname}</strong></div>
            <div class="cred-row"><span>Email Login</span><strong style="font-family:monospace;">${emp.email}</strong></div>
            ${
              password
                ? `<div class="cred-row"><span>Password Login</span><strong style="font-family:monospace;font-size:15px;color:#0369a1;">${password}</strong></div>`
                : ''
            }
          </div>

          <div class="alert alert-info">
            <span>📲</span>
            <div>
              <strong>Panduan untuk Karyawan:</strong><br/>
              1. Buka link di Chrome (Android) / Safari (iPhone).<br/>
              2. Login memakai <strong>Username</strong> (atau Email) &amp; <strong>Password</strong>, lalu centang <strong>Simpan Login</strong>.<br/>
              3. Klik <strong>Install Aplikasi PWA</strong> agar terpasang seperti aplikasi native di HP.
            </div>
          </div>
        </div>
      `,
      footerHtml: `
        <button class="btn btn-secondary" id="mCopyAccess">📋 Salin Pesan Akses</button>
        <a href="${waHref}" target="_blank" rel="noopener" class="btn btn-success" style="text-decoration:none;">💬 Kirim ke WhatsApp</a>
        <button class="btn btn-primary" id="mDoneAccess">Selesai</button>
      `,
      onMount: (modalEl) => {
        modalEl.querySelector('#mCopyAccess').addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(waText);
            ctx.toast('Info akses & cara login berhasil disalin!', 'success');
          } catch {
            ctx.toast('Gagal menyalin otomatis. Gunakan tombol WhatsApp.', 'warn');
          }
        });
        modalEl.querySelector('#mDoneAccess').addEventListener('click', ctx.closeModal);
      }
    });
  }

  function openEmployeeForm(emp) {
    const state = getState();
    const isEdit = Boolean(emp);
    const defaultMode = emp?.mode || 'PERCETAKAN';
    const initialPwd = isEdit ? '' : generatePassword(8);

    const bodyHtml = `
      <form id="empForm" class="form-grid">
        <div class="form-group">
          <label class="form-label">Nama Lengkap Karyawan *</label>
          <input type="text" name="name" id="fEmpName" class="form-control" value="${emp?.name || ''}" required placeholder="Contoh: Siti Rahma" />
        </div>
        <div class="form-group">
          <label class="form-label">Hak Akses Aplikasi</label>
          <select name="role" class="form-control">
            <option value="EMPLOYEE" ${(emp?.role || 'EMPLOYEE') === 'EMPLOYEE' ? 'selected' : ''}>Karyawan (Absen, Lembur, Slip Gaji)</option>
            <option value="ADMIN" ${emp?.role === 'ADMIN' ? 'selected' : ''}>Admin / Owner (Akses Penuh)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Mode Karyawan *</label>
          <select name="mode" id="fEmpMode" class="form-control">
            <option value="PERCETAKAN" ${defaultMode === 'PERCETAKAN' ? 'selected' : ''}>Percetakan</option>
            <option value="LIVE" ${defaultMode === 'LIVE' ? 'selected' : ''}>Live Media Sosial</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Divisi / Studio *</label>
          <select name="division" id="fEmpDiv" class="form-control">
            <option value="PERCETAKAN" ${emp?.division === 'PERCETAKAN' ? 'selected' : ''}>Percetakan</option>
            <option value="LGS GRAFIS" ${emp?.division === 'LGS GRAFIS' ? 'selected' : ''}>1. LGS GRAFIS (Studio Live)</option>
            <option value="NAYLLA ID" ${emp?.division === 'NAYLLA ID' ? 'selected' : ''}>2. NAYLLA ID (Studio Live)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Besaran Gaji Pokok / Bulan (Rp) *</label>
          <input type="number" name="baseSalary" id="fEmpSalary" class="form-control" min="0" step="50000" value="${emp?.baseSalary ?? 1800000}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Siklus Pembayaran</label>
          <select name="payCycle" id="fEmpCycle" class="form-control">
            <option value="BIWEEKLY" ${(emp?.payCycle || 'BIWEEKLY') === 'BIWEEKLY' ? 'selected' : ''}>2 Minggu Sekali (Percetakan)</option>
            <option value="MONTHLY" ${emp?.payCycle === 'MONTHLY' ? 'selected' : ''}>1 Bulan Sekali (Live)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Tanggal Gajian</label>
          <input type="text" name="payDate" id="fEmpPayDate" class="form-control" value="${emp?.payDate || 'Tanggal 1 & 15'}" placeholder="Tanggal 1 / Tanggal 1 & 15" />
        </div>
        <div class="form-group">
          <label class="form-label">No. Rekening (NOREK)</label>
          <input type="text" name="norek" class="form-control" value="${emp?.norek || ''}" placeholder="BCA / BRI / Mandiri..." />
        </div>
        <div class="form-group full">
          <label class="form-label">No. HP / WhatsApp (untuk kirim akun login)</label>
          <input type="text" name="phone" class="form-control" value="${emp?.phone || ''}" placeholder="08xx-xxxx-xxxx" />
        </div>

        <!-- Blok Akses Login Karyawan (Tampil di Tambah & Edit!) -->
        <div class="form-group full cred-card" style="margin-top:4px;">
          <div style="font-weight:800;font-size:13px;color:#0369a1;margin-bottom:8px;">
            🔐 Akses Login Karyawan (Langsung Aktif Tanpa Verifikasi Email)
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">Username Login *</label>
              <input type="text" name="username" id="fEmpUsername" class="form-control" value="${emp?.username || ''}" required placeholder="contoh: sitirahma" />
            </div>
            <div class="form-group">
              <label class="form-label">Email Login *</label>
              <input type="email" name="email" id="fEmpEmail" class="form-control" value="${emp?.email || ''}" required placeholder="email karyawan" />
            </div>
            <div class="form-group full">
              <label class="form-label">${isEdit ? 'Buat / Ganti Password Login (min. 6 karakter — kosongkan jika tidak diubah)' : 'Password Login Karyawan (min. 6 karakter) *'}</label>
              <div class="row" style="gap:8px;flex-wrap:nowrap;">
                <input type="text" name="password" id="fEmpPassword" class="form-control" minlength="6" value="${initialPwd}" placeholder="${isEdit ? 'Ketik password baru atau klik Acak...' : 'Masukkan password...'}" ${isEdit ? '' : 'required'} />
                <button type="button" id="btnGenPwd" class="btn btn-secondary btn-sm">🎲 Acak</button>
              </div>
              <div class="form-hint">Karyawan langsung bisa login pakai Email (atau Username) &amp; Password ini tanpa perlu konfirmasi email.</div>
            </div>
          </div>
        </div>
      </form>
    `;

    ctx.openModal({
      title: isEdit ? `Edit Karyawan — ${emp.name}` : '＋ Tambah Karyawan & Buat Akun Akses',
      bodyHtml,
      footerHtml: `
        <button class="btn btn-secondary" id="mCancel">Batal</button>
        <button class="btn btn-primary" id="mSave">${isEdit ? 'Simpan Perubahan' : '💾 Simpan & Buat Akun Akses'}</button>
      `,
      onMount: (modalEl) => {
        const nameIn = modalEl.querySelector('#fEmpName');
        const userIn = modalEl.querySelector('#fEmpUsername');
        const emailIn = modalEl.querySelector('#fEmpEmail');
        const pwdIn = modalEl.querySelector('#fEmpPassword');
        const modeSel = modalEl.querySelector('#fEmpMode');
        const divSel = modalEl.querySelector('#fEmpDiv');
        const salIn = modalEl.querySelector('#fEmpSalary');
        const cycSel = modalEl.querySelector('#fEmpCycle');
        const payIn = modalEl.querySelector('#fEmpPayDate');

        let userEditedUsername = isEdit;
        let userEditedEmail = isEdit;

        userIn.addEventListener('input', () => {
          userEditedUsername = true;
          if (!userEditedEmail && userIn.value.trim()) {
            emailIn.value = `${slugifyUsername(userIn.value)}@lgsgrafis.app`;
          }
        });
        emailIn.addEventListener('input', () => {
          userEditedEmail = true;
        });

        nameIn.addEventListener('input', () => {
          if (!userEditedUsername) {
            const slug = slugifyUsername(nameIn.value);
            userIn.value = slug;
            if (!userEditedEmail && slug) {
              emailIn.value = `${slug}@lgsgrafis.app`;
            }
          }
        });

        modalEl.querySelector('#btnGenPwd')?.addEventListener('click', () => {
          if (pwdIn) pwdIn.value = generatePassword(8);
        });

        modeSel.addEventListener('change', () => {
          if (modeSel.value === 'LIVE') {
            if (divSel.value === 'PERCETAKAN') divSel.value = 'LGS GRAFIS';
            if (!isEdit) {
              salIn.value = state.settings.live.defaultBaseSalary || 1200000;
              cycSel.value = 'MONTHLY';
              payIn.value = 'Tanggal 1';
            }
          } else {
            divSel.value = 'PERCETAKAN';
            if (!isEdit) {
              cycSel.value = 'BIWEEKLY';
              payIn.value = 'Tanggal 1 & 15';
            }
          }
        });

        divSel.addEventListener('change', () => {
          const isStudioLive = divSel.value === 'LGS GRAFIS' || divSel.value === 'NAYLLA ID';
          const targetMode = isStudioLive ? 'LIVE' : 'PERCETAKAN';
          if (modeSel.value !== targetMode) {
            modeSel.value = targetMode;
            if (!isEdit) {
              if (isStudioLive) {
                salIn.value = state.settings.live.defaultBaseSalary || 1200000;
                cycSel.value = 'MONTHLY';
                payIn.value = 'Tanggal 1';
              } else {
                cycSel.value = 'BIWEEKLY';
                payIn.value = 'Tanggal 1 & 15';
              }
            }
          }
        });

        modalEl.querySelector('#mCancel').addEventListener('click', ctx.closeModal);
        modalEl.querySelector('#mSave').addEventListener('click', async () => {
          const fd = new FormData(modalEl.querySelector('#empForm'));
          const name = String(fd.get('name') || '').trim();
          const username = slugifyUsername(fd.get('username') || name);
          const email = String(fd.get('email') || '').trim().toLowerCase() || `${username}@lgsgrafis.app`;
          const password = String(fd.get('password') || '').trim();

          if (!name || !username || !email) {
            ctx.toast('Nama, Username, dan Email wajib diisi.', 'error');
            return;
          }
          if (!isEdit && password.length < 6) {
            ctx.toast('Password login karyawan minimal 6 karakter.', 'error');
            return;
          }
          if (isEdit && password.length > 0 && password.length < 6) {
            ctx.toast('Password baru minimal 6 karakter (atau kosongkan jika tidak diubah).', 'error');
            return;
          }

          const rawDivision = String(fd.get('division') || 'PERCETAKAN');
          const isStudioLive = rawDivision === 'LGS GRAFIS' || rawDivision === 'NAYLLA ID';
          const rawMode = String(fd.get('mode') || 'PERCETAKAN');
          const normalizedMode = isStudioLive ? 'LIVE' : rawMode;
          const normalizedDivision = normalizedMode === 'LIVE' ? (isStudioLive ? rawDivision : 'LGS GRAFIS') : 'PERCETAKAN';

          const payload = {
            name,
            username,
            role: String(fd.get('role') || 'EMPLOYEE'),
            mode: normalizedMode,
            division: normalizedDivision,
            baseSalary: Number(fd.get('baseSalary')) || 0,
            payCycle: String(fd.get('payCycle')),
            payDate: String(fd.get('payDate') || '').trim(),
            norek: String(fd.get('norek') || '').trim(),
            email,
            phone: String(fd.get('phone') || '').trim(),
            active: true
          };

          const saveBtn = modalEl.querySelector('#mSave');
          saveBtn.disabled = true;
          saveBtn.textContent = '⏳ Menyimpan & mengaktifkan login...';

          try {
            const savedEmp = await saveEmployeeRecord(payload, isEdit ? emp.id : null);
            let authWarning = '';

            if (password && isCloudMode()) {
              try {
                await adminSetEmployeePassword(savedEmp.id, password);
                await syncFromSupabase(true);
              } catch (authErr) {
                authWarning = authErr.message;
              }
            }

            ctx.refreshUserSelector();
            draw();

            if (password) {
              const latestEmp = getState().employees.find((e) => e.id === savedEmp.id) || savedEmp;
              showAccessGuideModal({
                emp: latestEmp,
                password,
                isNew: true,
                authWarning
              });
            } else {
              ctx.closeModal();
              ctx.toast(`Data ${payload.name} berhasil diperbarui.`, 'success');
            }
          } catch (err) {
            ctx.toast(err.message || 'Gagal menyimpan data karyawan.', 'error');
            saveBtn.disabled = false;
            saveBtn.textContent = isEdit ? 'Simpan Perubahan' : '💾 Simpan & Buat Akun Akses';
          }
        });
      }
    });
  }

  draw();
}
