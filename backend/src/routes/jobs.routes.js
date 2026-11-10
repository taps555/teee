'use strict';

const express = require('express');
const prisma = require('../lib/prisma');
const { calculateJobPrice } = require('../services/calculateService');
const { verifyToken } = require('../middleware/auth');

const router = express.Router();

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
  const total = await prisma.jobType.count({ where });
  const jobs = await prisma.jobType.findMany({
    where,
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
router.post('/jobs', verifyToken, async (req, res) => {
  try {
    const { name, paymentUnit, category, reference, period, grade, workCategoryId, components = [] } = req.body;
    const parsedPeriod = Number(period);
    if (!String(name || '').trim() || !String(paymentUnit || '').trim()) return res.status(400).json({ error: 'Nama pekerjaan dan satuan wajib diisi.' });
    if (!Number.isInteger(parsedPeriod) || parsedPeriod < 2000 || parsedPeriod > 2100) return res.status(400).json({ error: 'Periode harus berupa tahun yang valid.' });
    if (!workCategoryId) return res.status(400).json({ error: 'Kategori pekerjaan wajib dipilih.' });
    const categoryRow = await prisma.workCategory.findUnique({ where: { id: workCategoryId }, select: { id: true, isActive: true } });
    if (!categoryRow?.isActive) return res.status(400).json({ error: 'Kategori pekerjaan tidak aktif atau tidak ditemukan.' });
    if (!Array.isArray(components)) return res.status(400).json({ error: 'Komponen HSPK wajib berupa array.' });
    for (const component of components) {
      const coefficient = Number(component?.coefficient);
      if (!component?.priceItemId || !['BAHAN', 'UPAH', 'ALAT'].includes(component?.section) || !Number.isFinite(coefficient) || coefficient < 0) {
        return res.status(400).json({ error: 'Komponen HSPK tidak valid.' });
      }
    }
    const created = await prisma.jobType.create({
      data: { name: name.trim(), paymentUnit: paymentUnit.trim(), category: category || null, reference: reference || null, period: parsedPeriod, grade: grade || null, workCategoryId, discipline: null, components: { create: components.map((component) => ({ priceItemId: component.priceItemId, section: component.section, coefficient: Number(component.coefficient) })) } },
      include: { components: { include: { priceItem: true } } },
    });
    res.status(201).json({ message: 'Item HSPK berhasil ditambahkan.', data: created });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'Item HSPK dengan identitas yang sama sudah ada.' });
    console.error('Error Create Job:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat menambah item HSPK.' });
  }
});

/** PUT /jobs/:id — Update Pekerjaan dan Replace Komponennya */
router.put('/jobs/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, paymentUnit, category, reference, period, components } = req.body;
    if (!String(name || '').trim() || !String(paymentUnit || '').trim()) {
      return res.status(400).json({ error: 'Nama pekerjaan dan satuan wajib diisi.' });
    }
    const parsedPeriod = Number(period);
    if (!Number.isInteger(parsedPeriod) || parsedPeriod < 2000 || parsedPeriod > 2100) {
      return res.status(400).json({ error: 'Periode harus berupa tahun yang valid.' });
    }
    if (!Array.isArray(components)) {
      return res.status(400).json({ error: 'Komponen HSPK wajib berupa array.' });
    }
    for (const component of components) {
      const coefficient = Number(component?.coefficient);
      if (!component?.priceItemId || !['BAHAN', 'UPAH', 'ALAT'].includes(component?.section)) {
        return res.status(400).json({ error: 'Setiap komponen wajib memiliki master item dan jenis yang valid.' });
      }
      if (!Number.isFinite(coefficient) || coefficient < 0) {
        return res.status(400).json({ error: 'Koefisien komponen harus berupa angka tidak negatif.' });
      }
    }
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
        components: {
          deleteMany: {}, // Hapus komponen lama
          create: components?.map(comp => ({ // Insert ulang berdasarkan form
            priceItemId: comp.priceItemId,
            section: comp.section,
            coefficient: comp.coefficient
          })) || []
        }
      }
    });

    res.json({ message: 'Pekerjaan berhasil diperbarui', data: updatedJob });
  } catch (error) {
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
router.delete('/jobs/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;

    // Karena skema Prisma kamu menggunakan relasi onDelete: Cascade pada JobComponent,
    // menghapus JobType otomatis akan membersihkan isi JobComponent tanpa sisa.
    await prisma.jobType.delete({
      where: { id }
    });

    res.json({ message: 'Pekerjaan beserta rinciannya berhasil dihapus.' });
  } catch (error) {
    // P2025: Record to delete does not exist
    if (error.code === 'P2025') {
      return res.status(404).json({ error: 'Gagal menghapus: Pekerjaan tidak ditemukan.' });
    }
    console.error('Error Delete Job:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat menghapus data.' });
  }
});

module.exports = router;

