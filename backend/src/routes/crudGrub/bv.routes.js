"use strict";

const express = require("express");
const { toRoman } = require("../../services/romanNumeral");
const prisma = require("../../lib/prisma");
const { calculateJobPrice } = require("../../services/calculateService");
const {
  buildBreakdownRows,
  sumBreakdownSubtotals,
  withStatus,
  redactSellingFields,
  validateJobTypeForProject,
  gradeForBv,
  disciplineForRab,
  resolveBvClassification,
  linkedRabClassificationPatch,
  collectBvSubtreeIds,
} = require("../../services/bvCalculationService");
const { computeAhspPricing, normalizeAhspOverhead } = require("../../services/ahspPricingService");
const { recordChange, recordDelete, recordBulkDelete } = require("../../services/bvRabAuditService");
const { normalizeRabOrderScopes } = require("../../services/rabOrderService");
const { assertProjectEditable } = require("../../services/bvRabApprovalService");
const { normalizeOhDefinitions } = require("../../services/rabOhService");
const ExcelJS = require("exceljs");
const { buildBvSheet } = require("../../services/bvExportHelper");
const { buildRabSheet } = require("../../services/rabExportHelper");
const { verifyToken, authorizeRoles } = require("../../middleware/auth");

const router = express.Router();
const BV_MUTATION_ROLES = ["OWNER", "ADMIN", "PERENCANA"];

const VALID_DISCIPLINE_LABELS = new Set(["GENERAL", "SIPIL", "INTERIOR"]);

function normalizeDisciplineLabel(value) {
  const normalized = String(value || '').trim().toUpperCase();
  if (!VALID_DISCIPLINE_LABELS.has(normalized)) {
    throw new TypeError('Label disiplin harus GENERAL, SIPIL, atau INTERIOR.');
  }
  return normalized;
}

function disciplineLabelForCategory(workCategoryId, disciplineLabel) {
  return workCategoryId ? null : normalizeDisciplineLabel(disciplineLabel);
}

function ensureBvRole(req, res) {
  if (!req.user || !BV_MUTATION_ROLES.includes(req.user.role)) {
    res.status(403).json({ error: "Akses BV ditolak untuk role ini." });
    return false;
  }
  return true;
}

async function validateBvParent(itemId, parentBvItemId, projectId) {
  if (!parentBvItemId) return { parent: null };
  if (itemId && itemId === parentBvItemId) {
    return { error: "Item BV tidak boleh menjadi induk dirinya sendiri." };
  }

  const parent = await prisma.bvItem.findUnique({ where: { id: parentBvItemId } });
  if (!parent) return { error: "Item induk tidak ditemukan.", status: 404 };
  if (parent.projectId !== projectId) {
    return { error: "Item induk bukan milik project ini." };
  }
  if (parent.parentBvItemId) {
    return { error: "Struktur BV maksimal satu tingkat anak." };
  }

  const visited = new Set(itemId ? [itemId] : []);
  let cursor = parent;
  while (cursor) {
    if (visited.has(cursor.id)) {
      return { error: "Hierarki BV tidak boleh membentuk siklus." };
    }
    visited.add(cursor.id);
    if (!cursor.parentBvItemId) break;
    cursor = await prisma.bvItem.findUnique({
      where: { id: cursor.parentBvItemId },
      select: { id: true, parentBvItemId: true, projectId: true, groupId: true },
    });
    if (cursor && cursor.projectId !== projectId) {
      return { error: "Hierarki induk BV melintasi project." };
    }
  }

  return { parent };
}

async function findLinkedBvItems(itemIds) {
  return prisma.bvItem.findMany({
    where: {
      id: { in: itemIds },
      OR: [
        { linkedRabItemId: { not: null } },
        { linkedGroupId: { not: null } },
      ],
    },
    select: { id: true },
  });
}

async function guardBvApproval(req, res, next) {
  try {
    let projectId = req.params?.projectId;
    if (!projectId && req.params?.id) {
      const item = await prisma.bvItem.findUnique({ where: { id: req.params.id }, select: { projectId: true } });
      if (item) projectId = item.projectId;
    }
    if (!projectId && Array.isArray(req.body?.itemIds) && req.body.itemIds.length > 0) {
      const uniqueIds = [...new Set(req.body.itemIds)];
      const items = await prisma.bvItem.findMany({ where: { id: { in: uniqueIds } }, select: { projectId: true } });
      if (items.length !== uniqueIds.length) {
        const missing = new Error("Sebagian item BV tidak ditemukan.");
        missing.statusCode = 404;
        throw missing;
      }
      const distinct = [...new Set(items.map((item) => item.projectId))];
      if (distinct.length !== 1) {
        const multi = new Error("Operasi massal hanya boleh untuk satu project.");
        multi.statusCode = 400;
        throw multi;
      }
      projectId = distinct[0];
    }
    if (!projectId) {
      const error = new Error("Project untuk perubahan BV tidak ditemukan.");
      error.statusCode = 404;
      throw error;
    }
    await assertProjectEditable(prisma, projectId);
    next();
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || "Terjadi kesalahan pada server." });
  }
}

const redactLinkedSelling = (value) => {
  if (Array.isArray(value)) return value.map(redactLinkedSelling);
  if (!value || typeof value !== "object") return value;
  const result = { ...value };
  if (result.linkedRabItem) {
    const rapOnly = { ...result.linkedRabItem };
    delete rapOnly.rabUnitPrice;
    delete rapOnly.rabTotalPrice;
    result.linkedRabItem = rapOnly;
  }
  if (result.children) result.children = redactLinkedSelling(result.children);
  return result;
};

/**
 * POST /projects/:projectId/bv-items
 * Mode HSPK: sourceJobTypeId diisi, name/paymentUnit diambil otomatis dari JobType.
 * Mode Custom: sourceJobTypeId kosong, name/paymentUnit wajib diketik manual.
 */
router.post(
  "/projects/:projectId/bv-items",
  verifyToken,
  authorizeRoles(...BV_MUTATION_ROLES),
  async (req, res) => {
  try {
    const { projectId } = req.params;
    const {
      sourceJobTypeId,
      name,
      keterangan,
      paymentUnit,
      groupId,
      ecommerceLink,
      nameEcommerceLink,
      breakdowns,
      parentBvItemId,
      isHeaderOnly,
      disciplineLabel,
      ahspDiscipline,
      workCategoryId,
      workSubCategoryId,
    } = req.body;

    if (typeof isHeaderOnly !== "boolean") {
      return res.status(400).json({ error: "isHeaderOnly harus berupa boolean." });
    }

    if (
      !isHeaderOnly &&
      (!Array.isArray(breakdowns) || breakdowns.length === 0)
    ) {
      return res.status(400).json({
        error: "Minimal harus ada 1 baris breakdown dimensi (kecuali header).",
      });
    }

    const project = await prisma.project.findUnique({
          where: { id: projectId },
          include: { workCategories: { include: { workCategory: true } } },
        });
        if (!project)
          return res.status(404).json({ error: "Project tidak ditemukan." });

        // Kunci create saat BV/RAB sedang direview atau sudah disetujui
        await assertProjectEditable(prisma, projectId);

    if (groupId) {
      const group = await prisma.rabGroup.findUnique({
        where: { id: groupId },
      });
      if (!group)
        return res
          .status(404)
          .json({ error: "Group/Sub-Group tidak ditemukan." });
      if (group.projectId !== projectId)
        return res
          .status(400)
          .json({ error: "Group bukan milik project ini." });
    }

    let finalGroupId = groupId || null;
    let parent = null;

    if (parentBvItemId) {
      const parentCheck = await validateBvParent(null, parentBvItemId, projectId);
      if (parentCheck.error) {
        return res.status(parentCheck.status || 400).json({ error: parentCheck.error });
      }
      parent = parentCheck.parent;

      if (!groupId) {
        finalGroupId = parent.groupId;
      }
    }

    const requestedDisciplineLabel = parent
      ? parent.disciplineLabel
      : disciplineLabel;
    const finalDisciplineLabel = disciplineLabelForCategory(
      workCategoryId || parent?.workCategoryId,
      requestedDisciplineLabel,
    );
    const classification = await resolveBvClassification(prisma, {
      isHeaderOnly,
      parent,
      workCategoryId,
      workSubCategoryId,
      projectHasCategories: (project.workCategories || []).length > 0,
    });
    const finalWorkCategoryId = classification.workCategoryId;
    const finalWorkSubCategoryId = classification.workSubCategoryId;
    const projectCategory = finalWorkCategoryId
      ? project.workCategories.find((entry) =>
          entry.workCategoryId === finalWorkCategoryId && entry.isActive,
        )
      : null;
    if (finalWorkCategoryId && !projectCategory) {
      return res.status(400).json({ error: "Kategori pekerjaan tidak aktif pada project." });
    }
    // Item BV root baru wajib memilih kategori pekerjaan nyata. General bukan
    // kategori pekerjaan yang bisa dipilih, hanya tampilan gabungan di UI.
    if (!parent) {
      const projectHasCategories = (project.workCategories || []).length > 0;
      if (projectHasCategories && !finalWorkCategoryId) {
        return res.status(400).json({ error: "Pilih kategori pekerjaan terlebih dahulu." });
      }
      if (!projectHasCategories && !finalWorkCategoryId
        && !["SIPIL", "INTERIOR"].includes(finalDisciplineLabel)) {
        return res.status(400).json({ error: "Pilih kategori pekerjaan terlebih dahulu." });
      }
      const chosenCode = String(projectCategory?.workCategory?.code || "").trim().toUpperCase();
      if (finalWorkCategoryId && chosenCode === "GENERAL") {
        return res.status(400).json({
          error: "Kategori General tidak dapat dipilih. Pilih kategori pekerjaan lain.",
        });
      }
    }
    let finalName = name;
    let finalUnit = paymentUnit;

    if (sourceJobTypeId) {
      const jobType = await prisma.jobType.findUnique({
        where: { id: sourceJobTypeId },
      });
      if (!jobType)
        return res
          .status(404)
          .json({ error: "Jenis pekerjaan (master) tidak ditemukan." });
      const scopeError = validateJobTypeForProject(
        jobType,
        project,
        finalDisciplineLabel,
        ahspDiscipline,
        finalWorkCategoryId,
      );
      if (scopeError) return res.status(400).json({ error: scopeError });
      finalName = jobType.name;
      finalUnit = jobType.paymentUnit;
    } else if (!isHeaderOnly) {
      if (!name || !paymentUnit) {
        return res.status(400).json({
          error:
            'Field "name" dan "paymentUnit" wajib diisi untuk item custom.',
        });
      }
    } else if (!name) {
      return res
        .status(400)
        .json({ error: 'Field "name" wajib diisi untuk header.' });
    }

    const breakdownRows = isHeaderOnly ? [] : buildBreakdownRows(breakdowns);

    const totalVolume = sumBreakdownSubtotals(breakdownRows);

    // Baris baru selalu masuk paling bawah pada scope-nya (project + induk +
    // grup). Tanpa ini `order` jatuh ke default 0 sehingga baris baru tampil
    // di posisi kedua, bukan terakhir.
    const orderAgg = await prisma.bvItem.aggregate({
      where: {
        projectId,
        parentBvItemId: parentBvItemId || null,
        groupId: finalGroupId || null,
      },
      _max: { order: true },
    });
    const nextOrder = (orderAgg._max.order ?? -1) + 1;

    const bvItem = await prisma.bvItem.create({
      data: {
        projectId,
        groupId: finalGroupId,
        parentBvItemId: parentBvItemId || null,
        order: nextOrder,
        isHeaderOnly: !!isHeaderOnly,
        sourceJobTypeId: sourceJobTypeId || null,
        name: finalName,
        keterangan: keterangan || null,
        paymentUnit: isHeaderOnly ? finalUnit || null : finalUnit,
        ecommerceLink: ecommerceLink || null,
        nameEcommerceLink: nameEcommerceLink || null,
        disciplineLabel: finalDisciplineLabel,
        workCategoryId: finalWorkCategoryId,
        workSubCategoryId: finalWorkSubCategoryId,
        totalVolume,
        breakdowns: { create: breakdownRows },
      },
      include: {
        breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] },
        sourceJobType: true,
        workCategory: true,
        workSubCategory: true,
        children: { include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } } },
      },
    });

    res
      .status(201)
      .json({ message: "Item BV berhasil ditambahkan", data: bvItem });
  } catch (error) {
    console.error("Error Create BvItem:", error);
    if (error instanceof TypeError) {
      return res.status(400).json({ error: error.message });
    }
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});
/** GET /projects/:projectId/bv-items */
router.get("/projects/:projectId/bv-items", verifyToken, async (req, res) => {
  try {
    // GET = baca. Template PELAKSANA bv:MANAGE boleh baca (guard tulis tetap via authorizeRoles di PUT/POST/DELETE).
    // ensureBvRole khusus mutasi — jangan blokir baca di sini.
    const { projectId } = req.params;
    // Include minimal: relasi hanya diambil kolom yang dipakai UI/withStatus.
    // Versi lama memakai `true` (seluruh baris) sehingga payload BV membengkak
    // ~3.3 KB per baris; field di bawah ini cukup untuk tabel, filter, status
    // link, dan modal edit.
    const bvInclude = {
      breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] },
      linkedRabItem: {
        select: {
          id: true, parentId: true, groupId: true, name: true, volume: true,
          // `order` wajib ada: dipakai menandai baris yang posisinya belum
          // disinkronkan ke RAB (status BELUM_SINKRON / kuning).
          order: true,
          paymentUnit: true, isHeaderOnly: true, sourceJobTypeId: true,
          workCategoryId: true, workSubCategoryId: true, discipline: true,
        },
      },
      parentBvItem: { select: { linkedRabItemId: true } },
      sourceJobType: {
        select: { id: true, name: true, reference: true, paymentUnit: true, grade: true },
      },
      workCategory: { select: { id: true, code: true, name: true } },
      workSubCategory: { select: { id: true, code: true, name: true } },
    };

    const items = await prisma.bvItem.findMany({
      where: { projectId, parentBvItemId: null },
      include: {
        ...bvInclude,
        children: {
          include: bvInclude,
          orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        },
      },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    const result = tandaiPosisiBeda(items.map(withStatus));
    res.json(req.user?.role === "OWNER" ? result : result.map(redactLinkedSelling));
  } catch (error) {
    console.error("Error List BvItem:", error);
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

/** PUT /bv-items/:id — edit dimensi/breakdown (jalur SATU-SATUNYA untuk ubah volume) */
router.put(
  "/bv-items/:id",
  verifyToken,
  authorizeRoles(...BV_MUTATION_ROLES),
  async (req, res) => {
  try {
    const { id } = req.params;
    const {
      sourceJobTypeId,
      name,
      keterangan,
      paymentUnit,
      groupId,
      ecommerceLink,
      nameEcommerceLink,
      breakdowns,
      parentBvItemId,
      isHeaderOnly,
      disciplineLabel,
      ahspDiscipline,
      workCategoryId,
      workSubCategoryId,
    } = req.body;

    const existing = await prisma.bvItem.findUnique({
      where: { id },
      include: {
        breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] },
        linkedRabItem: { select: { discipline: true } },
      },
    });
    if (!existing)
      return res.status(404).json({ error: "Item BV tidak ditemukan." });

    // Approval state is authoritative for every BV edit.
    await assertProjectEditable(prisma, existing.projectId);

    const finalIsHeaderOnly =
      isHeaderOnly !== undefined
        ? (() => {
            if (typeof isHeaderOnly !== "boolean") {
              throw new TypeError("isHeaderOnly harus berupa boolean.");
            }
            return isHeaderOnly;
          })()
        : existing.isHeaderOnly;

    // validasi groupId, samain pola POST
    if (groupId) {
      const group = await prisma.rabGroup.findUnique({
        where: { id: groupId },
      });
      if (!group)
        return res
          .status(404)
          .json({ error: "Group/Sub-Group tidak ditemukan." });
      if (group.projectId !== existing.projectId)
        return res
          .status(400)
          .json({ error: "Group bukan milik project ini." });
    }

    // validasi parentBvItemId, samain pola POST
    let finalGroupId = groupId !== undefined ? groupId || null : undefined;
    let selectedParent = null;
    if (parentBvItemId) {
      const parentCheck = await validateBvParent(id, parentBvItemId, existing.projectId);
      if (parentCheck.error) {
        return res.status(parentCheck.status || 400).json({ error: parentCheck.error });
      }
      selectedParent = parentCheck.parent;

      if (groupId === undefined) {
        finalGroupId = selectedParent.groupId;
      }
    } else if (parentBvItemId === undefined && existing.parentBvItemId) {
      selectedParent = await prisma.bvItem.findUnique({
        where: { id: existing.parentBvItemId },
      });
    }

    const requestedDisciplineLabel = selectedParent
      ? selectedParent.disciplineLabel
      : disciplineLabel !== undefined
        ? disciplineLabel
        : existing.disciplineLabel;
    const finalWorkCategoryId = selectedParent
      ? selectedParent.workCategoryId || null
      : workCategoryId !== undefined
        ? workCategoryId || null
        : existing.workCategoryId || null;
    const finalDisciplineLabel = disciplineLabelForCategory(
      finalWorkCategoryId,
      requestedDisciplineLabel,
    );
    const classificationTouched = workCategoryId !== undefined
      || workSubCategoryId !== undefined
      || (parentBvItemId !== undefined && (parentBvItemId || null) !== (existing.parentBvItemId || null))
      || (isHeaderOnly !== undefined && finalIsHeaderOnly !== existing.isHeaderOnly);
    const requestedWorkSubCategoryId = finalIsHeaderOnly
      ? null
      : workSubCategoryId;
    const editProject = await prisma.project.findUnique({
      where: { id: existing.projectId },
      include: { workCategories: { include: { workCategory: true } } },
    });
    const projectHasCategories = (editProject?.workCategories || []).length > 0;
    const classification = await resolveBvClassification(prisma, {
      isHeaderOnly: finalIsHeaderOnly,
      parent: selectedParent,
      existing,
      workCategoryId: finalWorkCategoryId,
      workSubCategoryId: requestedWorkSubCategoryId,
      isEdit: true,
      classificationTouched,
      projectHasCategories,
    });
    const finalWorkSubCategoryId = classification.workSubCategoryId;

    const typeChange =
      existing.linkedRabItemId &&
      isHeaderOnly !== undefined &&
      finalIsHeaderOnly !== existing.isHeaderOnly;
    if (typeChange) {
      return res.status(409).json({
        error: "Item BV sudah terhubung ke RAB. Unlink dahulu sebelum mengubah tipe header/item.",
      });
    }

    if (parentBvItemId) {
      const childCount = await prisma.bvItem.count({ where: { parentBvItemId: id } });
      if (childCount > 0) {
        return res.status(400).json({
          error: "Item BV yang sudah memiliki anak tidak dapat dipindah menjadi anak.",
        });
      }
    }

    const structuralChange =
      existing.linkedRabItemId &&
      ((parentBvItemId !== undefined && (parentBvItemId || null) !== (existing.parentBvItemId || null)) ||
        (finalGroupId !== undefined && (finalGroupId || null) !== (existing.groupId || null)));
    if (structuralChange) {
      return res.status(409).json({
        error: "Item BV sudah terhubung ke RAB. Unlink dahulu sebelum mengubah induk atau group.",
      });
    }

    let finalName = existing.name;
    let finalUnit = existing.paymentUnit;
    let finalSourceId = existing.sourceJobTypeId;

    if (sourceJobTypeId !== undefined) {
      if (sourceJobTypeId) {
        const jobType = await prisma.jobType.findUnique({
          where: { id: sourceJobTypeId },
        });
        if (!jobType)
          return res
            .status(404)
            .json({ error: "Jenis pekerjaan (master) tidak ditemukan." });
        const project = editProject;
        const activeCategory = finalWorkCategoryId
          ? project.workCategories.find((entry) =>
              entry.workCategoryId === finalWorkCategoryId && entry.isActive,
            )
          : null;
        if (finalWorkCategoryId && !activeCategory) {
          return res.status(400).json({ error: "Kategori pekerjaan tidak aktif pada project." });
        }
        const scopeError = validateJobTypeForProject(
          jobType,
          project,
          finalDisciplineLabel,
          ahspDiscipline,
          finalWorkCategoryId,
        );
        if (scopeError) return res.status(400).json({ error: scopeError });
        finalName = jobType.name;
        finalUnit = jobType.paymentUnit;
        finalSourceId = sourceJobTypeId;
      } else {
        finalSourceId = null;
        if (name) finalName = name;
        if (paymentUnit) finalUnit = paymentUnit;
      }
    } else if (!existing.sourceJobTypeId) {
      if (name !== undefined) finalName = name;
      if (paymentUnit !== undefined) finalUnit = paymentUnit;
    }

    // validasi name wajib buat header custom, samain pola POST
    if (finalIsHeaderOnly && !finalSourceId && !finalName) {
      return res
        .status(400)
        .json({ error: 'Field "name" wajib diisi untuk header.' });
    }

    let totalVolume = Number(existing.totalVolume);
    let breakdownUpdate;

    if (isHeaderOnly !== undefined && finalIsHeaderOnly && !Array.isArray(breakdowns)) {
      totalVolume = 0;
      breakdownUpdate = { deleteMany: {} };
    }

    if (
      isHeaderOnly !== undefined &&
      !finalIsHeaderOnly &&
      existing.isHeaderOnly &&
      !Array.isArray(breakdowns)
    ) {
      return res.status(400).json({
        error: "Item non-header wajib memiliki minimal 1 baris breakdown dimensi.",
      });
    }

    if (Array.isArray(breakdowns)) {
      if (!finalIsHeaderOnly && breakdowns.length === 0) {
        return res.status(400).json({
          error:
            "Minimal harus ada 1 baris breakdown dimensi (kecuali header).",
        });
      }

      // UBAH BARIS INI: Tambahkan finalUnit ke dalam pemanggilan fungsi
      const rows = finalIsHeaderOnly
        ? []
        : buildBreakdownRows(breakdowns, finalUnit);

      totalVolume = sumBreakdownSubtotals(rows);
      breakdownUpdate = { deleteMany: {}, create: rows };
    }

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.bvItem.update({
        where: { id },
        data: {
          name: finalName,
          paymentUnit: finalIsHeaderOnly ? finalUnit || null : finalUnit,
          sourceJobTypeId: finalSourceId,
          ...(keterangan !== undefined ? { keterangan } : {}),
          ...(parentBvItemId !== undefined
            ? { parentBvItemId: parentBvItemId || null }
            : {}),
          ...(isHeaderOnly !== undefined
            ? { isHeaderOnly: finalIsHeaderOnly }
            : {}),
          ...(finalGroupId !== undefined ? { groupId: finalGroupId } : {}),
          ...(disciplineLabel !== undefined || workCategoryId !== undefined || selectedParent
            ? { disciplineLabel: finalDisciplineLabel }
            : {}),
          ...(ecommerceLink !== undefined ? { ecommerceLink } : {}),
          ...(nameEcommerceLink !== undefined ? { nameEcommerceLink } : {}),
          ...(workCategoryId !== undefined || selectedParent
            ? { workCategoryId: finalWorkCategoryId }
            : {}),
          ...(classificationTouched
            ? { workSubCategoryId: finalWorkSubCategoryId }
            : {}),
          totalVolume,
          ...(breakdownUpdate ? { breakdowns: breakdownUpdate } : {}),
        },
        include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] }, sourceJobType: true },
      });

      // A linked non-header leaf owns its RAB row's classification. Any change
      // to its category/subcategory is mirrored in the same transaction so
      // drift cannot appear as synchronized data.
      const linkedPatch = linkedRabClassificationPatch(existing, classification);
      if (linkedPatch) {
        await tx.rabItem.update({
          where: { id: linkedPatch.id },
          data: {
            workCategoryId: linkedPatch.workCategoryId,
            workSubCategoryId: linkedPatch.workSubCategoryId,
            discipline: linkedPatch.discipline,
          },
        });
      }

      if ((disciplineLabel !== undefined || workCategoryId !== undefined) && !selectedParent) {
        const finalLabel = finalDisciplineLabel;
        const subtreeIds = await collectBvSubtreeIds(tx, [id]);
        const descendantIds = subtreeIds.filter((subtreeId) => subtreeId !== id);
        if (descendantIds.length > 0) {
          await tx.bvItem.updateMany({
            where: { id: { in: descendantIds } },
            data: { disciplineLabel: finalLabel },
          });
        }

        const affectedBvItems = await tx.bvItem.findMany({
          where: {
            id: { in: [id, ...subtreeIds] },
            linkedRabItemId: { not: null },
          },
          select: { linkedRabItemId: true, workCategoryId: true },
        });
        const rabIds = affectedBvItems.map((item) => item.linkedRabItemId).filter(Boolean);
        if (rabIds.length > 0) {
          await tx.rabItem.updateMany({
            where: { id: { in: rabIds } },
            data: { discipline: finalLabel === "GENERAL" ? null : finalLabel },
          });
        }
      }

      // A root item owns its whole subtree's category. Only an actual category
      // change cascades to descendants and their linked RAB rows, clearing
      // now-invalid descendant subcategories so they must be reclassified. The
      // root's own row was already written above (header: null subcategory;
      // leaf: validated subcategory, mirrored to its RAB row by linkedPatch).
      const rootCategoryChanged = !selectedParent
        && workCategoryId !== undefined
        && finalWorkCategoryId !== (existing.workCategoryId || null);
      if (rootCategoryChanged) {
        const subtreeIds = await collectBvSubtreeIds(tx, [id]);
        const descendantIds = subtreeIds.filter((descendantId) => descendantId !== id);
        if (descendantIds.length > 0) {
          await tx.bvItem.updateMany({
            where: { id: { in: descendantIds } },
            data: {
              disciplineLabel: finalWorkCategoryId ? null : finalDisciplineLabel,
              workCategoryId: finalWorkCategoryId,
              workSubCategoryId: null,
            },
          });
        }
        // Headers keep no subcategory of their own, so their linked RAB row is
        // updated here; a leaf's own RAB row is handled by linkedPatch.
        const rabTargetIds = finalIsHeaderOnly ? [id, ...descendantIds] : descendantIds;
        if (rabTargetIds.length > 0) {
          const affectedBvItems = await tx.bvItem.findMany({
            where: { id: { in: rabTargetIds }, linkedRabItemId: { not: null } },
            select: { linkedRabItemId: true },
          });
          const rabIds = affectedBvItems.map((item) => item.linkedRabItemId).filter(Boolean);
          if (rabIds.length > 0) {
            await tx.rabItem.updateMany({
              where: { id: { in: rabIds } },
              data: {
                workCategoryId: finalWorkCategoryId,
                workSubCategoryId: null,
                discipline: null,
              },
            });
          }
        }
      }

      await recordChange(tx, {
        entityType: "BV_ITEM",
        entityId: id,
        projectId: existing.projectId,
        itemName: saved.name,
        beforeData: existing,
        afterData: saved,
        req,
      });

      return saved;
    }, { timeout: 120000, maxWait: 15000 });

    const responseData = req.user?.role === "OWNER" ? updated : redactSellingFields(updated);
    res.json({ message: "Item BV berhasil diperbarui", data: responseData });
  } catch (error) {
    console.error("Error Update BvItem:", error);
    if (error instanceof TypeError) {
      return res.status(400).json({ error: error.message });
    }
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/** DELETE /bv-items/:id */
router.delete(
  "/bv-items/:id",
  verifyToken,
  authorizeRoles(...BV_MUTATION_ROLES),
  guardBvApproval,
  async (req, res) => {
  try {
    const item = await prisma.bvItem.findUnique({
      where: { id: req.params.id },
      include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
    });
    if (!item) return res.status(404).json({ error: "Item BV tidak ditemukan." });
    if (item.linkedRabItemId) {
      return res.status(409).json({
        error: "Item BV masih terhubung ke RAB. Unlink dahulu sebelum menghapus.",
      });
    }
    const subtreeIds = await collectBvSubtreeIds(prisma, [req.params.id]);
    const linkedItems = await findLinkedBvItems(subtreeIds);
    if (linkedItems.length > 0) {
      return res.status(409).json({
        error: "Item BV atau turunannya masih terhubung ke RAB/group. Unlink dahulu sebelum menghapus.",
      });
    }

    const allItems = await prisma.bvItem.findMany({
      where: { id: { in: subtreeIds } },
      include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    if (allItems.length > 1) {
      await recordBulkDelete(prisma, {
        entityType: "BV_ITEM",
        projectId: item.projectId,
        itemName: `${item.name || "Item BV"} (dan ${allItems.length - 1} sub-item)`,
        items: allItems,
        req,
      });
    } else {
      await recordDelete(prisma, {
        entityType: "BV_ITEM",
        entityId: item.id,
        projectId: item.projectId,
        itemName: item.name,
        beforeData: { items: allItems },
        req,
      });
    }

    await prisma.bvItem.deleteMany({ where: { id: { in: subtreeIds } } });
    res.json({ message: "Item BV berhasil dihapus." });
  } catch (error) {
    if (error.code === "P2025")
      return res.status(404).json({ error: "Item BV tidak ditemukan." });
    console.error("Error Delete BvItem:", error);
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

router.delete(
  "/bv-items-bulk",
  verifyToken,
  authorizeRoles(...BV_MUTATION_ROLES),
  guardBvApproval,
  async (req, res) => {
  try {
    // Menangkap array ID dari frontend
    const { itemIds } = req.body;

    if (!itemIds || !Array.isArray(itemIds) || itemIds.length === 0) {
      return res
        .status(400)
        .json({ error: "Tidak ada item yang dipilih untuk dihapus." });
    }

    const uniqueItemIds = [...new Set(itemIds)];
    const existing = await prisma.bvItem.findMany({
      where: { id: { in: uniqueItemIds } },
      select: { id: true, linkedRabItemId: true },
    });
    if (existing.length !== uniqueItemIds.length) {
      return res.status(404).json({ error: "Sebagian item BV tidak ditemukan." });
    }
    if (existing.some((item) => item.linkedRabItemId)) {
      return res.status(409).json({
        error: "Sebagian item BV masih terhubung ke RAB. Unlink dahulu sebelum menghapus.",
      });
    }

    const subtreeIds = await collectBvSubtreeIds(prisma, uniqueItemIds);
    const linkedItems = await findLinkedBvItems(subtreeIds);
    if (linkedItems.length > 0) {
      return res.status(409).json({
        error: "Sebagian item BV atau turunannya masih terhubung ke RAB/group. Unlink dahulu sebelum menghapus.",
      });
    }

    const allItems = await prisma.bvItem.findMany({
      where: { id: { in: subtreeIds } },
      include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    await recordBulkDelete(prisma, {
      entityType: "BV_ITEM",
      projectId: allItems[0]?.projectId || existing[0]?.projectId,
      items: allItems,
      req,
    });

    // Eksekusi hapus massal untuk seluruh subtree
    const deleted = await prisma.bvItem.deleteMany({
      where: {
        id: { in: subtreeIds },
      },
    });

    res.json({
      message: `${deleted.count} Item BV berhasil dihapus secara massal.`,
    });
  } catch (error) {
    console.error("Error Bulk Delete BV:", error);
    res
      .status(500)
      .json({ error: error.message || "Gagal menghapus data massal." });
  }
});

/**
 * POST /bv-items-bulk/clone — Deep copy item BV terpilih (F-01)
 * Menyalin data item, baris breakdowns, dan anak-anaknya secara rekursif.
 * Status hasil clone selalu UNLINKED (tidak menunjuk linkedRabItemId asal).
 */
router.post(
  "/bv-items-bulk/clone",
  verifyToken,
  authorizeRoles(...BV_MUTATION_ROLES),
  guardBvApproval,
  async (req, res) => {
    try {
      const { itemIds } = req.body;
      if (!Array.isArray(itemIds) || itemIds.length === 0) {
        return res.status(400).json({ error: "Pilih minimal 1 item BV untuk diduplikasi." });
      }

      const uniqueIds = [...new Set(itemIds)];
      const sourceItems = await prisma.bvItem.findMany({
        where: { id: { in: uniqueIds } },
        include: {
          breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] },
          children: {
            include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
            orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          },
        },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });

      if (sourceItems.length === 0) {
        return res.status(404).json({ error: "Item BV yang dipilih tidak ditemukan." });
      }

      const clonedIds = [];

      await prisma.$transaction(async (tx) => {
        for (const item of sourceItems) {
          // Ambil max order di scope project & parent yang sama agar clone diletakkan setelahnya
          const maxOrderAgg = await tx.bvItem.aggregate({
            where: {
              projectId: item.projectId,
              parentBvItemId: item.parentBvItemId || null,
            },
            _max: { order: true },
          });
          const nextOrder = (maxOrderAgg._max.order ?? item.order) + 1;

          // Siapkan baris breakdown bersih
          const clonedBreakdowns = (item.breakdowns || []).map((b, bIdx) => ({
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
            order: bIdx,
          }));

          const clonedItem = await tx.bvItem.create({
            data: {
              projectId: item.projectId,
              groupId: item.groupId,
              parentBvItemId: item.parentBvItemId,
              isHeaderOnly: item.isHeaderOnly,
              sourceJobTypeId: item.sourceJobTypeId,
              name: item.name ? `${item.name} (Salinan)` : "Salinan Item BV",
              keterangan: item.keterangan,
              paymentUnit: item.paymentUnit,
              disciplineLabel: item.disciplineLabel,
              workCategoryId: item.workCategoryId,
              workSubCategoryId: item.workSubCategoryId,
              totalVolume: item.totalVolume,
              ecommerceLink: item.ecommerceLink,
              nameEcommerceLink: item.nameEcommerceLink,
              order: nextOrder,
              linkedRabItemId: null, // Aturan keamanan: hasil clone unlinked
              breakdowns: { create: clonedBreakdowns },
            },
          });

          clonedIds.push(clonedItem.id);

          // Salin children (jika item adalah header yang menaungi anak)
          if (Array.isArray(item.children) && item.children.length > 0) {
            for (let cIdx = 0; cIdx < item.children.length; cIdx++) {
              const child = item.children[cIdx];
              const childBreakdowns = (child.breakdowns || []).map((b, bIdx) => ({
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
                order: bIdx,
              }));

              await tx.bvItem.create({
                data: {
                  projectId: child.projectId,
                  groupId: child.groupId,
                  parentBvItemId: clonedItem.id, // Relasikan ke parent klon
                  isHeaderOnly: child.isHeaderOnly,
                  sourceJobTypeId: child.sourceJobTypeId,
                  name: child.name ? `${child.name} (Salinan)` : "Salinan Child BV",
                  keterangan: child.keterangan,
                  paymentUnit: child.paymentUnit,
                  disciplineLabel: child.disciplineLabel,
                  workCategoryId: child.workCategoryId,
                  workSubCategoryId: child.workSubCategoryId,
                  totalVolume: child.totalVolume,
                  ecommerceLink: child.ecommerceLink,
                  nameEcommerceLink: child.nameEcommerceLink,
                  order: cIdx,
                  linkedRabItemId: null,
                  breakdowns: { create: childBreakdowns },
                },
              });
            }
          }
        }
      }, { timeout: 120000, maxWait: 15000 });

      res.status(201).json({
        message: `Berhasil menduplikasi ${sourceItems.length} item BV beserta relasinya.`,
        clonedIds,
      });
    } catch (error) {
      console.error("Error Clone Bulk BV:", error);
      res.status(500).json({ error: error.message || "Gagal menduplikasi item BV." });
    }
  }
);

/**
 * PATCH /projects/:projectId/bv-items/reorder — Simpan urutan drag-and-drop (F-02)
 * Body: { items: [{ id, order, parentBvItemId?, groupId? }] }
 *
 * Mendukung dua jenis perpindahan:
 *  - dalam group yang sama: hanya `order` yang berubah
 *  - antar group: `groupId` ikut berubah, dan item RAB yang sudah ter-link
 *    disinkronkan (groupId + order) supaya struktur BV dan RAB tetap sejalan.
 */
router.patch(
  "/projects/:projectId/bv-items/reorder",
  verifyToken,
  authorizeRoles(...BV_MUTATION_ROLES),
  guardBvApproval,
  async (req, res) => {
    try {
      const { projectId } = req.params;
      const { items } = req.body;

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: "Payload items urutan wajib berupa array." });
      }

      const ids = items.map((it) => it.id);
      const existing = await prisma.bvItem.findMany({
        where: { id: { in: ids }, projectId },
        select: { id: true, groupId: true, parentBvItemId: true, linkedRabItemId: true },
      });
      const byId = new Map(existing.map((row) => [row.id, row]));

      await prisma.$transaction(async (tx) => {
        for (const it of items) {
          const current = byId.get(it.id);
          if (!current) continue;

          const nextGroupId =
            it.groupId !== undefined ? it.groupId || null : current.groupId ?? null;

          await tx.bvItem.updateMany({
            where: { id: it.id, projectId },
            data: {
              order: Number(it.order) || 0,
              ...(it.parentBvItemId !== undefined
                ? { parentBvItemId: it.parentBvItemId || null }
                : {}),
              ...(it.groupId !== undefined ? { groupId: nextGroupId } : {}),
            },
          });

          // Sinkronkan group RAB bila item sudah ter-link dan pindah group.
          // Urutan (`order`) sengaja TIDAK diikutkan di sini: perpindahan posisi
          // harus tampil sebagai BELUM_SINKRON (kuning) supaya pengguna yang
          // memutuskan kapan menekan Sync.
          if (current.linkedRabItemId && it.groupId !== undefined) {
            await tx.rabItem.updateMany({
              where: { id: current.linkedRabItemId, projectId },
              data: { groupId: nextGroupId },
            });
          }

          // Anak ikut pindah group bersama induknya.
          if (it.groupId !== undefined) {
            const children = await tx.bvItem.findMany({
              where: { parentBvItemId: it.id, projectId },
              select: { id: true, linkedRabItemId: true },
            });
            for (const child of children) {
              await tx.bvItem.updateMany({
                where: { id: child.id },
                data: { groupId: nextGroupId },
              });
              if (child.linkedRabItemId) {
                await tx.rabItem.updateMany({
                  where: { id: child.linkedRabItemId, projectId },
                  data: { groupId: nextGroupId },
                });
              }
            }
          }
        }

        // Rapikan `order` per scope (groupId + parentBvItemId) menjadi 0..n-1.
        // Nilai `order` kembar membuat urutan berubah sendiri setiap reload,
        // karena Postgres mengembalikan baris seri dalam urutan tak tentu.
        const scopeKey = (groupId, parentId) => `${groupId || "null"}::${parentId || "null"}`;
        const scopes = new Set();
        for (const it of items) {
          const current = byId.get(it.id);
          if (!current) continue;
          const nextGroupId = it.groupId !== undefined ? it.groupId || null : current.groupId ?? null;
          const nextParentId = it.parentBvItemId !== undefined ? it.parentBvItemId || null : current.parentBvItemId ?? null;
          scopes.add(scopeKey(nextGroupId, nextParentId));
          scopes.add(scopeKey(current.groupId, current.parentBvItemId));
        }

        for (const scope of scopes) {
          const [rawGroupId, rawParentId] = scope.split("::");
          const groupId = rawGroupId === "null" ? null : rawGroupId;
          const parentBvItemId = rawParentId === "null" ? null : rawParentId;
          const scopeRows = await tx.bvItem.findMany({
            where: { projectId, groupId, parentBvItemId },
            select: { id: true, order: true, linkedRabItemId: true },
            orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          });
          for (let index = 0; index < scopeRows.length; index += 1) {
            const row = scopeRows[index];
            if (row.order !== index) {
              await tx.bvItem.update({ where: { id: row.id }, data: { order: index } });
            }
            // RabItem.order tidak disentuh: posisi RAB baru berubah setelah
            // pengguna menekan Sync (baris tampil kuning sebagai penanda).
          }
        }
      }, { timeout: 120000, maxWait: 15000 });

      // Rapikan juga scope RAB (bukan hanya BV): baris RAB non-link / sisa
      // parkir -1 tidak ikut ternomori oleh loop di atas, sehingga nilainya
      // kembar dan urutannya bisa berubah sendiri saat reload.
      await normalizeRabOrderScopes(prisma, projectId).catch((err) => {
        console.error("Normalize RAB order (reorder BV) gagal:", err.message);
      });

      res.json({ message: "Urutan baris BV berhasil disimpan." });
    } catch (error) {
      console.error("Error Reorder BV Items:", error);
      res.status(500).json({ error: error.message || "Gagal menyimpan urutan baris BV." });
    }
  }
);

// ===========================================================================
// HELPER STRUKTUR — dipakai endpoint link & sync (single maupun massal)
//
// Masalah yang ditutup di sini:
//  1. Anak BV yang induknya belum ter-link dulu selalu jadi baris yatim di
//     RAB ( parentId null ) -> tampil lepas, tidak di bawah headernya.
//  2. Reposisi anak memakai rumus parent.order + 1 untuk SEMUA anak, jadi
//     kalau satu induk punya >1 anak, order-nya bentrok dan urutannya acak.
// ===========================================================================

/**
 * Pastikan seluruh garis induk (ancestor) sebuah item BV sudah punya pasangan
 * RAB. Induk yang belum terlink dibuatkan "cangkang header" lebih dulu (harga
 * 0, isHeaderOnly true) supaya anak tidak pernah kehilangan headernya.
 * Mengembalikan id RAB milik induk langsung.
 */
async function ensureRabGroupForBv(tx, bvItem) {
  if (bvItem.groupId) return bvItem.groupId;

  if (bvItem.parentBvItemId) {
    const parent = await tx.bvItem.findUnique({
      where: { id: bvItem.parentBvItemId },
      // `projectId` & `name` WAJIB ikut: fungsi ini rekursif dan dipakai untuk
      // membuat RabGroup baru (butuh projectId). Tanpa dua field ini,
      // `rabGroup.create({ projectId: undefined })` gagal dengan
      // PrismaClientValidationError.
      select: {
        id: true,
        projectId: true,
        name: true,
        groupId: true,
        linkedGroupId: true,
        parentBvItemId: true,
      },
    });
    if (parent) {
      const parentGroupId = parent.linkedGroupId || await ensureRabGroupForBv(tx, parent);
      if (parentGroupId) {
        if (!bvItem.groupId) {
          await tx.bvItem.update({ where: { id: bvItem.id }, data: { groupId: parentGroupId } });
        }
        return parentGroupId;
      }
    }
  }

  if (bvItem.linkedGroupId) {
    if (!bvItem.groupId) {
      await tx.bvItem.update({ where: { id: bvItem.id }, data: { groupId: bvItem.linkedGroupId } });
    }
    return bvItem.linkedGroupId;
  }

  const lastGroup = await tx.rabGroup.findFirst({
    where: { projectId: bvItem.projectId, parentId: null },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  const group = await tx.rabGroup.create({
    data: {
      projectId: bvItem.projectId,
      name: bvItem.name || "Pekerjaan BV",
      order: lastGroup ? lastGroup.order + 1 : 0,
    },
  });
  await tx.bvItem.update({
    where: { id: bvItem.id },
    data: { linkedGroupId: group.id, groupId: group.id },
  });
  return group.id;
}

async function pastikanIndukTerlink(tx, bvItem) {
  if (!bvItem.parentBvItemId) return null;

  const parent = await tx.bvItem.findUnique({
    where: { id: bvItem.parentBvItemId },
  });
  if (!parent) return null;
  const inheritedGroupId = await ensureRabGroupForBv(tx, parent);
  if (parent.linkedRabItemId) return parent.linkedRabItemId;

  // naik dulu ke atas: kakek harus ada sebelum bapak dibuat
  const grandParentRabId = await pastikanIndukTerlink(tx, parent);
  const shellGroupId = parent.groupId || inheritedGroupId || null;

  const last = await tx.rabItem.findFirst({
    where: { projectId: parent.projectId, groupId: shellGroupId },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  const proj = await tx.project.findUnique({
    where: { id: parent.projectId },
    select: { discipline: true, grade: true, sipilGrade: true, interiorGrade: true, ohDefinitions: true },
  });
  const shellOhDefinitions = normalizeOhDefinitions(proj?.ohDefinitions);

  const shell = await tx.rabItem.create({
    data: {
      projectId: parent.projectId,
      groupId: shellGroupId,
      parentId: grandParentRabId,
      name: parent.name,
      paymentUnit: parent.paymentUnit || "-",
      volume: Number(parent.totalVolume) || 0,
      isHeaderOnly: true,
      discipline: parent.workCategoryId ? null : disciplineForRab(parent),
      workCategoryId: parent.workCategoryId || null,
      workSubCategoryId: null,
      grade: gradeForBv(parent, proj),
      operationalPercent: 0,
      wastePercent: 0,
      profitPercent: 0,
      overheadPercent: 0,
      ohComponents: shellOhDefinitions.map((definition) => ({ ...definition, percent: 0 })),
      rapUnitPrice: 0,
      rapTotalPrice: 0,
      rabUnitPrice: 0,
      rabTotalPrice: 0,
      sourceJobTypeId: parent.sourceJobTypeId || null,
      order: last ? last.order + 1 : 0,
    },
  });

  await tx.bvItem.update({
    where: { id: parent.id },
    data: { linkedRabItemId: shell.id, isHeaderOnly: true },
  });

  if (grandParentRabId) {
    const gpBv = await tx.bvItem.findUnique({
      where: { id: parent.parentBvItemId },
      select: { id: true },
    });
    if (gpBv) await rapikanAnak(tx, gpBv.id);
  }

  return shell.id;
}

/**
 * Susun ulang SEMUA anak terlink dari satu induk BV: tempel parentId-nya ke
 * header RAB induk, lalu beri order berurutan tepat di bawah header
 * (parent.order + 1, +2, +3 ...) sesuai urutan dibuat. Induk otomatis jadi
 * header. Dipakai setelah link/sync supaya posisi anak selalu ikut headernya.
 */
async function rapikanAnak(tx, indukBvId) {
  const induk = await tx.bvItem.findUnique({
    where: { id: indukBvId },
    select: { linkedRabItemId: true, id: true },
  });
  if (!induk?.linkedRabItemId) return;

  const header = await tx.rabItem.findUnique({
    where: { id: induk.linkedRabItemId },
    select: { id: true, order: true, groupId: true, projectId: true },
  });
  if (!header) return;

  const anak = await tx.bvItem.findMany({
    where: { parentBvItemId: induk.id, linkedRabItemId: { not: null } },
    select: { linkedRabItemId: true },
    // Anak mengikuti urutan drag-and-drop BV, bukan urutan pembuatan.
    orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  if (anak.length === 0) return;

  const idAnak = anak.map((a) => a.linkedRabItemId).filter(Boolean);

  // tandai header supaya barisnya jadi induk, bukan item ber-harga
  await tx.rabItem.update({
    where: { id: header.id },
    data: { isHeaderOnly: true },
  });

  // parkir dulu anak-anaknya biar tidak dihitung saat menggeser
  await tx.rabItem.updateMany({
    where: { id: { in: idAnak } },
    data: { parentId: header.id, order: -1 },
  });

  // ruang kosongkan di bawah header sebanyak jumlah anak
  await tx.rabItem.updateMany({
    where: {
      projectId: header.projectId,
      groupId: header.groupId ?? null,
      order: { gte: header.order + 1 },
      id: { notIn: [header.id, ...idAnak] },
    },
    data: { order: { increment: idAnak.length } },
  });

  // tempatkan berurutan: header+1, header+2, dst
  for (let i = 0; i < idAnak.length; i++) {
    await tx.rabItem.update({
      where: { id: idAnak[i] },
      data: { order: header.order + 1 + i },
    });
  }
}

/**
 * Hitung posisi `RabItem.order` untuk sebuah BvItem yang baru akan di-link,
 * berdasarkan urutan tampil BV (`BvItem.order`) di antara saudara-saudaranya.
 *
 * PENTING: saudara dibatasi pada scope yang SAMA (project + group + induk).
 * `RabItem.order` hanya berlaku relatif di dalam grupnya, jadi membandingkan
 * angka order dari grup lain membuat baris selalu "tenggelam" ke bawah
 * (mis. grup kecil 3 baris vs grup lain yang order-nya sampai 9).
 */
async function hitungInsertOrderDariBv(tx, bvItem, finalGroupId) {
  const siblings = await tx.bvItem.findMany({
    where: {
      projectId: bvItem.projectId,
      parentBvItemId: bvItem.parentBvItemId || null,
      groupId: finalGroupId ?? null,
      linkedRabItemId: { not: null },
      id: { not: bvItem.id },
    },
    select: {
      id: true,
      order: true,
      createdAt: true,
      linkedRabItem: { select: { order: true } },
    },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });

  const targetOrder = Number(bvItem.order) || 0;
  const beforeOrders = siblings
    .filter((s) => (Number(s.order) || 0) < targetOrder)
    .map((s) => s.linkedRabItem?.order)
    .filter((o) => typeof o === "number");
  const afterOrders = siblings
    .filter((s) => (Number(s.order) || 0) > targetOrder)
    .map((s) => s.linkedRabItem?.order)
    .filter((o) => typeof o === "number");

  let insertOrder;
  if (beforeOrders.length > 0) insertOrder = Math.max(...beforeOrders) + 1;
  else if (afterOrders.length > 0) insertOrder = Math.min(...afterOrders);
  else {
    const lastItem = await tx.rabItem.findFirst({
      where: { projectId: bvItem.projectId, groupId: finalGroupId },
      orderBy: { order: "desc" },
      select: { order: true },
    });
    insertOrder = lastItem ? lastItem.order + 1 : 0;
  }

  await tx.rabItem.updateMany({
    where: {
      projectId: bvItem.projectId,
      groupId: finalGroupId,
      // Hanya dipakai untuk baris root (anak dirapikan lewat rapikanAnak),
      // jadi scope-nya cukup group + parentId null.
      parentId: null,
      order: { gte: insertOrder },
    },
    data: { order: { increment: 1 } },
  });
  return insertOrder;
}

/**
 * Terapkan posisi BV ke RabItem saat Sync: baris RAB digeser ke posisi yang
 * sama dengan urutan BV di antara saudaranya (bukan sekadar menyalin angka,
 * karena RAB bisa berisi baris manual yang tidak berasal dari BV).
 */
async function terapkanPosisiRab(tx, bvItem, finalGroupId) {
  if (!bvItem.linkedRabItemId) return null;
  const target = await hitungInsertOrderDariBv(tx, bvItem, finalGroupId ?? null);
  await tx.rabItem.update({
    where: { id: bvItem.linkedRabItemId },
    data: { order: target },
  });
  return target;
}

/**
 * Tandai baris BV yang posisinya sudah tidak sama dengan RAB.
 * Pembandingnya urutan relatif antar-saudara (satu group + satu induk), bukan
 * angka mentah, supaya baris manual di RAB tidak membuat semua baris kuning.
 */
function tandaiPosisiBeda(rows) {
  const scopes = new Map();
  const push = (item, parentId) => {
    const key = `${item.groupId || "null"}::${parentId || "null"}`;
    if (!scopes.has(key)) scopes.set(key, []);
    scopes.get(key).push(item);
  };
  rows.forEach((row) => {
    push(row, null);
    (row.children || []).forEach((child) => push(child, row.id));
  });

  for (const list of scopes.values()) {
    const linked = list
      .filter((item) => item.linkedRabItem && Number.isFinite(Number(item.linkedRabItem.order)))
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    // Kalau urutan relatif sudah tidak naik, seluruh baris ter-link di scope
    // itu ditandai — satu baris bergeser berarti pasangannya juga ikut berubah
    // posisi, jadi keduanya perlu di-sync.
    let prev = null;
    let adaYangBeda = false;
    for (const item of linked) {
      const ord = Number(item.linkedRabItem.order);
      if (prev !== null && ord <= prev) adaYangBeda = true;
      prev = prev === null ? ord : Math.max(prev, ord);
    }
    if (adaYangBeda) {
      linked.forEach((item) => { item.linkStatus = "BELUM_SINKRON"; });
    }
  }
  return rows;
}

/** POST /bv-items/:id/sync — update volume RAB sesuai BV terbaru */
router.post("/bv-items/:id/link-to-rab", verifyToken, authorizeRoles("OWNER", "ADMIN", "PERENCANA"), guardBvApproval, async (req, res) => {
  try {
    const { id } = req.params;
    // Tambahkan includeChildren dari req.body
    const {
      rabUnitPrice,
      groupId,
      category,
      reference,
      overhead,
      components,
      includeChildren = false,
      ahspDiscipline,
    } = req.body;
    if (typeof includeChildren !== "boolean") {
      return res.status(400).json({ error: "includeChildren harus berupa boolean." });
    }

    const bvItem = await prisma.bvItem.findUnique({ where: { id } });
    if (!bvItem)
      return res.status(404).json({ error: "Item BV tidak ditemukan." });

    if (groupId) {
      const targetGroup = await prisma.rabGroup.findUnique({
        where: { id: groupId },
        select: { projectId: true },
      });
      if (!targetGroup)
        return res.status(404).json({ error: "Group/Sub-Group tidak ditemukan." });
      if (targetGroup.projectId !== bvItem.projectId)
        return res.status(400).json({ error: "Group bukan milik project item BV." });
    }

    if (bvItem.linkedRabItemId) {
      return res.status(400).json({
        error:
          "Item BV ini sudah pernah di-link ke RAB. Hapus link lama dulu kalau mau link ulang.",
      });
    }

    const vol = Number(bvItem.totalVolume);
    let finalCategory = category || null;
    let finalReference = reference || null;

    const pricing = await computeAhspPricing({
      sourceJobTypeId: bvItem.sourceJobTypeId,
      customComponents: components,
      overheadOverride:
        overhead != null && overhead !== "" ? overhead : undefined,
    });

    if (bvItem.sourceJobTypeId && !pricing) {
      return res
        .status(404)
        .json({ error: "Jenis pekerjaan (master) tidak ditemukan." });
    }

    const rapUnitPrice = pricing.rapUnitPrice;
    const overheadPct = pricing.overheadPct;
    const calculatedRabPrice = pricing.rabUnitPrice;
    const componentRows = pricing.componentRows || [];

    if (bvItem.sourceJobTypeId) {
      finalCategory = category || pricing.jobType.category;
      finalReference = reference || pricing.jobType.reference;
    }

    // ==========================================
    // 3. TENTUKAN HARGA FINAL JUAL & SIMPAN
    // ==========================================
    const finalRabSatuan = calculatedRabPrice;

    const result = await prisma.$transaction(async (tx) => {
      const finalGroupId = groupId || bvItem.groupId || await ensureRabGroupForBv(tx, bvItem);
      let insertOrder;
      let rabParentId = null;

      // --- LOGIKA ORDERING ---
      // Anak tidak boleh jadi yatim: kalau induknya belum ter-link,
      // buat cangkang header RAB untuk induk (dan leluhurnya) lebih dulu.
      if (bvItem.parentBvItemId) {
        rabParentId = await pastikanIndukTerlink(tx, bvItem);
      }

      // Posisi mengikuti urutan tampil BV (BvItem.order), bukan urutan klik.
      // Untuk anak, rapikanAnak() di akhir akan menempatkannya tepat di bawah
      // header sesuai urutan BV, jadi nilai ini hanya titik awal yang aman.
      insertOrder = await hitungInsertOrderDariBv(tx, bvItem, finalGroupId);

      // --- CREATE PARENT DI TABEL RAB ---
      // FIX: discipline dulu tidak pernah diisi (selalu null) walau project punya
      // discipline. Diwarisi dari project supaya filter per-disiplin di FE bekerja.
    const bvProject = await tx.project.findUnique({
        where: { id: bvItem.projectId },
        select: { discipline: true, grade: true, sipilGrade: true, interiorGrade: true, ohDefinitions: true },
      });
      const projectOhDefinitions = normalizeOhDefinitions(bvProject?.ohDefinitions);
      const initialOhComponents = projectOhDefinitions.map((definition) => ({
        ...definition,
        percent: definition.id === "operational" ? overheadPct : 0,
      }));

      const rabItem = await tx.rabItem.create({
        data: {
          projectId: bvItem.projectId,
          groupId: finalGroupId,
          parentId: rabParentId, // <-- Pastikan terhubung ke parent jika ada
          name: bvItem.name,
          paymentUnit: bvItem.paymentUnit || "-",
          category: finalCategory,
          reference: finalReference,
          overheadPercent: overheadPct, // <-- Pastikan overheadPercent
          operationalPercent: overheadPct,
          wastePercent: 0,
          profitPercent: 0,
          ohComponents: initialOhComponents,
          volume: vol,
          isHeaderOnly: bvItem.isHeaderOnly || false,
          discipline: bvItem.workCategoryId
            ? null
            : disciplineForRab(bvItem, ahspDiscipline),
          workCategoryId: bvItem.workCategoryId || null,
          workSubCategoryId: bvItem.workSubCategoryId || null,
          grade: gradeForBv(bvItem, bvProject, ahspDiscipline),

          rapUnitPrice: rapUnitPrice,
          rapTotalPrice: rapUnitPrice * vol,
          rabUnitPrice: finalRabSatuan,
          rabTotalPrice: finalRabSatuan * vol,
          sourceJobTypeId: bvItem.sourceJobTypeId || null,
          order: insertOrder,
          components: componentRows.length > 0 ? { create: componentRows } : undefined,
        },
      });

      // =================================================================
      // 🔥 FITUR BARU: AUTO LINK CHILDREN JIKA DIA PUNYA ANAK 🔥
      // =================================================================
      if (includeChildren) {
        // Cari anak-anak BV yang BELUM di-link
        const unlinkedChildren = await tx.bvItem.findMany({
          where: { parentBvItemId: id, linkedRabItemId: null },
          orderBy: { createdAt: "asc" },
        });

        for (const childBv of unlinkedChildren) {
    const pricing = await computeAhspPricing({
      sourceJobTypeId: childBv.sourceJobTypeId,
      defaultOverheadPct: 10,
    });
    if (childBv.sourceJobTypeId && !pricing) {
      throw new TypeError(`Master AHSP untuk ${childBv.name} tidak ditemukan.`);
    }
    const childRapSatuan = pricing?.rapUnitPrice || 0;
    const childComponents = pricing?.componentRows || [];
    const childOverhead = pricing?.overheadPct || 10;
    const childCategory = pricing?.jobType?.category || finalCategory;
    const childRabSatuan = pricing?.rabUnitPrice || 0;
    const childVol = Number(childBv.totalVolume);

          // Buat item RAB untuk anak
          const childRab = await tx.rabItem.create({
            data: {
              projectId: childBv.projectId,
              groupId: finalGroupId,
              parentId: rabItem.id, // <-- PENTING: Sambungkan ke Parent RAB yg baru dibuat!
              name: childBv.name,
              paymentUnit: childBv.paymentUnit || "-",
              category: childCategory,
              overheadPercent: childOverhead,
              operationalPercent: childOverhead,
              wastePercent: 0,
              profitPercent: 0,
              ohComponents: projectOhDefinitions.map((definition) => ({
                ...definition,
                percent: definition.id === "operational" ? childOverhead : 0,
              })),
              volume: childVol,
              discipline: childBv.workCategoryId
                ? null
                : (childBv.disciplineLabel === "GENERAL" || !childBv.disciplineLabel)
                  ? null
                  : childBv.disciplineLabel,
              workCategoryId: childBv.workCategoryId || null,
              workSubCategoryId: childBv.workSubCategoryId || null,
              grade: gradeForBv(childBv, bvProject),
              rapUnitPrice: childRapSatuan,
              rapTotalPrice: childRapSatuan * childVol,
              rabUnitPrice: childRabSatuan,
              rabTotalPrice: childRabSatuan * childVol,
              sourceJobTypeId: childBv.sourceJobTypeId || null,
              order: -1, // Set -1 dulu sementara, blok di bawah yang akan mengurutkan
              components: childComponents.length > 0 ? { create: childComponents } : undefined,
            },
          });

          // Tandai BV anak sudah di-link
          await tx.bvItem.update({
            where: { id: childBv.id },
            data: { linkedRabItemId: childRab.id },
          });
        }
      }
      // =================================================================

      // --- UPDATE URUTAN DAN PARENT ID UNTUK SEMUA ANAK ---
      // (Termasuk anak yang lama dan anak yang baru saja dibuat di atas)
      // Pakai helper supaya order anak berurutan (header+1, +2, +3), bukan
      // semuanya rebutan di header+1 saat induk punya lebih dari satu anak.
      await rapikanAnak(tx, id);

      // --- UPDATE PARENT BV ITEM ---
      const updatedBv = await tx.bvItem.update({
        where: { id },
        data: { linkedRabItemId: rabItem.id },
      });

      return { rabItem, bvItem: updatedBv };
    }, { timeout: 120000, maxWait: 15000 });

    const responseData = req.user?.role === "OWNER" ? result : redactSellingFields(result);
    // Link baru membuat baris RAB; rapikan order scope supaya tidak kembar
    // dengan baris yang sudah ada (penyebab urutan berubah sendiri).
    await normalizeRabOrderScopes(prisma, result?.rabItem?.projectId).catch((err) => {
      console.error("Normalize RAB order (link BV) gagal:", err.message);
    });
    res
      .status(201)
      .json({ message: "Item BV berhasil di-link ke RAB", data: responseData });
  } catch (error) {
    console.error("Error Link BvItem to Rab:", error);
    if (error instanceof TypeError) {
      return res.status(400).json({ error: error.message });
    }
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

// ==========================================
// BULK ACTION: LINK TO RAB MASSAL
// ==========================================
router.post("/bv-items-bulk/link-to-rab", verifyToken, authorizeRoles("OWNER", "ADMIN", "PERENCANA"), guardBvApproval, async (req, res) => {
  try {
    const { itemIds } = req.body;

    if (!itemIds || !Array.isArray(itemIds) || itemIds.length === 0) {
      return res
        .status(400)
        .json({ error: "Tidak ada item yang dipilih untuk di-link." });
    }

    const uniqueItemIds = [...new Set(itemIds)];
    const allItems = await prisma.bvItem.findMany({
      where: { id: { in: uniqueItemIds } },
      select: { id: true, projectId: true },
    });
    if (allItems.length !== uniqueItemIds.length) {
      return res.status(404).json({ error: "Sebagian item BV tidak ditemukan." });
    }
    if (new Set(allItems.map((item) => item.projectId)).size !== 1) {
      return res.status(400).json({ error: "Bulk link hanya boleh untuk satu project." });
    }

    const results = await prisma.$transaction(async (tx) => {
      let linkedCount = 0;
      const indukTersentuh = new Set();

      // 1. Ambil semua data BV yang diceklis sekaligus, urut tampil BV.
      const bvItemsRaw = await tx.bvItem.findMany({
        where: { id: { in: uniqueItemIds } },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });

      // 2. Pisahkan induk dan anak; induk wajib dibuat lebih dahulu.
      // Di dalam masing-masing kelompok, urutan tetap mengikuti BvItem.order
      // supaya hasil link sama dengan urutan yang terlihat di layar BV.
      const parents = bvItemsRaw.filter((b) => !b.parentBvItemId);
      const children = bvItemsRaw.filter((b) => !!b.parentBvItemId);
      const sortedBvItems = [...parents, ...children];

      for (const bvItem of sortedBvItems) {
        // Lewati jika sudah pernah di-link
        if (bvItem.linkedRabItemId) continue;

        const finalGroupId = bvItem.groupId || await ensureRabGroupForBv(tx, bvItem);

        // 3. Tentukan urutan mengikuti posisi BV di antara saudara-saudaranya
        // yang sudah ter-link (bukan selalu menempel di paling bawah).
        const insertOrder = await hitungInsertOrderDariBv(
          tx,
          bvItem,
          finalGroupId,
        );

        // 4. Siapa "Bapaknya" di tabel RAB — kalau induknya belum ter-link
        // (tidak ikut dicentang), buatkan cangkang header dulu supaya anak
        // tidak jadi baris yatim tanpa header di RAB.
        let rabParentId = null;
        if (bvItem.parentBvItemId) {
          rabParentId = await pastikanIndukTerlink(tx, bvItem);
          if (rabParentId) {
            // induk ini akan dapat anak -> didaftarkan untuk dirapikan di
            // akhir, supaya anak berbaris URUT di bawah header, bukan
            // rebutan satu slot yang sama (order induk)
            indukTersentuh.add(bvItem.parentBvItemId);
          }
        } else {
          // item ini sendiri mungkin induk dari anak yang ikut dicentang
          indukTersentuh.add(bvItem.id);
        }

        // 5. Buat kembarannya di tabel RAB dengan struktur yang utuh
        const bulkProject = await tx.project.findUnique({
          where: { id: bvItem.projectId },
          select: { discipline: true, grade: true, sipilGrade: true, interiorGrade: true, ohDefinitions: true },
        });
        const bulkOhDefinitions = normalizeOhDefinitions(bulkProject?.ohDefinitions);

        const bulkPricing = await computeAhspPricing({
          sourceJobTypeId: bvItem.sourceJobTypeId,
        });
        if (bvItem.sourceJobTypeId && !bulkPricing) {
          throw new TypeError(`Master AHSP untuk ${bvItem.name} tidak ditemukan.`);
        }
        const bulkRapUnitPrice = bulkPricing?.rapUnitPrice || 0;
        const bulkOverheadPct = bulkPricing?.overheadPct || 0;
        const bulkRabUnitPrice = bulkPricing?.rabUnitPrice || 0;
        const bulkComponents = bulkPricing?.componentRows || [];

        const newRab = await tx.rabItem.create({
          data: {
            projectId: bvItem.projectId,
            groupId: finalGroupId,

            // ==========================================
            // 🔥 INI KUNCI AGAR STRUKTUR TIDAK HANCUR 🔥
            // ==========================================
            parentId: rabParentId, // Memastikan Anak menempel tepat di bawah Induknya
            order: insertOrder, // Memastikan posisinya urut ke bawah, bukan rebutan di atas
            // ==========================================

            name: bvItem.name,
            paymentUnit: bvItem.paymentUnit || "-",
            category: bulkPricing?.jobType?.category || null,
            reference: bulkPricing?.jobType?.reference || null,
            volume: Number(bvItem.totalVolume) || 0,
            isHeaderOnly: bvItem.isHeaderOnly || false,
            discipline: bvItem.workCategoryId
              ? null
              : (bvItem.disciplineLabel === "GENERAL" || !bvItem.disciplineLabel)
                ? null
                : bvItem.disciplineLabel,
            workCategoryId: bvItem.workCategoryId || null,
            workSubCategoryId: bvItem.workSubCategoryId || null,
            grade: gradeForBv(bvItem, bulkProject),
            sourceJobTypeId: bvItem.sourceJobTypeId || null,

            overheadPercent: bulkOverheadPct,
            operationalPercent: bulkOverheadPct,
            wastePercent: 0,
            profitPercent: 0,
            ohComponents: bulkOhDefinitions.map((definition) => ({
              ...definition,
              percent: definition.id === "operational" ? bulkOverheadPct : 0,
            })),
            rapUnitPrice: bulkRapUnitPrice,
            rabUnitPrice: bulkRabUnitPrice,
            rapTotalPrice: bulkRapUnitPrice * Number(bvItem.totalVolume),
            rabTotalPrice: bulkRabUnitPrice * Number(bvItem.totalVolume),
            components: bulkComponents.length > 0 ? { create: bulkComponents } : undefined,
          },
        });

        // 6. Tandai item BV bahwa dia sudah di-link
        await tx.bvItem.update({
          where: { id: bvItem.id },
          data: { linkedRabItemId: newRab.id },
        });

        linkedCount++;
      }

      // Perapian akhir: semua anak menempel header + berbaris urut
      // (header.order+1, +2, +3). Tanpa ini, beberapa anak bisa punya
      // order SAMA dengan induknya.
      for (const indukId of indukTersentuh) {
        await rapikanAnak(tx, indukId);
      }

      return linkedCount;
    }, { timeout: 120000, maxWait: 15000 });

    res.json({
      message: `${results} Item BV berhasil di-link ke RAB dengan struktur yang rapi!`,
    });
  } catch (error) {
    console.error("Error Bulk Link to RAB:", error);
    if (error instanceof TypeError) {
      return res.status(400).json({ error: error.message });
    }
    res
      .status(500)
      .json({ error: error.message || "Gagal melakukan Link ke RAB massal." });
  }
});

router.post("/bv-items-bulk/sync", verifyToken, authorizeRoles("OWNER", "ADMIN", "PERENCANA"), guardBvApproval, async (req, res) => {
  try {
    const { itemIds } = req.body;

    if (!itemIds || !Array.isArray(itemIds) || itemIds.length === 0) {
      return res
        .status(400)
        .json({ error: "Tidak ada item yang dipilih untuk disinkronkan." });
    }

    const uniqueItemIds = [...new Set(itemIds)];
    const allItems = await prisma.bvItem.findMany({
      where: { id: { in: uniqueItemIds } },
      select: { id: true, projectId: true, linkedRabItemId: true },
    });
    if (allItems.length !== uniqueItemIds.length) {
      return res.status(404).json({ error: "Sebagian item BV tidak ditemukan." });
    }
    if (new Set(allItems.map((item) => item.projectId)).size !== 1) {
      return res.status(400).json({ error: "Bulk sync hanya boleh untuk satu project." });
    }

    const results = await prisma.$transaction(async (tx) => {
      let syncedCount = 0;
      const indukTersentuh = new Set();

      // Ambil hanya item BV yang sudah pernah di-link, urut tampil BV.
      const bvItems = await tx.bvItem.findMany({
        where: {
          id: { in: uniqueItemIds },
          linkedRabItemId: { not: null },
        },
        include: { linkedRabItem: true },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });

      for (const bvItem of bvItems) {
        const vol = Number(bvItem.totalVolume) || 0;
        const pricing = await computeAhspPricing({
          sourceJobTypeId: bvItem.sourceJobTypeId,
          defaultRapUnitPrice: Number(bvItem.linkedRabItem.rapUnitPrice || 0),
          defaultOverheadPct: Number(
            bvItem.linkedRabItem.overheadPercent ||
              bvItem.linkedRabItem.overhead ||
              0,
          ),
        });
        if (bvItem.sourceJobTypeId && !pricing) {
          throw new TypeError(`Master AHSP untuk ${bvItem.name} tidak ditemukan.`);
        }
        const rapUnitPrice = pricing.rapUnitPrice;
        const overheadPct = pricing.overheadPct;
        const rabUnitPrice = pricing.rabUnitPrice;
        const componentUpdate = pricing.componentRows
          ? { deleteMany: {}, create: pricing.componentRows }
          : undefined;

        // Reposisi Parent/Child: pastikan induk ter-link (bikin header kalau
        // belum) lalu tempel parentId anak ke header itu. Perapian urutan
        // dilakukan sekali di akhir loop lewat rapikanAnak.
        let rabParentId = null;
        if (bvItem.parentBvItemId) {
          rabParentId = await pastikanIndukTerlink(tx, bvItem);
          if (rabParentId && bvItem.linkedRabItem.parentId !== rabParentId) {
            await tx.rabItem.update({
              where: { id: bvItem.linkedRabItemId },
              data: { parentId: rabParentId },
            });
            indukTersentuh.add(bvItem.parentBvItemId);
          } else if (rabParentId) {
            indukTersentuh.add(bvItem.parentBvItemId);
          }
        }

        // Eksekusi Update ke Database
        await tx.rabItem.update({
          where: { id: bvItem.linkedRabItemId },
          data: {
            name: bvItem.name,
            paymentUnit: bvItem.paymentUnit || "-",
            category: pricing.jobType?.category || null,
            reference: pricing.jobType?.reference || null,
            volume: vol,
            isHeaderOnly: bvItem.isHeaderOnly,
            sourceJobTypeId: bvItem.sourceJobTypeId || null,
            discipline: bvItem.workCategoryId
              ? null
              : (bvItem.disciplineLabel === "GENERAL" || !bvItem.disciplineLabel)
                ? null
                : bvItem.disciplineLabel,
            workCategoryId: bvItem.workCategoryId || null,
            workSubCategoryId: bvItem.workSubCategoryId || null,
            groupId: bvItem.groupId || null,
            parentId: rabParentId,
            overheadPercent: overheadPct,
            rapUnitPrice: rapUnitPrice,
            rapTotalPrice: rapUnitPrice * vol,
            rabUnitPrice: rabUnitPrice,
            rabTotalPrice: rabUnitPrice * vol,
            ...(componentUpdate ? { components: componentUpdate } : {}),
          },
        });

        // Posisi baris root mengikuti urutan BV. Anak dirapikan lewat
        // rapikanAnak() setelah loop supaya tidak bentrok dengan saudaranya.
        if (!bvItem.parentBvItemId) {
          await terapkanPosisiRab(tx, bvItem, bvItem.groupId || null);
        }

        syncedCount++;
      }

      // Sekali perapian per induk yang tersentuh: anak-anak berbaris urut
      // tepat di bawah header-nya (dulu tiap anak dihitung parent.order+1
      // -> saling bentrok kalau induk punya >1 anak).
      for (const indukId of indukTersentuh) {
        await rapikanAnak(tx, indukId);
      }

      return syncedCount;
    }, { timeout: 120000, maxWait: 15000 });

    await normalizeRabOrderScopes(prisma, allItems[0]?.projectId).catch((err) => {
      console.error("Normalize RAB order (sync massal) gagal:", err.message);
    });

    const skippedUnlinked = uniqueItemIds.length - allItems.filter((item) => item.linkedRabItemId).length;
    res.json({
      message: `Sukses! ${results} item BV berhasil disinkronkan kembali ke RAB.${
        skippedUnlinked > 0
          ? ` ${skippedUnlinked} baris dilewati karena belum ter-link ke RAB (pakai "Link ke RAB" dulu).`
          : ""
      }`,
      synced: results,
      skipped: skippedUnlinked,
    });
  } catch (error) {
    console.error("Error Bulk Sync BV to RAB:", error);
    if (error instanceof TypeError) {
      return res.status(400).json({ error: error.message });
    }
    res.status(500).json({
      error: error.message || "Gagal melakukan sinkronisasi massal.",
    });
  }
});

router.post("/bv-items/:id/sync", verifyToken, authorizeRoles("OWNER", "ADMIN", "PERENCANA"), guardBvApproval, async (req, res) => {
  try {
    const { id } = req.params;
    const bvItem = await prisma.bvItem.findUnique({
      where: { id },
      include: { linkedRabItem: true },
    });

    if (!bvItem)
      return res.status(404).json({ error: "Item BV tidak ditemukan." });
    if (!bvItem.linkedRabItem)
      return res
        .status(400)
        .json({ error: "Item BV ini belum di-link ke RAB manapun." });

    const vol = Number(bvItem.totalVolume) || 0;

    // Ambil nilai bawaan dari RAB saat ini
    let rapUnitPrice = Number(bvItem.linkedRabItem.rapUnitPrice || 0);
    let overheadPct = Number(
      bvItem.linkedRabItem.overheadPercent ||
        bvItem.linkedRabItem.overhead ||
        0,
    );
    let componentUpdate;
    const syncProject = await prisma.project.findUnique({
      where: { id: bvItem.projectId },
      select: { ohDefinitions: true },
    });
    const syncOhDefinitions = normalizeOhDefinitions(syncProject?.ohDefinitions);
    const existingOhComponents = Array.isArray(bvItem.linkedRabItem.ohComponents)
      ? bvItem.linkedRabItem.ohComponents
      : syncOhDefinitions.map((definition) => ({ ...definition, percent: 0 }));

    // 🔥 PERBAIKAN AHSP: Hitung Modal Murni dari Komponen
    if (bvItem.sourceJobTypeId) {
      const calc = await calculateJobPrice(bvItem.sourceJobTypeId);
      if (calc) {
        overheadPct = normalizeAhspOverhead(calc.jobType.overhead ?? 0.1);

        const componentRows = Object.entries(calc.breakdown).flatMap(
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

        // rapUnitPrice (Modal) hanya dihitung dari jumlah total komponen bahan/alat/upah
        rapUnitPrice = componentRows.reduce(
          (sum, comp) => sum + Number(comp.lineTotal),
          0,
        );
        if (!Number.isFinite(rapUnitPrice) || !Number.isFinite(overheadPct)) {
          throw new TypeError("Harga RAP/RAB tidak valid.");
        }

        componentUpdate = {
          deleteMany: {},
          create: componentRows,
        };
      }
    }

    // 🔥 PERBAIKAN HARGA JUAL: Kalkulasi ulang RAB
    const nilaiOverhead = rapUnitPrice * (overheadPct / 100);
    const rabUnitPrice = rapUnitPrice + nilaiOverhead;

    const updated = await prisma.$transaction(async (tx) => {
      const rabParentId = bvItem.parentBvItemId
        ? await pastikanIndukTerlink(tx, bvItem)
        : null;
      const hasil = await tx.rabItem.update({
        where: { id: bvItem.linkedRabItemId },
        data: {
          name: bvItem.name,
          paymentUnit: bvItem.paymentUnit || "-",
          operationalPercent: overheadPct,
          wastePercent: 0,
          profitPercent: 0,
          overheadPercent: overheadPct, // total OH; legacy OH masuk operasional
          ohComponents: syncOhDefinitions.map((definition) => ({
            ...definition,
            percent: Number(existingOhComponents.find((component) => component.id === definition.id)?.percent ?? (definition.id === "operational" ? overheadPct : 0)),
          })),
          volume: vol,
          rapUnitPrice: rapUnitPrice,
          rapTotalPrice: rapUnitPrice * vol,
          rabUnitPrice: rabUnitPrice,
          rabTotalPrice: rabUnitPrice * vol,
          ...(componentUpdate ? { components: componentUpdate } : {}),
          parentId: rabParentId,
          groupId: bvItem.groupId || null,
          isHeaderOnly: bvItem.isHeaderOnly,
          sourceJobTypeId: bvItem.sourceJobTypeId || null,
          discipline: bvItem.workCategoryId
            ? null
            : (bvItem.disciplineLabel === "GENERAL" || !bvItem.disciplineLabel)
              ? null
              : bvItem.disciplineLabel,
          workCategoryId: bvItem.workCategoryId || null,
          workSubCategoryId: bvItem.workSubCategoryId || null,
        },
        include: { components: true },
      });

      // Kalau ini child, rapikan barisan saudaranya.
      if (bvItem.parentBvItemId) {
        await rapikanAnak(tx, bvItem.parentBvItemId);
      } else {
        // Baris root: posisinya mengikuti urutan BV (baris manual di RAB tetap
        // di tempatnya, baris RAB lain digeser seperlunya).
        await terapkanPosisiRab(tx, bvItem, bvItem.groupId || null);
      }

      // Kalau ini induk, anak-anaknya ikut dirapikan ke bawahnya
      await rapikanAnak(tx, id);

      return hasil;
    }, { timeout: 120000, maxWait: 15000 });

    const responseData = req.user?.role === "OWNER" ? updated : redactSellingFields(updated);
    await normalizeRabOrderScopes(prisma, updated?.projectId).catch((err) => {
      console.error("Normalize RAB order (sync item) gagal:", err.message);
    });
    res.json({
      message:
        "RAB berhasil disinkronkan dengan BV terbaru (nama, satuan, RAP, RAB, volume, posisi)",
      data: responseData,
    });
  } catch (error) {
    console.error("Error Sync BvItem:", error);
    if (error instanceof TypeError) {
      return res.status(400).json({ error: error.message });
    }
    res
      .status(error.statusCode || 500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

router.post("/bv-items/:id/unlink", verifyToken, authorizeRoles("OWNER", "ADMIN", "PERENCANA"), guardBvApproval, async (req, res) => {
  try {
    const { id } = req.params;

    // 1. Cari item BV dan cek temannya di RAB
    const bvItem = await prisma.bvItem.findUnique({
      where: { id },
      include: { linkedRabItem: true },
    });

    if (!bvItem) {
      return res.status(404).json({ error: "Item BV tidak ditemukan." });
    }

    if (!bvItem.linkedRabItemId || !bvItem.linkedRabItem) {
      return res.status(400).json({ error: "Item ini memang belum di-link." });
    }

    const rabTree = await prisma.rabItem.findMany({
      where: {
        OR: [
          { id: bvItem.linkedRabItemId },
          { parentId: bvItem.linkedRabItemId },
        ],
      },
      select: { id: true, rabUnitPrice: true, rabTotalPrice: true },
    });
    if (rabTree.length > 1) {
      return res.status(409).json({
        error: "UNLINK DITOLAK: Header RAB masih memiliki turunan. Unlink item anak terlebih dahulu.",
      });
    }
    const pricedRab = rabTree.some(
      (item) => Number(item.rabUnitPrice) > 0 || Number(item.rabTotalPrice) > 0,
    );

    if (pricedRab) {
      // TOLAK PERMINTAAN UNLINK!
      return res.status(403).json({
        error:
          "UNLINK DITOLAK: Item RAB atau turunannya sudah memiliki harga. Hapus harga di RAB terlebih dahulu.",
      });
    }

    // 3. JIKA BELUM DIBERI HARGA (Rp 0), SILAKAN UNLINK (Aman!)
    await prisma.$transaction(async (tx) => {
      // Hapus cangkang kosong di RAB
      await tx.rabItem.delete({
        where: { id: bvItem.linkedRabItemId },
      });

      // Lepaskan ikatan di BV
      await tx.bvItem.update({
        where: { id },
        data: { linkedRabItemId: null },
      });
    }, { timeout: 120000, maxWait: 15000 });

    res.json({ message: "Berhasil Unlink! Item dikembalikan ke Modul BV." });
  } catch (error) {
    console.error("Error Unlink:", error);
    res
      .status(500)
      .json({ error: "Terjadi kesalahan pada server saat unlink." });
  }
});
// =========================================================
// EXPORT BACKUP VOLUME + RAB KE EXCEL (6 SHEET dengan ExcelJS)
// =========================================================

function fmtRp(cell) { cell.numFmt = "#,##0"; }
function fmtVol(cell) { cell.numFmt = "#,##0.00"; }

function terbilang(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  const s = ["","satu","dua","tiga","empat","lima","enam","tujuh","delapan","sembilan","sepuluh","sebelas"];
  if (n < 12) return s[n];
  if (n < 20) return s[n-10] + " belas";
  if (n < 100) { const t = Math.floor(n/10); return (t===1?"se":s[t]+" puluh ") + (n%10 ? s[n%10] : ""); }
  if (n < 200) return "seratus " + terbilang(n-100);
  if (n < 1000) { const t = Math.floor(n/100); return s[t] + " ratus " + terbilang(n%100); }
  if (n < 2000) return "seribu " + terbilang(n-1000);
  if (n < 1000000) { const t = Math.floor(n/1000); return terbilang(t) + " ribu " + terbilang(n%1000); }
  if (n < 1000000000) { const t = Math.floor(n/1000000); return terbilang(t) + " juta " + terbilang(n%1000000); }
  if (n < 1000000000000) { const t = Math.floor(n/1000000000); return terbilang(t) + " miliar " + terbilang(n%1000000000); }
  return terbilang(Math.floor(n/1000000000000)) + " triliun " + terbilang(n%1000000000000);
}
function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

// --- BV sheet ---
async function buildBvSheetXLSX(ws, projectId, project, labelFilter) {
  const groups = await prisma.rabGroup.findMany({
    where: { projectId, parentId: null },
    include: {
      bvItems: { where: { parentBvItemId: null }, include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] }, children: { include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } }, orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "asc" } },
      children: { include: { bvItems: { where: { parentBvItemId: null }, include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] }, children: { include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } }, orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "asc" } } } },
    },
    orderBy: { order: "asc" },
  });
  const filterBv = (items) => items.filter(it => (it.disciplineLabel || "GENERAL").toUpperCase() === labelFilter);

  ws.columns = [{width:6},{width:50},{width:10},{width:12},{width:25},{width:14},{width:2}];
  ws.mergeCells("B2:F2");
  ws.getCell("B2").value = "BACK UP VOLUME";
  ws.getCell("B2").font = { bold: true, size: 14, name: "Arial" };
  ws.getCell("B2").alignment = { horizontal: "center", vertical: "middle" };
  ws.getCell("B2").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
  const info = [
    ["Nama Kegiatan", project?.name || "-"],
    ["Nama Pekerjaan", project?.client?.name || "-"],
    ["Lokasi Pekerjaan", project?.location || "-"],
    ["Tahun Anggaran", String(project?.hspkPeriod ?? "-")],
  ];
  let r = 4;
  for (const [label, value] of info) {
    ws.getCell(`B${r}`).value = label; ws.getCell(`B${r}`).font = { size: 10, name: "Arial" };
    ws.getCell(`C${r}`).value = ":"; ws.getCell(`C${r}`).alignment = { horizontal: "center" };
    ws.mergeCells(`D${r}:F${r}`); ws.getCell(`D${r}`).value = value; ws.getCell(`D${r}`).font = { size: 10, name: "Arial" };
    r++;
  }
  const hr = 9;
  const hdrs = ["NO","URAIAN PEKERJAAN","SATUAN","VOLUME","KETERANGAN","LABEL DISIPLIN"];
  for (let c = 0; c < 6; c++) {
    const cell = ws.getCell(hr, c+1);
    cell.value = hdrs[c];
    cell.font = { bold: true, size: 10, name: "Arial" };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
    cell.border = { top: {style:"medium"}, bottom: {style:"medium"}, left: {style: c===0?"medium":"thin"}, right: {style: c===5?"medium":"thin"} };
  }
  r = hr + 1;
  let gi = 0;
  for (const group of groups) {
    const gBv = filterBv(group.bvItems || []);
    const cBv = (group.children || []).flatMap(sub => filterBv(sub.bvItems || []));
    if (gBv.length === 0 && cBv.length === 0) continue;
    ws.getCell(`A${r}`).value = toRoman(gi + 1);
    ws.getCell(`B${r}`).value = (group.name || "").toUpperCase();
    ws.getRow(r).font = { bold: true, size: 10, name: "Arial" };
    for (let c = 1; c <= 6; c++) ws.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8E8E8" } };
    r++; gi++;
    const walk = (items, depth) => {
      let n = 1;
      for (const it of items) {
        const isChild = depth > 0;
        ws.getCell(`A${r}`).value = isChild ? "" : String(n++);
        ws.getCell(`A${r}`).alignment = { horizontal: "center", vertical: "middle" };
        ws.getCell(`B${r}`).value = (isChild ? "  - " : "") + (it.name || "");
        ws.getCell(`B${r}`).alignment = { vertical: "middle", wrapText: true };
        ws.getCell(`C${r}`).value = it.isHeaderOnly ? "" : (it.paymentUnit || "");
        ws.getCell(`C${r}`).alignment = { horizontal: "center" };
        ws.getCell(`D${r}`).value = it.isHeaderOnly ? "" : Number(it.totalVolume || 0);
        fmtVol(ws.getCell(`D${r}`));
        ws.getCell(`D${r}`).alignment = { horizontal: "right" };
        ws.getCell(`E${r}`).value = it.keterangan || "";
        ws.getCell(`F${r}`).value = it.disciplineLabel || "GENERAL";
        ws.getCell(`F${r}`).alignment = { horizontal: "center" };
        for (let c = 1; c <= 6; c++) {
          ws.getCell(r, c).font = { size: 10, name: "Arial" };
          ws.getCell(r, c).border = { top: {style:"dotted"}, bottom: {style:"dotted"}, left: {style: c===1?"medium":"thin"}, right: {style: c===6?"medium":"thin"} };
        }
        r++;
        if (it.children && it.children.length > 0) { const ch = filterBv(it.children); if (ch.length > 0) walk(ch, depth+1); }
      }
    };
    walk(gBv, 0);
    for (const sub of group.children || []) {
      const si = filterBv(sub.bvItems || []);
      if (si.length === 0) continue;
      ws.getCell(`B${r}`).value = sub.name; ws.getRow(r).font = { bold: true, size: 10, name: "Arial" }; r++;
      walk(si, 0);
    }
    r++;
  }
}

// --- BQ (RAB) sheet — format profesional sama persis dengan gambar referensi ---
async function buildBqSheetXLSX(ws, projectId, project, discFilter) {
  function colRange(startCol, endCol) {
    const cols = []; let c = startCol.charCodeAt(0); const end = endCol.charCodeAt(0);
    while (c <= end) { cols.push(String.fromCharCode(c)); c++; }
    return cols;
  }
  const groups = await prisma.rabGroup.findMany({
    where: { projectId, parentId: null },
    include: {
      items: { include: { bvItem: { select: { id: true, parentBvItemId: true } } }, orderBy: { order: "asc" } },
      children: { include: { items: { include: { bvItem: { select: { id: true, parentBvItemId: true } } }, orderBy: { order: "asc" } } } },
    },
    orderBy: { order: "asc" },
  });
  const filterItems = (items) => items.filter(it => {
    if (discFilter === "GENERAL") return true;
    const d = (it.discipline || "GENERAL").toUpperCase();
    return d === discFilter || d === "GENERAL";
  });

  // Layout kolom B-J (9 kolom + border kiri/kanan medium)
  ws.columns = [
    { width: 2 },   // A — margin
    { width: 5 },   // B — NO
    { width: 45 },  // C — ITEM PEKERJAAN
    { width: 22 },  // D — SPESIFIKASI RINGKAS
    { width: 7 },   // E — SAT
    { width: 9 },   // F — VOL
    { width: 16 },  // G — RAP Harga Satuan
    { width: 18 },  // H — RAP Total Harga
    { width: 16 },  // I — RAB Harga Satuan
    { width: 18 },  // J — RAB Total Harga
    { width: 2 },   // K — margin
  ];

  // Header blok: logo B2:C9, judul D2:J3
  ws.mergeCells("B2:C9");
  ws.mergeCells("D2:J3");
  ws.getCell("D2").value = "RENCANA ANGGARAN BIAYA";
  ws.getCell("D2").font = { bold: true, size: 16, name: "Arial" };
  ws.getCell("D2").alignment = { horizontal: "center", vertical: "middle" };
  ws.getCell("D2").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
  ws.getCell("D2").border = { top:{style:"medium"}, bottom:{style:"medium"}, left:{style:"medium"}, right:{style:"medium"} };

  // Info project
  const info = [
    ["Nama Kegiatan", project?.name || "-"],
    ["Nama Pekerjaan", project?.client?.name || "-"],
    ["Lokasi Pekerjaan", project?.location || "-"],
    ["Tahun Anggaran", String(project?.hspkPeriod ?? "-")],
  ];
  let r = 5;
  for (const [label, value] of info) {
    ws.getCell(`D${r}`).value = label; ws.getCell(`D${r}`).font = { size: 11, name: "Arial" };
    ws.getCell(`E${r}`).value = ":"; ws.getCell(`E${r}`).alignment = { horizontal: "center" }; ws.getCell(`E${r}`).font = { size: 11 };
    ws.mergeCells(`F${r}:J${r}`); ws.getCell(`F${r}`).value = value; ws.getCell(`F${r}`).font = { size: 11, name: "Arial" };
    r++;
  }

  // Border header block
  colRange("B", "J").forEach((col) => {
    ws.getCell(`${col}2`).border = { ...ws.getCell(`${col}2`).border, top: { style: "medium" } };
    ws.getCell(`${col}9`).border = { ...ws.getCell(`${col}9`).border, bottom: { style: "medium" } };
  });
  for (let row = 2; row <= 9; row++) {
    ws.getCell(`B${row}`).border = { ...ws.getCell(`B${row}`).border, left: { style: "medium" } };
    ws.getCell(`J${row}`).border = { ...ws.getCell(`J${row}`).border, right: { style: "medium" } };
    ws.getCell(`D${row}`).border = { ...ws.getCell(`D${row}`).border, left: { style: "medium" } };
  }

  // Header tabel (2 baris)
  const hr = 10;
  ws.mergeCells(`B${hr}:B${hr+1}`); ws.getCell(`B${hr}`).value = "NO";
  ws.mergeCells(`C${hr}:C${hr+1}`); ws.getCell(`C${hr}`).value = "ITEM PEKERJAAN";
  ws.mergeCells(`D${hr}:D${hr+1}`); ws.getCell(`D${hr}`).value = "SPESIFIKASI RINGKAS";
  ws.mergeCells(`E${hr}:E${hr+1}`); ws.getCell(`E${hr}`).value = "SAT.";
  ws.mergeCells(`F${hr}:F${hr+1}`); ws.getCell(`F${hr}`).value = "VOL.";
  ws.mergeCells(`G${hr}:H${hr}`); ws.getCell(`G${hr}`).value = "RAP";
  ws.mergeCells(`I${hr}:J${hr}`); ws.getCell(`I${hr}`).value = "RAB";
  ws.getCell(`G${hr+1}`).value = "HARGA SATUAN"; ws.getCell(`H${hr+1}`).value = "TOTAL HARGA";
  ws.getCell(`I${hr+1}`).value = "HARGA SATUAN"; ws.getCell(`J${hr+1}`).value = "TOTAL HARGA";

  // Style header tabel
  for (let row = hr; row <= hr+1; row++) {
    for (let col = 2; col <= 10; col++) {
      const cell = ws.getCell(row, col);
      cell.font = { bold: true, size: 10, name: "Arial" };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
      cell.border = {
        top: { style: row === hr ? "medium" : "thin" },
        bottom: { style: row === hr+1 ? "medium" : "thin" },
        left: { style: col === 2 ? "medium" : "thin" },
        right: { style: col === 10 ? "medium" : "thin" },
      };
    }
  }
  // RAP header pink, RAB header biru
  ["G","H"].forEach(col => {
    ws.getCell(`${col}${hr}`).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFFFC0CB"} };
    ws.getCell(`${col}${hr+1}`).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFFFC0CB"} };
  });
  ["I","J"].forEach(col => {
    ws.getCell(`${col}${hr}`).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFB0C4DE"} };
    ws.getCell(`${col}${hr+1}`).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFB0C4DE"} };
  });
  // Garis vertikal pemisah antar blok
  ws.getCell(`G${hr}`).border = { ...ws.getCell(`G${hr}`).border, left: { style: "medium" } };
  ws.getCell(`G${hr+1}`).border = { ...ws.getCell(`G${hr+1}`).border, left: { style: "medium" } };
  ws.getCell(`I${hr}`).border = { ...ws.getCell(`I${hr}`).border, left: { style: "medium" } };
  ws.getCell(`I${hr+1}`).border = { ...ws.getCell(`I${hr+1}`).border, left: { style: "medium" } };

  r = hr + 2;
  let grandRap = 0, grandRab = 0;

  const writeItem = (item, num, hasChildren) => {
    const isChild = !!item.bvItem?.parentBvItemId;
    ws.getCell(`B${r}`).value = num; ws.getCell(`B${r}`).alignment = { horizontal: "center", vertical: "middle" };
    ws.getCell(`C${r}`).value = (isChild ? "- " : "") + (item.name || ""); ws.getCell(`C${r}`).alignment = { vertical: "middle", wrapText: true };
    if (item.isByOwner) {
      ["G","H","I","J"].forEach(col => { ws.getCell(`${col}${r}`).value = "By Owner"; ws.getCell(`${col}${r}`).alignment = { horizontal: "center" }; });
      ws.getCell(`E${r}`).value = item.paymentUnit; ws.getCell(`F${r}`).value = Number(item.volume); fmtVol(ws.getCell(`F${r}`));
      for (let col = 2; col <= 10; col++) ws.getCell(r, col).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFFFE985"} };
    } else if (hasChildren) {
      ["E","F","G","H","I","J"].forEach(col => { ws.getCell(`${col}${r}`).value = ""; });
    } else {
      ws.getCell(`D${r}`).value = item.reference || ""; ws.getCell(`D${r}`).alignment = { vertical: "middle" };
      ws.getCell(`E${r}`).value = item.paymentUnit; ws.getCell(`E${r}`).alignment = { horizontal: "center", vertical: "middle" };
      ws.getCell(`F${r}`).value = Number(item.volume); fmtVol(ws.getCell(`F${r}`)); ws.getCell(`F${r}`).alignment = { horizontal: "right", vertical: "middle" };
      ws.getCell(`G${r}`).value = Number(item.rapUnitPrice); ws.getCell(`H${r}`).value = Number(item.rapTotalPrice);
      ws.getCell(`I${r}`).value = Number(item.rabUnitPrice); ws.getCell(`J${r}`).value = Number(item.rabTotalPrice);
      ["G","H","I","J"].forEach(col => { fmtRp(ws.getCell(`${col}${r}`)); ws.getCell(`${col}${r}`).alignment = { horizontal: "right", vertical: "middle" }; });
    }
    ws.getRow(r).font = { size: 10, name: "Arial" };
    r++;
  };

  const sumRecursive = (group) => {
    let rap = 0, rab = 0;
    for (const it of filterItems(group.items || [])) { if (!it.isByOwner && !it.isHeaderOnly) { rap += Number(it.rapTotalPrice); rab += Number(it.rabTotalPrice); } }
    for (const child of group.children || []) { const s = sumRecursive(child); rap += s.rap; rab += s.rab; }
    return { rap, rab };
  };

  let gi = 0;
  for (const group of groups) {
    const gItems = filterItems(group.items || []);
    const cGroups = (group.children || []).filter(sub => filterItems(sub.items || []).length > 0);
    if (gItems.length === 0 && cGroups.length === 0) continue;
    // Header kategori (Roman numeral)
    ws.getCell(`B${r}`).value = toRoman(gi + 1);
    ws.getCell(`C${r}`).value = (group.name || "").toUpperCase();
    ws.mergeCells(`C${r}:F${r}`);
    ws.getRow(r).font = { bold: true, size: 10, name: "Arial" };
    for (let col = 2; col <= 10; col++) ws.getCell(r, col).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFE8E8E8"} };
    r++; gi++;

    const parentIds = new Set(gItems.map(it => it.bvItem?.parentBvItemId).filter(Boolean));
    let n = 1;
    for (let i = 0; i < gItems.length; i++) {
      const item = gItems[i]; const isChild = !!item.bvItem?.parentBvItemId; const hasChildren = parentIds.has(item.bvItem?.id);
      writeItem(item, isChild ? "" : String(n++), hasChildren);
    }
    for (const sub of group.children || []) {
      const si = filterItems(sub.items || []); if (si.length === 0) continue;
      ws.getCell(`B${r}`).value = String(n++); ws.getCell(`C${r}`).value = sub.name; ws.mergeCells(`C${r}:F${r}`);
      ws.getRow(r).font = { bold: true, size: 10, name: "Arial" }; r++;
      const spIds = new Set(si.map(it => it.bvItem?.parentBvItemId).filter(Boolean));
      let sn = 1;
      for (let i = 0; i < si.length; i++) {
        const item = si[i]; const isChild = !!item.bvItem?.parentBvItemId; const hasChildren = spIds.has(item.bvItem?.id);
        writeItem(item, isChild ? "" : String(sn++), hasChildren);
      }
    }
    r++;
    // Subtotal
    const { rap, rab } = sumRecursive(group); grandRap += rap; grandRab += rab;
    ws.getCell(`G${r}`).value = "Sub Total"; ws.getCell(`G${r}`).font = { italic: true, bold: true, size: 10, name: "Arial" }; ws.getCell(`G${r}`).alignment = { horizontal: "right" };
    ws.getCell(`H${r}`).value = rap; fmtRp(ws.getCell(`H${r}`)); ws.getCell(`H${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`H${r}`).alignment = { horizontal: "right" };
    ws.getCell(`I${r}`).value = "Sub Total"; ws.getCell(`I${r}`).font = { italic: true, bold: true, size: 10, name: "Arial" }; ws.getCell(`I${r}`).alignment = { horizontal: "right" };
    ws.getCell(`J${r}`).value = rab; fmtRp(ws.getCell(`J${r}`)); ws.getCell(`J${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`J${r}`).alignment = { horizontal: "right" };
    for (let col = 2; col <= 10; col++) ws.getCell(r, col).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFD9D9D9"} };
    r++;
  }

  // Border solid thin untuk semua baris data
  for (let row = hr+2; row <= r; row++) {
    for (let col = 2; col <= 10; col++) {
      ws.getCell(row, col).border = {
        top: { style: "thin" },
        bottom: { style: "thin" },
        left: { style: col === 2 ? "medium" : "thin" },
        right: { style: col === 10 ? "medium" : "thin" },
      };
    }
    ws.getCell(row, 7).border = { ...ws.getCell(row, 7).border, left: { style: "medium" } }; // Garis pemisah RAP
    ws.getCell(row, 9).border = { ...ws.getCell(row, 9).border, left: { style: "medium" } }; // Garis pemisah RAB
  }

  // GRAND TOTAL
  ws.getCell(`G${r}`).value = "GRAND TOTAL RAP"; ws.getCell(`G${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`G${r}`).alignment = { horizontal: "right" };
  ws.getCell(`H${r}`).value = grandRap; fmtRp(ws.getCell(`H${r}`)); ws.getCell(`H${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`H${r}`).alignment = { horizontal: "right" };
  ws.getCell(`I${r}`).value = "GRAND TOTAL RAB"; ws.getCell(`I${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`I${r}`).alignment = { horizontal: "right" };
  ws.getCell(`J${r}`).value = grandRab; fmtRp(ws.getCell(`J${r}`)); ws.getCell(`J${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`J${r}`).alignment = { horizontal: "right" };
  for (let col = 2; col <= 10; col++) {
    ws.getCell(r, col).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFFFC0CB"} };
    ws.getCell(r, col).border = { top:{style:"medium"}, bottom:{style:"thin"}, left:{style: col===2?"medium":"thin"}, right:{style: col===10?"medium":"thin"} };
  }
  r++;
  // DIBULATKAN
  ws.getCell(`I${r}`).value = "DIBULATKAN"; ws.getCell(`I${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`I${r}`).alignment = { horizontal: "right" };
  ws.getCell(`J${r}`).value = Math.round(grandRab); fmtRp(ws.getCell(`J${r}`)); ws.getCell(`J${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`J${r}`).alignment = { horizontal: "right" };
  for (let col = 2; col <= 10; col++) {
    ws.getCell(r, col).border = { top:{style:"thin"}, bottom:{style:"medium"}, left:{style: col===2?"medium":"thin"}, right:{style: col===10?"medium":"thin"} };
  }
  r += 2;
  // Terbilang
  ws.getCell(`B${r}`).value = "Terbilang :"; ws.getCell(`B${r}`).font = { size: 10, name: "Arial" };
  ws.mergeCells(`C${r}:J${r}`);
  ws.getCell(`C${r}`).value = capitalize(terbilang(Math.round(grandRab))) + " rupiah";
  ws.getCell(`C${r}`).font = { italic: true, size: 10, name: "Arial" };
  r += 2;
  // Tanggal & signature
  const months = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember"];
  const today = new Date();
  ws.mergeCells(`H${r}:J${r}`);
  ws.getCell(`H${r}`).value = `Surabaya, ${today.getDate()} ${months[today.getMonth()]} ${today.getFullYear()}`;
  ws.getCell(`H${r}`).font = { size: 10, name: "Arial" }; ws.getCell(`H${r}`).alignment = { horizontal: "center" };
  r++;
  ws.getCell(`B${r}`).value = "Dibuat Oleh :"; ws.getCell(`B${r}`).font = { size: 10, name: "Arial" };
  r += 2;
  ws.mergeCells(`C${r}:E${r}`);
  ws.getCell(`C${r}`).value = "PT. DIVES JAYA PERKASA"; ws.getCell(`C${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`C${r}`).alignment = { horizontal: "center" };
  r += 3;
  ws.mergeCells(`C${r}:E${r}`);
  ws.getCell(`C${r}`).value = "JIMMY CHRISTIAN, S.Ds."; ws.getCell(`C${r}`).font = { bold: true, size: 10, name: "Arial" }; ws.getCell(`C${r}`).alignment = { horizontal: "center" };
  ws.mergeCells(`G${r}:J${r}`);
  ws.getCell(`G${r}`).value = "____________________"; ws.getCell(`G${r}`).font = { size: 10, name: "Arial" }; ws.getCell(`G${r}`).alignment = { horizontal: "center" };
  r++;
  ws.mergeCells(`C${r}:E${r}`);
  ws.getCell(`C${r}`).value = "Direktur Utama"; ws.getCell(`C${r}`).font = { size: 10, name: "Arial" }; ws.getCell(`C${r}`).alignment = { horizontal: "center" };
  ws.mergeCells(`G${r}:J${r}`);
  ws.getCell(`G${r}`).value = "Mengetahui / Menyetujui"; ws.getCell(`G${r}`).font = { size: 10, name: "Arial" }; ws.getCell(`G${r}`).alignment = { horizontal: "center" };

  // Set font semua sel ke Arial
  ws.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell) => { cell.font = { ...cell.font, name: "Arial" }; });
  });
}

// --- BV sheet: pakai bvExportHelper dengan filter disciplineLabel ---
// Karena buildBvSheet mengambil semua groups, kita perlu filter bvItems per disciplineLabel.
// Kita modifikasi approach: gunakan buildBvSheet langsung (ambil semua), tapi perlu filter.
// Untuk simplicity, kita buat versi yang accept filter.
async function buildBvSheetFiltered(
  wb,
  projectId,
  project,
  { sheetName, workCategoryId = null, categoryCode = "GENERAL", isLegacyOnly = false, legacyCategoryIds = [] },
) {
  const ws = wb.addWorksheet(sheetName);
  // Patch: sementara ambil semua data, nanti filter di helper
  // Karena helper sudah complex, kita filter groups: hanya yang punya bvItems dengan label sesuai
  const groups = await prisma.rabGroup.findMany({
    where: { projectId, parentId: null },
    include: {
      bvItems: {
        where: { parentBvItemId: null },
        include: {
          breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] },
          sourceJobType: true,
          children: {
            include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] }, sourceJobType: true },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      children: {
        include: {
          bvItems: {
            where: { parentBvItemId: null },
            include: {
              breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] },
              sourceJobType: true,
              children: {
                include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] }, sourceJobType: true },
                orderBy: { createdAt: "asc" },
              },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      },
    },
    orderBy: { order: "asc" },
  });

  // Filter utama memakai FK kategori. disciplineLabel dipertahankan untuk data legacy.
    const filterBvItemsRecursive = (items) => {
      const recurse = (list) => (list || []).flatMap((item) => {
        const children = recurse(item.children || []);
        if (isLegacyOnly) {
          const itemLabel = String(item.disciplineLabel || "GENERAL").toUpperCase();
          const matchesLegacy = (!item.workCategoryId && itemLabel === "GENERAL")
            || legacyCategoryIds.includes(item.workCategoryId);
          if (!matchesLegacy && children.length === 0) return [];
          return [{ ...item, children }];
        }
        const itemLabel2 = String(item.disciplineLabel || "GENERAL").toUpperCase();
        const matches = workCategoryId
          ? item.workCategoryId === workCategoryId
            || (!item.workCategoryId
              && ["SIPIL", "INTERIOR"].includes(categoryCode)
              && itemLabel2 === categoryCode)
          : !item.workCategoryId && itemLabel2 === categoryCode;
        if (!matches && children.length === 0) return [];
        return [{ ...item, children }];
      });
      return recurse(items);
    };

  const filteredGroups = groups.map((group) => {
    const filteredBv = filterBvItemsRecursive(group.bvItems || []);
    const filteredChildren = (group.children || []).map((sub) => ({
      ...sub,
      bvItems: filterBvItemsRecursive(sub.bvItems || []),
    })).filter((sub) => sub.bvItems.length > 0);
    return { ...group, bvItems: filteredBv, children: filteredChildren };
  }).filter((group) =>
    (group.bvItems && group.bvItems.length > 0) ||
    (group.children && group.children.length > 0),
  );

  // Sekarang panggil buildBvSheet tapi dengan data yang sudah difilter
  // buildBvSheet mengambil dari prisma sendiri, jadi kita perlu approach berbeda
  // Kita pakai versi inline yang sama persis formatnya
  await buildBvSheetFromData(ws, filteredGroups, project);
}

// Versi buildBvSheet yang accept data sudah difilter (format sama persis dengan bvExportHelper)
async function buildBvSheetFromData(ws, groups, project) {
    function autoFitColumn(ws, colLetter, minWidth = 1, maxWidth = 60) {
    const col = ws.getColumn(colLetter);
    let maxLen = minWidth;
    col.eachCell({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? "").length;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(maxLen + 2, maxWidth);
  }
  function colRange(startCol, endCol) {
    const cols = []; let c = startCol.charCodeAt(0); const end = endCol.charCodeAt(0);
    while (c <= end) { cols.push(String.fromCharCode(c)); c++; }
    return cols;
  }

  ws.columns = [
    {width:5},{width:6},{width:32},{width:7},{width:8},{width:20},
    {width:9},{width:9},{width:9},{width:9},{width:9},{width:9},{width:9},
    {width:8},{width:8},{width:9},{width:10},{width:8},{width:18},
  ];

  // Header block
  ws.mergeCells("B2:E8");
  ws.mergeCells("F2:R3");
  ws.getCell("F2").value = "BACK UP VOLUME";
  ws.getCell("F2").font = { bold: true, size: 15, name: "Arial" };
  ws.getCell("F2").alignment = { horizontal: "center", vertical: "middle" };
  ws.getCell("F2").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
  ws.getCell("F2").border = { bottom: { style: "medium" } };

  const info = [
    ["Nama Kegiatan", project?.name || "-"],
    ["Nama Pekerjaan", project?.client?.name || "-"],
    ["Lokasi Pekerjaan", project?.location || "-"],
    ["Tahun Anggaran", String(project?.hspkPeriod ?? "-")],
  ];

  let r = 5;
  for (const [label, value] of info) {
    ws.getCell(`F${r}`).value = label; ws.getCell(`F${r}`).font = { size: 12, name: "Arial" };
    ws.getCell(`G${r}`).value = ":"; ws.getCell(`G${r}`).alignment = { horizontal: "center" }; ws.getCell(`G${r}`).font = { size: 12 };
    ws.mergeCells(`H${r}:R${r}`); ws.getCell(`H${r}`).value = value; ws.getCell(`H${r}`).font = { size: 12, name: "Arial" };
    r++;
  }

  colRange("B", "S").forEach((col) => {
    ws.getCell(`${col}2`).border = { ...ws.getCell(`${col}2`).border, top: { style: "medium" } };
    ws.getCell(`${col}9`).border = { ...ws.getCell(`${col}9`).border, bottom: { style: "medium" } };
  });
  for (let row = 2; row <= 9; row++) {
    ws.getCell(`B${row}`).border = { ...ws.getCell(`B${row}`).border, left: { style: "medium" } };
    ws.getCell(`S${row}`).border = { ...ws.getCell(`S${row}`).border, right: { style: "medium" } };
    ws.getCell(`F${row}`).border = { ...ws.getCell(`F${row}`).border, left: { style: "medium" } };
  }

  r = 11;
  const hr = r;
  // Header tabel — 2 baris
  ws.mergeCells(`B${hr}:B${hr+1}`); ws.getCell(`B${hr}`).value = "NO";
  ws.mergeCells(`C${hr}:C${hr+1}`); ws.getCell(`C${hr}`).value = "URAIAN PEKERJAAN";
  ws.mergeCells(`D${hr}:E${hr}`); ws.getCell(`D${hr}`).value = "VOLUME";
  ws.mergeCells(`F${hr}:F${hr+1}`); ws.getCell(`F${hr}`).value = "KETERANGAN";
  ws.mergeCells(`G${hr}:G${hr+1}`); ws.getCell(`G${hr}`).value = "Panjang";
  ws.mergeCells(`H${hr}:H${hr+1}`); ws.getCell(`H${hr}`).value = "Lebar";
  ws.mergeCells(`I${hr}:I${hr+1}`); ws.getCell(`I${hr}`).value = "Tinggi";
  ws.mergeCells(`J${hr}:J${hr+1}`); ws.getCell(`J${hr}`).value = "Luas";
  ws.mergeCells(`K${hr}:K${hr+1}`); ws.getCell(`K${hr}`).value = "Keliling";
  ws.mergeCells(`L${hr}:L${hr+1}`); ws.getCell(`L${hr}`).value = "Dia";
  ws.mergeCells(`M${hr}:M${hr+1}`); ws.getCell(`M${hr}`).value = "Berat";
  ws.mergeCells(`N${hr}:O${hr}`); ws.getCell(`N${hr}`).value = "Jumlah";
  ws.mergeCells(`P${hr}:P${hr+1}`); ws.getCell(`P${hr}`).value = "Waste";
  ws.mergeCells(`Q${hr}:R${hr}`); ws.getCell(`Q${hr}`).value = "TOTAL";
  ws.mergeCells(`S${hr}:S${hr+1}`); ws.getCell(`S${hr}`).value = "LINK";

  ws.getCell(`D${hr+1}`).value = "Sat.";
  ws.getCell(`E${hr+1}`).value = "Vol.";
  ws.getCell(`G${hr+1}`).value = "(m)";
  ws.getCell(`H${hr+1}`).value = "(m)";
  ws.getCell(`I${hr+1}`).value = "(m)";
  ws.getCell(`J${hr+1}`).value = "(m2)";
  ws.getCell(`K${hr+1}`).value = "(m1)";
  ws.getCell(`L${hr+1}`).value = "(m2)";
  ws.getCell(`M${hr+1}`).value = "(Kg)";
  ws.getCell(`N${hr+1}`).value = "(Sisi)";
  ws.getCell(`O${hr+1}`).value = "(Bh)";
  ws.getCell(`P${hr+1}`).value = "(%)";
  ws.getCell(`Q${hr+1}`).value = "Vol.";
  ws.getCell(`R${hr+1}`).value = "Sat.";
  ws.getCell(`S${hr+1}`).value = "E-COMMERCE INFO";

  // Style header
  for (let row = hr; row <= hr+1; row++) {
    ws.getRow(row).eachCell({ includeEmpty: true }, (cell, col) => {
      if (col >= 2) {
        cell.font = { bold: true, size: 10, name: "Arial" };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
        cell.border = {
          top: { style: row === hr ? "medium" : "thin" },
          bottom: { style: row === hr+1 ? "medium" : "thin" },
          left: { style: col === 2 ? "medium" : "thin" },
          right: { style: col === 19 ? "medium" : "thin" },
        };
      }
    });
  }

  r = hr + 2;

  function writeItem(it, counterObj) {
    const isHeader = !!it.isHeaderOnly;
    const isChild = !!it.parentBvItemId;
    const no = isHeader ? counterObj.n++ : isChild ? "" : counterObj.n++;
    const namePrefix = isChild ? "- " : "";

    ws.getCell(`B${r}`).value = no;
    ws.getCell(`B${r}`).alignment = { horizontal: "center" };
    ws.getCell(`C${r}`).value = namePrefix + (it.name || "");
    if (isHeader) ws.getRow(r).font = { bold: true, name: "Arial" };

    const hasChildren = (it.children || []).length > 0;
    const breakdownList = it.breakdowns || [];
    const hasBreakdown = breakdownList.length > 0;

    if (!isHeader && !hasChildren) {
      ws.getCell(`D${r}`).value = it.paymentUnit || "";
      ws.getCell(`D${r}`).alignment = { horizontal: "center" };
      ws.getCell(`E${r}`).value = Number(it.totalVolume);
      ws.getCell(`E${r}`).alignment = { horizontal: "center" };
      ws.getCell(`E${r}`).font = { bold: true, name: "Arial" };
      ws.getCell(`Q${r}`).value = Number(it.totalVolume);
      ws.getCell(`Q${r}`).alignment = { horizontal: "right" };
      ws.getCell(`Q${r}`).font = { bold: true, name: "Arial" };
      ws.getCell(`R${r}`).value = it.paymentUnit || "";
      ws.getCell(`R${r}`).alignment = { horizontal: "center" };
      ws.getCell(`S${r}`).value = it.ecommerceLink || "";
    }

    if (!isHeader && !hasChildren && hasBreakdown) {
      let lastKeterangan = null;
      breakdownList.forEach((b, index) => {
        if (index > 0) r++;
        const ketText = (b.keterangan || "").trim();
        const showKet = ketText !== lastKeterangan;
        lastKeterangan = ketText;
        ws.getCell(`F${r}`).value = showKet ? ketText : "";
        ws.getCell(`G${r}`).value = b.panjang != null ? Number(b.panjang) : "";
        ws.getCell(`H${r}`).value = b.lebar != null ? Number(b.lebar) : "";
        ws.getCell(`I${r}`).value = b.tinggi != null ? Number(b.tinggi) : "";
        ws.getCell(`J${r}`).value = b.luas != null ? Number(b.luas) : "";
        ws.getCell(`K${r}`).value = b.keliling != null ? Number(b.keliling) : "";
        ws.getCell(`L${r}`).value = b.diameter != null ? Number(b.diameter) : "";
        ws.getCell(`M${r}`).value = b.berat != null ? Number(b.berat) : "";
        ws.getCell(`N${r}`).value = b.jumlahSisi != null ? Number(b.jumlahSisi) : "";
        ws.getCell(`O${r}`).value = b.jumlahBh != null ? Number(b.jumlahBh) : "";
        ws.getCell(`P${r}`).value = b.waste != null && Number(b.waste) !== 0 ? Number(b.waste) : "";
        ws.getCell(`Q${r}`).value = b.subTotal != null ? Number(b.subTotal) : "";
        ws.getRow(r).eachCell({ includeEmpty: true }, (cell, col) => {
          if (col >= 7 && col <= 16) { cell.alignment = { horizontal: "right" }; cell.font = { color: { argb: "FFFF0000" }, name: "Arial" }; }
          else if (col === 6) { cell.alignment = { horizontal: "left" }; }
        });
        r++;
      });
    } else { r++; }

    (it.children || []).forEach((child) => writeItem(child, counterObj));
  }

  groups.forEach((group, idx) => {
    if (idx > 0) r++;
    ws.getCell(`B${r}`).value = toRoman(idx + 1);
    colRange("B", "S").forEach((col) => {
      ws.getCell(`${col}${r}`).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
    });
    ws.getCell(`C${r}`).value = (group.name || "").toUpperCase();
    ws.getRow(r).font = { bold: true, name: "Arial" };
    r++;
    const counter = { n: 1 };
    for (const it of (group.bvItems || [])) writeItem(it, counter);
    for (const sub of (group.children || [])) {
      ws.getCell(`B${r}`).value = String(counter.n++);
      ws.getCell(`C${r}`).value = sub.name;
      ws.getRow(r).font = { bold: true, name: "Arial" };
      r++;
      const subCounter = { n: 1 };
      for (const it of (sub.bvItems || [])) writeItem(it, subCounter);
    }
  });

  for (let row = hr + 2; row < r; row++) {
    colRange("B", "S").forEach((col) => {
      ws.getCell(`${col}${row}`).border = {
        top: row === hr + 2 ? { style: "thin" } : { style: "dotted" },
        bottom: { style: "dotted" },
        left: { style: "thin" },
        right: { style: "thin" },
      };
    });
    ws.getCell(`B${row}`).border = { ...ws.getCell(`B${row}`).border, left: { style: "medium" } };
    ws.getCell(`S${row}`).border = { ...ws.getCell(`S${row}`).border, right: { style: "medium" } };
  }
  colRange("B", "S").forEach((col) => {
    const cell = ws.getCell(`${col}${r - 1}`);
    cell.border = { ...cell.border, bottom: { style: "medium" } };
  });

  ["C", "F"].forEach((col) => autoFitColumn(ws, col));
  ws.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (typeof cell.value === "number" && cell.col !== 2) { cell.numFmt = "#,##0.00"; }
    });
  });
  ws.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell) => { cell.font = { ...cell.font, name: "Arial" }; });
  });
}

// --- BQ sheet: pakai rabExportHelper dengan filter discipline ---
// Sama seperti buildBqSheetXLSX di atas tapi kita sudah punya. Tetap pakai yang sudah ada.

router.get(
  "/projects/:projectId/bv-items/export-excel",
  verifyToken,
  authorizeRoles("OWNER"),
  async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        client: true,
        workCategories: {
          where: { isActive: true },
          include: { workCategory: true },
          orderBy: { workCategory: { sortOrder: "asc" } },
        },
      },
    });
    if (!project) return res.status(404).json({ error: "Project tidak ditemukan" });

    const requestedScope = String(req.query.scope || "ALL").trim().toUpperCase();
    const requestedWorkCategoryId = String(req.query.workCategoryId || "").trim() || null;
    const safeSheetName = (name) => String(name || "KATEGORI")
      .replace(/[\\/?*\[\]:]/g, " ")
      .trim()
      .slice(0, 28);
    const configuredCategories = (project.workCategories || [])
      .filter((entry) => entry.workCategory?.isActive !== false)
      .filter((entry) => String(entry.workCategory?.code || "").trim().toUpperCase() !== "GENERAL")
      .map((entry) => ({
        sheetName: `BV ${safeSheetName(entry.workCategory.code)}`,
        workCategoryId: entry.workCategoryId,
        categoryCode: entry.workCategory.code,
        categoryName: entry.workCategory.name,
      }));
    const legacyCategories = configuredCategories.length > 0
      ? []
      : [
          { sheetName: "BV CV", workCategoryId: null, categoryCode: "SIPIL", categoryName: "Civil" },
          { sheetName: "BV INT", workCategoryId: null, categoryCode: "INTERIOR", categoryName: "Interior" },
        ];
    const categorySheets = configuredCategories.length > 0 ? configuredCategories : legacyCategories;

    // Data lama General tetap harus diekspor, bukan hilang. Sheet "LAINNYA"
    // dibuat hanya bila ada BvItem root legacy: FK null + disciplineLabel
    // GENERAL, atau FK menunjuk kategori master ber-kode GENERAL.
    const legacyRootCategoryIds = (project.workCategories || [])
      .filter((entry) => String(entry.workCategory?.code || "").trim().toUpperCase() === "GENERAL")
      .map((entry) => entry.workCategoryId)
      .filter(Boolean);
    const legacyItemCount = await prisma.bvItem.count({
      where: {
        projectId,
        parentBvItemId: null,
        OR: [
          ...(legacyRootCategoryIds.length > 0
            ? [{ workCategoryId: { in: legacyRootCategoryIds } }]
            : []),
          { workCategoryId: null, disciplineLabel: "GENERAL" },
        ],
      },
    });

    let selectedSheets;
    if (requestedWorkCategoryId) {
      const selectedCategory = configuredCategories.find(
        (entry) => entry.workCategoryId === requestedWorkCategoryId,
      );
      if (!selectedCategory) {
        return res.status(400).json({ error: "Kategori pekerjaan tidak aktif pada proyek ini." });
      }
      selectedSheets = [selectedCategory];
    } else if (["ALL", "SEMUA", "GENERAL"].includes(requestedScope)) {
      // Scope gabungan: satu sheet per kategori aktif, plus sheet "LAINNYA"
      // (hanya jika ada item legacy) sebagai wadah data lama.
      selectedSheets = categorySheets;
      if (legacyItemCount > 0) {
        selectedSheets = [
          {
            sheetName: "BV LAINNYA",
            workCategoryId: null,
            categoryCode: "GENERAL",
            categoryName: "Data lama",
            isLegacyOnly: true,
            legacyCategoryIds: legacyRootCategoryIds,
          },
          ...selectedSheets,
        ];
      }
    } else {
      const normalizedScope = requestedScope === "CIVIL" ? "SIPIL" : requestedScope;
      const selectedCategory = categorySheets.find(
        (entry) => String(entry.categoryCode).toUpperCase() === normalizedScope,
      );
      if (!selectedCategory) {
        return res.status(400).json({ error: "Scope export BV tidak valid." });
      }
      selectedSheets = [selectedCategory];
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = "Dives Corp";
    wb.created = new Date();

    for (const sheetConfig of selectedSheets) {
      await buildBvSheetFiltered(wb, projectId, project, sheetConfig);
    }

    const exportCode = requestedWorkCategoryId
      ? selectedSheets[0].categoryCode
      : requestedScope;
    const safeName = (project.name || "proyek").replace(/[^a-zA-Z0-9]/g, "_");
    const filename = `BV_${exportCode}_${safeName}.xlsx`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const buffer = await wb.xlsx.writeBuffer();
    res.send(buffer);
  } catch (error) {
    console.error("Export Excel BV Error:", error);
    res.status(500).json({ error: "Gagal export Excel: " + error.message });
  }
});

module.exports = router;


