"use strict";

/**
 * Migrasi data: MR lama yang belum ter-PO dijadikan permintaan pelaksana
 * ("Sistem / Migrasi") agar tetap muncul di halaman PO Material & Finance
 * yang sudah difilter berdasarkan request pelaksana.
 *
 * Idempotent: project yang sudah punya header migrasi akan dilewati.
 * Jalankan setelah prisma migrate / ensureSchemaColumns:
 *   node scripts/migrate-material-requests.js
 */

require("dotenv").config();
const prisma = require("../src/lib/prisma");
const { findActiveBoronganRabItemMap } = require("../src/services/rabManualPoService");

const MIGRATION_NAME = "Sistem / Migrasi";

function toNumber(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function sumActivePoQty(poItems = []) {
  return (poItems || []).reduce((sum, poItem) => {
    if (!poItem) return sum;
    if (poItem.isRejected) return sum;
    if (poItem.purchaseOrder?.status === "REJECTED") return sum;
    return sum + toNumber(poItem.qty);
  }, 0);
}

async function migrate() {
  const migrationDate = new Date();
  const projects = await prisma.project.findMany({ select: { id: true, name: true } });

  let createdHeaders = 0;
  let createdItems = 0;
  let skippedProjects = 0;

  for (const project of projects) {
    const existingMigration = await prisma.materialRequestPelaksana.findFirst({
      where: { projectId: project.id, isMigration: true },
      select: { id: true },
    });
    if (existingMigration) {
      skippedProjects += 1;
      continue;
    }

    const [mrItems, boronganMap] = await Promise.all([
      prisma.materialRequestItem.findMany({
        where: { header: { projectId: project.id } },
        include: {
          rabItem: { select: { id: true, name: true } },
          poItems: {
            select: {
              qty: true,
              isRejected: true,
              purchaseOrder: { select: { status: true } },
            },
          },
          pelaksanaRequestItems: { select: { id: true, cancelledAt: true } },
        },
        orderBy: { id: "asc" },
      }),
      findActiveBoronganRabItemMap(prisma, project.id),
    ]);

    const itemsToCreate = [];

    for (const item of mrItems) {
      if (item.category === "UPAH") continue;
      if (item.isCompleted) continue;
      if (item.rabItemId && boronganMap.has(item.rabItemId)) continue;
      if ((item.pelaksanaRequestItems || []).some((ri) => !ri.cancelledAt)) continue;

      const ordered = sumActivePoQty(item.poItems || []);
      const remaining = Math.round((toNumber(item.estimatedVolume) - ordered) * 10000) / 10000;
      if (remaining <= 0) continue;

      itemsToCreate.push({
        projectId: project.id,
        type: "RAB",
        rabItemId: item.rabItemId || null,
        materialRequestItemId: item.id,
        rabItemName: item.rabItem?.name || item.jobName || item.itemName,
        groupName: item.groupName || null,
        jobName: item.jobName || null,
        itemName: item.itemName,
        unit: item.unit || "-",
        qty: remaining,
        tanggalDibutuhkan: migrationDate,
      });
    }

    if (itemsToCreate.length === 0) continue;

    await prisma.$transaction(async (tx) => {
      const header = await tx.materialRequestPelaksana.create({
        data: {
          projectId: project.id,
          requestedById: null,
          requestedByName: MIGRATION_NAME,
          isMigration: true,
          tanggalDibutuhkan: migrationDate,
          catatan: "Migrasi otomatis MR lama yang belum ter-PO.",
          items: { create: itemsToCreate },
        },
      });
      createdHeaders += 1;
      createdItems += itemsToCreate.length;
      return header;
    });

    console.log(
      `[migrasi] ${project.name}: ${itemsToCreate.length} item request dibuat (Sistem / Migrasi).`,
    );
  }

  console.log(
    `Selesai. Header dibuat: ${createdHeaders}, item dibuat: ${createdItems}, project dilewati: ${skippedProjects}.`,
  );
}

migrate()
  .catch((error) => {
    console.error("Migrasi gagal:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
