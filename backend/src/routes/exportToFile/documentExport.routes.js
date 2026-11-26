"use strict";

/**
 * Pusat Unduh Dokumen — satu file Excel berisi beberapa sheet pilihan.
 *
 * GET  /api/projects/:projectId/document-export/catalog  -> daftar dokumen + ketersediaan
 * POST /api/projects/:projectId/document-export          -> stream .xlsx gabungan
 *
 * Sheet yang didukung (dokumen tabular):
 *   rekap : ringkasan total per group (harga jual / modal sesuai mode)
 *   rab   : RAB per kategori
 *   bv    : Back Up Volume per kategori
 *   ts    : Time Schedule
 * Join Opname tidak digabung karena satu dokumennya menghasilkan banyak sheet
 * per kategori/sub-kategori; tetap diunduh dari halaman Join Opname.
 */

const express = require("express");
const ExcelJS = require("exceljs");
const prisma = require("../../lib/prisma");
const { verifyToken } = require("../../middleware/auth");
const { canSeeSellingPrice } = require("../../middleware/moduleAccess");
const {
  buildRabSheet,
  buildRekapSheet,
  normalizeRabExportMode,
} = require("../../services/rabExportHelper");
const { buildBvSheet } = require("../../services/bvExportHelper");
const {
  buildTimeScheduleSheet,
} = require("../../services/timeScheduleExportHelper");
const { uniqueSheetName } = require("../../services/sheetNaming");

const router = express.Router();

const DOCUMENTS = [
  { code: "rekap", label: "REKAP RAB", sheet: "REKAP", hasSelling: true },
  { code: "rab", label: "RAB", sheet: "RAB", hasSelling: true },
  { code: "bv", label: "Back Up Volume", sheet: "BV", hasSelling: false },
  { code: "ts", label: "Time Schedule", sheet: "TS", hasSelling: false },
];

const DOC_BY_CODE = new Map(DOCUMENTS.map((doc) => [doc.code, doc]));

const CATEGORY_FILTERS = new Set(["ALL", "GENERAL", "INTERIOR", "SIPIL"]);
const RAB_MODES = new Set(["COMBINED", "RAB", "RAP"]);

function normalizeCategory(value) {
  const code = String(value || "ALL").trim().toUpperCase();
  return CATEGORY_FILTERS.has(code) ? code : "ALL";
}

function normalizeMode(value) {
  const mode = String(value || "COMBINED").trim().toUpperCase();
  return RAB_MODES.has(mode) ? mode : "COMBINED";
}

function categoryFilterOf(category) {
  return category === "ALL" ? null : category;
}

async function loadProject(projectId) {
  return prisma.project.findUnique({
    where: { id: projectId },
    include: {
      client: true,
      workCategories: { include: { workCategory: true } },
    },
  });
}

/* ------------------------------- katalog ------------------------------- */

router.get("/projects/:projectId/document-export/catalog", verifyToken, async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await loadProject(projectId);
    if (!project) return res.status(404).json({ error: "Project tidak ditemukan." });

    const [rabItems, bvItems, rabGroups, tsPeriods, tsItems] = await Promise.all([
      prisma.rabItem.count({ where: { projectId } }),
      prisma.bvItem.count({ where: { projectId } }),
      prisma.rabGroup.count({ where: { projectId, parentId: null } }),
      prisma.timeSchedulePeriod ? prisma.timeSchedulePeriod.count({ where: { projectId } }) : Promise.resolve(0),
      prisma.timeScheduleItem ? prisma.timeScheduleItem.count({ where: { projectId } }) : Promise.resolve(0),
    ]);

    const categories = (project.workCategories || [])
      .filter((entry) => entry.isActive && entry.workCategory?.isActive)
      .map((entry) => ({
        code: String(entry.workCategory.code || "").toUpperCase(),
        name: entry.workCategory.name || entry.workCategory.code,
      }));

    const rabDetail = rabGroups > 0
      ? `${rabGroups} group · ${rabItems} item`
      : `${rabItems} item`;

    const documents = DOCUMENTS.map((doc) => {
      if (doc.code === "rekap") {
        return {
          code: doc.code,
          label: doc.label,
          available: rabItems > 0,
          detail: rabDetail,
        };
      }
      if (doc.code === "rab") {
        return {
          code: doc.code,
          label: doc.label,
          available: rabItems > 0,
          detail: rabDetail,
        };
      }
      if (doc.code === "bv") {
        return {
          code: doc.code,
          label: doc.label,
          available: bvItems > 0,
          detail: `${bvItems} baris`,
        };
      }
      const total = tsPeriods + tsItems;
      return {
        code: doc.code,
        label: doc.label,
        available: total > 0,
        detail: total > 0 ? `${tsPeriods} periode · ${tsItems} item` : "Belum ada jadwal",
      };
    });

    res.json({
      project: {
        id: project.id,
        name: project.name,
        discipline: project.discipline || null,
        clientName: project.client?.name || null,
      },
      categories,
      documents,
    });
  } catch (error) {
    console.error("Error Document Export Catalog:", error);
    res.status(500).json({ error: "Gagal memuat daftar dokumen." });
  }
});

/* ------------------------------- unduhan ------------------------------- */

router.post("/projects/:projectId/document-export", verifyToken, async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await loadProject(projectId);
    if (!project) return res.status(404).json({ error: "Project tidak ditemukan." });

    const requested = Array.isArray(req.body?.documents) ? req.body.documents : [];
    const codes = [...new Set(requested.map((code) => String(code || "").trim().toLowerCase()))]
      .filter((code) => DOC_BY_CODE.has(code));

    if (codes.length === 0) {
      return res.status(400).json({
        error: "Pilih minimal satu dokumen yang ingin diunduh.",
      });
    }
    const unknown = requested.filter(
      (code) => code && !DOC_BY_CODE.has(String(code).trim().toLowerCase()),
    );
    if (unknown.length) {
      return res.status(400).json({ error: `Dokumen tidak dikenal: ${unknown.join(", ")}` });
    }

    const options = req.body?.options || {};
    const rabCategory = normalizeCategory(options.rabCategory);
    const bvCategory = normalizeCategory(options.bvCategory);
    const rabMode = normalizeMode(options.rabMode);

    // Sheet yang memuat harga jual mengikuti izin harga jual (OWNER/ADMIN/Kelola RAB).
    const needsSelling = codes.some((code) => DOC_BY_CODE.get(code).hasSelling);
    if (needsSelling) {
      const allowed = await canSeeSellingPrice({
        id: req.user?.id || req.user?.userId,
        role: req.user?.role,
      });
      if (!allowed) {
        return res.status(403).json({
          error: "Dokumen RAB/REKAP memuat harga jual. Minta akses Kelola RAB atau izin harga jual kepada Owner.",
        });
      }
    }

    const wb = new ExcelJS.Workbook();
    const usedNames = new Set();
    const notes = [];
    let sheetIndex = 0;

    const addSheet = async (doc, runner) => {
      sheetIndex += 1;
      const desired = `${String(sheetIndex).padStart(2, "0")} ${doc.sheet}`;
      const name = uniqueSheetName(usedNames, desired);
      usedNames.add(name.toLowerCase());
      const ws = wb.addWorksheet(name);
      try {
        await runner(ws);
      } catch (error) {
        console.error(`Document export gagal pada sheet ${name}:`, error);
        ws.spliceRows(1, ws.rowCount || 1);
        ws.getCell("A1").value = `Gagal membuat ${doc.label}: ${error.message || error}`;
        notes.push(`${doc.label}: ${error.message || "gagal dibuat"}`);
      }
    };

    for (const code of ["rekap", "rab", "bv", "ts"]) {
      if (!codes.includes(code)) continue;
      const doc = DOC_BY_CODE.get(code);
      if (code === "rekap") {
        await addSheet(doc, (ws) =>
          buildRekapSheet(ws, projectId, project, { mode: rabMode }),
        );
      } else if (code === "rab") {
        await addSheet(doc, (ws) =>
          buildRabSheet(ws, projectId, project, categoryFilterOf(rabCategory), {
            mode: rabMode,
          }),
        );
      } else if (code === "bv") {
        await addSheet(doc, (ws) =>
          buildBvSheet(ws, projectId, project, categoryFilterOf(bvCategory)),
        );
      } else {
        await addSheet(doc, (ws) => buildTimeScheduleSheet(ws, projectId, project, prisma));
      }
    }

    if (notes.length) {
      const ws = wb.addWorksheet(uniqueSheetName(usedNames, "00 Catatan"));
      ws.getCell("A1").value = "Sebagian dokumen tidak dapat dibuat:";
      notes.forEach((note, index) => {
        ws.getCell(`A${index + 2}`).value = `- ${note}`;
      });
      // Catatan ditaruh paling depan agar langsung terlihat.
      wb.worksheets.unshift(wb.worksheets.pop());
    }

    const safeName = String(project.name || "Project").replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Dokumen_${safeName}_${stamp}.xlsx"`,
    );

    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("Error Document Export:", error);
    if (res.headersSent) return res.end();
    res.status(500).json({ error: error.message || "Gagal membuat file unduhan." });
  }
});

module.exports = router;
module.exports.DOCUMENTS = DOCUMENTS;
