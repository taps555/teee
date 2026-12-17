"use strict";

const express = require("express");
// Naik dua tingkat (keluar dari CRUDRAB, lalu keluar dari routes)
const prisma = require("../../lib/prisma");
const { calculateJobPrice } = require("../../services/calculateService");
const { verifyToken, authorizeRoles } = require("../../middleware/auth");
const { attachSellingAccess, requireRabManage } = require("../../middleware/moduleAccess");
const { rabWriteLimiter, rabHeavyLimiter } = require("../../middleware/rateLimit");
const { redactSellingFields, validateJobTypeForProject, buildWorkCategoryItemWhere, resolveRabSwitchJobClassification } = require("../../services/bvCalculationService");
const { normalizeAhspOverhead } = require("../../services/ahspPricingService");
const { recordChange, recordDelete, recordBulkDelete, collectRabSubtreeIds, actorFromRequest } = require("../../services/bvRabAuditService");
const { assertProjectEditable } = require("../../services/bvRabApprovalService");
const { resolveOhBreakdown, calculateRabOh, normalizeOhDefinitions, alignOhComponents, DEFAULT_OH_DEFINITIONS } = require("../../services/rabOhService");
const { findMasterMatch, syncMasterToJobComponents } = require("../../services/priceItemPropagationService");
const { normalizeRabOrderScopes } = require("../../services/rabOrderService");
const {
  MANUAL_PO_TARGETS,
  normalizeManualPoTarget,
  assertProjectRabUnlockedForEdit,
  findActivePoLocksForRabItems,
  assertRabItemsNotLockedByActivePo,
  buildFinanceSyncItems,
} = require("../../services/rabManualPoService");

// Cache daftar harga master untuk pencocokan sinkron RAB.
// Tanpa cache, setiap buka modal sinkron menarik SELURUH tabel PriceItem.
// TTL pendek supaya perubahan master tetap cepat terlihat.
const MASTER_INDEX_TTL_MS = 60 * 1000;
let masterIndexCache = { at: 0, rows: null, promise: null };

async function loadMasterPriceIndexRows() {
  const now = Date.now();
  if (masterIndexCache.rows && now - masterIndexCache.at < MASTER_INDEX_TTL_MS) {
    return masterIndexCache.rows;
  }
  if (masterIndexCache.promise) return masterIndexCache.promise;

  masterIndexCache.promise = prisma.priceItem
    .findMany({
      select: {
        id: true,
        type: true,
        name: true,
        unit: true,
        price: true,
        period: true,
        grade: true,
        workCategoryId: true,
        updatedAt: true,
      },
    })
    .then((rows) => {
      masterIndexCache = { at: Date.now(), rows, promise: null };
      return rows;
    })
    .catch((error) => {
      masterIndexCache.promise = null;
      throw error;
    });

  return masterIndexCache.promise;
}

function invalidateMasterPriceIndex() {
  masterIndexCache = { at: 0, rows: null, promise: null };
}

const redactSellingResponse = (req, res, next) => {
  if (req.user?.role === "OWNER" || req.user?.role === "ADMIN") return next();
  if (req.user?.canSeeSelling) return next();
  const originalJson = res.json.bind(res);
  res.json = (body) => originalJson(redactSellingFields(body));
  next();
};
const protectSelling = (req, res, next) => {
  if (req.user?.role === "OWNER" || req.user?.role === "ADMIN") return next();
  if (req.user?.canSeeSelling) return next();
  const isSellingWrite = ["rabUnitPrice", "rabTotalPrice"].some((key) =>
    Object.prototype.hasOwnProperty.call(req.body || {}, key),
  );
  if (isSellingWrite) {
    return res.status(403).json({
      error: "Harga jual RAB hanya dapat diubah oleh OWNER atau ADMIN.",
    });
  }
  next();
};

// Hak ubah RAP/RAB mengikuti Pengaturan > Akses (modul RAB, level Kelola).
const protectRapWrite = requireRabManage;

const router = express.Router();

async function assertRabItemsEditable(items, requestedIds) {
  const uniqueIds = [...new Set(requestedIds || [])];
  if (items.length !== uniqueIds.length) {
    const error = new Error("Sebagian item RAB tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  const projectIds = [...new Set(items.map((item) => item.projectId))];
  if (projectIds.length !== 1) {
    const error = new Error("Operasi massal hanya boleh untuk satu project.");
    error.statusCode = 400;
    throw error;
  }
  await assertProjectRabUnlockedForEdit(prisma, projectIds[0]);
  await assertProjectEditable(prisma, projectIds[0]);
  return projectIds[0];
}

router.use(
  ["/projects/:projectId/rab-items", "/rab-items"],
  verifyToken,
  attachSellingAccess,
  // Semua perubahan pada /rab-items dibatasi lajunya: klik ganda pada
  // "Simpan rincian" sebelumnya mengirim dua request sekaligus dan membuat
  // komponen/baris dobel.
  (req, res, next) => (req.method === "GET" ? next() : rabWriteLimiter(req, res, next)),
  (req, res, next) => {
    if (req.path.includes("/progress")) return next();
    if (req.method === "GET") return redactSellingResponse(req, res, next);
    redactSellingResponse(req, res, () =>
      protectSelling(req, res, () => protectRapWrite(req, res, next)),
    );
  },
);

router.get("/projects/:projectId/rab-items", async (req, res) => {
  try {
    const { projectId } = req.params;
    const { discipline, workCategoryId } = req.query;
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ohDefinitions: true },
    });
    const ohDefinitions = normalizeOhDefinitions(project?.ohDefinitions);
    let itemWhere = {};
    if (workCategoryId) {
      const config = await prisma.projectWorkCategory.findUnique({
        where: { projectId_workCategoryId: { projectId, workCategoryId } },
        include: { workCategory: true },
      });
      if (!config || !config.isActive || !config.workCategory?.isActive) {
        return res.status(400).json({ error: "Kategori pekerjaan tidak aktif pada project." });
      }
      itemWhere = buildWorkCategoryItemWhere({ workCategoryId, categoryCode: config.workCategory.code });
    } else if (discipline) {
      itemWhere = buildWorkCategoryItemWhere({ categoryCode: discipline });
    }
    const items = await prisma.rabItem.findMany({
      where: { projectId, ...itemWhere },
      include: {
        _count: { select: { components: true } },
        workCategory: true,
        workSubCategory: true,
      },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const activePoLocks = await findActivePoLocksForRabItems(
      prisma,
      projectId,
      items.map((item) => item.id),
    );
    res.json(items.map((item) => {
      const lock = activePoLocks.get(item.id) || null;
      return {
        ...item,
        ohDefinitions,
        componentCount: item._count?.components || 0,
        hasActivePo: Boolean(lock),
        activePoNumbers: lock?.poNumbers || [],
        activeSpkNumbers: lock?.spkNumbers || [],
        _count: undefined,
      };
    }));
  } catch (error) {
    console.error("Error List RabItem:", error);
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

/**
 * GET /rab-items/:id/components — komponen AHSP satu item RAB.
 * Dipakai modal edit (list RAB tidak lagi mengirim komponen).
 */
router.get("/rab-items/:id/components", verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const item = await prisma.rabItem.findUnique({
      where: { id },
      select: {
        id: true,
        projectId: true,
        sourceJobTypeId: true,
        components: {
          orderBy: [{ order: "asc" }, { id: "asc" }],
          include: { priceItem: { select: { id: true, type: true, name: true, unit: true, price: true } } },
        },
      },
    });
    if (!item) return res.status(404).json({ error: "Item RAB tidak ditemukan." });
    return res.json({ itemId: item.id, components: item.components });
  } catch (error) {
    console.error("Error RabItem Components:", error);
    return res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

/**
 * POST /projects/:projectId/rab-items/normalize-order
 * Rapikan `order` tiap scope RAB jadi 0..n-1 (mengikuti urutan yang tampil).
 * Dipakai untuk membersihkan data lama yang urutannya kembar/negatif.
 */
router.post(
  "/projects/:projectId/rab-items/normalize-order",
  verifyToken,
  rabHeavyLimiter,
  requireRabManage,
  async (req, res) => {
    try {
      const { projectId } = req.params;
      const result = await normalizeRabOrderScopes(prisma, projectId);
      res.json({ message: "Urutan baris RAB dirapikan.", ...result });
    } catch (error) {
      console.error("Error Normalize Rab Order:", error);
      res.status(500).json({ error: error.message || "Gagal merapikan urutan RAB." });
    }
  },
);

// Selaraskan OH seluruh item project setelah master kolom OH berubah.
// Dulu tiap item di-update satu per satu (N query berurutan); pada project
// besar itu membuat simpan OH menggantung sampai gateway timeout. Sekarang
// satu UPDATE per 500 item.
async function bulkRealignProjectOh(tx, rows) {
  const CHUNK = 500;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const slice = rows.slice(start, start + CHUNK);
    const params = [];
    const values = slice
      .map((row, index) => {
        const base = index * 9;
        params.push(
          row.id,
          row.operationalPercent,
          row.wastePercent,
          row.profitPercent,
          row.overheadPercent,
          JSON.stringify(row.ohComponents || []),
          row.rapTotalPrice,
          row.rabUnitPrice,
          row.rabTotalPrice,
        );
        return `($${base + 1}::text, $${base + 2}::numeric, $${base + 3}::numeric, $${base + 4}::numeric, $${base + 5}::numeric, $${base + 6}::jsonb, $${base + 7}::numeric, $${base + 8}::numeric, $${base + 9}::numeric)`;
      })
      .join(", ");
    await tx.$executeRawUnsafe(
      `UPDATE "RabItem" AS r SET
         "operationalPercent" = v.op,
         "wastePercent" = v.waste,
         "profitPercent" = v.profit,
         "overheadPercent" = v.oh,
         "ohComponents" = v.comps,
         "rapTotalPrice" = v.raptotal,
         "rabUnitPrice" = v.rabunit,
         "rabTotalPrice" = v.rabtotal
       FROM (VALUES ${values}) AS v(id, op, waste, profit, oh, comps, raptotal, rabunit, rabtotal)
       WHERE r.id = v.id`,
      ...params,
    );
  }
}

/** PUT /rab-items/:id — edit item RAB (volume, harga custom, dll) isolated dari master */
router.put("/rab-items/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (["bulk-price", "bulk-switch-job", "bulk-specification"].includes(id)) return next("route");

    const {
      rapUnitPrice,
      rabUnitPrice,
      overheadPercent,
      operationalPercent,
      wastePercent,
      profitPercent,
      ohComponents,
      ohDefinitions,
      components,
      syncToMaster,
      groupId,
      isByOwner,
      isStip,
      grade,
      manualPoTarget,
      specification,
    } = req.body;

    const existing = await prisma.rabItem.findUnique({
      where: { id },
      include: { components: true },
    });
    if (!existing)
      return res.status(404).json({ error: "Item RAB tidak ditemukan." });

    // RAB yang sudah dikirim ke Finance (LOCKED) harus Batal Kirim dulu sebelum diedit.
    await assertProjectRabUnlockedForEdit(prisma, existing.projectId);
    // Approval state is authoritative for every RAB edit.
    await assertProjectEditable(prisma, existing.projectId);

    const parsedManualPoTarget =
      manualPoTarget !== undefined ? normalizeManualPoTarget(manualPoTarget) : undefined;
    const nextIsByOwner = isByOwner !== undefined ? Boolean(isByOwner) : Boolean(existing.isByOwner);
    const nextIsStip = isStip !== undefined ? Boolean(isStip) : Boolean(existing.isStip);
    // Spesifikasi inputan bebas (teks) untuk sub baris RAB. Kosong = null.
    let nextSpecification;
    if (specification !== undefined) {
      const specText = String(specification ?? "").trim();
      if (specText.length > 500) {
        return res.status(400).json({ error: "Spesifikasi maksimal 500 karakter." });
      }
      nextSpecification = specText || null;
    }
    const isManualPriceWrite =
      !Array.isArray(components) &&
      !nextIsByOwner &&
      !nextIsStip &&
      rapUnitPrice !== undefined &&
      rapUnitPrice !== null;
    const isRapOrTargetMutation =
      Array.isArray(components) ||
      rapUnitPrice !== undefined ||
      parsedManualPoTarget !== undefined ||
      isByOwner !== undefined ||
      isStip !== undefined;

    if (isRapOrTargetMutation) {
      await assertRabItemsNotLockedByActivePo(prisma, existing.projectId, existing);
    }

    // Master kolom OH milik project: definisi ikut permintaan, lalu nilai item
    // diselaraskan agar seluruh grup memakai kolom identik.
    const project = await prisma.project.findUnique({
      where: { id: existing.projectId },
      select: { id: true, ohDefinitions: true },
    });
    let rawDefinitions = ohDefinitions !== undefined ? ohDefinitions : project?.ohDefinitions;
    if (!Array.isArray(rawDefinitions)) {
      rawDefinitions = DEFAULT_OH_DEFINITIONS;
    }
    const definitions = normalizeOhDefinitions(rawDefinitions);
    const saveProjectDefinitions = ohDefinitions !== undefined || !Array.isArray(project?.ohDefinitions);
    // Master kolom OH hanya perlu disebar ke seluruh item kalau bentuknya
    // berubah. Frontend selalu mengirim ohDefinitions saat menyimpan OH, jadi
    // tanpa cek ini setiap isi persen OH memicu penulisan ulang semua item.
    let storedDefinitions = null;
    if (Array.isArray(project?.ohDefinitions)) {
      try {
        storedDefinitions = normalizeOhDefinitions(project.ohDefinitions);
      } catch {
        storedDefinitions = null;
      }
    }
    const definitionsChanged = !(
      Array.isArray(storedDefinitions)
      && storedDefinitions.length === definitions.length
      && storedDefinitions.every((row, index) => (
        row.id === definitions[index].id
        && row.name === definitions[index].name
        && row.kind === definitions[index].kind
      ))
    );

    // ==========================================
    // 🚨 KODE SATPAM: CEK APAKAH DIA INDUK? 🚨
    // ==========================================
    const childCount = await prisma.rabItem.count({ where: { parentId: id } });
    const isInduk = childCount > 0;

    if (isInduk) {
      // JIKA INDUK: Paksa harga dan volume jadi null (Karena dia cuma Judul)
      // Abaikan komponen atau harga yang mungkin dikirim dari Frontend
      const updatedInduk = await prisma.$transaction(async (tx) => {
        const updated = await tx.rabItem.update({
          where: { id },
          data: {
            volume: 0,
            rapUnitPrice: 0,
            rapTotalPrice: 0,
            rabUnitPrice: 0,
            rabTotalPrice: 0,
            ...(groupId !== undefined ? { groupId: groupId || null } : {}),
            ...(isByOwner !== undefined ? { isByOwner } : {}),
            ...(isStip !== undefined ? { isStip } : {}),
          },
          include: { components: true, workCategory: true, workSubCategory: true },
        });
        await tx.rabItemComponent.deleteMany({ where: { rabItemId: id } });
        await recordChange(tx, {
          entityType: "RAB_ITEM",
          entityId: id,
          projectId: existing.projectId,
          itemName: updated.name,
          beforeData: existing,
          afterData: { ...updated, components: [] },
          req,
        });
        return updated;
      }, { timeout: 120000, maxWait: 15000 });

      return res.json({
        message: "Item berhasil diperbarui (Disimpan sebagai Judul/Induk).",
        data: updatedInduk,
      });
    }

    // ==========================================
    // KODE DI BAWAH INI HANYA JALAN UNTUK ITEM MANDIRI / ANAK
    // ==========================================
    const vol = Number(existing.volume); // Volume mutlak dari BV
    let rapSatuan = Number(existing.rapUnitPrice);
    let componentUpdate;

    let nextManualPoTarget = existing.manualPoTarget ?? null;
    let nextSourceJobTypeId = existing.sourceJobTypeId;
    if (nextIsByOwner || nextIsStip) {
      nextManualPoTarget = null;
    } else if (Array.isArray(components)) {
      nextManualPoTarget = null;
    } else if (isManualPriceWrite) {
      if (!parsedManualPoTarget) {
        return res.status(400).json({
          error: "Pilih target PO (PO Material atau PO Jasa) sebelum menyimpan harga input manual.",
        });
      }
      nextManualPoTarget = parsedManualPoTarget;
      nextSourceJobTypeId = null;
    } else if (parsedManualPoTarget !== undefined) {
      if ((existing.components || []).length > 0) {
        return res.status(400).json({
          error: "Item ber-komponen tidak menggunakan target PO manual.",
        });
      }
      nextManualPoTarget = parsedManualPoTarget;
    }

    // 1. TENTUKAN HARGA SATUAN RAP (MODAL)
    if (Array.isArray(components)) {
      let baseTotal = 0;
      // Link komponen ke master PriceItem (rule "Tambah Baris"):
      // - priceItemId dari FE (dipilih dari search master) dipakai apa adanya.
      // - Tanpa priceItemId: cocokkan by type+name+unit (scope grade/kategori).
      //   Ketemu -> link. Tidak ketemu -> buat master baru dari input.
      const period = await prisma.project.findUnique({ where: { id: existing.projectId }, select: { hspkPeriod: true } }).then((p) => p?.hspkPeriod);
      const resolvedPriceIds = new Map();
      for (const c of components) {
        if (c.priceItemId) { resolvedPriceIds.set(c, c.priceItemId); continue; }
        const match = await findMasterMatch(prisma, {
          type: c.section, name: c.name, unit: c.unit,
          period, grade: c.grade, workCategoryId: existing.workCategoryId,
        });
        if (match) { resolvedPriceIds.set(c, match.id); continue; }
        const created = await prisma.priceItem.create({
          data: {
            type: c.section,
            name: String(c.name).trim(),
            unit: String(c.unit).trim(),
            price: Number(c.unitPrice),
            period: Number(period) || new Date().getFullYear(),
            grade: ["A", "B", "C", "D"].includes(c.grade) ? c.grade : "A",
            workCategoryId: existing.workCategoryId || null,
            discipline: existing.discipline || null,
          },
        });
        resolvedPriceIds.set(c, created.id);
      }
      const rows = components.map((c) => {
        const lineTotal = Number(c.coefficient) * Number(c.unitPrice);
        baseTotal += lineTotal;
        return {
          name: c.name,
          unit: c.unit,
          section: c.section,
          coefficient: c.coefficient,
          unitPrice: c.unitPrice,
          lineTotal,
          grade: ["A", "B", "C", "D"].includes(c.grade) ? c.grade : "A",
          priceItemId: resolvedPriceIds.get(c) || null,
        };
      });

      rapSatuan = baseTotal;
      componentUpdate = { deleteMany: {}, create: rows };
    } else if (rapUnitPrice !== undefined && rapUnitPrice !== null) {
      rapSatuan = Number(rapUnitPrice);

      const existingComponentCount = await prisma.rabItemComponent.count({
        where: { rabItemId: id },
      });
      if (existingComponentCount > 0) {
        componentUpdate = { deleteMany: {} };
      }
    }

    const sourceOhComponents = ohComponents !== undefined ? ohComponents : existing.ohComponents;
    const alignedOhComponents = alignOhComponents(sourceOhComponents, definitions, existing);
    const ohInput = { operationalPercent, wastePercent, profitPercent, overheadPercent };
    if (ohComponents !== undefined || saveProjectDefinitions) ohInput.ohComponents = alignedOhComponents;
    const ohExisting = Array.isArray(existing.ohComponents)
      ? { ...existing, ohComponents: alignedOhComponents }
      : existing;
    const oh = resolveOhBreakdown(ohInput, ohExisting);
    const pricing = calculateRabOh(rapSatuan, vol, oh);
    const rabSatuan =
      rabUnitPrice !== undefined && rabUnitPrice !== null && rabUnitPrice !== ""
        ? Number(rabUnitPrice)
        : pricing.rabUnitPrice;

    const rapTotal = pricing.rapTotalPrice;
    const rabTotal = rabSatuan * vol;

    // 3. SIMPAN KE DATABASE
    const updated = await prisma.$transaction(async (tx) => {
      // Kunci per item: dua request simpan yang datang bersamaan (klik ganda)
      // dijalankan berurutan, jadi deleteMany+create tidak saling menumpuk
      // dan komponen tidak berakhir dobel.
      await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", String(id));
      if (saveProjectDefinitions) {
        await tx.project.update({
          where: { id: existing.projectId },
          data: { ohDefinitions: definitions },
        });
      }
      if (saveProjectDefinitions && definitionsChanged) {
        const projectItems = await tx.rabItem.findMany({
          where: { projectId: existing.projectId, id: { not: id } },
          select: {
            id: true,
            volume: true,
            rapUnitPrice: true,
            ohComponents: true,
            operationalPercent: true,
            wastePercent: true,
            profitPercent: true,
          },
        });
        const realignRows = projectItems.map((projectItem) => {
          const aligned = alignOhComponents(projectItem.ohComponents, definitions, projectItem);
          const projectOh = resolveOhBreakdown({ ohComponents: aligned }, projectItem);
          const projectPricing = calculateRabOh(Number(projectItem.rapUnitPrice || 0), Number(projectItem.volume || 0), projectOh);
          return {
            id: projectItem.id,
            operationalPercent: projectOh.operationalPercent,
            wastePercent: projectOh.wastePercent,
            profitPercent: projectOh.profitPercent,
            overheadPercent: projectOh.overheadPercent,
            ohComponents: aligned,
            rapTotalPrice: projectPricing.rapTotalPrice,
            rabUnitPrice: projectPricing.rabUnitPrice,
            rabTotalPrice: projectPricing.rabTotalPrice,
          };
        });
        await bulkRealignProjectOh(tx, realignRows);
      }
      if (componentUpdate) {
        await tx.rabItemComponent.deleteMany({ where: { rabItemId: id } });
        const componentRowsToCreate = componentUpdate.create || [];
        for (let rowIndex = 0; rowIndex < componentRowsToCreate.length; rowIndex += 1) {
          const row = componentRowsToCreate[rowIndex];
          await tx.rabItemComponent.create({
            data: {
              rabItemId: id,
              name: row.name,
              unit: row.unit,
              section: row.section,
              coefficient: row.coefficient,
              unitPrice: row.unitPrice,
              lineTotal: row.lineTotal,
              grade: row.grade,
              priceItemId: row.priceItemId || null,
              order: rowIndex,
            },
          });
        }
        componentUpdate = null;
      }

      const saved = await tx.rabItem.update({
        where: { id },
        data: {
          rapUnitPrice: rapSatuan,
          rapTotalPrice: rapTotal,
          overheadPercent: oh.overheadPercent,
          operationalPercent: oh.operationalPercent,
          wastePercent: oh.wastePercent,
          profitPercent: oh.profitPercent,
          ohComponents: oh.ohComponents,
          rabUnitPrice: rabSatuan,
          rabTotalPrice: rabTotal,
          manualPoTarget: nextManualPoTarget,
          sourceJobTypeId: nextSourceJobTypeId,
          ...(grade !== undefined ? { grade: grade || null } : {}),
          ...(nextSpecification !== undefined ? { specification: nextSpecification } : {}),
          ...(componentUpdate ? { components: componentUpdate } : {}),
          ...(groupId !== undefined ? { groupId: groupId || null } : {}),
          ...(isByOwner !== undefined ? { isByOwner } : {}),
          ...(isStip !== undefined ? { isStip } : {}),
        },
        include: { components: true, workCategory: true, workSubCategory: true },
      });
      await recordChange(tx, {
        entityType: "RAB_ITEM",
        entityId: id,
        projectId: existing.projectId,
        itemName: saved.name,
        beforeData: existing,
        afterData: saved,
        req,
      });
      return saved;
    }, { timeout: 120000, maxWait: 15000 });

    // Popup "Simpan ke master?": dorong harga/nama komponen ke PriceItem
    // yang di-link, lalu propagasikan ke RAB aktif lain (tanpa approval baru).
    let masterSynced = 0;
    if (syncToMaster && Array.isArray(components)) {
      for (const c of components) {
        if (!c.priceItemId) continue;
        const target = await prisma.priceItem.findUnique({ where: { id: c.priceItemId } });
        if (!target) continue;
        const nextName = String(c.name || target.name).trim() || target.name;
        const nextPrice = Number(c.unitPrice);
        const nextUnit = String(c.unit || target.unit).trim() || target.unit;
        if (nextName === target.name && nextPrice === Number(target.price) && nextUnit === target.unit) continue;
        await prisma.priceItem.update({
          where: { id: c.priceItemId },
          data: { name: nextName, unit: nextUnit, price: Number.isFinite(nextPrice) ? nextPrice : Number(target.price) },
        });
        await syncMasterToJobComponents(prisma, c.priceItemId);
        masterSynced += 1;
      }
      if (masterSynced > 0) invalidateMasterPriceIndex();
    }

    res.json({ message: "Item RAB berhasil diperbarui", data: updated, masterSynced });
  } catch (error) {
    console.error("Error Update RabItem:", error);
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});
/** DELETE /rab-items/:id */
router.delete("/rab-items/:id", verifyToken, rabWriteLimiter, async (req, res) => {
  try {
    const fullItem = await prisma.rabItem.findUnique({
      where: { id: req.params.id },
      include: { components: true, bvItem: { select: { id: true } } },
    });
    if (!fullItem) return res.status(404).json({ error: "Item RAB tidak ditemukan." });
    await assertProjectRabUnlockedForEdit(prisma, fullItem.projectId);
    await assertProjectEditable(prisma, fullItem.projectId);

    const subtreeIds = await collectRabSubtreeIds(prisma, [req.params.id]);
    const allItems = await prisma.rabItem.findMany({
      where: { id: { in: subtreeIds } },
      include: { components: true, bvItem: { select: { id: true } } },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    });
    await assertRabItemsNotLockedByActivePo(prisma, fullItem.projectId, allItems);
    const itemsWithBv = allItems.map((it) => ({
      ...it,
      linkedBvItemId: it.bvItem?.id || null,
    }));

    if (itemsWithBv.length > 1) {
      await recordBulkDelete(prisma, {
        entityType: "RAB_ITEM",
        projectId: fullItem.projectId,
        itemName: `${fullItem.name || "Item RAB"} (dan ${itemsWithBv.length - 1} sub-item)`,
        items: itemsWithBv,
        req,
      });
    } else {
      await recordDelete(prisma, {
        entityType: "RAB_ITEM",
        entityId: fullItem.id,
        projectId: fullItem.projectId,
        itemName: fullItem.name,
        beforeData: { items: itemsWithBv },
        req,
      });
    }

    await prisma.rabItem.deleteMany({ where: { id: { in: subtreeIds } } });
    res.json({ message: "Item RAB berhasil dihapus." });
  } catch (error) {
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Item RAB tidak ditemukan." });
    }
    console.error("Error Delete RabItem:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

//atas no revisi

/** PUT /rab-items/:id/switch-job — ganti sumber JobType master, tarik rincian AHSP */
router.put("/rab-items/:id/switch-job", verifyToken, requireRabManage, rabHeavyLimiter, async (req, res) => {
  try {
    const { id } = req.params;
    const { newJobTypeId, customOverhead, ahspDiscipline, workCategoryId, workSubCategoryId } = req.body;

    if (!newJobTypeId)
      return res
        .status(400)
        .json({ error: 'Field "newJobTypeId" wajib diisi.' });

    const existing = await prisma.rabItem.findUnique({
      where: { id },
      include: { components: true, bvItem: { select: { id: true } } },
    });
    if (!existing)
      return res.status(404).json({ error: "Item RAB tidak ditemukan." });

    await assertProjectRabUnlockedForEdit(prisma, existing.projectId);
    await assertProjectEditable(prisma, existing.projectId);
    await assertRabItemsNotLockedByActivePo(prisma, existing.projectId, existing);

    const calc = await calculateJobPrice(newJobTypeId);
    if (!calc)
      return res
        .status(404)
        .json({ error: "Jenis pekerjaan (master) tidak ditemukan." });

    const rabItem = await prisma.rabItem.findUnique({
      where: { id },
      include: {
        project: { include: { workCategories: { include: { workCategory: true } } } },
        bvItem: { select: { id: true } },
      },
    });
    if (!rabItem) return res.status(404).json({ error: "Item RAB tidak ditemukan." });

    // Linked rows keep BV classification; unlinked rows may adopt a validated
    // payload category. A category change clears a stale subcategory.
    let classification;
    try {
      classification = await resolveRabSwitchJobClassification(prisma, {
        existing: { ...rabItem, bvItem: existing.bvItem || null },
        project: rabItem.project,
        requestedWorkCategoryId: workCategoryId,
        requestedWorkSubCategoryId: workSubCategoryId,
        jobTypeWorkCategoryId: calc.jobType.workCategoryId || null,
      });
    } catch (error) {
      if (error instanceof TypeError) return res.status(400).json({ error: error.message });
      throw error;
    }

    const scopeError = validateJobTypeForProject(
      calc.jobType,
      rabItem.project,
      rabItem.discipline || "GENERAL",
      ahspDiscipline,
      classification.workCategoryId,
    );
    if (scopeError) return res.status(400).json({ error: scopeError });

    const vol = Number(existing.volume);

    // ==========================================
    // RUMUS BARU SAAT SWITCH JOB DARI MASTER (FIX DOUBLE OVERHEAD)
    // ==========================================

    // 1. Kumpulkan semua rincian komponen (Pekerja, Bahan, Alat) menjadi satu array
    const newComponents = Object.entries(calc.breakdown).flatMap(
      ([section, items]) =>
        items.map((item) => ({
          name: item.name,
          unit: item.unit,
          section,
          coefficient: item.coefficient,
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal,
        })),
    );

    // 2. Hitung Harga Modal (RAP Murni) dari total harga komponen saja (A+B+C)
    const rapSatuan = newComponents.reduce(
      (sum, comp) => sum + Number(comp.lineTotal),
      0,
    );

    // ===== [TAMBAHAN 2]: Logika Prioritas Penentuan Overhead =====
    // Prioritas: 1. Ketikan Pak Jim (customOverhead) -> 2. Bawaan Master AHSP -> 3. Bawaan Existing DB
    // OH tiga komponen: operasional, waste anggaran, laba.
    // Prioritas: ketikan manual -> breakdown existing -> bawaan Master AHSP.
    const existingOh = {
      operationalPercent: Number(
        existing.operationalPercent ?? existing.overheadPercent ?? existing.overhead ?? 0,
      ),
      wastePercent: Number(existing.wastePercent ?? 0),
      profitPercent: Number(existing.profitPercent ?? 0),
      ...(Array.isArray(existing.ohComponents) ? { ohComponents: existing.ohComponents } : {}),
    };
    const hasExistingBreakdown =
      existingOh.operationalPercent > 0 ||
      existingOh.wastePercent > 0 ||
      existingOh.profitPercent > 0;

    let ohInput;
    if (customOverhead !== undefined && customOverhead !== null && customOverhead !== "") {
      ohInput = { overheadPercent: Number(customOverhead) };
    } else if (hasExistingBreakdown) {
      ohInput = existingOh;
    } else if (calc.jobType.overhead != null) {
      ohInput = { overheadPercent: normalizeAhspOverhead(calc.jobType.overhead) };
    } else {
      ohInput = existingOh;
    }

    const oh = resolveOhBreakdown(ohInput, existingOh);
    const pricing = calculateRabOh(rapSatuan, vol, oh);
    const rabSatuan = pricing.rabUnitPrice;

    const rapTotal = pricing.rapTotalPrice;
    const rabTotal = pricing.rabTotalPrice;

    // ==========================================
    // SIMPAN KE DATABASE
    // ==========================================
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", String(id));
      const saved = await tx.rabItem.update({
        where: { id },
        data: {
          category: calc.jobType.category,
          reference: calc.jobType.reference,
          discipline: classification.workCategoryId ? null : calc.jobType.discipline,
          workCategoryId: classification.workCategoryId,
          workSubCategoryId: classification.workSubCategoryId,
          grade: calc.jobType.grade,
          overheadPercent: oh.overheadPercent,
          operationalPercent: oh.operationalPercent,
          wastePercent: oh.wastePercent,
          profitPercent: oh.profitPercent,
          ohComponents: oh.ohComponents,
          rapUnitPrice: rapSatuan,
          rapTotalPrice: rapTotal,
          rabUnitPrice: rabSatuan,
          rabTotalPrice: rabTotal,
          sourceJobTypeId: calc.jobType.id,
          manualPoTarget: null,
          components: { deleteMany: {}, create: newComponents },
        },
        include: { components: true, workCategory: true, workSubCategory: true },
      });
      await recordChange(tx, {
        entityType: "RAB_ITEM",
        entityId: id,
        projectId: existing.projectId,
        itemName: saved.name,
        action: "SWITCH_JOB",
        beforeData: existing,
        afterData: saved,
        req,
      });
      return saved;
    }, { timeout: 120000, maxWait: 15000 });

    res.json({
      message: "Suntik harga AHSP berhasil dan akurat!",
      data: updated,
    });
  } catch (error) {
    console.error("Error Switch Job:", error);
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/** POST /rab-items/bulk-delete — Hapus massal berdasarkan kumpulan ID */
router.post(
  "/rab-items/bulk-delete",
  verifyToken,
  rabHeavyLimiter,
  requireRabManage,
  async (req, res) => {
    try {
      const { ids } = req.body;

      // Cegat kalau datanya kosong
      if (!Array.isArray(ids) || ids.length === 0) {
        return res
          .status(400)
          .json({ error: "Tidak ada ID yang dikirim untuk dihapus." });
      }

      const subtreeIds = await collectRabSubtreeIds(prisma, ids);
      const allItems = await prisma.rabItem.findMany({
        where: { id: { in: subtreeIds } },
        include: { components: true, bvItem: { select: { id: true } } },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      });
      await assertRabItemsEditable(allItems, subtreeIds);
      await assertRabItemsNotLockedByActivePo(prisma, allItems[0]?.projectId, allItems);

      const itemsWithBv = allItems.map((it) => ({
        ...it,
        linkedBvItemId: it.bvItem?.id || null,
      }));

      await recordBulkDelete(prisma, {
        entityType: "RAB_ITEM",
        projectId: itemsWithBv[0]?.projectId,
        items: itemsWithBv,
        req,
      });

      // SAPU JAGAT DELETE: Prisma langsung menghapus semua subtree
      const deleted = await prisma.rabItem.deleteMany({
        where: {
          id: { in: subtreeIds },
        },
      });

      res.json({ message: `Berhasil menghapus ${deleted.count} item RAB.` });
    } catch (error) {
      console.error("Error Bulk Delete RabItems:", error);
      res.status(error.statusCode || 500).json({
        error: error.message || "Terjadi kesalahan pada server saat menghapus massal.",
      });
    }
  },
);

/**
 * PUT /projects/:projectId/rab-items/bulk-price-by-name
 * (Sihir Sapu Jagat: Update harga massal berdasarkan NAMA item)
 */

// Simpan ringkasan spesifikasi banyak item sekaligus (satu request, satu UPDATE).
router.put("/rab-items/bulk-specification", async (req, res, next) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0)
      return res.status(400).json({ error: 'Field "items" wajib diisi (array).' });
    if (items.length > 1000)
      return res.status(400).json({ error: "Maksimal 1000 item per permintaan." });

    const normalized = [];
    const seen = new Set();
    for (const row of items) {
      const id = row && typeof row.id === "string" ? row.id : "";
      if (!id) return res.status(400).json({ error: "Setiap item wajib punya id." });
      if (seen.has(id)) continue;
      seen.add(id);
      const specText = String(row.specification ?? "").trim();
      if (specText.length > 500)
        return res.status(400).json({ error: "Spesifikasi maksimal 500 karakter." });
      normalized.push({ id, specification: specText || null });
    }

    const ids = normalized.map((row) => row.id);
    const existingItems = await prisma.rabItem.findMany({
      where: { id: { in: ids } },
      select: { id: true, projectId: true },
    });
    await assertRabItemsEditable(existingItems, ids);

    // Item induk (punya anak) dilewati: spesifikasi hanya untuk sub baris.
    const parentRows = await prisma.rabItem.findMany({
      where: { parentId: { in: ids } },
      select: { parentId: true },
      distinct: ["parentId"],
    });
    const parentIds = new Set(parentRows.map((row) => row.parentId));
    const rows = normalized.filter((row) => !parentIds.has(row.id));
    if (rows.length === 0) return res.json({ updated: 0, skipped: normalized.length });

    const valuesSql = rows.map((_, index) => `($${index * 2 + 1}::text, $${index * 2 + 2}::text)`).join(", ");
    const params = rows.flatMap((row) => [row.id, row.specification]);
    await prisma.$executeRawUnsafe(
      `UPDATE "RabItem" AS r SET "specification" = v.spec FROM (VALUES ${valuesSql}) AS v(id, spec) WHERE r.id = v.id`,
      ...params,
    );

    return res.json({ updated: rows.length, skipped: normalized.length - rows.length });
  } catch (error) {
    if (error && error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

router.put("/rab-items/bulk-price", async (req, res) => {
  try {
    const { ids, rapUnitPrice, overheadPercent, manualPoTarget } = req.body;

    if (!Array.isArray(ids) || ids.length === 0)
      return res
        .status(400)
        .json({ error: 'Field "ids" wajib diisi (array).' });

    const parsedManualPoTarget =
      manualPoTarget !== undefined ? normalizeManualPoTarget(manualPoTarget) : undefined;

    if (
      rapUnitPrice === undefined &&
      overheadPercent === undefined &&
      parsedManualPoTarget === undefined
    ) {
      return res.status(400).json({
        error: "Isi minimal salah satu: rapUnitPrice, overheadPercent, atau manualPoTarget.",
      });
    }

    if (rapUnitPrice !== undefined && rapUnitPrice !== null && !parsedManualPoTarget) {
      return res.status(400).json({
        error: "Pilih target PO (PO Material atau PO Jasa) saat mengubah harga manual massal.",
      });
    }

    const items = await prisma.rabItem.findMany({
      where: { id: { in: ids } },
      include: { components: true, workCategory: true, workSubCategory: true },
    });
    const bulkProjectId = await assertRabItemsEditable(items, ids);
    if (rapUnitPrice !== undefined || parsedManualPoTarget !== undefined) {
      await assertRabItemsNotLockedByActivePo(prisma, bulkProjectId, items);
    }

    const results = [];
    const skipped = [];
    const clearedComponents = [];

    for (const existing of items) {
      const childCount = await prisma.rabItem.count({
        where: { parentId: existing.id },
      });
      if (childCount > 0) {
        skipped.push({ id: existing.id, reason: "Item Induk, dilewati." });
        continue;
      }

      const vol = Number(existing.volume);
      const hadComponents = existing.components.length > 0;

      const rapSatuan =
        rapUnitPrice !== undefined && rapUnitPrice !== null
          ? Number(rapUnitPrice)
          : Number(existing.rapUnitPrice);

      const oh = resolveOhBreakdown(
        overheadPercent !== undefined && overheadPercent !== null
          ? { overheadPercent: Number(overheadPercent) }
          : {
              operationalPercent: Number(
                existing.operationalPercent ?? existing.overheadPercent ?? existing.overhead ?? 0,
              ),
              wastePercent: Number(existing.wastePercent ?? 0),
              profitPercent: Number(existing.profitPercent ?? 0),
              ...(Array.isArray(existing.ohComponents) ? { ohComponents: existing.ohComponents } : {}),
            },
      );

      const pricing = calculateRabOh(rapSatuan, vol, oh);
      const rabSatuan = pricing.rabUnitPrice;

      const rapTotal = pricing.rapTotalPrice;
      const rabTotal = pricing.rabTotalPrice;

      // Kalau harga di-override manual & item sebelumnya punya rincian AHSP,
      // hapus rincian biar gak nyangkut/gak sinkron
      const shouldClearComponents = hadComponents && rapUnitPrice !== undefined;
      const isSpecialItem = Boolean(existing.isByOwner || existing.isStip);
      let nextManualPoTarget = existing.manualPoTarget ?? null;
      let nextSourceJobTypeId = existing.sourceJobTypeId;
      if (isSpecialItem) {
        nextManualPoTarget = null;
      } else if (rapUnitPrice !== undefined && rapUnitPrice !== null) {
        nextManualPoTarget = parsedManualPoTarget;
        nextSourceJobTypeId = null;
      } else if (parsedManualPoTarget !== undefined && !hadComponents) {
        nextManualPoTarget = parsedManualPoTarget;
      }

      const updated = await prisma.$transaction(async (tx) => {
        const saved = await tx.rabItem.update({
          where: { id: existing.id },
          data: {
            rapUnitPrice: rapSatuan,
            rapTotalPrice: rapTotal,
            overheadPercent: oh.overheadPercent,
            operationalPercent: oh.operationalPercent,
            wastePercent: oh.wastePercent,
            profitPercent: oh.profitPercent,
            ohComponents: oh.ohComponents,
            rabUnitPrice: rabSatuan,
            rabTotalPrice: rabTotal,
            manualPoTarget: nextManualPoTarget,
            sourceJobTypeId: nextSourceJobTypeId,
            ...(shouldClearComponents ? { components: { deleteMany: {} } } : {}),
          },
          include: { components: true },
        });
        await recordChange(tx, {
          entityType: "RAB_ITEM",
          entityId: existing.id,
          projectId: existing.projectId,
          itemName: saved.name,
          action: "BULK_UPDATE",
          beforeData: existing,
          afterData: saved,
          req,
        });
        return saved;
      }, { timeout: 120000, maxWait: 15000 });

      if (shouldClearComponents) clearedComponents.push(existing.id);
      results.push(updated);
    }

    res.json({
      message: `Berhasil update ${results.length} item. Dilewati ${skipped.length} item Induk.`,
      data: results,
      skipped,
      warning:
        clearedComponents.length > 0
          ? `${clearedComponents.length} item sebelumnya punya rincian AHSP, rincian dihapus karena harga di-override manual: ${clearedComponents.join(", ")}`
          : undefined,
    });
  } catch (error) {
    console.error("Error Bulk Update RabItem:", error);
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

router.put("/rab-items/bulk-switch-job", verifyToken, requireRabManage, rabHeavyLimiter, async (req, res) => {
  try {
    const { ids, newJobTypeId, customOverhead, ahspDiscipline, workCategoryId, workSubCategoryId } = req.body;

    if (!Array.isArray(ids) || ids.length === 0)
      return res
        .status(400)
        .json({ error: 'Field "ids" wajib diisi (array).' });

    if (!newJobTypeId)
      return res
        .status(400)
        .json({ error: 'Field "newJobTypeId" wajib diisi.' });

    const calc = await calculateJobPrice(newJobTypeId);
    if (!calc)
      return res
        .status(404)
        .json({ error: "Jenis pekerjaan (master) tidak ditemukan." });

    const items = await prisma.rabItem.findMany({
      where: { id: { in: ids } },
      include: {
        project: { include: { workCategories: { include: { workCategory: true } } } },
        components: true,
        bvItem: { select: { id: true } },
      },
    });
    const bulkSwitchProjectId = await assertRabItemsEditable(items, ids);
    await assertRabItemsNotLockedByActivePo(prisma, bulkSwitchProjectId, items);

    const results = [];
    const skipped = [];

    for (const existing of items) {
      const childCount = await prisma.rabItem.count({
        where: { parentId: existing.id },
      });
      if (childCount > 0) {
        skipped.push({ id: existing.id, reason: "Item Induk, dilewati." });
        continue;
      }

      let classification;
      try {
        classification = await resolveRabSwitchJobClassification(prisma, {
          existing,
          project: existing.project,
          requestedWorkCategoryId: workCategoryId,
          requestedWorkSubCategoryId: workSubCategoryId,
          jobTypeWorkCategoryId: calc.jobType.workCategoryId || null,
        });
      } catch (error) {
        if (error instanceof TypeError) {
          skipped.push({ id: existing.id, reason: error.message });
          continue;
        }
        throw error;
      }

      const scopeError = validateJobTypeForProject(
        calc.jobType,
        existing.project,
        existing.discipline || "GENERAL",
        ahspDiscipline,
        classification.workCategoryId,
      );
      if (scopeError) {
        skipped.push({ id: existing.id, reason: scopeError });
        continue;
      }

      const vol = Number(existing.volume);

      const newComponents = Object.entries(calc.breakdown).flatMap(
        ([section, componentItems]) =>
          componentItems.map((item) => ({
            name: item.name,
            unit: item.unit,
            section,
            coefficient: item.coefficient,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
          })),
      );

      const rapSatuan = newComponents.reduce(
        (sum, comp) => sum + Number(comp.lineTotal),
        0,
      );

      const existingOhBulk = {
        operationalPercent: Number(
          existing.operationalPercent ?? existing.overheadPercent ?? existing.overhead ?? 0,
        ),
        wastePercent: Number(existing.wastePercent ?? 0),
        profitPercent: Number(existing.profitPercent ?? 0),
        ...(Array.isArray(existing.ohComponents) ? { ohComponents: existing.ohComponents } : {}),
      };
      const hasExistingBreakdownBulk =
        existingOhBulk.operationalPercent > 0 ||
        existingOhBulk.wastePercent > 0 ||
        existingOhBulk.profitPercent > 0;

      let ohInputBulk;
      if (
        customOverhead !== undefined &&
        customOverhead !== null &&
        customOverhead !== ""
      ) {
        ohInputBulk = { overheadPercent: Number(customOverhead) };
      } else if (hasExistingBreakdownBulk) {
        ohInputBulk = existingOhBulk;
      } else if (calc.jobType.overhead != null) {
        ohInputBulk = { overheadPercent: normalizeAhspOverhead(calc.jobType.overhead) };
      } else {
        ohInputBulk = existingOhBulk;
      }

      const ohBulk = resolveOhBreakdown(ohInputBulk, existingOhBulk);
      const pricingBulk = calculateRabOh(rapSatuan, vol, ohBulk);
      const rabSatuan = pricingBulk.rabUnitPrice;
      const rapTotal = pricingBulk.rapTotalPrice;
      const rabTotal = pricingBulk.rabTotalPrice;

      const updated = await prisma.$transaction(async (tx) => {
        const saved = await tx.rabItem.update({
          where: { id: existing.id },
          data: {
            category: calc.jobType.category,
            reference: calc.jobType.reference,
            discipline: classification.workCategoryId ? null : calc.jobType.discipline,
            workCategoryId: classification.workCategoryId,
            workSubCategoryId: classification.workSubCategoryId,
            grade: calc.jobType.grade,
            overheadPercent: ohBulk.overheadPercent,
            operationalPercent: ohBulk.operationalPercent,
            wastePercent: ohBulk.wastePercent,
            profitPercent: ohBulk.profitPercent,
            ohComponents: ohBulk.ohComponents,
            rapUnitPrice: rapSatuan,
            rapTotalPrice: rapTotal,
            rabUnitPrice: rabSatuan,
            rabTotalPrice: rabTotal,
            sourceJobTypeId: calc.jobType.id,
            manualPoTarget: null,
            components: {
              deleteMany: {},
              create: newComponents,
            },
          },
          include: { components: true },
        });
        await recordChange(tx, {
          entityType: "RAB_ITEM",
          entityId: existing.id,
          projectId: existing.projectId,
          itemName: saved.name,
          action: "SWITCH_JOB",
          beforeData: existing,
          afterData: saved,
          req,
        });
        return saved;
      }, { timeout: 120000, maxWait: 15000 });

      results.push(updated);
    }

    res.json({
      message: `Berhasil suntik AHSP ke ${results.length} item. Dilewati ${skipped.length} item Induk.`,
      data: results,
      skipped,
    });
  } catch (error) {
    console.error("Error Bulk Switch Job:", error);
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

router.put(
  "/projects/:projectId/rab-items/bulk-price-by-name",
  verifyToken,
  rabHeavyLimiter,
  requireRabManage,
  async (req, res) => {
    try {
      const { projectId } = req.params;
      const { name, newUnitPrice } = req.body;

      await assertProjectRabUnlockedForEdit(prisma, projectId);
      await assertProjectEditable(prisma, projectId);

      if (!name || newUnitPrice === undefined) {
        return res
          .status(400)
          .json({ error: "Nama item dan harga baru wajib dikirim." });
      }

      // 1. Cari semua item di proyek ini yang namanya SAMA PERSIS
      const items = await prisma.rabItem.findMany({
        where: {
          projectId,
          name,
        },
        include: { components: true },
      });
      await assertRabItemsNotLockedByActivePo(prisma, projectId, items);

      const updatedItems = await prisma.$transaction(async (tx) => {
        const savedItems = [];
        for (const item of items) {
          const rapSatuan = Number(newUnitPrice);
          const existingOh = {
            operationalPercent: Number(
              item.operationalPercent ?? item.overheadPercent ?? item.overhead ?? 0,
            ),
            wastePercent: Number(item.wastePercent ?? 0),
            profitPercent: Number(item.profitPercent ?? 0),
          };
          const pricing = calculateRabOh(rapSatuan, Number(item.volume || 0), existingOh);
          const rabSatuan = pricing.rabUnitPrice;
          const vol = Number(item.volume || 0);
          const saved = await tx.rabItem.update({
            where: { id: item.id },
            data: {
              rapUnitPrice: rapSatuan,
              rapTotalPrice: rapSatuan * vol,
              rabUnitPrice: rabSatuan,
              rabTotalPrice: rabSatuan * vol,
            },
            include: { components: true },
          });
          await recordChange(tx, {
            entityType: "RAB_ITEM",
            entityId: item.id,
            projectId,
            itemName: saved.name,
            action: "BULK_UPDATE",
            beforeData: item,
            afterData: saved,
            req,
          });
          savedItems.push(saved);
        }
        return savedItems;
      }, { timeout: 120000, maxWait: 15000 });

      res.json({
        message: `Berhasil update harga untuk ${updatedItems.length} item "${name}"`,
      });
    } catch (error) {
      console.error("Error Bulk Update by Name:", error);
      res
        .status(error.statusCode || 500)
        .json({ error: error.message || "Terjadi kesalahan pada server." });
    }
  },
);

/**
 * POST /projects/:projectId/sync-finance
 * Fitur Snapshot: Mengunci RAB dan Merekap BOM (Bahan & Alat) ke Finance
 */
/**
 * POST /projects/:projectId/sync-finance
 * Merekap RAB menjadi Purchase Requisition (Daftar Permintaan Barang)
 */
/**
 * POST /projects/:projectId/sync-finance
 * Merekap RAB menjadi PR (Sesuai Urutan Hierarki Pekerjaan, Tanpa Digabung)
 */
function buildPath(node, nameKey = "name") {
  // Jalan ke atas rantai parent, kumpulin nama dari akar sampai node ini sendiri
  const names = [];
  let cur = node;
  while (cur) {
    names.unshift(cur[nameKey]);
    cur = cur.parent || null;
  }
  return names.join(" ▸ ");
}

// Tambahkan helper function ini di atas (sebelum router.post) atau di tempat utilities
const addDays = (date, days) => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

// 2. Fungsi formatDate yang baru (DD/MM/YY)
const formatDate = (date) => {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear()).slice(-2);

  return `${day}/${month}/${year}`;
};

router.post(
  "/projects/:projectId/sync-finance",
  verifyToken,
  rabHeavyLimiter,
  requireRabManage,
  async (req, res) => {
  try {
    const { projectId } = req.params;

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        rabItems: {
          orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          include: {
            timeSchedule: true,
            components: true,
            group: { include: { parent: true } },
            parent: { include: { parent: true } },
            children: { select: { id: true } },
          },
        },
      },
    });

    if (!project)
      return res.status(404).json({ error: "Proyek tidak ditemukan" });

    const requestItemsData = buildFinanceSyncItems(project, {
      catatan: req.body?.catatan || null,
    });

    const normalizeSyncKey = (value) =>
      String(value || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();

    const makeRabSyncBaseKey = (item) => [
      item.rabItemId || "",
      normalizeSyncKey(item.itemName),
      normalizeSyncKey(item.unit),
      normalizeSyncKey(item.groupName),
      normalizeSyncKey(item.jobName),
    ].join("||");

    const makeLegacySyncBaseKey = (item) => [
      normalizeSyncKey(item.itemName),
      normalizeSyncKey(item.unit),
      normalizeSyncKey(item.discipline),
      normalizeSyncKey(item.groupName),
      normalizeSyncKey(item.jobName),
    ].join("||");

    await prisma.$transaction(async (tx) => {
      const headers = await tx.materialRequest.findMany({
        where: { projectId },
        include: {
          items: {
            orderBy: { id: "asc" },
            include: {
              _count: {
                select: {
                  poItems: true,
                  permintaanHabisPakai: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      });

      let activeHeader = headers[0] || null;
      if (!activeHeader) {
        activeHeader = await tx.materialRequest.create({
          data: { projectId },
          include: { items: true },
        });
      }

      const existingItems = Array.isArray(activeHeader.items)
        ? activeHeader.items
        : [];

      const rabExistingCounts = new Map();
      const existingByRabKey = new Map();
      const legacyExistingCounts = new Map();
      const existingByLegacyKey = new Map();

      for (const row of existingItems) {
        if (row.rabItemId) {
          const rabBase = makeRabSyncBaseKey(row);
          const rabSeq = (rabExistingCounts.get(rabBase) || 0) + 1;
          rabExistingCounts.set(rabBase, rabSeq);
          const rabKey = `${rabBase}__${rabSeq}`;
          if (!existingByRabKey.has(rabKey)) {
            existingByRabKey.set(rabKey, row);
          }
        } else {
          const legacyBase = makeLegacySyncBaseKey(row);
          const legacySeq = (legacyExistingCounts.get(legacyBase) || 0) + 1;
          legacyExistingCounts.set(legacyBase, legacySeq);
          const legacyKey = `${legacyBase}__${legacySeq}`;
          if (!existingByLegacyKey.has(legacyKey)) {
            existingByLegacyKey.set(legacyKey, row);
          }
        }
      }

      const consumedIds = new Set();
      const generatedRabCounts = new Map();
      const generatedLegacyCounts = new Map();

      for (const row of requestItemsData) {
        const rabBase = makeRabSyncBaseKey(row);
        const rabSeq = (generatedRabCounts.get(rabBase) || 0) + 1;
        generatedRabCounts.set(rabBase, rabSeq);
        const rabKey = `${rabBase}__${rabSeq}`;

        const legacyBase = makeLegacySyncBaseKey(row);
        const legacySeq = (generatedLegacyCounts.get(legacyBase) || 0) + 1;
        generatedLegacyCounts.set(legacyBase, legacySeq);
        const legacyKey = `${legacyBase}__${legacySeq}`;

        const payload = {
          rabItemId: row.rabItemId || null,
          itemName: row.itemName,
          unit: row.unit,
          discipline: row.discipline,
          category: row.category || "MATERIAL",
          groupName: row.groupName,
          jobName: row.jobName,
          volumePekerjaan: row.volumePekerjaan,
          estimatedVolume: row.estimatedVolume,
          pricePerUnit: row.pricePerUnit,
          totalPrice: row.totalPrice,
          scheduleRange: row.scheduleRange,
          catatanPerencana: row.catatanPerencana,
        };

        let existing = existingByRabKey.get(rabKey);
        if (existing && consumedIds.has(existing.id)) existing = null;
        if (!existing) {
          const legacyMatch = existingByLegacyKey.get(legacyKey);
          if (legacyMatch && !consumedIds.has(legacyMatch.id)) {
            existing = legacyMatch;
          }
        }

        if (existing) {
          consumedIds.add(existing.id);
          await tx.materialRequestItem.update({
            where: { id: existing.id },
            data: payload,
          });
        } else {
          await tx.materialRequestItem.create({
            data: {
              ...payload,
              headerId: activeHeader.id,
            },
          });
        }
      }

      // Hapus item lama yang sudah tidak ada di RAB terbaru (mis. pindah ke PO Jasa,
      // By Owner/Stip, atau dihapus), HANYA jika belum memiliki histori PO /
      // permintaan habis pakai / volume terpesan agar histori procurement aman.
      const staleIdsToDelete = [];
      for (const staleItem of existingItems) {
        if (consumedIds.has(staleItem.id)) continue;
        const poCount = staleItem._count?.poItems || 0;
        const habisPakaiCount = staleItem._count?.permintaanHabisPakai || 0;
        const orderedVol = Number(staleItem.orderedVolume || 0);
        if (poCount === 0 && habisPakaiCount === 0 && orderedVol <= 0) {
          staleIdsToDelete.push(staleItem.id);
        }
      }
      if (staleIdsToDelete.length > 0) {
        await tx.materialRequestItem.deleteMany({
          where: { id: { in: staleIdsToDelete } },
        });
      }

      await tx.project.update({
        where: { id: projectId },
        data: { rabStatus: "LOCKED" },
      });
    }, { timeout: 120000, maxWait: 15000 });

    res.json({ message: "Berhasil! Data dikirim dengan judul bersih." });
  } catch (error) {
    console.error("Sync Finance Error:", error);
    res.status(500).json({ error: "Gagal mengirim data ke Finance." });
  }
  },
);

/** PUT /material-request-items/finance-update-bulk
 * Finance update banyak item sekaligus (orderedVolume, catatanFinance)
 * Status auto-derive dari orderedVolume vs estimatedVolume
 */
router.put(
  "/material-request-items/finance-update-bulk",
  verifyToken,
  rabHeavyLimiter,
  authorizeRoles("OWNER", "FINANCE"),
  async (req, res) => {
    try {
      const { items } = req.body; // [{ id, orderedVolume, catatanFinance }, ...]

      if (!Array.isArray(items) || items.length === 0)
        return res
          .status(400)
          .json({ error: 'Field "items" wajib diisi (array).' });

      const ids = items.map((i) => i.id);
      const existingItems = await prisma.materialRequestItem.findMany({
        where: { id: { in: ids } },
      });
      const existingMap = new Map(existingItems.map((e) => [e.id, e]));

      const results = [];
      const skipped = [];

      for (const item of items) {
        const existing = existingMap.get(item.id);
        if (!existing) {
          skipped.push({ id: item.id, reason: "Item tidak ditemukan." });
          continue;
        }

        const newOrderedVolume =
          item.orderedVolume !== undefined
            ? Number(item.orderedVolume)
            : Number(existing.orderedVolume);

        // status DIHAPUS dari sini — sekarang ditentukan dari receivedVolume
        // lewat endpoint /material-requests/items/:id/receive (input lapangan)

        const updated = await prisma.materialRequestItem.update({
          where: { id: item.id },
          data: {
            orderedVolume: newOrderedVolume,
            ...(item.catatanFinance !== undefined
              ? { catatanFinance: item.catatanFinance }
              : {}),
          },
        });

        results.push(updated);
      }

      res.json({
        message: `Berhasil update procurement ${results.length} item. Dilewati ${skipped.length} item.`,
        data: results,
        skipped,
      });
    } catch (error) {
      console.error("Error Finance Update Bulk:", error);
      res
        .status(500)
        .json({ error: error.message || "Terjadi kesalahan pada server." });
    }
  },
);

/**
 * 2. POST /projects/:projectId/cancel-finance
 * Menarik kembali data dari Finance dan membuka kunci RAB (kembali ke DRAFT)
 */
router.post(
  "/projects/:projectId/cancel-finance",
  verifyToken,
  rabHeavyLimiter,
  requireRabManage,
  async (req, res) => {
    try {
      const { projectId } = req.params;

      const project = await prisma.project.findUnique({
        where: { id: projectId },
      });

      if (!project)
        return res.status(404).json({ error: "Proyek tidak ditemukan" });

      if (project.rabStatus !== "LOCKED") {
        return res.status(400).json({
          error: "RAB belum dikirim ke Finance, tidak ada yang perlu ditarik.",
        });
      }

      await prisma.$transaction(async (tx) => {
        // Jangan hapus Material Request agar histori PO/procurement tidak reset.
        // Cukup buka lock supaya RAB bisa direvisi lalu sinkron ulang parsial.
        await tx.project.update({
          where: { id: projectId },
          data: { rabStatus: "DRAFT" },
        });
      }, { timeout: 120000, maxWait: 15000 });

      res.json({
        message: "Batal Kirim Berhasil! RAB kembali terbuka (DRAFT) tanpa mereset data procurement.",
      });
    } catch (error) {
      console.error("Cancel Finance Error:", error);
      res
        .status(500)
        .json({ error: "Gagal membatalkan pengiriman ke Finance." });
    }
  },
);

/**
 * POST /projects/:projectId/rab/sync-master-prices?dryRun=true
 *
 * Sinkronkan harga komponen RAB dengan harga master PriceItem (bahan/alat/jasa)
 * yang ter-link. Jaring pengaman untuk kasus di mana propagasi otomatis tidak
 * sempat jalan (import HSPK massal, batal kirim ke Finance, data lama).
 *
 * - dryRun=true (default): hanya menghitung, tidak menulis apa pun.
 * - dryRun=false: menerapkan hasil perhitungan.
 * - Project LOCKED (sudah dikirim Finance) ditolak.
 * - Hanya komponen dengan priceItemId terisi; komponen manual tidak disentuh.
 * - OH tiap item tetap memakai setelan yang tersimpan di item.
 */
router.post(
  "/projects/:projectId/rab/sync-master-prices",
  verifyToken,
  rabHeavyLimiter,
  requireRabManage,
  async (req, res) => {
    try {
      const { projectId } = req.params;
      const dryRun = String(req.query.dryRun ?? "true").toLowerCase() !== "false";

      // Pilihan komponen dari UI (opsional). Kosong = semua yang bisa disinkron.
      const rawIds = req.body?.componentIds ?? req.query.componentIds;
      let selectedIds = null;
      if (Array.isArray(rawIds)) {
        selectedIds = new Set(rawIds.map((value) => String(value)));
      } else if (typeof rawIds === "string" && rawIds.trim()) {
        selectedIds = new Set(rawIds.split(",").map((value) => value.trim()).filter(Boolean));
      }

      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, name: true, rabStatus: true },
      });
      if (!project) return res.status(404).json({ error: "Proyek tidak ditemukan." });
      if (project.rabStatus === "LOCKED") {
        return res.status(409).json({
          error: "RAB sudah dikirim ke Finance. Batalkan pengiriman dulu sebelum menyinkronkan harga.",
        });
      }
      await assertProjectEditable(prisma, projectId);

      const items = await prisma.rabItem.findMany({
        where: { projectId },
        select: {
          id: true,
          name: true,
          workCategoryId: true,
          order: true,
          paymentUnit: true,
          volume: true,
          group: { select: { name: true } },
          workCategory: { select: { name: true } },
          rapUnitPrice: true,
          rapTotalPrice: true,
          rabUnitPrice: true,
          rabTotalPrice: true,
          operationalPercent: true,
          wastePercent: true,
          profitPercent: true,
          overheadPercent: true,
          ohComponents: true,
          components: {
            select: {
              id: true,
              name: true,
              unit: true,
              section: true,
              priceItemId: true,
              coefficient: true,
              unitPrice: true,
              lineTotal: true,
              priceItem: { select: { price: true } },
            },
          },
        },
        orderBy: { order: "asc" },
      });

      // ===== Auto-link komponen lama ke master =====
      // Komponen hasil impor HSPK/data lama tidak punya priceItemId, sehingga
      // tidak pernah ikut sinkron. Di sini dicocokkan lewat type (section) +
      // satuan + nama, setelah spasi & huruf besar/kecil dinormalkan.
      const normText = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();

      const masterRows = await loadMasterPriceIndexRows();
      const masterIndex = new Map();
      for (const row of masterRows) {
        const key = `${String(row.type || "").toUpperCase()}|${normText(row.unit)}|${normText(row.name)}`;
        if (!masterIndex.has(key)) masterIndex.set(key, []);
        masterIndex.get(key).push(row);
      }

      // Aturan pemilihan master (tidak menebak harga):
      // - kandidat harga identik → pilih work category item, lalu periode terbaru,
      //   lalu yang terakhir diubah
      // - kandidat harga berbeda → "ambiguous", dilaporkan, tidak diterapkan
      // - master harga 0 → "zeroMaster", dilaporkan, tidak diterapkan
      const resolveMaster = (component, itemWorkCategoryId) => {
        const key = `${String(component.section || "").toUpperCase()}|${normText(component.unit)}|${normText(component.name)}`;
        const candidates = masterIndex.get(key) || [];
        if (candidates.length === 0) return { status: "unmatched" };

        const sorted = [...candidates].sort((a, b) => {
          const wcA = itemWorkCategoryId && a.workCategoryId === itemWorkCategoryId ? 1 : 0;
          const wcB = itemWorkCategoryId && b.workCategoryId === itemWorkCategoryId ? 1 : 0;
          if (wcA !== wcB) return wcB - wcA;
          if (Number(a.period || 0) !== Number(b.period || 0)) {
            return Number(b.period || 0) - Number(a.period || 0);
          }
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        });

        const prices = new Set(candidates.map((row) => Number(row.price)));
        if (prices.size > 1) {
          // Kandidat harganya beda. Urutan penyelesaian (semua aman, tanpa menebak):
          // 1. work category item harus pas → kalau menyisakan satu harga, pakai itu
          // 2. harga komponen persis sama dengan satu kandidat → pakai itu
          // 3. selain itu "ambiguous" → dilaporkan, tidak diterapkan
          const wcMatched = itemWorkCategoryId
            ? candidates.filter((row) => row.workCategoryId === itemWorkCategoryId)
            : [];
          if (wcMatched.length > 0) {
            const wcPrices = new Set(wcMatched.map((row) => Number(row.price)));
            if (wcPrices.size === 1) {
              const pick = wcMatched.sort((a, b) => Number(b.period || 0) - Number(a.period || 0))[0];
              if (Number(pick.price) > 0) return { status: "matched", master: pick };
            }
          }
          const currentPrice = Number(component.unitPrice);
          const sameAsCurrent = currentPrice > 0
            ? sorted.filter((row) => Number(row.price) === currentPrice)
            : [];
          if (sameAsCurrent.length === 1) return { status: "matched", master: sameAsCurrent[0] };
          return {
            status: "ambiguous",
            candidates: sorted.slice(0, 5).map((row) => ({
              id: row.id,
              price: Number(row.price),
              period: row.period,
              grade: row.grade,
              workCategoryId: row.workCategoryId,
            })),
          };
        }
        const chosen = sorted[0];
        if (!(Number(chosen.price) > 0)) return { status: "zeroMaster", master: chosen };
        return { status: "matched", master: chosen };
      };

      const before = {
        rapTotal: 0,
        rabTotal: 0,
      };
      const changes = [];
      const rows = [];
      const autoLinked = [];
      const unmatchedComponents = [];
      const ambiguousComponents = [];
      const zeroMasterComponents = [];
      let manualItems = 0;

      const isSelected = (componentId) => !selectedIds || selectedIds.has(String(componentId));

      for (const item of items) {
        before.rapTotal += Number(item.rapTotalPrice || 0);
        before.rabTotal += Number(item.rabTotalPrice || 0);

        const itemBefore = {
          rapUnitPrice: Number(item.rapUnitPrice || 0),
          rapTotalPrice: Number(item.rapTotalPrice || 0),
          rabUnitPrice: Number(item.rabUnitPrice || 0),
          rabTotalPrice: Number(item.rabTotalPrice || 0),
        };
        const rowBase = {
          rabItemId: item.id,
          name: item.name,
          groupName: item.group?.name || null,
          category: item.workCategory?.name || null,
          order: item.order,
          volume: Number(item.volume || 0),
          unit: item.paymentUnit || "",
          before: itemBefore,
        };

        // Item tanpa komponen = harga diketik manual, bukan turunan master.
        if (item.components.length === 0) {
          manualItems += 1;
          rows.push({
            ...rowBase,
            status: "manual",
            actionable: 0,
            selected: 0,
            after: itemBefore,
            deltaRabTotal: 0,
            components: [],
          });
          continue;
        }

        let rapUnitPrice = 0;
        let priceChanged = 0;
        let newlyLinked = 0;
        let selectedCount = 0;
        let actionableCount = 0;

        const componentRows = item.components.map((component) => {
          const alreadyLinked = Boolean(component.priceItemId && component.priceItem);
          const currentPrice = Number(component.unitPrice);
          let masterPrice = alreadyLinked ? Number(component.priceItem.price) : null;
          let masterId = alreadyLinked ? component.priceItemId : null;
          let status = alreadyLinked
            ? (currentPrice === masterPrice ? "same" : "change")
            : "unmatched";
          let candidates = null;

          if (!alreadyLinked) {
            const resolved = resolveMaster(component, item.workCategoryId);
            if (resolved.status === "matched") {
              masterPrice = Number(resolved.master.price);
              masterId = resolved.master.id;
              status = currentPrice === masterPrice ? "link" : "linkChange";
              autoLinked.push({
                rabItemId: item.id,
                itemName: item.name,
                componentId: component.id,
                componentName: component.name,
                unit: component.unit,
                section: component.section,
                beforePrice: currentPrice,
                masterPrice,
                period: resolved.master.period,
              });
            } else if (resolved.status === "ambiguous") {
              status = "ambiguous";
              candidates = resolved.candidates;
              ambiguousComponents.push({
                rabItemId: item.id,
                itemName: item.name,
                componentId: component.id,
                componentName: component.name,
                unit: component.unit,
                section: component.section,
                candidates: resolved.candidates,
              });
            } else if (resolved.status === "zeroMaster") {
              status = "zeroMaster";
              zeroMasterComponents.push({
                rabItemId: item.id,
                itemName: item.name,
                componentId: component.id,
                componentName: component.name,
                unit: component.unit,
                section: component.section,
              });
            } else {
              unmatchedComponents.push({
                rabItemId: item.id,
                itemName: item.name,
                componentId: component.id,
                componentName: component.name,
                unit: component.unit,
                section: component.section,
              });
            }
          }

          const actionable = status === "change" || status === "link" || status === "linkChange";
          if (actionable) actionableCount += 1;
          const picked = actionable && isSelected(component.id);
          if (picked) {
            selectedCount += 1;
            if (status === "change" || status === "linkChange") priceChanged += 1;
            if (status === "link" || status === "linkChange") newlyLinked += 1;
          }

          // Hanya komponen yang dicentang yang memakai harga master.
          const effectivePrice = picked ? masterPrice : currentPrice;
          const lineTotal = Number(component.coefficient) * effectivePrice;
          rapUnitPrice += lineTotal;

          return {
            id: component.id,
            name: component.name,
            unit: component.unit,
            section: component.section,
            coefficient: Number(component.coefficient),
            beforePrice: currentPrice,
            beforePriceItemId: component.priceItemId || null,
            afterPrice: masterPrice,
            masterId,
            status,
            candidates,
            actionable,
            selected: picked,
            lineTotal,
          };
        });

        const oh = resolveOhBreakdown({
          operationalPercent: Number(item.operationalPercent ?? item.overheadPercent ?? 0),
          wastePercent: Number(item.wastePercent ?? 0),
          profitPercent: Number(item.profitPercent ?? 0),
          ...(Array.isArray(item.ohComponents) ? { ohComponents: item.ohComponents } : {}),
        });
        const pricing = calculateRabOh(rapUnitPrice, Number(item.volume || 0), oh);

        const itemAfter = {
          rapUnitPrice,
          rapTotalPrice: pricing.rapTotalPrice,
          rabUnitPrice: pricing.rabUnitPrice,
          rabTotalPrice: pricing.rabTotalPrice,
        };

        rows.push({
          ...rowBase,
          status: selectedCount > 0 ? "change" : (actionableCount > 0 ? "available" : "same"),
          actionable: actionableCount,
          selected: selectedCount,
          after: itemAfter,
          deltaRabTotal: itemAfter.rabTotalPrice - itemBefore.rabTotalPrice,
          components: componentRows,
        });

        if (selectedCount === 0) continue;

        changes.push({
          rabItemId: item.id,
          name: item.name,
          components: componentRows.map((component) => ({
            id: component.id,
            priceItemId: component.selected ? component.masterId : component.beforePriceItemId,
            unitPrice: component.selected ? component.afterPrice : component.beforePrice,
            lineTotal: component.lineTotal,
            needsWrite: component.selected,
            beforePrice: component.beforePrice,
            beforePriceItemId: component.beforePriceItemId,
          })),
          before: itemBefore,
          after: itemAfter,
          oh: {
            operationalPercent: oh.operationalPercent,
            wastePercent: oh.wastePercent,
            profitPercent: oh.profitPercent,
            overheadPercent: oh.overheadPercent,
          },
          staleComponentCount: priceChanged,
          newlyLinked,
        });
      }

      const after = {
        rapTotal: before.rapTotal
          - changes.reduce((sum, row) => sum + row.before.rapTotalPrice, 0)
          + changes.reduce((sum, row) => sum + row.after.rapTotalPrice, 0),
        rabTotal: before.rabTotal
          - changes.reduce((sum, row) => sum + row.before.rabTotalPrice, 0)
          + changes.reduce((sum, row) => sum + row.after.rabTotalPrice, 0),
      };

      const summary = {
        projectId: project.id,
        projectName: project.name,
        dryRun,
        itemsChecked: items.length,
        itemsChanged: changes.length,
        componentsChanged: changes.reduce((sum, row) => sum + row.staleComponentCount, 0),
        componentsLinked: changes.reduce((sum, row) => sum + row.newlyLinked, 0),
        componentsSelected: changes.reduce(
          (sum, row) => sum + row.components.filter((component) => component.needsWrite).length,
          0,
        ),
        manualItems,
        unmatched: unmatchedComponents.length,
        ambiguous: ambiguousComponents.length,
        zeroMaster: zeroMasterComponents.length,
        before,
        after,
        delta: { rapTotal: after.rapTotal - before.rapTotal, rabTotal: after.rabTotal - before.rabTotal },
      };

      // Ringkasan teks: berapa item/komponen yang berubah + link baru + yang
      // tidak bisa diproses (supaya tidak ada perubahan diam-diam).
      const buildMessage = (applied) => {
        const notes = [];
        if (unmatchedComponents.length) notes.push(`${unmatchedComponents.length} komponen tidak ketemu master`);
        if (ambiguousComponents.length) notes.push(`${ambiguousComponents.length} komponen ambigu (harga master beda)`);
        if (zeroMasterComponents.length) notes.push(`${zeroMasterComponents.length} komponen master harganya 0`);
        if (manualItems) notes.push(`${manualItems} item harga manual tidak disinkron`);
        const tail = notes.length ? ` ${notes.join(", ")}.` : "";
        if (changes.length === 0) {
          return `Semua harga RAB sudah sesuai master. Tidak ada yang perlu disinkronkan.${tail}`;
        }
        const head = applied
          ? `Sinkron selesai. ${changes.length} baris RAB diperbarui`
          : `${changes.length} baris RAB akan berubah`;
        return `${head} (${summary.componentsSelected} komponen disinkron, ${summary.componentsChanged} harga berubah, ${summary.componentsLinked} link baru). Total RAB Rp ${before.rabTotal.toLocaleString("id-ID")} → Rp ${after.rabTotal.toLocaleString("id-ID")}.${tail}`;
      };

      const issues = {
        autoLinked: autoLinked.slice(0, 300),
        unmatched: unmatchedComponents.slice(0, 300),
        ambiguous: ambiguousComponents.slice(0, 300),
        zeroMaster: zeroMasterComponents.slice(0, 300),
      };

      if (dryRun) {
        return res.json({
          message: buildMessage(false),
          summary,
          rows,
          issues,
        });
      }

      let historyId = null;

      if (changes.length > 0) {
        historyId = await prisma.$transaction(async (tx) => {
          for (const row of changes) {
            for (const component of row.components) {
              if (!component.needsWrite) continue;
              await tx.rabItemComponent.update({
                where: { id: component.id },
                data: {
                  priceItemId: component.priceItemId,
                  unitPrice: component.unitPrice,
                  lineTotal: component.lineTotal,
                },
              });
            }
            await tx.rabItem.update({
              where: { id: row.rabItemId },
              data: {
                rapUnitPrice: row.after.rapUnitPrice,
                rapTotalPrice: row.after.rapTotalPrice,
                rabUnitPrice: row.after.rabUnitPrice,
                rabTotalPrice: row.after.rabTotalPrice,
                operationalPercent: row.oh.operationalPercent,
                wastePercent: row.oh.wastePercent,
                profitPercent: row.oh.profitPercent,
                overheadPercent: row.oh.overheadPercent,
              },
            });
          }

          // Simpan snapshot sebelum/sesudah supaya sinkron ini bisa di-undo
          // (dipakai endpoint undo + panel riwayat sinkron).
          const snapshotItems = changes.map((row) => ({
            id: row.rabItemId,
            name: row.name,
            before: row.before,
            after: row.after,
            components: row.components
              .filter((component) => component.needsWrite)
              .map((component) => ({
                id: component.id,
                priceItemId: component.priceItemId,
                unitPrice: component.unitPrice,
                lineTotal: component.lineTotal,
                beforePriceItemId: component.beforePriceItemId,
                beforePrice: component.beforePrice,
              })),
          }));

          const entry = await tx.bvRabChangeHistory.create({
            data: {
              projectId,
              entityType: "RAB_SYNC",
              entityId: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              itemName: `Sinkron harga master (${changes.length} baris, ${summary.componentsSelected} komponen)`,
              action: "SYNC_MASTER_PRICE",
              status: "APPLIED",
              beforeData: { rabTotal: before.rabTotal, items: snapshotItems },
              afterData: { rabTotal: after.rabTotal, items: snapshotItems },
              changes: [{ field: "rabTotal", before: before.rabTotal, after: after.rabTotal }],
              ...actorFromRequest(req),
            },
          });
          return entry.id;
        }, { timeout: 120000, maxWait: 15000 });
        invalidateMasterPriceIndex();
      }

      res.json({
        message: buildMessage(true),
        summary,
        rows,
        issues,
        historyId,
      });
    } catch (error) {
      console.error("Sync Master Prices Error:", error);
      res
        .status(error.statusCode || 500)
        .json({ error: error.message || "Gagal menyinkronkan harga master ke RAB." });
    }
  },
);

// Riwayat sinkron harga master (5 terakhir) untuk panel undo di UI.
router.get(
  "/projects/:projectId/rab/sync-master-prices/history",
  attachSellingAccess,
  async (req, res) => {
    try {
      const { projectId } = req.params;
      const limit = Math.min(Math.max(Number(req.query.limit) || 5, 1), 20);
      const entries = await prisma.bvRabChangeHistory.findMany({
        where: { projectId, entityType: "RAB_SYNC", action: "SYNC_MASTER_PRICE" },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          id: true,
          itemName: true,
          status: true,
          actorName: true,
          createdAt: true,
          undoneAt: true,
          undoneByName: true,
          beforeData: true,
          afterData: true,
          changes: true,
        },
      });
      res.json({
        entries: entries.map((entry) => ({
          id: entry.id,
          label: entry.itemName,
          status: entry.status,
          actorName: entry.actorName,
          createdAt: entry.createdAt,
          undoneAt: entry.undoneAt,
          undoneByName: entry.undoneByName,
          beforeRabTotal: Number(entry.beforeData?.rabTotal || 0),
          afterRabTotal: Number(entry.afterData?.rabTotal || 0),
          itemCount: Array.isArray(entry.beforeData?.items) ? entry.beforeData.items.length : 0,
        })),
      });
    } catch (error) {
      console.error("Sync Master History Error:", error);
      res.status(error.statusCode || 500).json({ error: error.message || "Gagal memuat riwayat sinkron." });
    }
  },
);

// Undo satu aksi sinkron harga master (kembalikan harga & link komponen).
router.post(
  "/projects/:projectId/rab/sync-master-prices/undo/:historyId",
  attachSellingAccess,
  async (req, res) => {
    try {
      const { projectId, historyId } = req.params;

      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, rabStatus: true },
      });
      if (!project) return res.status(404).json({ error: "Proyek tidak ditemukan." });
      if (project.rabStatus === "LOCKED") {
        return res.status(409).json({
          error: "RAB sudah dikirim ke Finance. Batalkan pengiriman dulu sebelum membatalkan sinkron.",
        });
      }
      await assertProjectEditable(prisma, projectId);

      const entry = await prisma.bvRabChangeHistory.findFirst({
        where: { id: historyId, projectId, entityType: "RAB_SYNC", action: "SYNC_MASTER_PRICE" },
      });
      if (!entry) return res.status(404).json({ error: "Riwayat sinkron tidak ditemukan." });
      if (entry.status === "UNDONE") {
        return res.status(409).json({ error: "Sinkron ini sudah dibatalkan sebelumnya." });
      }

      const snapshot = Array.isArray(entry.beforeData?.items) ? entry.beforeData.items : [];
      if (snapshot.length === 0) {
        return res.status(409).json({ error: "Snapshot sinkron kosong, tidak bisa dibatalkan." });
      }

      await prisma.$transaction(async (tx) => {
        for (const item of snapshot) {
          for (const component of item.components || []) {
            await tx.rabItemComponent.update({
              where: { id: component.id },
              data: {
                priceItemId: component.beforePriceItemId || null,
                unitPrice: Number(component.beforePrice || 0),
                lineTotal: Number(component.lineTotal || 0),
              },
            });
          }
          await tx.rabItem.update({
            where: { id: item.id },
            data: {
              rapUnitPrice: Number(item.before?.rapUnitPrice || 0),
              rapTotalPrice: Number(item.before?.rapTotalPrice || 0),
              rabUnitPrice: Number(item.before?.rabUnitPrice || 0),
              rabTotalPrice: Number(item.before?.rabTotalPrice || 0),
            },
          });
        }

        await tx.bvRabChangeHistory.update({
          where: { id: entry.id },
          data: {
            status: "UNDONE",
            undoneAt: new Date(),
            undoneById: req?.user?.userId || req?.user?.id || null,
            undoneByName: req?.user?.name || req?.user?.username || null,
          },
        });
      }, { timeout: 120000, maxWait: 15000 });

      res.json({
        message: `Sinkron dibatalkan. ${snapshot.length} baris RAB dikembalikan ke harga sebelumnya.`,
        restoredItems: snapshot.length,
      });
    } catch (error) {
      console.error("Sync Master Undo Error:", error);
      res.status(error.statusCode || 500).json({ error: error.message || "Gagal membatalkan sinkron harga master." });
    }
  },
);

module.exports = router;
