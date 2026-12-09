"use strict";

const express = require("express");
const prisma = require("../../lib/prisma");
const {
  formatStatusWithTiming,
  toUtcDateKey,
} = require("../../services/scheduleStatusHelper");
const {
  fmtDate,
  streamJoinOpnamePdf,
} = require("../../services/joinOpnamePdfService");
const {
  createPdfPreviewTicket,
  renderPdfToBuffer,
} = require("../../services/pdfPreviewStore");
const {
  loadSubconProjectContext,
  buildJoinOpnameSubconPayload,
} = require("../../services/joinOpnameSubconService");

const router = express.Router();

router.get("/:projectId/join-opname-subcon/export/pdf", async (req, res) => {
  try {
    const { projectId } = req.params;
    const {
      workCategoryId,
      discipline,
      workSubCategoryId,
      date,
      type = "daily",
      previewTicket,
    } = req.query;

    const context = await loadSubconProjectContext(prisma, projectId);
    if (!context) return res.status(404).send("Project not found");

    const payload = buildJoinOpnameSubconPayload(context, {
      workCategoryId: workCategoryId || null,
      discipline: discipline || null,
      workSubCategoryId: workSubCategoryId || null,
    });

    if (payload.locked) {
      return res.status(403).json({
        error: payload.lockMessage || "SPK Subcon kategori ini belum di tandatangani",
      });
    }

    const project = context.project;
    const targetDate = date ? new Date(date) : new Date();
    const projectStartDate = project.startDate
      ? new Date(project.startDate)
      : new Date(targetDate);
    projectStartDate.setHours(0, 0, 0, 0);
    const diffTime = Math.abs(targetDate.getTime() - projectStartDate.getTime());
    const targetDayNumber = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

    const subCatObj = (payload.subcategories || []).find(
      (s) => s.id === workSubCategoryId,
    );

    const getItemsForDateRange = (startDate, endDate) => {
      const sStr = new Date(
        startDate.getTime() - startDate.getTimezoneOffset() * 60000,
      )
        .toISOString()
        .slice(0, 10);
      const eStr = new Date(
        endDate.getTime() - endDate.getTimezoneOffset() * 60000,
      )
        .toISOString()
        .slice(0, 10);

      const exported = [];
      (payload.items || []).forEach((it) => {
        let progNow = 0;
        let photos = [];
        let hasActivity = false;

        Object.entries(it.progressEntries || {}).forEach(([pKey, entry]) => {
          if (pKey >= sStr && pKey <= eStr) {
            hasActivity = true;
            progNow += Number(entry.percent || 0);
            if (Array.isArray(entry.photoUrls) && entry.photoUrls.length > 0) {
              photos = photos.concat(entry.photoUrls);
            }
          }
        });

        if (!hasActivity) return;

        const volNow = (progNow / 100) * Number(it.volume || 0);
        exported.push({
          id: it.itemKey,
          rabItemId: it.rabItemId,
          name: it.name,
          subconMeta: `${it.contractorName || "-"} · ${it.spkNumber || "-"}`,
          volNow,
          weight: it.weight,
          progNow,
          rekapProgress: it.rekapProgress,
          status: formatStatusWithTiming(it.status, {
            isCompletedLate: it.isCompletedLate,
            isActiveLate: it.isActiveLate,
            isEarly: it.isEarly,
          }),
          photos,
          hasChildren: false,
          isChild: it.isChild,
          groupName: it.groupName || "Tanpa Group",
        });
      });

      return exported;
    };

    const categories = [];
    if (type === "daily") {
      const s = new Date(targetDate);
      s.setHours(0, 0, 0, 0);
      categories.push({
        name: `HARI ${targetDayNumber} - ${fmtDate(s)}`,
        items: getItemsForDateRange(s, s),
      });
    } else if (type === "weekly") {
      const weekNum = Math.ceil(targetDayNumber / 7);
      const startDay = (weekNum - 1) * 7;
      for (let i = 0; i < 7; i++) {
        const currentD = new Date(projectStartDate);
        currentD.setDate(currentD.getDate() + startDay + i);
        currentD.setHours(0, 0, 0, 0);
        categories.push({
          name: `HARI ${startDay + i + 1} - ${fmtDate(currentD)}`,
          items: getItemsForDateRange(currentD, currentD),
        });
      }
    } else if (type === "monthly") {
      const targetMonth = targetDate.getMonth();
      const targetYear = targetDate.getFullYear();
      let weekCounter = 1;
      let d = new Date(targetYear, targetMonth, 1);
      while (d.getMonth() === targetMonth) {
        const startOfWeek = new Date(d);
        let endOfWeek = new Date(d);
        endOfWeek.setDate(endOfWeek.getDate() + 6);
        if (endOfWeek.getMonth() !== targetMonth) {
          endOfWeek = new Date(targetYear, targetMonth + 1, 0);
        }
        categories.push({
          name: `MINGGU ${weekCounter} (${fmtDate(startOfWeek)} - ${fmtDate(endOfWeek)})`,
          items: getItemsForDateRange(startOfWeek, endOfWeek),
        });
        d.setDate(endOfWeek.getDate() + 1);
        weekCounter += 1;
      }
    } else if (type === "overall") {
      let maxDate = new Date(projectStartDate);
      (payload.items || []).forEach((it) => {
        Object.keys(it.progressEntries || {}).forEach((dateKey) => {
          const pd = new Date(dateKey);
          if (!Number.isNaN(pd.getTime()) && pd > maxDate) maxDate = pd;
        });
        const dayKey = toUtcDateKey(it.endDate);
        if (dayKey) {
          const ed = new Date(dayKey);
          if (!Number.isNaN(ed.getTime()) && ed > maxDate) maxDate = ed;
        }
      });
      const totalDays =
        Math.ceil(
          (maxDate.getTime() - projectStartDate.getTime()) /
            (1000 * 60 * 60 * 24),
        ) + 1;
      const totalWeeks = Math.max(1, Math.ceil(totalDays / 7));
      for (let i = 0; i < totalWeeks; i++) {
        const startOfWeek = new Date(projectStartDate);
        startOfWeek.setDate(startOfWeek.getDate() + i * 7);
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(endOfWeek.getDate() + 6);
        categories.push({
          name: `MINGGU ${i + 1} (${fmtDate(startOfWeek)} - ${fmtDate(endOfWeek)})`,
          items: getItemsForDateRange(startOfWeek, endOfWeek),
        });
      }
    }

    const titleType =
      {
        daily: "HARIAN",
        weekly: "MINGGUAN",
        monthly: "BULANAN",
        overall: "KESELURUHAN",
      }[type] || "HARIAN";

    const catLabel = payload.activeWorkCategoryCode
      ? ` - ${String(payload.activeWorkCategoryCode).toUpperCase()}`
      : "";
    const subLabel = subCatObj
      ? ` (${String(subCatObj.code || subCatObj.name).toUpperCase()})`
      : "";
    const fullTitle = `LAPORAN JOIN OPNAME SUBCON - ${titleType}${catLabel}${subLabel}`;

    const spkSummary =
      (payload.unlockedSpks || [])
        .map((s) => `${s.contractorName || "-"} (${s.spkNumber || "-"})`)
        .join(", ") || "-";

    const extraHeaderRows = [
      ["SUBCON / NO. SPK", spkSummary],
    ];

    const safeProjectName = (project.name || "Project")
      .replace(/[^a-z0-9]+/gi, "_")
      .replace(/^_+|_+$/g, "") || "Project";
    const catPart = payload.activeWorkCategoryCode
      ? `_${String(payload.activeWorkCategoryCode).replace(/[^a-z0-9]+/gi, "_").toUpperCase()}`
      : "";
    const subFilePart = subCatObj
      ? `_${String(subCatObj.code || subCatObj.name).replace(/[^a-z0-9]+/gi, "_").toUpperCase()}`
      : "";
    const datePart = `${String(targetDate.getDate()).padStart(2, "0")}-${String(targetDate.getMonth() + 1).padStart(2, "0")}-${targetDate.getFullYear()}`;
    const fileName = `Join_Opname_Subcon_${safeProjectName}${catPart}${subFilePart}_${titleType}_${datePart}.pdf`;

    if (previewTicket === "1" || previewTicket === "true") {
      const buffer = await renderPdfToBuffer((out) =>
        streamJoinOpnamePdf(
          {
            project,
            targetDate,
            fullTitle,
            categories,
            extraHeaderRows,
            documentTitle: fileName,
          },
          out,
        ),
      );
      const { ticket, fileName: safeName, previewUrl } = createPdfPreviewTicket({
        buffer,
        fileName,
      });
      return res.json({ ticket, fileName: safeName, previewUrl });
    }

    res.setHeader("Content-disposition", `inline; filename="${fileName}"`);
    res.setHeader("Content-type", "application/pdf");

    streamJoinOpnamePdf(
      {
        project,
        targetDate,
        fullTitle,
        categories,
        extraHeaderRows,
        documentTitle: fileName,
      },
      res,
    );
  } catch (error) {
    console.error("Join Opname Subcon PDF error:", error);
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
});

module.exports = router;
