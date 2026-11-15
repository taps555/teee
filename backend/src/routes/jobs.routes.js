'use strict';

const express = require('express');
const prisma = require('../lib/prisma');
const { calculateJobPrice } = require('../services/calculateService');
const { computeNextAhspReference, resolveGroupTitle } = require('../services/hspkCodeService');
const { verifyToken, authorizeRoles } = require('../middleware/auth');
const { writeActivityLog } = require('../services/activityLogService');

const router = express.Router();
const HSPK_WRITE_ROLES = ['OWNER', 'ADMIN', 'PERENCANA'];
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
  if (grade && grade !== 'undefined') where.grade = String(grade);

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
  const activeWhere = { ...where, isActive: true };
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
  });
  res.json({ data: items, pagination: { total, page: pageNum, pageSize: size } });
});




/** POST /jobs — tambah item HSPK dari web */
router.post('/jobs', verifyToken, authorizeRoles(...HSPK_WRITE_ROLES), async (req, res) => {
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
      data: { name: name.trim(), paymentUnit: paymentUnit.trim(), category: category || null, reference: reference || null, period: parsedPeriod, grade: grade || null, workCategoryId: resolvedWorkCategoryId, discipline: null,        components: { create: components.map((component) => ({ priceItemId: component.priceItemId, section: component.section, coefficient: Number(component.coefficient), unitPrice: component.unitPrice != null ? Number(component.unitPrice) : undefined })) } },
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
router.put('/jobs/:id', verifyToken, authorizeRoles(...HSPK_WRITE_ROLES), async (req, res) => {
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
          create: components?.map(comp => ({ // Insert ulang berdasarkan form
            priceItemId: comp.priceItemId,
            section: comp.section,
            coefficient: comp.coefficient,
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

/** DELETE /jobs/:id — Hapus Jenis Pekerjaan beserta komponennya */
router.delete('/jobs/:id', verifyToken, authorizeRoles(...HSPK_DELETE_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.jobType.findUnique({ where: { id }, include: { _count: { select: { bvItems: true } } } });
    if (!existing) return res.status(404).json({ error: 'Gagal menonaktifkan: Pekerjaan tidak ditemukan.' });
    const updated = await prisma.jobType.update({ where: { id }, data: { isActive: false } });
    await audit(req, 200, updated);
    return res.json({ message: 'Pekerjaan dinonaktifkan. Data BV/RAB lama tetap aman.', data: updated });
  } catch (error) {
    console.error('Error Archive Job:', error);
    return res.status(500).json({ error: 'Terjadi kesalahan saat menonaktifkan data.' });
  }
});

module.exports = router;

