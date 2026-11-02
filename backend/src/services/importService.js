"use strict";

const prisma = require("../lib/prisma");

const LABOR_KEYWORDS = [
  "mandor",
  "pekerja",
  "tukang",
  "kepala tukang",
  "pembantu tukang",
];
const EQUIPMENT_KEYWORDS = [
  "sewa",
  "excavator",
  "crane",
  "dump truk",
  "dump truck",
  "flat bed truck",
  "flat deck truck",
  "water truck",
  "water tanker",
  "vibrator",
  "mixer",
  "grader",
  "roller",
  "stemper",
  "theodolite",
  "welding set",
  "tire roller",
];

/**
 * Baris di daftar "HARGA SATUAN BAHAN, UPAH DAN ALAT" tidak selalu eksplisit
 * bertipe bahan — ada juga upah harian (Mandor/OH) dan sewa alat. Kita tebak
 * tipenya dari nama/satuan. Untuk item AHSP (di dalam section A/B/C) tipenya
 * sudah pasti dari section-nya, jadi heuristik ini hanya dipakai untuk
 * daftar harga dasar yang berdiri sendiri.
 */
function classifyResourceType(name, unit) {
  const n = name.toLowerCase().replace(/\s+/g, " "); // <- normalize multi-spasi jadi 1
  const u = (unit || "").toLowerCase();
  if (
    u === "oh" ||
    u === "orang/hari" ||
    LABOR_KEYWORDS.some((k) => n.includes(k))
  ) {
    return "UPAH";
  }
  if (EQUIPMENT_KEYWORDS.some((k) => n.includes(k))) {
    return "ALAT";
  }
  return "BAHAN";
}

function priceItemKey(type, name, unit) {
  return `${type}|${name.trim().toLowerCase()}|${unit.trim().toLowerCase()}`;
}

const SECTION_TYPE = { labor: "UPAH", material: "BAHAN", equipment: "ALAT" };

/**
 * Upsert satu PriceItem, dan taruh id-nya ke dalam `cache` (Map) supaya
 * dipakai lagi saat menyusun JobComponent tanpa query ulang.
 */
async function upsertPriceItem(
  cache,
  { type, name, unit, price, period, discipline, grade, workCategoryId, filename, batchId },
) {
  const effectiveDiscipline = workCategoryId ? null : discipline;
  const key = priceItemKey(type, name, unit) + `|G|${grade}|${workCategoryId || ""}`;
  if (cache.has(key)) return cache.get(key);

  // Global (tanpa kategori): DB tidak izinkan null di unique work_category.
  // Solusi: simpan global sebagai workCategoryId = GLOBAL_CAT (dibuat sekali).
  let globalCatId = null;
  if (!workCategoryId) {
    let g = await prisma.workCategory.findUnique({ where: { code: 'GLOBAL' } });
    if (!g) {
      g = await prisma.workCategory.create({
        data: { code: 'GLOBAL', name: 'GLOBAL (tanpa kategori)', isActive: false, sortOrder: 99 },
      });
    }
    globalCatId = g.id;
  }
  const catId = workCategoryId || globalCatId;
  const where = { uniq_price_item_work_category: { type, name, unit, period, workCategoryId: catId, grade } };
  const categoryData = { discipline: null, workCategory: { connect: { id: catId } } };
  const rec = await prisma.priceItem.upsert({
    where,
    update: {
      price,
      source: filename,
      batch: { connect: { id: batchId } },
      ...categoryData,
    },
    create: {
      type,
      name,
      unit,
      price,
      period,
      discipline: null,
      grade,
      ...categoryData,
      source: filename,
      batch: { connect: { id: batchId } },
    },
  });
  cache.set(key, rec.id);
  return rec.id;
}

/**
 * Mapping nama sheet Excel -> kode kategori master (WorkCategory.code).
 * Sheet rekap ("Daftar Harga...", "Upah Bahan...") -> null = harga global tanpa kategori.
 */
const SHEET_CATEGORY_MAP = [
  [/daftar harga satuan pekerjaan/i, null],
  [/upah[\s-]*bahan/i, null],
  [/persiapan/i, 'STRUKTUR'],
  [/galian/i, 'STRUKTUR'],
  [/timbunan|urugan|pemadatan/i, 'STRUKTUR'],
  [/angkut material/i, 'STRUKTUR'],
  [/geotekstil|geomembran/i, 'STRUKTUR'],
  [/pembongkaran/i, 'STRUKTUR'],
  [/rangka atap/i, 'STRUKTUR'],
  [/^beton$/i, 'STRUKTUR'],
  [/pondasi/i, 'STRUKTUR'],
  [/baja/i, 'STRUKTUR'],
  [/beton pracetak/i, 'STRUKTUR'],
  [/beton prategang/i, 'STRUKTUR'],
  [/struktur kayu/i, 'STRUKTUR'],
  [/dinding penahan/i, 'STRUKTUR'],
  [/risha/i, 'STRUKTUR'],
  [/jalan.*pemukiman/i, 'STRUKTUR'],
  [/penutup atap/i, 'ARSITEKTUR'],
  [/plafon/i, 'ARSITEKTUR'],
  [/pasangan dinding/i, 'ARSITEKTUR'],
  [/plesteran|acian/i, 'ARSITEKTUR'],
  [/pengecatan|pelituran|cat/i, 'ARSITEKTUR'],
  [/penutup lantai/i, 'ARSITEKTUR'],
  [/pintu.*jendela/i, 'ARSITEKTUR'],
  [/\bkaca\b/i, 'ARSITEKTUR'],
  [/besi.*aluminium/i, 'ARSITEKTUR'],
  [/\bkayu\b/i, 'ARSITEKTUR'],
  [/ornamen/i, 'INTERIOR'],
  [/signage/i, 'INTERIOR'],
  [/sanitair/i, 'INTERIOR'],
  [/lansekap|landskap/i, 'INTERIOR'],
  [/jaringan listrik/i, 'MEP'],
  [/perpipaan.*proteksi|proteksi.*kebakar/i, 'MEP'],
  [/sistem air minum/i, 'MEP'],
  [/sistem air limbah/i, 'MEP'],
  [/bak kontrol/i, 'MEP'],
  [/perpipaan dalam gedung/i, 'MEP'],
  [/sistem air hujan/i, 'MEP'],
  [/sambungan rumah/i, 'MEP'],
  [/drainase/i, 'MEP'],
  [/jaringan pipa luar/i, 'MEP'],
];

function sheetToCategoryCode(sheetName) {
  for (const [re, code] of SHEET_CATEGORY_MAP) {
    if (re.test(sheetName || '')) return code;
  }
  return undefined; // tidak dikenal
}

/**
 * @param {object} params
 * @param {{materials:Array, jobs:Array, issues:Array}} params.parsed hasil dari parser
 * @param {number} params.period tahun berlaku HSPK, mis. 2026
 * @param {string} params.filename nama file asal (untuk audit)
 * @param {'PDF'|'XLSX'|'CSV'} params.fileKind
 * @param {boolean} params.parseAll true = mode 1-file-semua (kategori dari nama sheet)
 */
async function importParsedData({
  parsed,
  period,
  discipline,
  grade,
  workCategoryId,
  parseAll,
  filename,
  fileKind,
}) {
  const batch = await prisma.uploadBatch.create({
    data: {
      filename,
      fileKind,
      period,
      ...(workCategoryId
        ? { workCategory: { connect: { id: workCategoryId } } }
        : {}),
      status: "PROCESSING",
    },
  });

  const effectiveDiscipline = workCategoryId ? null : discipline;
  const effectiveGrade = parseAll ? (grade || 'A') : grade;
  const priceItemCache = new Map();

  // Mode ALL: petakan kode kategori -> id sekali di awal.
  let categoryIdByCode = {};
  if (parseAll) {
    const cats = await prisma.workCategory.findMany({ where: { isActive: true } });
    for (const c of cats) categoryIdByCode[c.code] = c.id;
  }
  const resolveCategoryId = (sheetName) => {
    if (!parseAll) return workCategoryId;
    const code = sheetToCategoryCode(sheetName);
    if (code === null) return null; // sheet rekap -> harga global
    if (code === undefined) return null; // tidak dikenal -> global + catat issue
    return categoryIdByCode[code] || null;
  };

  try {
    for (const m of parsed.materials) {
      if (m.price == null) continue;
      const type = classifyResourceType(m.name, m.unit);
      // Mode ALL: materials dari sheet harga (Upah Bahan / rekap) = GLOBAL.
      let mCatId = parseAll ? resolveCategoryId(m.sheetName) : workCategoryId;
      if (parseAll && !mCatId) {
        let g = await prisma.workCategory.findUnique({ where: { code: 'GLOBAL' } });
        if (!g) {
          g = await prisma.workCategory.create({
            data: { code: 'GLOBAL', name: 'GLOBAL (tanpa kategori)', isActive: false, sortOrder: 99 },
          });
        }
        mCatId = g.id;
      }
      await upsertPriceItem(priceItemCache, {
        type,
        name: m.name,
        unit: m.unit,
        price: m.price,
        period,
        discipline: parseAll ? null : effectiveDiscipline,
        grade: effectiveGrade,
        workCategoryId: mCatId,
        filename,
        batchId: batch.id,
      });
    }

    for (const job of parsed.jobs) {
      for (const sectionKey of Object.keys(SECTION_TYPE)) {
        const type = SECTION_TYPE[sectionKey];
        for (const item of job[sectionKey]) {
          if (item.price == null) continue;
          let compCatId = parseAll ? resolveCategoryId(job.category) : workCategoryId;
          if (parseAll && !compCatId) {
            let g2 = await prisma.workCategory.findUnique({ where: { code: 'GLOBAL' } });
            if (!g2) {
              g2 = await prisma.workCategory.create({
                data: { code: 'GLOBAL', name: 'GLOBAL (tanpa kategori)', isActive: false, sortOrder: 99 },
              });
            }
            compCatId = g2.id;
          }
          await upsertPriceItem(priceItemCache, {
            type,
            name: item.name,
            unit: item.unit,
            price: item.price,
            period,
            discipline: parseAll ? null : effectiveDiscipline,
            grade: effectiveGrade,
            workCategoryId: compCatId,
            filename,
            batchId: batch.id,
          });
        }
      }
    }

    let jobTypeCount = 0;
    for (const job of parsed.jobs) {
      const hasComponents =
        job.labor.length > 0 ||
        job.material.length > 0 ||
        job.equipment.length > 0;
      if (!hasComponents) continue;

      // Mode ALL: kategori per job dari nama sheet (job.category = sheetName).
      const jobCatId = parseAll ? resolveCategoryId(job.category) : workCategoryId;
      const jobGrade = effectiveGrade;
      const jobDisc = parseAll ? null : effectiveDiscipline;

      // jobCatId null (sheet tak dikenal) -> pakai GLOBAL_CAT sama seperti price.
      let jtCatId = jobCatId;
      if (!jtCatId) {
        let g = await prisma.workCategory.findUnique({ where: { code: 'GLOBAL' } });
        if (!g) {
          g = await prisma.workCategory.create({
            data: { code: 'GLOBAL', name: 'GLOBAL (tanpa kategori)', isActive: false, sortOrder: 99 },
          });
        }
        jtCatId = g.id;
      }
      const jt = await prisma.jobType.upsert({
        where: {
          uniq_job_type_work_category: {
            name: job.name,
            paymentUnit: job.paymentUnit,
            period,
            workCategoryId: jtCatId,
            grade: jobGrade,
          },
        },
        update: {
          category: job.category || undefined,
          reference: job.reference || undefined,
          source: filename,
          batch: { connect: { id: batch.id } },
          needsReview: !!job.needsReview,
          overhead: job.overhead,
          discipline: null,
          workCategory: { connect: { id: jtCatId } },
        },
        create: {
          name: job.name,
          paymentUnit: job.paymentUnit,
          category: job.category,
          reference: job.reference,
          period,
          discipline: null,
          grade: jobGrade,
          workCategory: { connect: { id: jtCatId } },
          source: filename,
          batch: { connect: { id: batch.id } },
          needsReview: !!job.needsReview,
          overhead: job.overhead,
        },
      });

      await prisma.jobComponent.deleteMany({ where: { jobTypeId: jt.id } });

      const componentRows = [];
      for (const sectionKey of Object.keys(SECTION_TYPE)) {
        const type = SECTION_TYPE[sectionKey];
        for (const item of job[sectionKey]) {
          if (item.price == null || item.coefficient == null) continue;
          const jtCompCatId = jtCatId;
          const priceItemId = priceItemCache.get(
            priceItemKey(type, item.name, item.unit) +
              `|G|${jobGrade}|${jtCompCatId || ""}`,
          );
          if (!priceItemId) continue;
          componentRows.push({
            jobTypeId: jt.id,
            priceItemId,
            section: type,
            coefficient: item.coefficient,
          });
        }
      }
      if (componentRows.length > 0) {
        await prisma.jobComponent.createMany({ data: componentRows });
      }
      jobTypeCount++;
    }

    if (parsed.issues.length > 0) {
      await prisma.uploadIssue.createMany({
        data: parsed.issues.map((i) => ({
          batchId: batch.id,
          context: i.context,
          rawLine: i.rawLine.slice(0, 2000),
          reason: i.reason,
        })),
      });
    }

    const status = parsed.issues.length > 0 ? "PARTIAL" : "SUCCESS";
    await prisma.uploadBatch.update({
      where: { id: batch.id },
      data: {
        status,
        priceItemCount: priceItemCache.size,
        jobTypeCount,
        finishedAt: new Date(),
      },
    });

    return {
      batchId: batch.id,
      status,
      priceItemCount: priceItemCache.size,
      jobTypeCount,
      issueCount: parsed.issues.length,
    };
  } catch (err) {
    await prisma.uploadBatch.update({
      where: { id: batch.id },
      data: {
        status: "FAILED",
        errorMessage: String(err.message || err),
        finishedAt: new Date(),
      },
    });
    throw err;
  }
}

/**
 * Hapus satu batch upload HSPK BESERTA SELURUH ISINYA, dalam satu transaksi:
 *   1. lepas tautan master AHSP dari item BV/RAB (snapshot harga tetap utuh),
 *   2. hapus JobComponent milik JobType batch ini ATAU yang memakai PriceItem batch ini,
 *   3. hapus JobType batch ini,
 *   4. hapus PriceItem batch ini (harga dasar ikut hilang sesuai kebutuhan UI),
 *   5. hapus UploadIssue,
 *   6. hapus UploadBatch.
 * Dipakai oleh DELETE /api/uploads/:id dan legacy /api/del/:id.
 */
async function deleteUploadBatchData(db, batchId) {
  await db.$transaction(async (tx) => {
    const [jobTypes, priceItems] = await Promise.all([
      tx.jobType.findMany({ where: { batchId }, select: { id: true } }),
      tx.priceItem.findMany({ where: { batchId }, select: { id: true } }),
    ]);
    const jobTypeIds = jobTypes.map((item) => item.id);
    const priceItemIds = priceItems.map((item) => item.id);

    if (jobTypeIds.length > 0) {
      await tx.bvItem.updateMany({
        where: { sourceJobTypeId: { in: jobTypeIds } },
        data: { sourceJobTypeId: null },
      });
      await tx.rabItem.updateMany({
        where: { sourceJobTypeId: { in: jobTypeIds } },
        data: { sourceJobTypeId: null },
      });
    }

    // PriceItem bisa dipakai AHSP dari batch lain karena importer melakukan upsert.
    // Lepas ownership hanya untuk harga yang masih dipakai luar batch; harga yang
    // eksklusif tetap dihapus bersama batch agar tidak meninggalkan data yatim.
    let sharedPriceIds = [];
    if (priceItemIds.length > 0) {
      const sharedComponents = await tx.jobComponent.findMany({
        where: {
          priceItemId: { in: priceItemIds },
          ...(jobTypeIds.length > 0 ? { jobTypeId: { notIn: jobTypeIds } } : {}),
        },
        select: { priceItemId: true },
      });
      sharedPriceIds = [...new Set(sharedComponents.map((component) => component.priceItemId))];
      if (sharedPriceIds.length > 0) {
        await tx.priceItem.updateMany({
          where: { id: { in: sharedPriceIds } },
          data: { batchId: null },
        });
      }
    }

    if (jobTypeIds.length > 0) {
      await tx.jobComponent.deleteMany({
        where: { jobTypeId: { in: jobTypeIds } },
      });
    }
    await tx.jobType.deleteMany({ where: { batchId } });
    await tx.priceItem.deleteMany({
      where: {
        batchId,
        ...(sharedPriceIds.length > 0 ? { id: { notIn: sharedPriceIds } } : {}),
      },
    });
    await tx.uploadIssue.deleteMany({ where: { batchId } });
    await tx.uploadBatch.delete({ where: { id: batchId } });
  });
}

module.exports = { importParsedData, classifyResourceType, deleteUploadBatchData };
