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
