'use strict';

/**
 * Pembatas laju (rate limit) sederhana, in-memory, per user.
 *
 * Dipakai untuk tombol aksi di RAB Budgeting: klik ganda / klik beruntun pada
 * aksi berat (simpan rincian, clone grup, sinkron, hapus massal) sebelumnya
 * mengirim beberapa request sekaligus dan menghasilkan baris dobel.
 *
 * Kunci: `${userId || ip}:${bucket}`. Jendela geser berbasis timestamp.
 */

const buckets = new Map();

// Bersihkan entri lama supaya Map tidak tumbuh tanpa batas.
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, hits] of buckets.entries()) {
    const alive = hits.filter((ts) => now - ts < 60 * 60 * 1000);
    if (alive.length === 0) buckets.delete(key);
    else buckets.set(key, alive);
  }
}, CLEANUP_INTERVAL_MS);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

function clientKey(req) {
  return String(req.user?.id || req.user?.userId || req.ip || 'anon');
}

/**
 * @param {object} options
 * @param {string} options.bucket  nama keranjang (mis. 'rab-write')
 * @param {number} options.windowMs jendela waktu
 * @param {number} options.max     jumlah maksimum request per jendela
 * @param {string} [options.message]
 */
function makeRateLimiter({ bucket, windowMs, max, message }) {
  return function rateLimiter(req, res, next) {
    const key = `${clientKey(req)}:${bucket}`;
    const now = Date.now();
    const hits = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (hits.length >= max) {
      const retryAfter = Math.ceil((windowMs - (now - hits[0])) / 1000);
      res.set('Retry-After', String(Math.max(retryAfter, 1)));
      return res.status(429).json({
        error: message || `Terlalu banyak permintaan. Coba lagi dalam ${Math.max(retryAfter, 1)} detik.`,
        retryAfter: Math.max(retryAfter, 1),
      });
    }
    hits.push(now);
    buckets.set(key, hits);
    return next();
  };
}

// Aksi baris tunggal (simpan rincian, ubah harga, hapus satu baris).
const rabWriteLimiter = makeRateLimiter({
  bucket: 'rab-write',
  windowMs: 10 * 1000,
  max: 20,
  message: 'Terlalu banyak perubahan RAB dalam 10 detik. Tunggu sebentar lalu coba lagi.',
});

// Aksi berat: clone grup, sinkron harga master, sinkron/batal Finance,
// hapus massal, normalisasi urutan, bulk harga/AHSP.
const rabHeavyLimiter = makeRateLimiter({
  bucket: 'rab-heavy',
  windowMs: 30 * 1000,
  max: 5,
  message: 'Aksi berat RAB sedang berjalan. Tunggu beberapa detik sebelum mengulang.',
});

module.exports = { makeRateLimiter, rabWriteLimiter, rabHeavyLimiter };
