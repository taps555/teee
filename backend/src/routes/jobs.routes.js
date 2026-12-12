'use strict';

const express = require('express');
const prisma = require('../lib/prisma');
const { calculateJobPrice } = require('../services/calculateService');
const { computeNextAhspReference, resolveGroupTitle } = require('../services/hspkCodeService');
const { verifyToken, authorizeRoles } = require('../middleware/auth');
const { writeActivityLog } = require('../services/activityLogService');
const { syncMasterToJobComponents, findMasterMatch } = require('../services/priceItemPropagationService');
const { requireModuleManage } = require('../middleware/moduleAccess');


const router = express.Router();
// Tulis HSPK ikut Pengaturan > Akses (modul hspk_editor, level Kelola).
const requireHspkManage = requireModuleManage('hspk_editor', 'HSPK / AHSP');
const HSPK_DELETE_ROLES = ['OWNER', 'ADMIN'];

function hasValidComponent(component) {
  const coefficient = Number(component?.coefficient);
  const unitPrice = component?.unitPrice == null ? 0 : Number(component.unitPrice);
  return Boolean(
    component?.priceItemId
    && ['BAHAN', 'UPAH', 'ALAT'].includes(component?.section)
    && Number.isFinite(coefficient)
    && coefficient > 0
    && Number.isFinite(unitPrice)
    && unitPrice >= 0
  );
}

async function validateComponents(components) {
  if (!Array.isArray(components)) throw new TypeError('Komponen HSPK wajib berupa array.');
  const seen = new Set();
  for (const component of components) {
    if (!hasValidComponent(component)) throw new TypeError('Komponen HSPK tidak valid. Koefisien harus lebih besar dari 0 dan harga tidak negatif.');
    const key = `${component.section}:${component.priceItemId}`;
    if (seen.has(key)) throw new TypeError(`Komponen HSPK ganda: ${key}.`);
    seen.add(key);
  }
  const priceIds = [...new Set(components.map((component) => component.priceItemId))];
  const rows = await prisma.priceItem.findMany({ where: { id: { in: priceIds } }, select: { id: true, type: true, unit: true, name: true } });
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const component of components) {
    const price = byId.get(component.priceItemId);
    if (!price) throw new TypeError(`Master komponen tidak ditemukan: ${component.priceItemId}.`);
    if (price.type !== component.section) throw new TypeError(`Jenis master ${price.name} tidak cocok dengan section ${component.section}.`);
  }
}

function audit(req, statusCode, responseBody) {
  return writeActivityLog(prisma, req, { statusCode, responseBody }).catch((error) => {
    console.error('HSPK audit log gagal:', error.message);
    return null;
  });
}

/** GET /api/jobs?period=2026&q=beton&category=...&workCategoryId=... */
router.get('/jobs', async (req, res) => {
  const { period, q, category, discipline, grade, workCategoryId, page, pageSize } = req.query;
  const where = {};
  const parsedPeriod = period === undefined || period === '' || String(period) === 'undefined'
    ? null : parseInt(period, 10);
  if (parsedPeriod !== null && Number.isInteger(parsedPeriod)) where.period = parsedPeriod;
  const searchTerm = String(q || '').trim();
  if (searchTerm && searchTerm !== 'undefined') where.name = { contains: searchTerm, mode: 'insensitive' };
  if (category && category !== 'undefined') where.category = { contains: String(category), mode: 'insensitive' };
  // Grade: master tanpa grade tetap ikut tampil, karena HSPK buatan web boleh
  // disimpan tanpa grade — kalau difilter keras, item itu tidak pernah ketemu
  // di pencarian "Cari Jenis Pekerjaan Master" walau sudah tersimpan.
  const gradeFilter = grade && grade !== 'undefined'
    ? { OR: [{ grade: String(grade) }, { grade: null }] }
    : null;

  // Filter kategori: sama dengan buildWorkCategoryItemWhere di BV/RAB —
  // kategori SIPIL/INTERIOR juga mencakup data legacy (workCategoryId null,
  // masih memakai discipline) agar master lama tetap kebaca.
  if (workCategoryId) {
    const wc = await prisma.workCategory.findUnique({
      where: { id: workCategoryId },
      select: { code: true },
    });
    const code = String(wc?.code || '').toUpperCase();
    if (code === 'SIPIL' || code === 'INTERIOR') {
      where.OR = [
        { workCategoryId },
        { workCategoryId: null, discipline: code },
      ];
    } else {
      where.workCategoryId = workCategoryId;
    }
  } else if (discipline) {
    where.discipline = discipline;
  }

  // Pagination: default pageSize 30, batas wajar. Total dihitung agar UI bisa
  // menghitung jumlah halaman; tanpa pagination semua ribuan baris ter-load.
  const size = Math.min(Math.max(parseInt(pageSize, 10) || 30, 1), 200);
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const activeWhere = { ...where, isActive: true, ...(gradeFilter ? { AND: [gradeFilter] } : {}) };
  const total = await prisma.jobType.count({ where: activeWhere });
  const jobs = await prisma.jobType.findMany({
    where: activeWhere,
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
    skip: (pageNum - 1) * size,
    take: size,
    select: {
      id: true, name: true, paymentUnit: true, category: true,
      period: true, needsReview: true, reference: true, discipline: true, grade: true,
      workCategoryId: true,
      workCategory: { select: { id: true, code: true, name: true } },
    },
  });
  res.json({ data: jobs, pagination: { total, page: pageNum, pageSize: size } });
});

/**
 * GET /api/jobs/code-options?workCategoryId=...&period=2026&category=Persiapan
 * Mengembalikan daftar kelompok kode AHSP yang sudah ada beserta kode berikutnya.
 * Kode mengikuti struktur AHSP (contoh 1.1.1 -> 1.1.1.7), tidak diketik bebas.
 */
router.get('/jobs/code-options', async (req, res) => {
  try {
    const { workCategoryId, period, category } = req.query;
    const parsedPeriod = Number(period);
    if (!Number.isInteger(parsedPeriod)) {
      return res.status(400).json({ error: 'Periode wajib berupa tahun yang valid.' });
    }
    if (!workCategoryId) {
      return res.status(400).json({ error: 'Kategori pekerjaan wajib dipilih.' });
    }
    const where = { workCategoryId: String(workCategoryId), period: parsedPeriod, reference: { not: null } };
    if (category && String(category) !== 'undefined' && String(category).trim()) {
      where.category = String(category).trim();
    }
    const rows = await prisma.jobType.findMany({ where, select: { reference: true, name: true, category: true } });

    const groups = new Map();
    for (const row of rows) {
      const reference = String(row.reference || '').trim();
      if (!reference) continue;
      const segments = reference.split('.');
      if (segments.length < 3) continue;
      const prefix = segments.slice(0, 3).join('.');
      if (!groups.has(prefix)) groups.set(prefix, []);
      groups.get(prefix).push({ segments, reference, name: row.name });
    }

    const options = [];
    for (const [prefix, list] of groups.entries()) {
      // Kedalaman kode mengikuti AHSP: bisa 3, 4, atau 5 segmen.
      const maxDepth = Math.max(...list.map((item) => item.segments.length));
      const deepest = list.filter((item) => item.segments.length === maxDepth);
      let best = null;
      let bestNumber = -1;
      for (const item of deepest) {
        const lastNumber = parseInt(item.segments[item.segments.length - 1], 10);
        if (Number.isFinite(lastNumber) && lastNumber > bestNumber) {
          bestNumber = lastNumber;
          best = item.segments;
        }
      }
      if (!best) continue;
      const nextSegments = [...best];
      nextSegments[nextSegments.length - 1] = String(bestNumber + 1);
      const title = resolveGroupTitle(prefix, category || rows[0]?.category, list[0]?.name);
      options.push({
        prefix,
        title,
        depth: maxDepth,
        count: list.length,
        last: best.join('.'),
        next: nextSegments.join('.'),
        sampleItems: list.slice(0, 5).map((item) => ({ ref: item.reference, name: item.name })),
      });
    }

    options.sort((a, b) => {
      const left = a.prefix.split('.').map(Number);
      const right = b.prefix.split('.').map(Number);
      for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
        const diff = (left[i] || 0) - (right[i] || 0);
        if (diff !== 0) return diff;
      }
      return 0;
    });

    const distinctCategories = await prisma.jobType.findMany({
      where: { workCategoryId: String(workCategoryId), period: parsedPeriod, category: { not: null } },
      distinct: ['category'],
      select: { category: true },
      orderBy: { category: 'asc' },
    });

    res.json({
      category: category ? String(category).trim() : null,
      period: parsedPeriod,
      options,
      categories: distinctCategories.map((row) => row.category).filter(Boolean),
    });
  } catch (error) {
    console.error('Error Code Options:', error);
    res.status(500).json({ error: 'Gagal menyiapkan kode pekerjaan.' });
  }
});

/** GET /api/jobs/:id — detail AHSP lengkap dengan harga total terhitung */
router.get('/jobs/:id', async (req, res) => {
  const result = await calculateJobPrice(req.params.id);
  if (!result) return res.status(404).json({ error: 'Jenis pekerjaan tidak ditemukan.' });
  res.json(result);
});

/** GET /api/price-items?period=2026&type=BAHAN&q=semen */
router.get('/price-items', async (req, res) => {
  const { period, type, q, discipline, grade, workCategoryId, page, pageSize } = req.query;
  const where = {};
  const parsedPeriod = period === undefined || period === '' || String(period) === 'undefined'
    ? null : parseInt(period, 10);
  if (parsedPeriod !== null && Number.isInteger(parsedPeriod)) where.period = parsedPeriod;
  if (type && type !== 'undefined') where.type = String(type);
  const searchTerm = String(q || '').trim();
  if (searchTerm && searchTerm !== 'undefined') where.name = { contains: searchTerm, mode: 'insensitive' };
  if (discipline && discipline !== 'undefined') where.discipline = String(discipline);
  if (grade && grade !== 'undefined') where.grade = String(grade);
  if (workCategoryId && workCategoryId !== 'undefined') where.workCategoryId = String(workCategoryId);

  const size = Math.min(Math.max(parseInt(pageSize, 10) || 50, 1), 500);
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const total = await prisma.priceItem.count({ where });
  const items = await prisma.priceItem.findMany({
    where,
    orderBy: { name: 'asc' },
    skip: (pageNum - 1) * size,
    take: size,
    include: { workCategory: { select: { id: true, code: true, name: true } } },
  });
  res.json({ data: items, pagination: { total, page: pageNum, pageSize: size } });
});

/** Validasi payload master bahan/jasa/alat */
function parsePriceItemPayload(body) {
  const type = String(body.type || '').toUpperCase();
  if (!['BAHAN', 'ALAT', 'UPAH'].includes(type)) throw new TypeError('Type harus BAHAN, ALAT, atau UPAH.');
  const name = String(body.name || '').trim();
  if (!name) throw new TypeError('Nama item wajib diisi.');
  if (name.length > 160) throw new TypeError('Nama item maksimal 160 karakter.');
  const unit = String(body.unit || '').trim();
  if (!unit) throw new TypeError('Satuan wajib diisi.');
  const price = Number(body.price);
  if (!Number.isFinite(price) || price < 0) throw new TypeError('Harga harus angka >= 0.');
  const period = Number(body.period);
  if (!Number.isInteger(period) || period < 2000 || period > 2100) throw new TypeError('Periode harus tahun yang valid.');
  const grade = body.grade ? String(body.grade) : null;
  const discipline = body.discipline ? String(body.discipline) : null;
  const workCategoryId = body.workCategoryId ? String(body.workCategoryId) : null;
  return { type, name, unit, price, period, grade, discipline, workCategoryId };
}

/** POST /price-items — tambah item master bahan/jasa/alat */
router.post('/price-items', verifyToken, requireHspkManage, async (req, res) => {
  try {
    const data = parsePriceItemPayload(req.body);
    const created = await prisma.priceItem.create({ data });
    await audit(req, 201, { message: 'PRICE_ITEM_CREATE', data: created });
    res.status(201).json({ message: 'Item master berhasil ditambahkan.', data: created });
  } catch (error) {
    if (error instanceof TypeError) return res.status(400).json({ error: error.message });
    if (error.code === 'P2002') return res.status(409).json({ error: 'Item master dengan identitas yang sama sudah ada.' });
    console.error('Error Create PriceItem:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat menambah item master.' });
  }
});

/** GET /price-items/:id — ambil satu item master by id */
router.get('/price-items/:id', async (req, res) => {
  try {
    const item = await prisma.priceItem.findUnique({ where: { id: req.params.id } });
    if (!item) return res.status(404).json({ error: 'Item master tidak ditemukan.' });
    res.json({ data: item });
  } catch (error) {
    console.error('Error Get PriceItem:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat mengambil item master.' });
  }
});

/**
 * POST /jobs/from-rab — simpan baris pekerjaan RAB sebagai satuan pekerjaan
 * (JobType master HSPK baru). Gate: aksi sensitif Hspk.SaveFromRab.
 * Dedupe: nama sama (case-insensitive) dalam kategori+periode sama => 409
 * dengan data existing; nama mirip dikembalikan sebagai suggestions.
 */
router.post('/jobs/from-rab', verifyToken, async (req, res) => {
  try {
    const { canUseAction } = require('../services/permissionService');
    const allowed = await canUseAction(prisma, { id: req.user.userId || req.user.id, role: req.user.role }, 'Hspk.SaveFromRab');
    if (!allowed) return res.status(403).json({ error: 'Role Anda tidak punya izin menyimpan satuan pekerjaan.' });

    const { name, paymentUnit, workCategoryId, period, grade, reference, components = [] } = req.body;
    const trimmedName = String(name || '').trim();
    if (!trimmedName) return res.status(400).json({ error: 'Nama satuan pekerjaan wajib diisi.' });
    if (!String(paymentUnit || '').trim()) return res.status(400).json({ error: 'Satuan wajib diisi.' });
    if (!Array.isArray(components) || components.length === 0) return res.status(400).json({ error: 'Komponen minimal satu baris.' });
    const parsedPeriod = Number(period);
    if (!Number.isInteger(parsedPeriod) || parsedPeriod < 2000 || parsedPeriod > 2100) return res.status(400).json({ error: 'Periode harus tahun yang valid.' });
    let resolvedCategory = workCategoryId;
    if (!resolvedCategory) {
      const fallbackCat = await prisma.workCategory.findFirst({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true } });
      resolvedCategory = fallbackCat?.id;
    }
    if (!resolvedCategory) return res.status(400).json({ error: 'Kategori pekerjaan wajib dipilih.' });

    // Dedupe: exact (nama sama, kategori sama, periode sama).
    const exact = await prisma.jobType.findFirst({
      where: {
        name: { equals: trimmedName, mode: 'insensitive' },
        workCategoryId: resolvedCategory,
        period: parsedPeriod,
      },
      select: { id: true, name: true, reference: true, period: true },
    });
    if (exact) {
      return res.status(409).json({
        error: `Satuan pekerjaan "${exact.name}" sudah ada (kode ${exact.reference || '-'}, periode ${exact.period}).`,
        conflict: true,
        existing: exact,
      });
    }

    // Komponen wajib valid & link ke master PriceItem.
    await validateComponents(components);

    const created = await prisma.jobType.create({
      data: {
        name: trimmedName,
        paymentUnit: String(paymentUnit).trim(),
        category: req.body.category || null,
        reference: reference ? String(reference).trim() : null,
        period: parsedPeriod,
        grade: grade || null,
        workCategoryId: resolvedCategory,
        discipline: null,
        components: { create: components.map((component, index) => ({
          priceItemId: component.priceItemId,
          section: component.section,
          coefficient: Number(component.coefficient),
          order: Number.isInteger(component.order) ? component.order : index,
          unitPrice: component.unitPrice != null ? Number(component.unitPrice) : undefined,
        })) },
      },
      include: { components: { include: { priceItem: true } } },
    });
    const response = { message: 'Satuan pekerjaan baru berhasil disimpan ke master HSPK.', data: created };
    await audit(req, 201, response);
    res.status(201).json(response);
  } catch (error) {
    if (error instanceof TypeError) return res.status(400).json({ error: error.message });
    console.error('Error Create Job From RAB:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat menyimpan satuan pekerjaan.' });
  }
});

/** PUT /price-items/:id — ubah item master; harga baru menjalar ke RAB aktif */
router.put('/price-items/:id', verifyToken, requireHspkManage, async (req, res) => {
  try {
    const { id } = req.params;
    const data = parsePriceItemPayload(req.body);
    const existing = await prisma.priceItem.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Item master tidak ditemukan.' });
    const typeChanged = existing.type !== data.type;
    const updated = await prisma.priceItem.update({ where: { id }, data });
    // Tipe master berubah: section komponen yang memakai item ini wajib ikut
    // pindah, kalau tidak komponen HSPK/RAB jadi tidak valid saat disimpan
    // ("Jenis master X tidak cocok dengan section Y").
    let realignedComponents = 0;
    if (typeChanged) {
      const [jobRows, rabRows] = await prisma.$transaction([
        prisma.jobComponent.updateMany({ where: { priceItemId: id, section: { not: data.type } }, data: { section: data.type } }),
        prisma.rabItemComponent.updateMany({ where: { priceItemId: id, section: { not: data.type } }, data: { section: data.type } }),
      ]);
      realignedComponents = jobRows.count + rabRows.count;
    }
    // Master berubah: RAB TIDAK ikut otomatis (menunggu aksi "Sinkron Harga
    // Master" di halaman RAB). Yang disamakan hanya snapshot harga HSPK.
    const propagation = await syncMasterToJobComponents(prisma, id);
    await audit(req, 200, { message: 'PRICE_ITEM_UPDATE', data: updated, propagation, typeChanged, realignedComponents });
    const hspkNote = propagation.touchedJobComponents
      ? ` ${propagation.touchedJobComponents} komponen HSPK ikut disamakan.` : '';
    res.json({
      message: `Item master diperbarui.${hspkNote} Harga RAB belum berubah — pakai "Sinkron Harga Master" di halaman RAB untuk menerapkannya.`
        + (typeChanged ? ` Tipe diubah ${existing.type} → ${data.type}; ${realignedComponents} komponen ikut disesuaikan.` : ''),
      data: { ...updated, realignedComponents },
      propagation,
    });
  } catch (error) {
    if (error instanceof TypeError) return res.status(400).json({ error: error.message });
    if (error.code === 'P2002') return res.status(409).json({ error: 'Item master dengan identitas yang sama sudah ada.' });
    console.error('Error Update PriceItem:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat mengubah item master.' });
  }
});

/** DELETE /price-items/bulk — hapus banyak item master sekaligus.
 *  Item yang masih dipakai di komponen HSPK / RAB dilewati (bukan digagalkan),
 *  supaya satu item bermasalah tidak membatalkan seluruh penghapusan. */
router.delete('/price-items/bulk', verifyToken, authorizeRoles(...HSPK_DELETE_ROLES), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.filter(Boolean))] : [];
    if (ids.length === 0) return res.status(400).json({ error: 'Tidak ada item yang dipilih untuk dihapus.' });

    const rows = await prisma.priceItem.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const found = new Set(rows.map((row) => row.id));
    const missing = ids.filter((id) => !found.has(id));

    const usage = await prisma.jobComponent.groupBy({
      by: ['priceItemId'],
      where: { priceItemId: { in: rows.map((row) => row.id) } },
      _count: { _all: true },
    });
    const rabUsage = await prisma.rabItemComponent.groupBy({
      by: ['priceItemId'],
      where: { priceItemId: { in: rows.map((row) => row.id) } },
      _count: { _all: true },
    });
    const usedIds = new Set([
      ...usage.map((row) => row.priceItemId),
      ...rabUsage.map((row) => row.priceItemId),
    ]);

    const deletable = rows.filter((row) => !usedIds.has(row.id)).map((row) => row.id);
    const skipped = rows
      .filter((row) => usedIds.has(row.id))
      .map((row) => ({ id: row.id, name: row.name, reason: 'Masih dipakai di komponen HSPK/RAB' }));

    if (deletable.length > 0) {
      await prisma.priceItem.deleteMany({ where: { id: { in: deletable } } });
    }

    const result = { deleted: deletable.length, skipped, missing };
    await audit(req, 200, { message: 'PRICE_ITEM_BULK_DELETE', data: result });
    res.json({
      message: `${deletable.length} item master dihapus${skipped.length ? `, ${skipped.length} dilewati karena masih dipakai` : ''}.`,
      data: result,
    });
  } catch (error) {
    console.error('Error Bulk Delete PriceItem:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat menghapus item master.' });
  }
});

/** DELETE /price-items/:id — hapus item master (ditolak kalau masih dipakai) */
router.delete('/price-items/:id', verifyToken, authorizeRoles(...HSPK_DELETE_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const [jobUsage, rabUsage] = await Promise.all([
      prisma.jobComponent.count({ where: { priceItemId: id } }),
      prisma.rabItemComponent.count({ where: { priceItemId: id } }),
    ]);
    if (jobUsage > 0 || rabUsage > 0) {
      return res.status(409).json({
        error: `Item masih dipakai di ${jobUsage} komponen HSPK dan ${rabUsage} komponen RAB. Lepas pemakaiannya dulu sebelum menghapus.`,
      });
    }
    const deleted = await prisma.priceItem.delete({ where: { id } });
    await audit(req, 200, { message: 'PRICE_ITEM_DELETE', data: deleted });
    res.json({ message: 'Item master dihapus.', data: deleted });
  } catch (error) {
    console.error('Error Delete PriceItem:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat menghapus item master.' });
  }
});




/** POST /jobs — tambah item HSPK dari web */
router.post('/jobs', verifyToken, requireHspkManage, async (req, res) => {
  try {
    const { name, paymentUnit, category, reference, period, grade, workCategoryId, components = [] } = req.body;
    const parsedPeriod = Number(period);
    if (!String(name || '').trim() || !String(paymentUnit || '').trim()) return res.status(400).json({ error: 'Nama pekerjaan dan satuan wajib diisi.' });
    if (!Number.isInteger(parsedPeriod) || parsedPeriod < 2000 || parsedPeriod > 2100) return res.status(400).json({ error: 'Periode harus berupa tahun yang valid.' });
    let resolvedWorkCategoryId = workCategoryId;
    if (!resolvedWorkCategoryId) {
      const fallbackCat = await prisma.workCategory.findFirst({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true }
      });
      resolvedWorkCategoryId = fallbackCat?.id;
    }
    if (!resolvedWorkCategoryId) return res.status(400).json({ error: 'Kategori pekerjaan wajib dipilih.' });
    const categoryRow = await prisma.workCategory.findUnique({ where: { id: resolvedWorkCategoryId }, select: { id: true, isActive: true } });
    if (!categoryRow?.isActive) return res.status(400).json({ error: 'Kategori pekerjaan tidak aktif atau tidak ditemukan.' });
    await validateComponents(components);
    const priceIds = [...new Set(components.map((component) => component.priceItemId))];
    const created = await prisma.jobType.create({
      data: {
        name: name.trim(), paymentUnit: paymentUnit.trim(), category: category || null, reference: reference || null, period: parsedPeriod, grade: grade || null, workCategoryId: resolvedWorkCategoryId, discipline: null,
        components: {
          create: components.map((component, index) => ({
            priceItemId: component.priceItemId,
            section: component.section,
            coefficient: Number(component.coefficient),
            order: Number.isInteger(component.order) ? component.order : index,
            unitPrice: component.unitPrice != null ? Number(component.unitPrice) : undefined,
          })),
        },
      },
      include: { components: { include: { priceItem: true } } },
    });
    const response = { message: 'Item HSPK berhasil ditambahkan.', data: created };
    await audit(req, 201, response);
    res.status(201).json(response);
  } catch (error) {
    if (error instanceof TypeError) return res.status(400).json({ error: error.message });
    if (error.code === 'P2002') return res.status(409).json({ error: 'Item HSPK dengan identitas yang sama sudah ada.' });
    console.error('Error Create Job:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat menambah item HSPK.' });
  }
});

/** PUT /jobs/:id — Update Pekerjaan dan Replace Komponennya */
router.put('/jobs/:id', verifyToken, requireHspkManage, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, paymentUnit, category, reference, period, grade, workCategoryId, components } = req.body;
    if (!String(name || '').trim() || !String(paymentUnit || '').trim()) {
      return res.status(400).json({ error: 'Nama pekerjaan dan satuan wajib diisi.' });
    }
    const parsedPeriod = Number(period);
    if (!Number.isInteger(parsedPeriod) || parsedPeriod < 2000 || parsedPeriod > 2100) {
      return res.status(400).json({ error: 'Periode harus berupa tahun yang valid.' });
    }
    await validateComponents(components);
    const existingJob = await prisma.jobType.findUnique({ where: { id } });
    if (!existingJob) return res.status(404).json({ error: 'Jenis pekerjaan tidak ditemukan.' });

    // Prisma Nested Update: Hapus semua komponen lama, lalu masukkan komponen baru.
    // Ini mencegah error "data tertinggal" jika user menghapus suatu bahan saat edit.
    const updatedJob = await prisma.jobType.update({
      where: { id },
      data: {
        name,
        paymentUnit,
        category,
        reference,
        period: parsedPeriod,
        grade: grade || null,
        ...(workCategoryId !== undefined ? { workCategoryId: workCategoryId || null } : {}),
        components: {
          deleteMany: {}, // Hapus komponen lama
          create: components?.map((comp, index) => ({ // Insert ulang berdasarkan form
            priceItemId: comp.priceItemId,
            section: comp.section,
            coefficient: comp.coefficient,
            order: Number.isInteger(comp.order) ? comp.order : index,
            unitPrice: comp.unitPrice != null ? Number(comp.unitPrice) : undefined,
          })) || []
        }
      }
    });

    const response = { message: 'Pekerjaan berhasil diperbarui', data: updatedJob };
    await audit(req, 200, response);
    res.json(response);
  } catch (error) {
    if (error instanceof TypeError) return res.status(400).json({ error: error.message });
    if (error.code === 'P2002') {
      return res.status(400).json({ error: 'Konflik! Kombinasi nama, satuan, dan tahun bentrok dengan pekerjaan lain.' });
    }
    console.error('Error Update Job:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat memperbarui data.' });
  }
});

// ==========================================
// 4. DELETE (DELETE)
// ==========================================

/** DELETE /jobs/bulk — hapus permanen banyak item HSPK sekaligus.
 *  Item yang masih terikat ke BV/RAB DILEWATI dan dilaporkan di data.skipped. */
router.delete('/jobs/bulk', verifyToken, authorizeRoles(...HSPK_DELETE_ROLES), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.filter(Boolean))] : [];
    if (ids.length === 0) return res.status(400).json({ error: 'Tidak ada item yang dipilih untuk dihapus.' });

    const rows = await prisma.jobType.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const found = new Set(rows.map((row) => row.id));
    const missing = ids.filter((id) => !found.has(id));
    const rowIds = rows.map((row) => row.id);

    const [bvUsage, rabUsage] = await Promise.all([
      prisma.bvItem.groupBy({ by: ['sourceJobTypeId'], where: { sourceJobTypeId: { in: rowIds } }, _count: { _all: true } }),
      prisma.rabItem.groupBy({ by: ['sourceJobTypeId'], where: { sourceJobTypeId: { in: rowIds } }, _count: { _all: true } }),
    ]);
    const bvMap = new Map(bvUsage.map((row) => [row.sourceJobTypeId, row._count._all]));
    const rabMap = new Map(rabUsage.map((row) => [row.sourceJobTypeId, row._count._all]));

    const deletable = [];
    const skipped = [];
    for (const row of rows) {
      const bv = bvMap.get(row.id) || 0;
      const rab = rabMap.get(row.id) || 0;
      if (bv > 0 || rab > 0) {
        skipped.push({ id: row.id, name: row.name, reason: `Masih terikat ke ${bv} baris BV dan ${rab} baris RAB` });
      } else {
        deletable.push(row.id);
      }
    }

    if (deletable.length > 0) {
      await prisma.jobType.deleteMany({ where: { id: { in: deletable } } });
    }

    const result = { deleted: deletable.length, skipped, missing };
    await audit(req, 200, { message: 'JOB_BULK_DELETE', data: result });
    res.json({
      message: `${deletable.length} item HSPK dihapus permanen${skipped.length ? `, ${skipped.length} dilewati karena masih terikat BV/RAB` : ''}.`,
      data: result,
    });
  } catch (error) {
    console.error('Error Bulk Delete Job:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat menghapus data.' });
  }
});

/** DELETE /jobs/:id — hapus permanen item HSPK beserta komponennya.
 *  DITOLAK kalau item masih terikat ke baris BV atau RAB. */
router.delete('/jobs/:id', verifyToken, authorizeRoles(...HSPK_DELETE_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.jobType.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!existing) return res.status(404).json({ error: 'Gagal menghapus: pekerjaan tidak ditemukan.' });

    const [bvCount, rabCount] = await Promise.all([
      prisma.bvItem.count({ where: { sourceJobTypeId: id } }),
      prisma.rabItem.count({ where: { sourceJobTypeId: id } }),
    ]);
    if (bvCount > 0 || rabCount > 0) {
      return res.status(409).json({
        error: `Item masih terikat ke ${bvCount} baris BV dan ${rabCount} baris RAB. Lepaskan keterikatan itu dulu sebelum menghapus.`,
      });
    }

    // JobComponent ikut terhapus (onDelete: Cascade pada relasi jobType).
    const deleted = await prisma.jobType.delete({ where: { id } });
    await audit(req, 200, { message: 'JOB_DELETE', data: deleted });
    return res.json({ message: 'Item HSPK dihapus permanen.', data: deleted });
  } catch (error) {
    console.error('Error Delete Job:', error);
    return res.status(500).json({ error: 'Terjadi kesalahan saat menghapus data.' });
  }
});

module.exports = router;

