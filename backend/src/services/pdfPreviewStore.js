"use strict";

const crypto = require("crypto");
const { Writable } = require("stream");

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 50;

const previewStore = new Map();

function pruneExpired(now = Date.now()) {
  for (const [key, entry] of previewStore.entries()) {
    if (!entry || entry.expiresAt <= now) {
      previewStore.delete(key);
    }
  }
}

/**
 * Membersihkan nama file PDF agar aman untuk URL dan header Content-Disposition.
 */
function sanitizePdfFilename(fileName) {
  const cleaned = String(fileName || "")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "Dokumen.pdf";
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
}

/**
 * Menyimpan buffer PDF sementara di memori dan mengembalikan URL preview bertiket acak.
 */
function createPdfPreviewTicket({
  buffer,
  fileName,
  contentType = "application/pdf",
  ttlMs = DEFAULT_TTL_MS,
}) {
  const now = Date.now();
  pruneExpired(now);

  while (previewStore.size >= MAX_ENTRIES) {
    const oldestKey = previewStore.keys().next().value;
    if (!oldestKey) break;
    previewStore.delete(oldestKey);
  }

  const ticket = crypto.randomBytes(32).toString("hex");
  const safeName = sanitizePdfFilename(fileName);
  const expiresAt = now + ttlMs;

  previewStore.set(ticket, {
    buffer,
    fileName: safeName,
    contentType,
    expiresAt,
  });

  return {
    ticket,
    fileName: safeName,
    previewUrl: `/api/pdf-preview/${ticket}/${encodeURIComponent(safeName)}`,
    expiresAt,
  };
}

/**
 * Mengambil entri preview PDF jika tiket masih berlaku.
 */
function getPdfPreviewTicket(ticket) {
  if (!ticket) return null;
  const entry = previewStore.get(ticket);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    previewStore.delete(ticket);
    return null;
  }
  return entry;
}

/**
 * Mengumpulkan output stream generator PDF ke Buffer di memori.
 */
function renderPdfToBuffer(renderFn) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const writable = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      },
    });

    writable.on("finish", () => resolve(Buffer.concat(chunks)));
    writable.on("error", reject);

    try {
      renderFn(writable);
    } catch (err) {
      reject(err);
    }
  });
}

function clearPdfPreviewStore() {
  previewStore.clear();
}

module.exports = {
  DEFAULT_TTL_MS,
  MAX_ENTRIES,
  sanitizePdfFilename,
  createPdfPreviewTicket,
  getPdfPreviewTicket,
  renderPdfToBuffer,
  clearPdfPreviewStore,
};
