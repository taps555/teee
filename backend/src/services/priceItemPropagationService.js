"use strict";

/**
 * Penyamaan harga master PriceItem.
 *
 * Aturan yang disepakati user:
 * - Perubahan harga master TIDAK lagi otomatis mengubah RAB, baik project
 *   DRAFT maupun LOCKED. RAB hanya berubah lewat aksi eksplisit
 *   "Sinkron Harga Master" (POST /projects/:projectId/rab/sync-master-prices).
 * - Yang tetap otomatis: snapshot harga komponen HSPK (JobComponent), supaya
 *   editor HSPK tidak menampilkan harga lama. Ini tidak mengubah nilai RAB.
 * - Harga komponen RAB = harga master baru; lineTotal dihitung ulang;
 *   rapUnitPrice = Σ lineTotal komponen; RAB dihitung ulang dari breakdown OH
 *   yang tersimpan di item (RAB = RAP × (1 + OH/100), satu kalkulator).
 */

const { calculateRabOh, resolveOhBreakdown } = require("./rabOhService");

/**
 * Samakan snapshot harga komponen HSPK (JobComponent) dengan master.
 * Hanya baris yang unitPrice-nya sudah terisi (snapshot), karena baris tanpa
 * snapshot memang sudah live membaca harga master.
 */
async function propagatePriceToJobComponents(db, priceItemId, newPrice) {
  if (!Number.isFinite(newPrice)) return 0;
  const result = await db.jobComponent.updateMany({
    where: { priceItemId, unitPrice: { not: null } },
    data: { unitPrice: newPrice },
  });
  return result.count;
}

/**
 * Samakan harga master ke komponen HSPK. Dipakai saat master disimpan.
 * Tidak menyentuh RAB — itu tugas sync eksplisit.
 */
async function syncMasterToJobComponents(db, priceItemId) {
  const priceItem = await db.priceItem.findUnique({ where: { id: priceItemId } });
  if (!priceItem) return { touchedJobComponents: 0 };
  const touchedJobComponents = await propagatePriceToJobComponents(db, priceItemId, Number(priceItem.price));
  return { touchedJobComponents };
}

/**
 * Terapkan harga master ke RAB. Hanya dipanggil dari aksi sync eksplisit
 * (lihat POST /projects/:projectId/rab/sync-master-prices).
 */
async function propagatePriceToActiveRab(db, priceItemId) {
  const priceItem = await db.priceItem.findUnique({ where: { id: priceItemId } });
  if (!priceItem) return { touchedItems: 0, skippedLocked: 0, touchedJobComponents: 0 };

  const newPrice = Number(priceItem.price);
  const touchedJobComponents = await propagatePriceToJobComponents(db, priceItemId, newPrice);

  const components = await db.rabItemComponent.findMany({
    where: { priceItemId },
    include: { rabItem: { select: { id: true, projectId: true, project: { select: { rabStatus: true } } } } },
  });

  const byItem = new Map();
  let skippedLocked = 0;
  for (const component of components) {
    const item = component.rabItem;
    if (!item) continue;
    if (item.project?.rabStatus === "LOCKED") { skippedLocked += 1; continue; }
    if (!byItem.has(item.id)) byItem.set(item.id, []);
    byItem.get(item.id).push(component);
  }

  let touchedItems = 0;
  for (const [rabItemId, comps] of byItem) {
    await db.$transaction(async (tx) => {
      for (const component of comps) {
        const coefficient = Number(component.coefficient);
        const lineTotal = coefficient * newPrice;
        await tx.rabItemComponent.update({
          where: { id: component.id },
          data: { unitPrice: newPrice, lineTotal },
        });
      }
      const rows = await tx.rabItemComponent.findMany({ where: { rabItemId } });
      const rapUnitPrice = rows.reduce((sum, row) => sum + Number(row.lineTotal || 0), 0);
      const item = await tx.rabItem.findUnique({ where: { id: rabItemId } });
      if (!item) return;
      const oh = resolveOhBreakdown({
        operationalPercent: Number(item.operationalPercent ?? item.overheadPercent ?? 0),
        wastePercent: Number(item.wastePercent ?? 0),
        profitPercent: Number(item.profitPercent ?? 0),
        ...(Array.isArray(item.ohComponents) ? { ohComponents: item.ohComponents } : {}),
      });
      const pricing = calculateRabOh(rapUnitPrice, Number(item.volume || 0), oh);
      await tx.rabItem.update({
        where: { id: rabItemId },
        data: {
          rapUnitPrice,
          rapTotalPrice: pricing.rapTotalPrice,
          rabUnitPrice: pricing.rabUnitPrice,
          rabTotalPrice: pricing.rabTotalPrice,
          operationalPercent: oh.operationalPercent,
          wastePercent: oh.wastePercent,
          profitPercent: oh.profitPercent,
          overheadPercent: oh.overheadPercent,
        },
      });
      touchedItems += 1;
    });
  }

  return { touchedItems, skippedLocked, touchedJobComponents };
}

/**
 * Cari item master berdasar identitas (type + nama + satuan) dalam scope
 * periode/grade/kategori. Dipakai rule "Tambah Baris" dan popup save-to-master.
 */
async function findMasterMatch(db, { type, name, unit, period, grade, workCategoryId }) {
  const where = {
    type: String(type || "").toUpperCase(),
    name: String(name || "").trim(),
    unit: String(unit || "").trim(),
  };
  if (!where.name || !where.unit || !where.type) return null;
  if (Number.isInteger(period)) where.period = period;
  if (grade) where.grade = grade;
  if (workCategoryId) where.workCategoryId = workCategoryId;
  return db.priceItem.findFirst({ where, orderBy: { updatedAt: "desc" } });
}

module.exports = { propagatePriceToActiveRab, syncMasterToJobComponents, findMasterMatch };
