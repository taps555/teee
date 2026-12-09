export function buildDocumentFilename(prefix, subject, dateValue) {
  const cleanPrefix = String(prefix || 'Dokumen')
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '') || 'Dokumen';
  const cleanSubject = String(subject || '')
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  const parsedDate = dateValue ? new Date(dateValue) : null;
  const datePart = parsedDate && !Number.isNaN(parsedDate.getTime())
    ? parsedDate.toISOString().slice(0, 10)
    : '';
  const parts = [cleanPrefix, cleanSubject, datePart].filter(Boolean);
  return `${parts.join('_')}.pdf`;
}

function parseDispositionFilename(headerValue) {
  if (!headerValue) return null;
  const utf8Match = headerValue.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      return utf8Match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  const plainMatch = headerValue.match(/filename=([^;]+)/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

export async function fetchAuthenticatedBlob(url) {
  const token = localStorage.getItem('token');
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || error?.message || `Gagal memuat dokumen (${response.status}).`);
  }
  return response.blob();
}

export async function openAuthenticatedDocument(url, { download = false, filename = 'export' } = {}) {
  const token = localStorage.getItem('token');
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || error?.message || `Gagal memuat dokumen (${response.status}).`);
  }
  const headerFilename = parseDispositionFilename(response.headers?.get('content-disposition'));
  const resolvedFilename = headerFilename || filename;
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  if (download) {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = resolvedFilename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } else {
    window.open(objectUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  }
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function previewAuthenticatedPdf(url, { filename = 'Dokumen.pdf' } = {}) {
  const previewWindow = window.open('', '_blank');
  if (!previewWindow) {
    throw new Error('Popup diblokir browser. Izinkan popup untuk membuka preview PDF.');
  }

  previewWindow.document.open();
  previewWindow.document.write(
    `<!doctype html><html><head><title>Memuat Preview PDF...</title></head><body style="margin:0;background:#0c0b09;color:#e5e7eb;font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;"><div style="text-align:center"><div style="color:#d4af37;font-weight:700;font-size:16px;margin-bottom:6px;">Memuat Preview PDF...</div><div style="font-size:13px;color:#9ca3af;">Mohon tunggu sebentar</div></div></body></html>`,
  );
  previewWindow.document.close();

  try {
    const token = localStorage.getItem('token');
    const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || error?.message || `Gagal memuat dokumen (${response.status}).`);
    }
    const headerFilename = parseDispositionFilename(response.headers?.get('content-disposition'));
    const resolvedFilename = headerFilename || filename;
    const blob = new Blob([await response.arrayBuffer()], { type: 'application/pdf' });
    const objectUrl = URL.createObjectURL(blob);

    const safeName = escapeHtml(resolvedFilename);
    previewWindow.document.open();
    previewWindow.document.write(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeName}</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; height: 100%; background: #0c0b09; color: #e5e7eb; font-family: Inter, Arial, sans-serif; }
    .wrap { display: flex; flex-direction: column; height: 100vh; }
    .bar {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 10px 16px; background: #161513; border-bottom: 1px solid #363024; flex-wrap: wrap;
    }
    .title { font-size: 13px; font-weight: 700; color: #d4af37; word-break: break-all; }
    .actions { display: flex; align-items: center; gap: 8px; }
    .btn {
      display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 6px;
      font-size: 12px; font-weight: 700; text-decoration: none; cursor: pointer; border: none; text-transform: uppercase;
    }
    .btn-dl { background: linear-gradient(135deg, #d4af37, #b89326); color: #0c0b09; }
    .btn-close { background: transparent; border: 1px solid #4a4231; color: #e5e7eb; }
    iframe { flex: 1; width: 100%; border: none; background: #1f1f1f; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="bar">
      <div class="title">${safeName}</div>
      <div class="actions">
        <a class="btn btn-dl" href="${objectUrl}" download="${safeName}">&#11015; Download PDF</a>
        <button type="button" class="btn btn-close" onclick="window.close()">Tutup</button>
      </div>
    </div>
    <iframe src="${objectUrl}" title="${safeName}"></iframe>
  </div>
</body>
</html>`);
    previewWindow.document.close();
    previewWindow.addEventListener('beforeunload', () => URL.revokeObjectURL(objectUrl));
  } catch (err) {
    try {
      previewWindow.close();
    } catch {
      // ignore close errors
    }
    throw err;
  }
}
