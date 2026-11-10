'use strict';

/**
 * Kode pekerjaan HSPK mengikuti struktur AHSP (contoh 1.1.1.6, 1.2.1.1.8).
 * Kode tidak diketik bebas: sistem melanjutkan nomor terakhir pada cabang
 * prefix yang sama agar urutan tetap seragam dengan dokumen AHSP.
 */

function normalizePrefix(prefix) {
  return String(prefix || '')
    .trim()
    .split('.')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join('.');
}

/**
 * @param {string[]} references daftar kode yang sudah dipakai pada cabang ini
 * @param {string} prefix cabang kode, misal "1.1.1"
 * @returns {string} kode berikutnya, misal "1.1.1.7"
 */
function computeNextAhspReference(references, prefix) {
  const branch = normalizePrefix(prefix);
  if (!branch) return '';

  const segmentsList = (references || [])
    .map((reference) => String(reference || '').trim())
    .filter(Boolean)
    .map((reference) => reference.split('.'))
    .filter((segments) => segments.slice(0, -1).join('.') === branch);

  if (segmentsList.length === 0) return `${branch}.1`;

  const maxDepth = Math.max(...segmentsList.map((segments) => segments.length));
  const deepest = segmentsList.filter((segments) => segments.length === maxDepth);

  let bestNumber = -1;
  for (const segments of deepest) {
    const lastNumber = parseInt(segments[segments.length - 1], 10);
    if (Number.isFinite(lastNumber) && lastNumber > bestNumber) {
      bestNumber = lastNumber;
    }
  }

  if (bestNumber < 0) return `${branch}.1`;
  return `${branch}.${bestNumber + 1}`;
}

module.exports = { computeNextAhspReference, normalizePrefix };
