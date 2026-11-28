"use strict";

/**
 * Normalisasi urutan baris RAB per scope (projectId + groupId + parentId).
 *
 * Latar belakang: kolom `RabItem.order` bisa kembar (sisa parkir `-1` saat
 * link BV, baris baru tanpa order, atau campuran baris dari BV dan custom).
 * Query daftar RAB mengurutkan `order, createdAt, id`, sehingga nilai kembar
 * membuat posisi baris tampak berubah sendiri setelah reload/sync.
 *
 * Fungsi ini menomori ulang tiap scope menjadi 0..n-1 mengikuti urutan yang
 * SEDANG TAMPIL (order asc, createdAt asc, id asc) — tampilan tidak berubah,
 * hanya dikunci supaya stabil.
 */
async function normalizeRabOrderScopes(db, projectId) {
  if (!projectId) return { scopes: 0, rows: 0, changed: 0 };

  const rows = await db.rabItem.findMany({
    where: { projectId },
    select: { id: true, order: true, groupId: true, parentId: true },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });

  const buckets = new Map();
  for (const row of rows) {
    const key = `${row.groupId || ""}|${row.parentId || ""}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }

  let changed = 0;
  for (const list of buckets.values()) {
    for (let index = 0; index < list.length; index += 1) {
      if (list[index].order !== index) {
        await db.rabItem.update({
          where: { id: list[index].id },
          data: { order: index },
        });
        changed += 1;
      }
    }
  }

  return { scopes: buckets.size, rows: rows.length, changed };
}

module.exports = { normalizeRabOrderScopes };
