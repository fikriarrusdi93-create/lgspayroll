/**
 * Modul Export Excel (.xls kompatibel penuh Microsoft Excel / Google Sheets) & CSV (UTF-8 BOM)
 */

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportToExcel({ filename, sheetName = 'Sheet1', title = '', headers = [], rows = [] }) {
  const colSpan = headers.length || 1;
  const headerHtml = headers
    .map(
      (h) =>
        `<th style="background:#1d4ed8;color:#ffffff;font-weight:bold;border:1px solid #cbd5e1;padding:8px;text-align:center;">${escapeHtml(h)}</th>`
    )
    .join('');

  const bodyHtml = rows
    .map(
      (r, idx) =>
        `<tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">` +
        r
          .map(
            (cell) =>
              `<td style="border:1px solid #cbd5e1;padding:6px 8px;vertical-align:top;">${escapeHtml(cell)}</td>`
          )
          .join('') +
        `</tr>`
    )
    .join('');

  const html = `
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:x="urn:schemas-microsoft-com:office:excel"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="UTF-8" />
  <!--[if gte mso 9]>
  <xml>
    <x:ExcelWorkbook>
      <x:ExcelWorksheets>
        <x:ExcelWorksheet>
          <x:Name>${escapeHtml(sheetName)}</x:Name>
          <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
        </x:ExcelWorksheet>
      </x:ExcelWorksheets>
    </x:ExcelWorkbook>
  </xml>
  <![endif]-->
  <style>
    body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; }
    table { border-collapse: collapse; width: 100%; }
  </style>
</head>
<body>
  <table>
    ${
      title
        ? `<tr><td colspan="${colSpan}" style="font-size:14pt;font-weight:bold;padding:10px 6px;color:#0f172a;">${escapeHtml(title)}</td></tr>
           <tr><td colspan="${colSpan}" style="font-size:10pt;color:#475569;padding:0 6px 10px;">Dicetak: ${new Date().toLocaleString('id-ID')}</td></tr>`
        : ''
    }
    <thead><tr>${headerHtml}</tr></thead>
    <tbody>${bodyHtml}</tbody>
  </table>
</body>
</html>`;

  const blob = new Blob(['\ufeff', html], {
    type: 'application/vnd.ms-excel;charset=utf-8'
  });
  triggerDownload(blob, filename.endsWith('.xls') ? filename : `${filename}.xls`);
}

export function exportToCSV({ filename, headers = [], rows = [] }) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob(['\ufeff', lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8'
  });
  triggerDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 150);
}
