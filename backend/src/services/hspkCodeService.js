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

const KNOWN_GROUP_TITLES = {
  '1.1.1': 'Pagar Sementara',
  '1.1.2': 'Papan Nama & Kantor Sementara',
  '1.1.3': 'Pembersihan Lahan & Tebas Tebang',
  '1.1.4': 'Pengukuran & Bouwplank',
  '1.2.1': 'Galian Tanah Biasa',
  '1.2.2': 'Galian Pasir',
  '1.2.3': 'Galian Tanah Berbatu',
  '1.2.4': 'Galian Cadas / Tanah Keras',
  '1.2.5': 'Galian Lumpur',
  '1.3.1': 'Urukan Tanah & Pasir',
  '1.3.2': 'Pemadatan Manual & Sirtu',
  '1.3.3': 'Pemadatan Mesin Stamper',
  '1.4.1': 'Angkut Material Jarak Dekat',
  '1.4.2': 'Pembuangan Tanah Lumpur',
  '1.5': 'Geotekstil & Geomembran',
  '1.6': 'Pembongkaran Struktur',
  '2.1.1': 'Rangka Atap Kayu',
  '2.1.2': 'Rangka Atap Baja Ringan',
  '2.2.1': 'Pembesian & Bekisting Beton',
  '2.2.2': 'Pondasi Telapak & Tiang',
  '2.3.1': 'Konstruksi Baja',
  '2.4.1': 'Beton Pracetak',
  '2.5.1': 'Beton Prategang',
  '2.6.2': 'Struktur Kayu',
  '2.7.1': 'Dinding Penahan Tanah',
  '3.1.1': 'Penutup Atap Genteng',
  '3.2.1': 'Penutup Atap Seng & Spandek',
  '3.5.1': 'Rangka & Penutup Plafon',
  '3.6.1': 'Pasangan Dinding Bata Merah',
  '3.6.2': 'Pasangan Dinding Bata Ringan',
  '3.6.6': 'Pasangan Dinding Batako',
  '3.7.1': 'Plesteran & Acian Dinding',
  '3.8.1': 'Pengecatan Dinding & Plafon',
  '3.10.1': 'Penutup Lantai Keramik',
  '3.11.1': 'Kusen, Pintu & Jendela Kayu',
  '3.11.4': 'Kusen, Pintu & Jendela Aluminium',
  '3.12.1': 'Pemasangan Kaca',
  '3.13.1': 'Pekerjaan Besi & Aluminium',
  '3.14.1': 'Pekerjaan Kayu Halus',
  '3.16.1': 'Signage & Rambu',
  '3.18.1': 'Sanitair & Aksesoris',
  '4.1.1': 'Pekerjaan Lansekap & Taman',
  '5.1.1': 'Instalasi Penerangan & Stop Kontak',
  '5.3.4': 'Instalasi Proteksi Kebakaran',
  '6.1.1': 'Sistem Pipa Air Bersih',
  '6.2.1': 'Sistem Pipa Air Limbah',
  '6.3.1': 'Bak Kontrol & Manhole',
  '6.4.1': 'Perpipaan Air Dalam Gedung',
  '7.1.1': 'Perkerasan Jalan Lingkungan',
  '8.1.1': 'Saluran Drainase Terbuka',
  '9.1.1': 'Jaringan Pipa Luar Gedung',
  '10.1.1': 'Komponen Struktur Risha',
};

function cleanItemName(name, fallbackCategory) {
  const text = String(name || '').replace(/\s+/g, ' ').trim();
  const stripped = text.replace(/^\d+([.,]\d+)?\s*(m3|m2|m'|m’|m|buah|kg|titik|batang|ha|OH|jam)\s*/i, '');
  const base = stripped.split(/[,(]/)[0].trim();
  if (!base) return fallbackCategory || 'Pekerjaan Standar';
  if (base.length > 34) return base.slice(0, 31).trim() + '…';
  return base;
}

function resolveGroupTitle(prefix, fallbackCategory, sampleName) {
  if (KNOWN_GROUP_TITLES[prefix]) return KNOWN_GROUP_TITLES[prefix];
  return cleanItemName(sampleName, fallbackCategory);
}

module.exports = { computeNextAhspReference, normalizePrefix, resolveGroupTitle, KNOWN_GROUP_TITLES };
