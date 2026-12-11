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

export async function previewAuthenticatedPdf(url) {
  const previewWindow = window.open('', '_blank');
  if (!previewWindow) {
    throw new Error('Popup diblokir browser. Izinkan popup untuk membuka preview PDF.');
  }

  previewWindow.document.open();
  previewWindow.document.write(
    '<!doctype html><html><head><title>Memuat Preview PDF...</title></head><body style="margin:0;background:#0c0b09;color:#e5e7eb;font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;"><div style="text-align:center"><div style="color:#d4af37;font-weight:700;font-size:16px;margin-bottom:6px;">Memuat Preview PDF...</div><div style="font-size:13px;color:#9ca3af;">Mohon tunggu sebentar</div></div></body></html>',
  );
  previewWindow.document.close();

  try {
    const token = localStorage.getItem('token');
    const ticketUrl = `${url}${String(url).includes('?') ? '&' : '?'}previewTicket=1`;
    const response = await fetch(ticketUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || error?.message || `Gagal memuat dokumen (${response.status}).`);
    }

    const contentType = response.headers?.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await response.json();
      if (!data?.previewUrl) {
        throw new Error('URL preview PDF tidak tersedia.');
      }
      const originMatch = String(url).match(/^(https?:\/\/[^/]+)\/api\//i);
      const resolvedUrl = originMatch ? `${originMatch[1]}${data.previewUrl}` : data.previewUrl;
      previewWindow.location.replace(resolvedUrl);
      return;
    }

    const blob = new Blob([await response.arrayBuffer()], { type: 'application/pdf' });
    const objectUrl = URL.createObjectURL(blob);
    previewWindow.location.replace(objectUrl);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 5 * 60 * 1000);
  } catch (err) {
    try {
      previewWindow.close();
    } catch {
      // ignore close errors
    }
    throw err;
  }
}
