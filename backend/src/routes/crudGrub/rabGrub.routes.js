"use strict";
const express = require("express");
const prisma = require("../../lib/prisma");
const { verifyToken } = require("../../middleware/auth");
const { attachSellingAccess, requireRabManage } = require("../../middleware/moduleAccess");
const { rabWriteLimiter, rabHeavyLimiter } = require("../../middleware/rateLimit");
const { redactSellingFields, validateJobTypeForProject, buildWorkCategoryItemWhere } = require("../../services/bvCalculationService");
const { assertProjectEditable } = require("../../services/bvRabApprovalService");
const { normalizeOhDefinitions } = require("../../services/rabOhService");
const { recordDelete, collectBvSubtreeIds } = require("../../services/bvRabAuditService");
const {
  assertProjectRabUnlockedForEdit,
  findActivePoLocksForRabItems,
  assertRabItemsNotLockedByActivePo,
} = require("../../services/rabManualPoService");
const router = express.Router();

const redactSellingResponse = (req, res, next) => {
  if (req.user?.canSeeSelling) return next();
  const originalJson = res.json.bind(res);
  res.json = (body) => originalJson(redactSellingFields(body));
  next();
};

// Hak ubah RAP/RAB mengikuti Pengaturan > Akses (modul RAB, level Kelola).
const protectRapWrite = requireRabManage;

router.use(
  ["/projects/:projectId/rab-groups", "/rab-groups"],
  verifyToken,
  attachSellingAccess,
);
// Redaksi harga jual hanya untuk rute milik router ini. Tanpa daftar path,
// middleware ini ikut membungkus router lain yang dipasang setelahnya
// (mis. spk.routes) sehingga field harga jual hilang dari respons mereka.
router.use(
  ["/projects/:projectId/rab-groups", "/rab-groups"],
  (req, res, next) => (req.method === "GET" ? redactSellingResponse(req, res, next) : next()),
);

/**
 * POST /projects/:projectId/rab-groups
 * Body: { "name": "PEKERJAAN PERSIAPAN", "parentId": null, "reference": "1.1" }
 */
router.post("/projects/:projectId/rab-groups", protectRapWrite, rabWriteLimiter, async (req, res) => {
  try {
    const { projectId } = req.params;
    const { name, parentId, reference } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Field "name" wajib diisi.' });
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project)
      return res.status(404).json({ error: "Project tidak ditemukan." });

    await assertProjectEditable(prisma, projectId);

    if (parentId) {
      const parent = await prisma.rabGroup.findUnique({
        where: { id: parentId },
      });
      if (!parent)
        return res.status(404).json({ error: "Parent group tidak ditemukan." });
      if (parent.projectId !== projectId) {
        return res
          .status(400)
          .json({ error: "Parent group bukan milik project ini." });
      }
    }

    const siblingCount = await prisma.rabGroup.count({
      where: { projectId, parentId: parentId || null },
    });

    const group = await prisma.rabGroup.create({
      data: {
        projectId,
        name,
        reference: reference || null,
        parentId: parentId || null,
        order: siblingCount,
      },
    });

    res
      .status(201)
      .json({ message: "Group berhasil ditambahkan", data: group });
  } catch (error) {
    console.error("Error Create RabGroup:", error);
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/**
 * GET /projects/:projectId/rab-groups
 * Return nested tree: Group -> Sub-Group -> ... -> items (baris pekerjaan)
 */
router.get("/projects/:projectId/rab-groups", async (req, res) => {
  try {
    const { projectId } = req.params;
    const { discipline, workCategoryId, module: moduleParam } = req.query;
    const isRabView = (moduleParam || "").toUpperCase() === "RAB";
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

    const groups = await prisma.rabGroup.findMany({
      where: { projectId },
      include: {
        _count: { select: { bvItems: true } },
        items: {
          where: itemWhere,
          // Tie-breaker wajib: banyak baris punya `order` kembar (data lama),
          // tanpa ini Postgres mengembalikan urutan acak tiap refetch —
          // baris RAB "loncat-loncat" setelah input/simpan OVH.
          orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          include: {
            bvItem: { select: { id: true, parentBvItemId: true } }, // <-- tambah
            // Komponen AHSP TIDAK ikut di list: 75% ukuran payload dan hanya
            // dipakai saat modal edit dibuka (GET /rab-items/:id/components).
            _count: { select: { components: true } },
            workCategory: true,
            workSubCategory: true,
          },
        },
      },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const allItemIds = groups.flatMap((g) => (g.items || []).map((item) => item.id));
    const activePoLocks = await findActivePoLocksForRabItems(prisma, projectId, allItemIds);
    const byId = new Map(groups.map((g) => [g.id, {
      ...g,
      bvCount: g._count?.bvItems || 0,
      items: (g.items || []).map((item) => {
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
      }),
      children: [],
    }]));
    const roots = [];
    for (const g of byId.values()) {
      if (g.parentId && byId.has(g.parentId)) {
        byId.get(g.parentId).children.push(g);
      } else {
        roots.push(g);
      }
    }

    if (isRabView) {
      function hasRabItems(node) {
        if ((node.items || []).length > 0) return true;
        return (node.children || []).some(hasRabItems);
      }
      function hasBvItems(node) {
        if ((node.bvCount || 0) > 0) return true;
        return (node.children || []).some(hasBvItems);
      }
      function prune(node) {
        const validChildren = (node.children || []).map(prune).filter(Boolean);
        node.children = validChildren;
        if (hasRabItems(node)) return node;
        // Jika tidak ada item RAB sama sekali tapi memiliki item BV, sembunyikan dari view RAB
        if (hasBvItems(node)) return null;
        // Jika murni grup kosong yang dibuat di RAB (bvCount 0), tetap tampilkan
        return node;
      }
      return res.json(roots.map(prune).filter(Boolean));
    }

    res.json(roots);
  } catch (error) {
    console.error("Error List RabGroup:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/** PUT /rab-groups/:id — rename / pindah urutan / pindah parent */
router.put("/rab-groups/:id", protectRapWrite, rabWriteLimiter, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, reference, order, parentId } = req.body;
    const existing = await prisma.rabGroup.findUnique({ where: { id } });
    if (!existing)
      return res.status(404).json({ error: "Group tidak ditemukan." });
    await assertProjectEditable(prisma, existing.projectId);
    if (parentId !== undefined && parentId !== null && parentId !== "") {
      if (parentId === id) {
        return res.status(400).json({ error: "Group tidak boleh jadi parent dirinya sendiri." });
      }
      const parent = await prisma.rabGroup.findUnique({ where: { id: parentId } });
      if (!parent || parent.projectId !== existing.projectId) {
        return res.status(400).json({ error: "Parent group bukan milik project ini." });
      }
      const visited = new Set([parent.id]);
      let cursor = parent;
      while (cursor?.parentId) {
        if (cursor.parentId === id) {
          return res.status(400).json({ error: "Group tidak boleh dipindahkan ke descendant-nya sendiri." });
        }
        if (visited.has(cursor.parentId)) {
          return res.status(400).json({ error: "Rantai parent group tidak valid (cycle terdeteksi)." });
        }
        visited.add(cursor.parentId);
        cursor = await prisma.rabGroup.findUnique({ where: { id: cursor.parentId } });
        if (!cursor) {
          return res.status(400).json({ error: "Rantai parent group tidak valid." });
        }
      }
    }
    const updated = await prisma.rabGroup.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(reference !== undefined ? { reference } : {}),
        ...(order !== undefined ? { order } : {}),
        ...(parentId !== undefined ? { parentId: parentId || null } : {}),
      },
    });
    res.json({ message: "Group berhasil diperbarui", data: updated });
  } catch (error) {
    console.error("Error Update RabGroup:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/** DELETE /rab-groups/:id */
/** DELETE /rab-groups/:id — hapus group beserta sub-group, RAB item, dan BV item di dalamnya */
router.delete("/rab-groups/:id", protectRapWrite, rabHeavyLimiter, async (req, res) => {
  try {
    const { id } = req.params;
    const moduleParam = (req.query.module || "").toUpperCase();

    const group = await prisma.rabGroup.findUnique({ where: { id } });
    if (!group)
      return res.status(404).json({ error: "Group tidak ditemukan." });

    await assertProjectEditable(prisma, group.projectId);

    async function collectGroupHierarchy(rootGroupId) {
      const root = await prisma.rabGroup.findUnique({ where: { id: rootGroupId } });
      if (!root) return [];
      const list = [root];
      const visited = new Set([rootGroupId]);
      let frontier = [rootGroupId];
      while (frontier.length > 0) {
        const children = await prisma.rabGroup.findMany({
          where: { parentId: { in: frontier } },
          orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        });
        const nextFrontier = [];
        for (const c of children) {
          if (!visited.has(c.id)) {
            visited.add(c.id);
            nextFrontier.push(c.id);
            list.push(c);
          }
        }
        frontier = nextFrontier;
      }
      return list;
    }

    const allGroups = await collectGroupHierarchy(id);
    const allGroupIds = allGroups.map((g) => g.id);

    // KASUS 1: Hapus dari RAB (module = 'RAB')
    // Aturan: Hanya hapus item RAB dan lepas tautan (unlink) item BV ke RAB.
    // JANGAN hapus BvItem dan JANGAN hapus RabGroup jika masih terdapat BV item di dalamnya!
    if (moduleParam === "RAB") {
      await assertProjectRabUnlockedForEdit(prisma, group.projectId);
      const fullRabItems = await prisma.rabItem.findMany({
        where: { groupId: { in: allGroupIds } },
        include: { components: true, bvItem: { select: { id: true } } },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      });
      await assertRabItemsNotLockedByActivePo(prisma, group.projectId, fullRabItems);
      const rabItemsWithBv = fullRabItems.map((it) => ({
        ...it,
        linkedBvItemId: it.bvItem?.id || null,
      }));
      const allRabItemIds = fullRabItems.map((it) => it.id);

      const allBvCount = await prisma.bvItem.count({
        where: {
          OR: [
            { groupId: { in: allGroupIds } },
            { linkedGroupId: { in: allGroupIds } },
          ],
        },
      });

      const result = await prisma.$transaction(async (tx) => {
        // 1. Simpan riwayat audit sebelum item RAB dihapus / di-unlink
        await recordDelete(tx, {
          entityType: "RAB_GROUP",
          entityId: group.id,
          projectId: group.projectId,
          itemName: `Group "${group.name}"`,
          beforeData: {
            groups: allGroups,
            bvItems: [],
            rabItems: rabItemsWithBv,
          },
          req,
        });

        // 2. Lepaskan tautan (unlink) BvItem yang terhubung ke RabItem dalam grup ini
        if (allRabItemIds.length > 0) {
          await tx.bvItem.updateMany({
            where: { linkedRabItemId: { in: allRabItemIds } },
            data: { linkedRabItemId: null },
          });
        }

        // Lepas linkedGroupId (jika ada sub-group header otomatis)
        await tx.bvItem.updateMany({
          where: { linkedGroupId: { in: allGroupIds } },
          data: { linkedGroupId: null },
        });

        // 3. Hapus item RAB
        await tx.rabItem.deleteMany({ where: { groupId: { in: allGroupIds } } });

        // 4. Jika grup ini TIDAK memiliki BV item sama sekali (misal grup murni dibuat di RAB),
        //    maka grup bisa dihapus permanen dari DB.
        //    Namun jika grup masih dipakai oleh BV item, JANGAN hapus RabGroup agar BV tetap aman!
        if (allBvCount === 0) {
          await tx.rabGroup.delete({ where: { id } });
        }

        return { rabCount: fullRabItems.length, bvCount: 0 };
      }, { timeout: 120000, maxWait: 15000 });

      return res.json({
        message: `Group berhasil dihapus dari RAB (${result.rabCount} item RAB dihapus/di-unlink). Data BV tetap aman.`,
        data: result,
      });
    }

    // KASUS 2: Hapus dari BV (module = 'BV' atau default)
    const linkedBvCount = await prisma.bvItem.count({
      where: {
        groupId: { in: allGroupIds },
        linkedRabItemId: { not: null },
      },
    });
    if (linkedBvCount > 0) {
      return res.status(409).json({
        error: `Grup ini tidak dapat dihapus karena masih terdapat ${linkedBvCount} item BV didalamnya yang terhubung ke RAB. Unlink item terlebih dahulu.`,
      });
    }

    const initialBvItems = await prisma.bvItem.findMany({
      where: {
        OR: [
          { groupId: { in: allGroupIds } },
          { linkedGroupId: { in: allGroupIds } },
        ],
      },
      select: { id: true },
    });
    const bvSubtreeIds = await collectBvSubtreeIds(prisma, initialBvItems.map((it) => it.id));
    const fullBvItems = await prisma.bvItem.findMany({
      where: { id: { in: bvSubtreeIds } },
      include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    });

    const fullRabItems = await prisma.rabItem.findMany({
      where: { groupId: { in: allGroupIds } },
      include: { components: true, bvItem: { select: { id: true } } },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    });
    const rabItemsWithBv = fullRabItems.map((it) => ({
      ...it,
      linkedBvItemId: it.bvItem?.id || null,
    }));
    const allRabItemIds = fullRabItems.map((it) => it.id);

    const result = await prisma.$transaction(async (tx) => {
      // 1. Simpan riwayat audit sebelum grup & isinya dihapus
      await recordDelete(tx, {
        entityType: "RAB_GROUP",
        entityId: group.id,
        projectId: group.projectId,
        itemName: `Group "${group.name}"`,
        beforeData: {
          groups: allGroups,
          bvItems: fullBvItems,
          rabItems: rabItemsWithBv,
        },
        req,
      });

      // 2. Hapus BvItem di dalam grup dan turunannya (bukan cuma di-unlink)
      //    agar tidak muncul menjadi "BV Tanpa Group". Data tetap aman di riwayat.
      if (bvSubtreeIds.length > 0) {
        await tx.bvItem.deleteMany({
          where: { id: { in: bvSubtreeIds } },
        });
      }

      // Lepaskan tautan linkedRabItemId pada BvItem lain (jika ada) yang terhubung ke RabItem di grup ini
      if (allRabItemIds.length > 0) {
        await tx.bvItem.updateMany({
          where: { linkedRabItemId: { in: allRabItemIds } },
          data: { linkedRabItemId: null },
        });
      }

      // 3. Hapus RabItem (RabItemComponent ikut cascade otomatis)
      await tx.rabItem.deleteMany({ where: { groupId: { in: allGroupIds } } });

      // 4. Hapus group (sub-group ikut cascade otomatis krn onDelete: Cascade di parentId)
      await tx.rabGroup.delete({ where: { id } });

      return { rabCount: fullRabItems.length, bvCount: fullBvItems.length };
    }, { timeout: 120000, maxWait: 15000 });

    res.json({
      message: `Group beserta isinya berhasil dihapus (${result.rabCount} item RAB, ${result.bvCount} item BV).`,
      data: result,
    });
  } catch (error) {
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Group tidak ditemukan." });
    }
    console.error("Error Delete RabGroup:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/**
 * PATCH /projects/:projectId/rab-groups/reorder
 * Simpan urutan group hasil drag-and-drop.
 * Body: { groups: [{ id, order, parentId? }] }
 */
router.patch("/projects/:projectId/rab-groups/reorder", protectRapWrite, rabWriteLimiter, async (req, res) => {
  try {
    const { projectId } = req.params;
    const { groups } = req.body;

    if (!Array.isArray(groups) || groups.length === 0) {
      return res.status(400).json({ error: "Payload groups wajib berupa array." });
    }

    await assertProjectEditable(prisma, projectId);

    const ids = groups.map((g) => g.id);
    const existing = await prisma.rabGroup.findMany({
      where: { id: { in: ids }, projectId },
      select: { id: true, parentId: true },
    });
    if (existing.length !== ids.length) {
      return res.status(404).json({ error: "Sebagian group tidak ditemukan pada project ini." });
    }

    // Tolak pemindahan group ke dalam turunannya sendiri.
    for (const entry of groups) {
      if (entry.parentId === undefined) continue;
      const nextParent = entry.parentId || null;
      if (!nextParent) continue;
      if (nextParent === entry.id) {
        return res.status(400).json({ error: "Group tidak boleh menjadi induk dirinya sendiri." });
      }
      let cursorId = nextParent;
      const seen = new Set();
      while (cursorId) {
        if (cursorId === entry.id) {
          return res.status(400).json({ error: "Group tidak boleh dipindahkan ke turunannya sendiri." });
        }
        if (seen.has(cursorId)) break;
        seen.add(cursorId);
        const parentRow = await prisma.rabGroup.findUnique({
          where: { id: cursorId },
          select: { parentId: true },
        });
        cursorId = parentRow?.parentId || null;
      }
    }

    await prisma.$transaction(
      groups.map((entry) =>
        prisma.rabGroup.updateMany({
          where: { id: entry.id, projectId },
          data: {
            order: Number(entry.order) || 0,
            ...(entry.parentId !== undefined ? { parentId: entry.parentId || null } : {}),
          },
        })
      )
    );

    res.json({ message: "Urutan group berhasil disimpan." });
  } catch (error) {
    console.error("Error Reorder RabGroup:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Gagal menyimpan urutan group." });
  }
});

/**
 * POST /rab-groups/:id/clone
 * Duplikasi group beserta sub-group, item BV, item anak, dan breakdown dimensinya.
 * Hasil clone selalu berstatus belum di-link ke RAB.
 */
router.post("/rab-groups/:id/clone", protectRapWrite, rabHeavyLimiter, async (req, res) => {
  try {
    const { id } = req.params;
    const group = await prisma.rabGroup.findUnique({ where: { id } });
    if (!group) return res.status(404).json({ error: "Group tidak ditemukan." });

    await assertProjectEditable(prisma, group.projectId);

    const result = await prisma.$transaction(async (tx) => {
      const maxOrder = await tx.rabGroup.aggregate({
        where: { projectId: group.projectId, parentId: group.parentId || null },
        _max: { order: true },
      });
      const nextOrder = (maxOrder._max.order ?? group.order) + 1;

      const clonedGroup = await tx.rabGroup.create({
        data: {
          projectId: group.projectId,
          name: `${group.name} (Salinan)`,
          reference: null,
          parentId: group.parentId || null,
          order: nextOrder,
        },
      });

      let bvCopied = 0;

      async function copyBv(parentBvItemId, targetGroupId) {
        const rows = await tx.bvItem.findMany({
          where: {
            projectId: group.projectId,
            parentBvItemId: parentBvItemId || null,
            ...(parentBvItemId ? {} : { groupId: id }),
          },
          include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
          orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        });

        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const cloned = await tx.bvItem.create({
            data: {
              projectId: row.projectId,
              groupId: targetGroupId,
              parentBvItemId: parentBvItemId ? undefined : null,
              isHeaderOnly: row.isHeaderOnly,
              sourceJobTypeId: row.sourceJobTypeId,
              name: row.name ? `${row.name} (Salinan)` : row.name,
              keterangan: row.keterangan,
              paymentUnit: row.paymentUnit,
              disciplineLabel: row.disciplineLabel,
              workCategoryId: row.workCategoryId,
              workSubCategoryId: row.workSubCategoryId,
              totalVolume: row.totalVolume,
              ecommerceLink: row.ecommerceLink,
              nameEcommerceLink: row.nameEcommerceLink,
              order: i,
              linkedRabItemId: null,
              linkedGroupId: null,
              breakdowns: {
                create: (row.breakdowns || []).map((b) => ({
                  keterangan: b.keterangan,
                  panjang: b.panjang,
                  isPChecked: b.isPChecked,
                  lebar: b.lebar,
                  isLChecked: b.isLChecked,
                  tinggi: b.tinggi,
                  isTChecked: b.isTChecked,
                  luas: b.luas,
                  isLuasChecked: b.isLuasChecked,
                  keliling: b.keliling,
                  isKelChecked: b.isKelChecked,
                  diameter: b.diameter,
                  berat: b.berat,
                  isBeratChecked: b.isBeratChecked,
                  jumlahSisi: b.jumlahSisi,
                  jumlahBh: b.jumlahBh,
                  waste: b.waste,
                  subTotal: b.subTotal,
                })),
              },
            },
          });
          bvCopied++;

          await copyChildrenOf(row.id, cloned.id);
        }
      }

      async function copyChildrenOf(sourceParentId, targetParentId) {
        const children = await tx.bvItem.findMany({
          where: { parentBvItemId: sourceParentId },
          include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
          orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        });
        for (let i = 0; i < children.length; i++) {
          const child = children[i];
          const clonedChild = await tx.bvItem.create({
            data: {
              projectId: child.projectId,
              groupId: clonedGroup.id,
              parentBvItemId: targetParentId,
              isHeaderOnly: child.isHeaderOnly,
              sourceJobTypeId: child.sourceJobTypeId,
              name: child.name ? `${child.name} (Salinan)` : child.name,
              keterangan: child.keterangan,
              paymentUnit: child.paymentUnit,
              disciplineLabel: child.disciplineLabel,
              workCategoryId: child.workCategoryId,
              workSubCategoryId: child.workSubCategoryId,
              totalVolume: child.totalVolume,
              ecommerceLink: child.ecommerceLink,
              nameEcommerceLink: child.nameEcommerceLink,
              order: i,
              linkedRabItemId: null,
              linkedGroupId: null,
              breakdowns: {
                create: (child.breakdowns || []).map((b) => ({
                  keterangan: b.keterangan,
                  panjang: b.panjang,
                  isPChecked: b.isPChecked,
                  lebar: b.lebar,
                  isLChecked: b.isLChecked,
                  tinggi: b.tinggi,
                  isTChecked: b.isTChecked,
                  luas: b.luas,
                  isLuasChecked: b.isLuasChecked,
                  keliling: b.keliling,
                  isKelChecked: b.isKelChecked,
                  diameter: b.diameter,
                  berat: b.berat,
                  isBeratChecked: b.isBeratChecked,
                  jumlahSisi: b.jumlahSisi,
                  jumlahBh: b.jumlahBh,
                  waste: b.waste,
                  subTotal: b.subTotal,
                })),
              },
            },
          });
          bvCopied++;
          await copyChildrenOf(child.id, clonedChild.id);
        }
      }

      // Salin sub-group beserta itemnya.
      const subGroups = await tx.rabGroup.findMany({
        where: { parentId: id },
        orderBy: { order: "asc" },
      });
      for (let s = 0; s < subGroups.length; s++) {
        const sg = subGroups[s];
        const clonedSub = await tx.rabGroup.create({
          data: {
            projectId: sg.projectId,
            name: sg.name,
            reference: sg.reference,
            parentId: clonedGroup.id,
            order: s,
          },
        });
        const subItems = await tx.bvItem.findMany({
          where: { projectId: group.projectId, groupId: sg.id, parentBvItemId: null },
          include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
          orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        });
        for (let i = 0; i < subItems.length; i++) {
          const row = subItems[i];
          const cloned = await tx.bvItem.create({
            data: {
              projectId: row.projectId,
              groupId: clonedSub.id,
              parentBvItemId: null,
              isHeaderOnly: row.isHeaderOnly,
              sourceJobTypeId: row.sourceJobTypeId,
              name: row.name ? `${row.name} (Salinan)` : row.name,
              keterangan: row.keterangan,
              paymentUnit: row.paymentUnit,
              disciplineLabel: row.disciplineLabel,
              workCategoryId: row.workCategoryId,
              workSubCategoryId: row.workSubCategoryId,
              totalVolume: row.totalVolume,
              ecommerceLink: row.ecommerceLink,
              nameEcommerceLink: row.nameEcommerceLink,
              order: i,
              linkedRabItemId: null,
              linkedGroupId: null,
              breakdowns: {
                create: (row.breakdowns || []).map((b) => ({
                  keterangan: b.keterangan,
                  panjang: b.panjang,
                  isPChecked: b.isPChecked,
                  lebar: b.lebar,
                  isLChecked: b.isLChecked,
                  tinggi: b.tinggi,
                  isTChecked: b.isTChecked,
                  luas: b.luas,
                  isLuasChecked: b.isLuasChecked,
                  keliling: b.keliling,
                  isKelChecked: b.isKelChecked,
                  diameter: b.diameter,
                  berat: b.berat,
                  isBeratChecked: b.isBeratChecked,
                  jumlahSisi: b.jumlahSisi,
                  jumlahBh: b.jumlahBh,
                  waste: b.waste,
                  subTotal: b.subTotal,
                })),
              },
            },
          });
          bvCopied++;
          await copyChildrenOf(row.id, cloned.id);
        }
      }

      // Item BV langsung di group induk.
      await copyBv(null, clonedGroup.id);

      return { groupId: clonedGroup.id, bvCopied };
    }, { timeout: 120000, maxWait: 15000 });

    res.status(201).json({
      message: `Group berhasil diduplikasi beserta ${result.bvCopied} item BV.`,
      data: result,
    });
  } catch (error) {
    console.error("Error Clone RabGroup:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Gagal menduplikasi group." });
  }
});

/** GET /rab-groups/:id/delete-preview — hitung dampak sebelum group dihapus */
router.get("/rab-groups/:id/delete-preview", async (req, res) => {
  try {
    const { id } = req.params;
    const moduleParam = (req.query.module || "").toUpperCase();

    const group = await prisma.rabGroup.findUnique({ where: { id } });
    if (!group)
      return res.status(404).json({ error: "Group tidak ditemukan." });

    async function collectGroupIds(rootGroupId) {
      const list = [rootGroupId];
      const visited = new Set([rootGroupId]);
      let frontier = [rootGroupId];
      while (frontier.length > 0) {
        const children = await prisma.rabGroup.findMany({
          where: { parentId: { in: frontier } },
          select: { id: true },
        });
        const nextFrontier = [];
        for (const c of children) {
          if (!visited.has(c.id)) {
            visited.add(c.id);
            nextFrontier.push(c.id);
            list.push(c.id);
          }
        }
        frontier = nextFrontier;
      }
      return list;
    }

    const allGroupIds = await collectGroupIds(id);
    const subGroupCount = allGroupIds.length - 1;

    const rabCount = await prisma.rabItem.count({
      where: { groupId: { in: allGroupIds } },
    });
    const bvCount = moduleParam === "RAB" ? 0 : await prisma.bvItem.count({
      where: { groupId: { in: allGroupIds } },
    });

    res.json({ subGroupCount, rabCount, bvCount });
  } catch (error) {
    console.error("Error Preview Delete RabGroup:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

module.exports = router;
