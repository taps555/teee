'use strict';

const express = require('express');
const prisma = require('../../lib/prisma');
const { verifyToken } = require('../../middleware/auth');
const {
  createSpkNumber,
  normalizeSpkTerms,
  buildSpkSnapshot,
  buildSpkParties,
  normalizeStoredSpkParties,
  buildSpkDraftUpdate,
  getSpkItemTotal,
  validateClientSchedule,
  buildSpkDocumentSnapshot,
  nextFreeSpkSequence,
  spkSequenceOf,
  jakartaDateParts,
  normalizeSpkNumberInput,
} = require('../../services/spkService');
const { renderSpkClientPdf, safeSpkPdfFilename } = require('../../services/spkClientPdfService');
const { renderSpkSubconPdf, safeSpkSubconPdfFilename, listSubconTextBlocks, normalizeSubconTextInput, SUBCON_TEXT_PLACEHOLDERS } = require('../../services/spkSubconPdfService');
const { unlinkSubconPhotoFiles } = require('../../services/joinOpnameSubconService');
const { terbilangRupiah } = require('../../lib/terbilang');

const router = express.Router();
const CURRENT_YEAR = new Date().getFullYear();

// SPK subcon yang sudah mengikat item PO Jasa. DRAFT tidak mengunci supaya
// draft yang belum jadi tidak menyandera item; pembatalan membebaskan lagi.
const LOCKING_SPK_STATUSES = ['TERBIT', 'DITANDATANGANI'];

// Item PO Jasa yang sudah dipakai SPK subcon aktif -> nomor SPK pemakainya.
async function findLockedPoJasaItems(projectId, excludeContractId = null) {
  const contracts = await prisma.spkContract.findMany({
    where: {
      projectId,
      type: 'SUBCON',
      status: { in: LOCKING_SPK_STATUSES },
      ...(excludeContractId ? { id: { not: excludeContractId } } : {}),
    },
    select: { id: true, spkNumber: true, status: true, snapshot: true },
  });
  const locked = new Map();
  for (const contract of contracts) {
    for (const scope of contract.snapshot?.workScope || []) {
      const itemId = scope?.poJasaItemId || scope?.rabItemId;
      if (itemId && !locked.has(itemId)) {
        locked.set(itemId, { spkNumber: contract.spkNumber, status: contract.status, contractId: contract.id });
      }
    }
  }
  return locked;
}

/**
 * Ambil item PO Jasa APPROVED sekaligus rabItem, kategori, subkategori, dan mitra jasa
 * untuk dibekukan ke snapshot SPK Subcon.
 */
async function loadApprovedPoJasaScopeItems({ projectId, poJasaItemIds, excludeContractId = null }) {
  const poItems = await prisma.purchaseOrderItem.findMany({
    where: {
      id: { in: poJasaItemIds },
      isRejected: false,
      purchaseOrder: { projectId, kategoriPO: 'JASA', status: 'APPROVED' },
    },
    select: {
      id: true,
      rabItemId: true,
      description: true,
      unit: true,
      qty: true,
      unitPrice: true,
      total: true,
      isBorongan: true,
      isLumpSum: true,
      originalQty: true,
      originalUnit: true,
      rabItem: {
        select: {
          id: true,
          workCategoryId: true,
          workSubCategoryId: true,
          workCategory: { select: { id: true, code: true, name: true } },
          workSubCategory: { select: { id: true, code: true, name: true } },
          bvItem: {
            select: {
              workCategoryId: true,
              workSubCategoryId: true,
              workCategory: { select: { id: true, code: true, name: true } },
              workSubCategory: { select: { id: true, code: true, name: true } },
            },
          },
          parent: {
            select: {
              workCategoryId: true,
              workCategory: { select: { id: true, code: true, name: true } },
              bvItem: {
                select: {
                  workCategoryId: true,
                  workCategory: { select: { id: true, code: true, name: true } },
                },
              },
            },
          },
        },
      },
      purchaseOrder: {
        select: {
          id: true,
          poNumber: true,
          jasaId: true,
          isBorongan: true,
          attn: true,
          jasa: { select: { id: true, nama: true, code: true } },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
  if (poItems.length !== poJasaItemIds.length) {
    throw new Error('Sebagian item PO Jasa belum APPROVED atau tidak ditemukan.');
  }
  const lockedItems = await findLockedPoJasaItems(projectId, excludeContractId);
  const blocked = poItems.filter((item) => lockedItems.has(item.id));
  if (blocked.length) {
    const first = lockedItems.get(blocked[0].id);
    throw new Error(
      `Item "${blocked[0].description}" sudah dibuatkan SPK Subcon${first.spkNumber ? ` ${first.spkNumber}` : ''}. Batalkan SPK tersebut dulu bila ingin memakainya lagi.`,
    );
  }
  return poItems.map((item) => {
    const rab = item.rabItem || null;
    const workCat =
      rab?.workCategory ||
      rab?.bvItem?.workCategory ||
      rab?.parent?.workCategory ||
      rab?.parent?.bvItem?.workCategory ||
      null;
    const workSubCat = rab?.workSubCategory || rab?.bvItem?.workSubCategory || null;
    return {
      id: item.id,
      poJasaItemId: item.id,
      rabItemId: item.rabItemId || null,
      workCategoryId:
        rab?.workCategoryId ||
        rab?.bvItem?.workCategoryId ||
        rab?.parent?.workCategoryId ||
        rab?.parent?.bvItem?.workCategoryId ||
        workCat?.id ||
        null,
      workCategoryCode: workCat?.code || null,
      workCategoryName: workCat?.name || null,
      workSubCategoryId: rab?.workSubCategoryId || rab?.bvItem?.workSubCategoryId || workSubCat?.id || null,
      workSubCategoryCode: workSubCat?.code || null,
      workSubCategoryName: workSubCat?.name || null,
      poId: item.purchaseOrder?.id || null,
      poNumber: item.purchaseOrder?.poNumber || null,
      jasaId: item.purchaseOrder?.jasaId || null,
      contractorName: item.purchaseOrder?.jasa?.nama || item.purchaseOrder?.attn || null,
      isBorongan: Boolean(item.isBorongan || item.purchaseOrder?.isBorongan),
      isLumpSum: Boolean(item.isLumpSum),
      originalQty: item.originalQty ?? null,
      originalUnit: item.originalUnit || null,
      name: item.description || '-',
      paymentUnit: item.unit || '-',
      volume: Number(item.qty || 0),
      rapUnitPrice: Number(item.unitPrice || 0),
      rapTotalPrice: Number(item.total || 0),
      rabUnitPrice: Number(item.unitPrice || 0),
      rabTotalPrice: Number(item.total || 0),
    };
  });
}

function parseType(value) {
  const type = String(value || '').trim().toUpperCase();
  if (!['CLIENT', 'SUBCON'].includes(type)) throw new Error('Tipe SPK harus CLIENT atau SUBCON.');
  return type;
}

function parseDate(value, fallback = new Date()) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Tanggal tidak valid.');
  return date;
}

function clientScheduleInput(body, existing = {}) {
  return {
    workDurationDays: body.workDurationDays !== undefined ? body.workDurationDays : existing.workDurationDays,
    startDate: body.startDate !== undefined ? body.startDate : existing.startDate,
    endDate: body.endDate !== undefined ? body.endDate : existing.endDate,
  };
}

function validateScheduleForType(type, body, existing = {}) {
  if (!['CLIENT', 'SUBCON'].includes(type)) return null;
  return validateClientSchedule(clientScheduleInput(body, existing));
}

function serializeContract(contract) {
  // Kedua tipe memakai bentuk dua pihak; kontrak lama tetap terbaca lewat mapper.
  const partyData = normalizeStoredSpkParties(contract.type, contract.partyData, contract.snapshot);
  return {
    ...contract,
    partyData,
    releasedSpkNumber: contract.snapshot?.releasedSpkNumber || null,
    contractValue: Number(contract.contractValue),
    dpMode: contract.dpMode || null,
    dpPercent: Number(contract.dpPercent || 0),
    dpAmount: Number(contract.dpAmount || 0),
    retentionPercent: Number(contract.retentionPercent),
    retentionAmount: Number(contract.retentionAmount),
    contractValueWords: contract.contractValueWords,
    terms: (contract.terms || []).map((term) => ({
      ...term,
      percent: Number(term.percent),
      amount: Number(term.amount),
    })),
  };
}

router.use(verifyToken);

// Daftar kontrak SPK dan sumber RAB untuk project.
router.get('/projects/:projectId/spk-contracts', async (req, res) => {
  try {
    const { projectId } = req.params;
    const [contracts, project] = await Promise.all([
      prisma.spkContract.findMany({
        where: { projectId },
        include: { terms: { orderBy: { order: 'asc' } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, name: true, location: true, client: { select: { id: true, name: true } } },
      }),
    ]);
    if (!project) return res.status(404).json({ error: 'Project tidak ditemukan.' });
    const subconIds = contracts.filter((c) => c.type === 'SUBCON').map((c) => c.id);
    const progressCountMap = new Map();
    if (subconIds.length > 0 && prisma.dailyProgressSubcon?.groupBy) {
      const grouped = await prisma.dailyProgressSubcon.groupBy({
        by: ['spkContractId'],
        where: { spkContractId: { in: subconIds } },
        _count: { _all: true },
      });
      for (const row of grouped) {
        progressCountMap.set(row.spkContractId, row._count?._all || 0);
      }
    }
    res.json({
      project,
      contracts: contracts.map((contract) => ({
        ...serializeContract(contract),
        subconProgressCount: progressCountMap.get(contract.id) || 0,
      })),
    });
  } catch (error) {
    console.error('List SPK error:', error);
    res.status(500).json({ error: 'Gagal mengambil data SPK.' });
  }
});

router.get('/projects/:projectId/spk-contracts/rab-source', async (req, res) => {
  try {
    const { projectId } = req.params;
    const items = await prisma.rabItem.findMany({
      where: { projectId, isHeaderOnly: false },
      select: { id: true, name: true, paymentUnit: true, volume: true, rapUnitPrice: true, rapTotalPrice: true, rabUnitPrice: true, rabTotalPrice: true, workCategoryId: true },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    // Konversi Decimal Prisma ke string agar JSON serialization tidak menghasilkan undefined.
    const normalizedItems = items.map((item) => ({
      ...item,
      rapUnitPrice: String(item.rapUnitPrice ?? ''),
      rapTotalPrice: String(item.rapTotalPrice ?? ''),
      rabUnitPrice: String(item.rabUnitPrice ?? ''),
      rabTotalPrice: String(item.rabTotalPrice ?? ''),
    }));
    const total = normalizedItems.reduce((sum, item) => sum + getSpkItemTotal(item), 0);
    res.json({ sourceType: 'RAB', projectId, totalContractValue: Math.round(total), totalContractValueWords: terbilangRupiah(total), items: normalizedItems });
  } catch (error) {
    console.error('SPK RAB source error:', error);
    res.status(500).json({ error: 'Gagal mengambil sumber nilai RAB.' });
  }
});

// Sumber SPK SUBCON: item dari PO Jasa yang sudah APPROVED dua tingkat.
// Subcon dibuat setelah PO Jasa disetujui, bukan dari RAB mentah.
router.get('/projects/:projectId/spk-contracts/po-jasa-source', async (req, res) => {
  try {
    const { projectId } = req.params;
    const orders = await prisma.purchaseOrder.findMany({
      where: { projectId, kategoriPO: 'JASA', status: 'APPROVED' },
      include: {
        jasa: { select: { id: true, nama: true, code: true } },
        items: {
          where: { isRejected: false },
          orderBy: { id: 'asc' },
          include: {
            rabItem: {
              select: {
                id: true,
                workCategoryId: true,
                workCategory: { select: { id: true, code: true, name: true } },
                workSubCategoryId: true,
                workSubCategory: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: { tanggal: 'asc' },
    });

    const lockedItems = await findLockedPoJasaItems(projectId);
    const items = [];
    for (const order of orders) {
      for (const item of order.items || []) {
        const rab = item.rabItem || null;
        const unitPrice = Number(item.unitPrice || 0);
        const qty = Number(item.qty || 0);
        const lock = lockedItems.get(item.id) || null;
        items.push({
          id: item.id,
          rabItemId: item.rabItemId || null,
          poId: order.id,
          poNumber: order.poNumber || null,
          contractorName: order.jasa?.nama || order.attn || null,
          isBorongan: Boolean(order.isBorongan || item.isBorongan),
          isLumpSum: Boolean(item.isLumpSum),
          originalQty: item.originalQty ?? null,
          originalUnit: item.originalUnit || null,
          name: item.description || '-',
          paymentUnit: item.unit || '-',
          volume: qty,
          rapUnitPrice: unitPrice,
          rapTotalPrice: Number(item.total || qty * unitPrice),
          rabUnitPrice: unitPrice,
          rabTotalPrice: Number(item.total || qty * unitPrice),
          workCategoryId: rab?.workCategoryId || null,
          workSubCategoryId: rab?.workSubCategoryId || null,
          categoryLabel: rab?.workCategory?.name || null,
          subCategoryLabel: rab?.workSubCategory?.name || null,
          // Item yang sudah dipakai SPK aktif tetap tampil, tapi tidak bisa dipilih.
          lockedBySpkNumber: lock?.spkNumber || null,
          lockedByStatus: lock?.status || null,
          locked: Boolean(lock),
        });
      }
    }

    const total = items.reduce((sum, item) => sum + Number(item.rapTotalPrice || 0), 0);
    res.json({
      sourceType: 'PO_JASA',
      projectId,
      poCount: orders.length,
      totalContractValue: Math.round(total),
      totalContractValueWords: terbilangRupiah(total),
      items,
    });
  } catch (error) {
    console.error('SPK PO Jasa source error:', error);
    res.status(500).json({ error: 'Gagal mengambil sumber PO Jasa yang sudah disetujui.' });
  }
});

router.post('/projects/:projectId/spk-contracts', async (req, res) => {
  try {
    const { projectId } = req.params;
    const type = parseType(req.body.type);
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, location: true, client: { select: { id: true, name: true } } },
    });
    if (!project) return res.status(404).json({ error: 'Project tidak ditemukan.' });
    const schedule = validateScheduleForType(type, req.body);

    const partyInput = req.body.partyData || req.body.parties || {};
    const partyName = String(req.body.partyName || partyInput.contractorName || partyInput.name || partyInput.secondParty?.name || '').trim();
    const partySnapshot = buildSpkParties(type, {
      project,
      firstParty: req.body.firstParty || partyInput.firstParty,
      secondParty: req.body.secondParty || partyInput.secondParty,
      partyName,
      partyData: partyInput,
    });

    const itemIds = Array.isArray(req.body.rabItemIds) ? [...new Set(req.body.rabItemIds.filter(Boolean))] : [];
    const poJasaItemIds = Array.isArray(req.body.poJasaItemIds) ? [...new Set(req.body.poJasaItemIds.filter(Boolean))] : [];
    let items = [];
    let sourceType = 'RAB';

    if (type === 'SUBCON' && poJasaItemIds.length) {
      // Alur subcon: sumbernya item PO Jasa yang sudah APPROVED, bukan RAB mentah.
      items = await loadApprovedPoJasaScopeItems({ projectId, poJasaItemIds });
      sourceType = 'PO_JASA';
    } else {
      items = await prisma.rabItem.findMany({
        where: { projectId, id: { in: itemIds.length ? itemIds : ['__none__'] }, isHeaderOnly: false },
        select: { id: true, name: true, paymentUnit: true, volume: true, rapUnitPrice: true, rapTotalPrice: true, rabUnitPrice: true, rabTotalPrice: true },
        orderBy: { order: 'asc' },
      });
      if (items.length !== itemIds.length) return res.status(400).json({ error: 'Sebagian item RAB tidak ditemukan.' });
    }
    if (!items.length) return res.status(400).json({ error: 'Pilih minimal satu item sebagai sumber kontrak.' });

    // Nilai kontrak = harga penawaran (RAB) -> diskon -> pembulatan ribuan.
    // Nilai boleh direvisi manual (contractValue) selama wajar; server tetap
    // memvalidasi batasnya dan menyimpan rincian di snapshot.pricing.
    let snapshot;
    try {
      snapshot = buildSpkSnapshot(project, { id: projectId }, items, type, {
        discountMode: req.body.discountMode,
        discountPercent: req.body.discountPercent,
        discountAmount: req.body.discountAmount,
        contractValueOverride: req.body.contractValue,
      });
    } catch (error) {
      if (error instanceof TypeError) return res.status(400).json({ error: error.message });
      throw error;
    }
    const totalContractValue = snapshot.contractValue;
    const dpOptions =
      type === 'SUBCON'
        ? {
            dpMode: req.body.dpMode,
            dpPercent: req.body.dpPercent,
            dpAmount: req.body.dpAmount,
          }
        : { dpMode: 'NOMINAL', dpPercent: 0, dpAmount: 0 };
    const termData = normalizeSpkTerms(req.body.terms, totalContractValue, req.body.retentionPercent || 0, false, dpOptions);
    const contract = await prisma.spkContract.create({
      data: {
        projectId,
        type,
        status: 'DRAFT',
        // Kolom Prisma hanya menerima enum RAB/DESIGN_QUOTATION.
        // Asal PO Jasa tetap dibekukan di snapshot.sourceType + sourceId.
        sourceType: 'RAB',
        sourceId: sourceType === 'PO_JASA' ? `PO_JASA:${projectId}` : projectId,
        contractValue: totalContractValue,
        contractValueWords: terbilangRupiah(totalContractValue),
        snapshot: {
          ...snapshot,
          sourceType,
          dpMode: termData.dpMode,
          dpPercent: termData.dpPercent,
          dpAmount: termData.dpAmount,
          party: partySnapshot,
          parties: partySnapshot,
          partyData: partySnapshot,
        },
        partyData: partySnapshot,
        workDurationDays: schedule?.workDurationDays ?? (req.body.workDurationDays ? Number(req.body.workDurationDays) : null),
        startDate: schedule?.startDate ?? (req.body.startDate ? parseDate(req.body.startDate) : null),
        endDate: schedule?.endDate ?? (req.body.endDate ? parseDate(req.body.endDate) : null),
        bankData: req.body.bankData || {},
        notes: req.body.notes || null,
        dpMode: termData.dpMode,
        dpPercent: termData.dpPercent,
        dpAmount: termData.dpAmount,
        retentionPercent: termData.retentionPercent,
        retentionAmount: termData.retentionAmount,
        terms: { create: termData.terms.map((term) => ({ ...term, status: 'PENDING' })) },
      },
      include: { terms: { orderBy: { order: 'asc' } } },
    });
    res.status(201).json(serializeContract(contract));
  } catch (error) {
    console.error('Create SPK error:', error);
    res.status(400).json({ error: error.message || 'Gagal membuat draft SPK.' });
  }
});

router.patch('/spk-contracts/:id', async (req, res) => {
  try {
    const existing = await prisma.spkContract.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'SPK tidak ditemukan.' });
    if (existing.status !== 'DRAFT') return res.status(400).json({ error: 'Hanya SPK DRAFT yang dapat diubah.' });

    const type = req.body.type ? parseType(req.body.type) : existing.type;
    const project = await prisma.project.findUnique({
      where: { id: existing.projectId },
      select: { id: true, name: true, location: true, client: { select: { id: true, name: true } } },
    });
    if (!project) return res.status(404).json({ error: 'Project tidak ditemukan.' });
    const schedule = validateScheduleForType(type, req.body, existing);

    const itemIds = Array.isArray(req.body.rabItemIds) ? [...new Set(req.body.rabItemIds.filter(Boolean))] : [];
    const poJasaItemIds = Array.isArray(req.body.poJasaItemIds) ? [...new Set(req.body.poJasaItemIds.filter(Boolean))] : [];
    let items = [];
    let sourceType = 'RAB';
    if (type === 'SUBCON' && poJasaItemIds.length) {
      items = await loadApprovedPoJasaScopeItems({
        projectId: existing.projectId,
        poJasaItemIds,
        excludeContractId: existing.id,
      });
      sourceType = 'PO_JASA';
    } else {
      items = await prisma.rabItem.findMany({
        where: { projectId: existing.projectId, id: { in: itemIds.length ? itemIds : ['__none__'] }, isHeaderOnly: false },
        select: { id: true, name: true, paymentUnit: true, volume: true, rapUnitPrice: true, rapTotalPrice: true, rabUnitPrice: true, rabTotalPrice: true },
        orderBy: { order: 'asc' },
      });
      if (items.length !== itemIds.length) return res.status(400).json({ error: 'Sebagian item RAB tidak ditemukan.' });
    }
    if (!items.length) return res.status(400).json({ error: 'Pilih minimal satu item sebagai sumber kontrak.' });

    const update = buildSpkDraftUpdate({
      existing,
      project,
      items,
      type,
      partyName: req.body.partyName ?? req.body.partyData?.contractorName ?? req.body.partyData?.secondParty?.name ?? req.body.partyData?.name ?? existing.partyData?.contractorName ?? existing.partyData?.secondParty?.name ?? existing.partyData?.name,
      parties: req.body.parties || req.body.partyData,
      firstParty: req.body.firstParty || req.body.partyData?.firstParty,
      secondParty: req.body.secondParty || req.body.partyData?.secondParty,
      terms: req.body.terms || [],
      retentionPercent: req.body.retentionPercent ?? existing.retentionPercent ?? 0,
      dpMode: type === 'SUBCON' ? (req.body.dpMode ?? existing.dpMode) : 'NOMINAL',
      dpPercent: type === 'SUBCON' ? (req.body.dpPercent ?? existing.dpPercent ?? 0) : 0,
      dpAmount: type === 'SUBCON' ? (req.body.dpAmount ?? existing.dpAmount ?? 0) : 0,
      discountMode: req.body.discountMode,
      discountPercent: req.body.discountPercent,
      discountAmount: req.body.discountAmount,
      contractValueOverride: req.body.contractValue,
    });
    // Jenis sumber ikut tersimpan agar PDF tahu ini subcon dari PO Jasa.
    update.snapshot = { ...update.snapshot, sourceType };

    const updated = await prisma.$transaction(async (tx) => {
      await tx.spkTerm.deleteMany({ where: { contractId: existing.id } });
      return tx.spkContract.update({
        where: { id: existing.id },
        data: {
          type: update.type,
          contractValue: update.contractValue,
          contractValueWords: terbilangRupiah(update.contractValue),
          snapshot: update.snapshot,
          sourceId: sourceType === 'PO_JASA' ? `PO_JASA:${existing.projectId}` : existing.projectId,
          partyData: update.party,
          workDurationDays: schedule?.workDurationDays ?? (req.body.workDurationDays !== undefined ? (req.body.workDurationDays ? Number(req.body.workDurationDays) : null) : existing.workDurationDays),
          startDate: schedule?.startDate ?? (req.body.startDate !== undefined ? (req.body.startDate ? parseDate(req.body.startDate) : null) : existing.startDate),
          endDate: schedule?.endDate ?? (req.body.endDate !== undefined ? (req.body.endDate ? parseDate(req.body.endDate) : null) : existing.endDate),
          bankData: req.body.bankData !== undefined ? (req.body.bankData || {}) : existing.bankData,
          notes: req.body.notes !== undefined ? (req.body.notes || null) : existing.notes,
          dpMode: update.dpMode,
          dpPercent: update.dpPercent,
          dpAmount: update.dpAmount,
          retentionPercent: update.retentionPercent,
          retentionAmount: update.retentionAmount,
          terms: { create: update.terms.map((term) => ({ ...term, status: 'PENDING' })) },
        },
        include: { terms: { orderBy: { order: 'asc' } } },
      });
    });

    res.json(serializeContract(updated));
  } catch (error) {
    console.error('Update SPK error:', error);
    res.status(400).json({ error: error.message || 'Gagal mengubah draft SPK.' });
  }
});

// Ubah nomor SPK yang sudah terbit (mis. salah tanggal/bulan atau urutan).
// Nomor lama tetap tercatat di snapshot.numberHistory untuk jejak audit.
router.patch('/spk-contracts/:id/number', async (req, res) => {
  try {
    const spkNumber = normalizeSpkNumberInput(req.body?.spkNumber);
    const existing = await prisma.spkContract.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'SPK tidak ditemukan.' });
    if (existing.status === 'DRAFT') {
      return res.status(400).json({ error: 'SPK masih draf. Gunakan tombol Terbitkan untuk memberi nomor.' });
    }
    if (existing.status === 'DIBATALKAN') {
      return res.status(400).json({ error: 'SPK sudah dibatalkan, nomornya tidak dapat diubah.' });
    }
    if (existing.spkNumber === spkNumber) {
      return res.json(serializeContract(existing));
    }
    const clash = await prisma.spkContract.findFirst({
      where: { spkNumber, NOT: { id: existing.id } },
      select: { id: true, spkNumber: true },
    });
    if (clash) {
      return res.status(409).json({ error: `Nomor ${spkNumber} sudah dipakai SPK lain.` });
    }
    const snapshot = existing.snapshot || {};
    const history = Array.isArray(snapshot.numberHistory) ? snapshot.numberHistory : [];
    const updated = await prisma.spkContract.update({
      where: { id: existing.id },
      data: {
        spkNumber,
        snapshot: {
          ...snapshot,
          numberHistory: [
            ...history,
            { from: existing.spkNumber || null, to: spkNumber, at: new Date().toISOString(), byId: req.user?.userId || null },
          ],
        },
      },
      include: { terms: { orderBy: { order: 'asc' } } },
    });
    res.json(serializeContract(updated));
  } catch (error) {
    const message = error.message || 'Gagal mengubah nomor SPK.';
    const status = /wajib|format|harus/i.test(message) ? 400 : 500;
    if (status === 500) console.error('Update SPK number error:', error);
    res.status(status).json({ error: message });
  }
});

router.get('/spk-contracts/:id/pdf/:mode(view|download)', async (req, res) => {
  try {
    const contract = await prisma.spkContract.findUnique({
      where: { id: req.params.id },
      include: { terms: { orderBy: { order: 'asc' } } },
    });
    if (!contract) return res.status(404).json({ error: 'SPK tidak ditemukan.' });

    const isSubcon = contract.type === 'SUBCON';
    const pdf = isSubcon
      ? await renderSpkSubconPdf(contract)
      : await renderSpkClientPdf(contract);
    const filename = isSubcon
      ? safeSpkSubconPdfFilename(contract)
      : safeSpkPdfFilename(contract);
    const disposition = req.params.mode === 'download' ? 'attachment' : 'inline';
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.length),
      'Content-Disposition': `${disposition}; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    });
    return res.send(pdf);
  } catch (error) {
    console.error('Render SPK PDF error:', error);
    return res.status(500).json({ error: 'Gagal membuat PDF SPK.' });
  }
});

// Teks SPK Subcon yang bisa diedit user sebelum terbit. Setelah TERBIT teks
// dibekukan: GET masih bisa dibaca, PUT ditolak.
router.get('/spk-contracts/:id/document-text', async (req, res) => {
  try {
    const contract = await prisma.spkContract.findUnique({ where: { id: req.params.id } });
    if (!contract) return res.status(404).json({ error: 'SPK tidak ditemukan.' });
    if (contract.type !== 'SUBCON') return res.status(400).json({ error: 'Teks hanya tersedia untuk SPK SUBCON.' });
    res.json({
      editable: contract.status === 'DRAFT',
      blocks: listSubconTextBlocks(contract),
      placeholders: SUBCON_TEXT_PLACEHOLDERS,
    });
  } catch (error) {
    console.error('Get SPK text error:', error);
    res.status(500).json({ error: 'Gagal memuat teks SPK.' });
  }
});

router.put('/spk-contracts/:id/document-text', async (req, res) => {
  try {
    const existing = await prisma.spkContract.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'SPK tidak ditemukan.' });
    if (existing.type !== 'SUBCON') return res.status(400).json({ error: 'Teks hanya tersedia untuk SPK SUBCON.' });
    if (existing.status !== 'DRAFT') return res.status(400).json({ error: 'Teks SPK hanya bisa diubah saat status DRAFT.' });
    let documentText;
    try {
      documentText = normalizeSubconTextInput(req.body?.text);
    } catch (validationError) {
      return res.status(400).json({ error: validationError.message });
    }
    const updated = await prisma.spkContract.update({ where: { id: existing.id }, data: { documentText } });
    res.json({ editable: true, blocks: listSubconTextBlocks(updated) });
  } catch (error) {
    console.error('Update SPK text error:', error);
    res.status(500).json({ error: 'Gagal menyimpan teks SPK.' });
  }
});

router.post('/spk-contracts/:id/issue', async (req, res) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const contract = await tx.spkContract.findUnique({ where: { id: req.params.id }, include: { terms: true } });
      if (!contract) throw new Error('SPK tidak ditemukan.');
      if (contract.status !== 'DRAFT') throw new Error('Hanya SPK DRAFT yang dapat diterbitkan.');
      normalizeSpkTerms(contract.terms, Number(contract.contractValue), Number(contract.retentionPercent), true, {
        dpMode: contract.dpMode,
        dpPercent: Number(contract.dpPercent || 0),
        dpAmount: Number(contract.dpAmount || 0),
      });

      const issuedAt = new Date();
      const { year } = jakartaDateParts(issuedAt);
      // Nomor urut = angka terkecil yang belum dipakai pada tahun ini.
      // SPK berstatus DIBATALKAN dikecualikan, jadi nomornya kembali bebas
      // dan bisa dipakai proyek lain (tanpa menabrak nomor yang sudah terbit).
      const issuedRows = await tx.spkContract.findMany({
        where: {
          type: contract.type,
          spkNumber: { not: null },
          status: { not: 'DIBATALKAN' },
        },
        select: { spkNumber: true, issuedAt: true, createdAt: true },
      });
      const usedThisYear = issuedRows
        .filter((row) => jakartaDateParts(row.issuedAt || row.createdAt || issuedAt).year === year)
        .map((row) => row.spkNumber);
      const next = nextFreeSpkSequence(usedThisYear);
      const spkNumber = createSpkNumber(contract.type, next, issuedAt);
      const highestUsed = usedThisYear.reduce((max, raw) => Math.max(max, spkSequenceOf(raw) || 0), 0);
      await tx.spkNumberCounter.upsert({
        where: { type_year: { type: contract.type, year } },
        create: { type: contract.type, year, lastNumber: Math.max(highestUsed, next) },
        update: { lastNumber: Math.max(highestUsed, next) },
      });
      return tx.spkContract.update({
        where: { id: contract.id },
        data: {
          status: 'TERBIT',
          spkNumber,
          issuedAt,
          issuedById: req.user?.userId || null,
          snapshot: {
            ...contract.snapshot,
            documentSnapshot: buildSpkDocumentSnapshot(contract),
          },
        },
        include: { terms: { orderBy: { order: 'asc' } } },
      });
    });
    res.json(serializeContract(result));
  } catch (error) {
    console.error('Issue SPK error:', error);
    res.status(400).json({ error: error.message || 'Gagal menerbitkan SPK.' });
  }
});

router.post('/spk-contracts/:id/sign', async (req, res) => {
  try {
    const existing = await prisma.spkContract.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'SPK tidak ditemukan.' });
    if (existing.status !== 'TERBIT') return res.status(400).json({ error: 'SPK harus berstatus TERBIT sebelum ditandatangani.' });
    const updated = await prisma.spkContract.update({
      where: { id: existing.id },
      data: { status: 'DITANDATANGANI', signedAt: parseDate(req.body.signedAt), signedDocumentUrl: req.body.signedDocumentUrl || null },
      include: { terms: { orderBy: { order: 'asc' } } },
    });
    res.json(serializeContract(updated));
  } catch (error) {
    res.status(400).json({ error: error.message || 'Gagal menandai SPK ditandatangani.' });
  }
});

router.post('/spk-contracts/:id/cancel', async (req, res) => {
  try {
    const existing = await prisma.spkContract.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'SPK tidak ditemukan.' });
    if (existing.status === 'DRAFT') {
      const deleted = await prisma.spkContract.delete({ where: { id: existing.id } });
      return res.json({ deleted: true, id: deleted.id });
    }
    if (existing.status === 'SELESAI' || existing.status === 'DIBATALKAN') return res.status(400).json({ error: 'SPK tidak dapat dibatalkan pada status ini.' });

    let existingProgressRows = [];
    if (existing.type === 'SUBCON' && prisma.dailyProgressSubcon?.findMany) {
      existingProgressRows = await prisma.dailyProgressSubcon.findMany({
        where: { spkContractId: existing.id },
        select: { id: true, photoUrls: true },
      });
      if (existingProgressRows.length > 0 && req.body?.confirmDeleteJoSubcon !== true) {
        return res.status(409).json({
          error: `SPK Subcon ini memiliki ${existingProgressRows.length} data progress Join Opname Subcon yang akan dihapus permanen. Konfirmasi pembatalan diperlukan.`,
          requiresConfirmation: true,
          subconProgressCount: existingProgressRows.length,
        });
      }
    }

    // Nomor SPK dilepas supaya bisa dipakai proyek lain. Nomor lama tetap
    // tercatat di snapshot (arsip) karena kolom spkNumber unik dan nullable.
    const releasedNumber = existing.spkNumber || null;
    const reason = req.body?.reason || null;
    let progressRowsToUnlink = existingProgressRows;
    const runCancel = async (tx) => {
      if (existing.type === 'SUBCON') {
        if (tx.dailyProgressSubcon?.findMany) {
          progressRowsToUnlink = await tx.dailyProgressSubcon.findMany({
            where: { spkContractId: existing.id },
            select: { id: true, photoUrls: true },
          });
        }
        if (tx.dailyProgressSubcon?.deleteMany) {
          await tx.dailyProgressSubcon.deleteMany({
            where: { spkContractId: existing.id },
          });
        }
      }
      return tx.spkContract.update({
        where: { id: existing.id },
        data: {
          status: 'DIBATALKAN',
          cancellationReason: reason,
          spkNumber: null,
          snapshot: releasedNumber
            ? {
                ...(existing.snapshot || {}),
                releasedSpkNumber: releasedNumber,
                releasedAt: new Date().toISOString(),
                releasedReason: reason,
              }
            : existing.snapshot,
        },
        include: { terms: true },
      });
    };

    const cancelled = typeof prisma.$transaction === 'function'
      ? await prisma.$transaction(runCancel)
      : await runCancel(prisma);

    if (existing.type === 'SUBCON' && progressRowsToUnlink.length > 0) {
      const photoUrls = progressRowsToUnlink.flatMap((row) =>
        Array.isArray(row.photoUrls) ? row.photoUrls : [],
      );
      unlinkSubconPhotoFiles(photoUrls);
    }

    res.json({
      ...serializeContract(cancelled),
      deletedJoSubconCount: progressRowsToUnlink.length,
    });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Gagal membatalkan SPK.' });
  }
});

module.exports = router;
