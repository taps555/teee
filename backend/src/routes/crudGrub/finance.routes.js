const express = require("express");
const router = express.Router();
const prisma = require("../../lib/prisma"); // Sesuaikan path menuju file prisma Anda
const { verifyToken, authorizeRoles } = require("../../middleware/auth"); // Sesuaikan path middleware auth Anda
const { getKeteranganVolumeHarga } = require("../../lib/keteranganVolumeHarga.js");
const { attachJasaRapFields, findPendingPoJasaConflict } = require("../../lib/poJasaHelper");
const { attachSubconProgressToPos } = require("../../services/poJasaSubconProgressService");
const { buildNoPembayaran } = require("../../lib/paymentNumber");
const {
  buildPoJasaRapPlanItems,
  buildPoBoronganRapPlanItems,
  findActiveBoronganRabItemMap,
  findActiveNonBoronganLocksByRabItem,
} = require("../../services/rabManualPoService");
const {
  pickRequestMetaForMrItem,
  computeOrderedQtyForRequestItem,
  sumActivePoQty,
} = require("../../services/materialRequestPelaksanaService");
const { canManageModule } = require("../../middleware/moduleAccess");

function isRequestedOnlyQuery(req) {
  const v = String(req.query?.requestedOnly || "").toLowerCase();
  return v === "true" || v === "1";
}

function buildRequestFields(item, reqMeta) {
  return {
    requestItemId: reqMeta?.id || null,
    requestHeaderId: reqMeta?.headerId || null,
    requestStatus: reqMeta?.status || null,
    requestQty: reqMeta?.qty ?? null,
    requestOrderedQty: reqMeta?.orderedQty ?? null,
    requestRemainingQty: reqMeta?.remainingQty ?? null,
    tanggalDibutuhkan: reqMeta?.tanggalDibutuhkan || null,
    requestedByName: reqMeta?.requestedByName || null,
    requestedAt: reqMeta?.requestedAt || null,
    rabItemName: item.rabItem?.name || item.jobName || item.itemName || null,
  };
}

/**
 * Total qty PO aktif (non-REJECTED) yang sudah menaut ke satu request item pelaksana.
 * Dipakai untuk mencegah request item di-PO ulang setelah qty terpenuhi.
 */
async function getActiveOrderedQtyForRequestItem(requestItemId, { excludePoId = null } = {}) {
  const rows = await prisma.purchaseOrderItem.findMany({
    where: {
      requestItemId,
      isRejected: false,
      ...(excludePoId ? { poId: { not: excludePoId } } : {}),
      purchaseOrder: { status: { not: "REJECTED" } },
    },
    select: { qty: true },
  });
  return rows.reduce((sum, r) => sum + Number(r.qty || 0), 0);
}

/**
 * Hitung ulang status penerimaan satu MaterialRequestItem dari total receivedVolume
 * semua PurchaseOrderItem miliknya. Dipakai endpoint /receive.
 */
async function syncStatusPenerimaan(materialRequestId) {
  if (!materialRequestId) return;
  try {
    const mrItem = await prisma.materialRequestItem.findUnique({
      where: { id: materialRequestId },
      include: { poItems: true },
    });
    if (!mrItem) return;

    const totalDiterima = (mrItem.poItems || []).reduce(
      (s, p) => s + Number(p.receivedVolume || 0),
      0,
    );
    const status =
      totalDiterima >= Number(mrItem.estimatedVolume)
        ? "COMPLETED"
        : totalDiterima > 0
          ? "PARTIAL"
          : "PENDING";

    await prisma.materialRequestItem.update({
      where: { id: materialRequestId },
      data: {
        orderedVolume: totalDiterima,
        status,
        isCompleted: status === "COMPLETED",
      },
    });
  } catch (e) {
    console.error("syncStatusPenerimaan gagal:", e.message);
  }
}

const toQty2 = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
};

const sanitizeMaterialRequestId = (value) => {
  if (!value || value === "" || value === "null" || value === "undefined") return null;
  const str = String(value);
  if (str.startsWith("php_")) return null;
  return str;
};

// =====================================================================
// FASE 1: PERMINTAAN PEMBELIAN (DARI RAB)
// =====================================================================

/**
 * GET /api/finance/material-requests
 * Mengambil semua daftar permintaan barang untuk Dasbor Finance
 */
router.get("/material-requests", async (req, res) => {
  try {
    const requestedOnly = isRequestedOnlyQuery(req);
    const [requests, boronganMap] = await Promise.all([
      prisma.materialRequest.findMany({
        include: {
          project: { select: { name: true, location: true } },
          items: {
            orderBy: { id: "asc" },
            include: {
              rabItem: { select: { id: true, name: true } },
              pelaksanaRequestItems: {
                include: {
                  header: {
                    select: { id: true, requestedByName: true, requestedById: true, createdAt: true, tanggalDibutuhkan: true },
                  },
                  poItems: {
                    select: { qty: true, isRejected: true, purchaseOrder: { select: { status: true } } },
                  },
                },
              },
              poItems: {
                include: {
                  purchaseOrder: { include: { supplier: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      findActiveBoronganRabItemMap(prisma, null),
    ]);

    const transformedRequests = requests.map((request) => {
      let splitItems = [];

      request.items.forEach((item) => {
        const reqMeta = pickRequestMetaForMrItem(item);
        const hasPoHistory = Array.isArray(item.poItems) && item.poItems.length > 0;
        if (requestedOnly && !reqMeta && !hasPoHistory) return;
        const requestFields = { ...buildRequestFields(item, reqMeta), hasPoHistory };
        const boronganLock = item.rabItemId ? boronganMap.get(item.rabItemId) || null : null;
        let totalPoQty = 0;
        let totalReceivedQty = 0; // Total barang yg udah sampai dari semua toko

        // SKENARIO 1: BARANG SUDAH DI-PO (MUNCUL PER TOKO)
        if (item.poItems && item.poItems.length > 0) {
          item.poItems.forEach((poItem) => {
            const qtyDiToko = poItem.qty || 0;
            const poStatus = poItem.purchaseOrder?.status || null;
            const isRejectedPo = poStatus === "REJECTED" || Boolean(poItem.isRejected);
            if (!isRejectedPo) {
              totalPoQty += qtyDiToko;
              totalReceivedQty += poItem.receivedVolume || 0;
            }

            splitItems.push({
              ...item,
              ...requestFields,
              id: `${item.id}_${poItem.id}`, // ID unik untuk UI (React/Vue key)
              mrItemId: item.id,
              poItemId: poItem.id, // 👇 ID ini yang dipake Lapangan buat update
              poRequestItemId: poItem.requestItemId || null,

              rapVolume: item.estimatedVolume, // 🔥 Volume RAP asli yang tidak berubah
              estimatedVolume: qtyDiToko, // Di UI baris ini, targetnya adalah qty PO
              orderedVolume: isRejectedPo ? 0 : qtyDiToko,
              poQty: qtyDiToko,
              poStatus,
              isBundledInBorongan: Boolean(boronganLock),
              ...(boronganLock
                ? {
                    boronganPoId: boronganLock.poId,
                    boronganPoNumber: boronganLock.poNumber,
                    boronganPoStatus: boronganLock.poStatus,
                    boronganJasaName: boronganLock.jasaName,
                  }
                : {}),

              // 👇 AMBIL DATA REAL DARI SURAT JALAN / PO INI
              tanggalOnsite: poItem.tanggalOnsite,
              receivedVolume: poItem.receivedVolume,
              catatanRusak: poItem.catatanRusak,
              updateLapangan: poItem.updateLapangan,

              procurementStatus: isRejectedPo
                ? "REJECTED"
                : poItem.receivedVolume >= qtyDiToko
                  ? "COMPLETED"
                  : poItem.receivedVolume > 0
                    ? "PARTIAL"
                    : "PENDING",
              supplierName:
                poItem.purchaseOrder?.supplier?.name || "Toko Tidak Diketahui",
              poNumber: poItem.purchaseOrder?.poNumber || "Draft PO",
            });
          });
        }

        // SKENARIO 2: SISA BARANG YANG BELUM DIBELI FINANCE
        const belumDipesan = item.estimatedVolume - totalPoQty;

        if (belumDipesan > 0) {
          if (boronganLock) {
            splitItems.push({
              ...item,
              ...requestFields,
              id: `${item.id}_borongan`,
              mrItemId: item.id,
              poItemId: null,
              rapVolume: item.estimatedVolume,
              estimatedVolume: belumDipesan,
              orderedVolume: belumDipesan,
              tanggalOnsite: null,
              receivedVolume: 0,
              catatanRusak: null,
              updateLapangan: null,
              isBundledInBorongan: true,
              boronganPoId: boronganLock.poId,
              boronganPoNumber: boronganLock.poNumber,
              boronganPoStatus: boronganLock.poStatus,
              boronganJasaName: boronganLock.jasaName,
              procurementStatus: "BORONGAN_SUBCON",
              supplierName: `Borongan Subcon (${boronganLock.jasaName})`,
              poNumber: boronganLock.poNumber,
            });
          } else {
            splitItems.push({
              ...item,
              ...requestFields,
              id: `${item.id}_sisa`,
              mrItemId: item.id,
              poItemId: null, // Baris sisa ga punya PO, ga bisa diupdate lapangan
              rapVolume: item.estimatedVolume, // 🔥 Volume RAP asli yang tidak berubah
              estimatedVolume: belumDipesan,
              orderedVolume: 0,
              isBundledInBorongan: false,

              // 👇 OVERRIDE AGAR BARIS SISA SELALU BERSIH (FIX BUG GAMBAR 3)
              tanggalOnsite: null,
              receivedVolume: 0,
              catatanRusak: null,
              updateLapangan: null,

              procurementStatus: "PENDING",
              supplierName: "⏳ Belum di-PO",
              poNumber: "-",
            });
          }
        }
      });

      return { ...request, items: splitItems };
    });

    res.json(transformedRequests);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Gagal mengambil data." });
  }
});

router.get("/projects/:projectId/material-requests", async (req, res) => {
  try {
    const { projectId } = req.params;
    const requestedOnly = isRequestedOnlyQuery(req);

    const [requests, boronganMap] = await Promise.all([
      prisma.materialRequest.findMany({
        where: { projectId: projectId },
        include: {
          project: { select: { name: true, location: true } },
          items: {
            orderBy: { id: "asc" },
            include: {
              rabItem: { select: { id: true, name: true } },
              pelaksanaRequestItems: {
                include: {
                  header: {
                    select: { id: true, requestedByName: true, requestedById: true, createdAt: true, tanggalDibutuhkan: true },
                  },
                  poItems: {
                    select: { qty: true, isRejected: true, purchaseOrder: { select: { status: true } } },
                  },
                },
              },
              poItems: {
                include: { purchaseOrder: { include: { supplier: true } } },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      findActiveBoronganRabItemMap(prisma, projectId),
    ]);

    const transformedRequests = requests.map((request) => {
      let splitItems = [];

      request.items.forEach((item) => {
        const reqMeta = pickRequestMetaForMrItem(item);
        const hasPoHistory = Array.isArray(item.poItems) && item.poItems.length > 0;
        if (requestedOnly && !reqMeta && !hasPoHistory) return;
        const requestFields = { ...buildRequestFields(item, reqMeta), hasPoHistory };
        const boronganLock = item.rabItemId ? boronganMap.get(item.rabItemId) || null : null;
        // 1. Hitung total qty PO & total qty FISIK DITERIMA (abaikan PO yang sudah REJECTED)
        let totalPoQty = 0;
        let totalReceivedQty = 0;
        if (item.poItems && item.poItems.length > 0) {
          totalPoQty = item.poItems.reduce(
            (sum, po) =>
              sum + (po.purchaseOrder?.status === "REJECTED" || po.isRejected ? 0 : (po.qty || 0)),
            0,
          );
          totalReceivedQty = item.poItems.reduce(
            (sum, po) =>
              sum +
              (po.purchaseOrder?.status === "REJECTED" || po.isRejected ? 0 : (po.receivedVolume || 0)),
            0,
          );
        }

        // 2. Tentukan status Finance Global (Logika Baru)
        let financeStatus = "PENDING";
        if (boronganLock) {
          financeStatus = "BORONGAN_SUBCON";
        } else if (item.isCompleted) {
          financeStatus = "COMPLETED"; // Paksa selesai (Tutup Pembelian)
        } else if (
          totalPoQty > 0 &&
          Number(totalReceivedQty.toFixed(4)) >=
            Number(item.estimatedVolume.toFixed(4))
        ) {
          // 🔥 HANYA COMPLETED JIKA BARANG FISIK BAGUS SUDAH 100%
          financeStatus = "COMPLETED";
        } else if (totalPoQty > 0) {
          financeStatus = "PARTIAL"; // Ada PO, tapi fisik kurang/rusak
        }

        // SKENARIO 1: BARANG YANG SUDAH DI-PO
        if (item.poItems && item.poItems.length > 0) {
          item.poItems.forEach((poItem) => {
            const qtyDiToko = poItem.qty || 0;
            const poStatus = poItem.purchaseOrder?.status || null;
            const isRejectedPo = poStatus === "REJECTED" || Boolean(poItem.isRejected);
            splitItems.push({
              ...item,
              ...requestFields,
              id: `${item.id}_${poItem.id}`,
              mrItemId: item.id,
              poItemId: poItem.id,
              poRequestItemId: poItem.requestItemId || null,
              rapVolume: item.estimatedVolume, // 🔥 Volume RAP asli yang tidak berubah
              estimatedVolume: qtyDiToko,
              orderedVolume: isRejectedPo ? 0 : qtyDiToko,
              poQty: qtyDiToko,
              poStatus,
              isBundledInBorongan: Boolean(boronganLock),
              ...(boronganLock
                ? {
                    boronganPoId: boronganLock.poId,
                    boronganPoNumber: boronganLock.poNumber,
                    boronganPoStatus: boronganLock.poStatus,
                    boronganJasaName: boronganLock.jasaName,
                  }
                : {}),
              tanggalOnsite: poItem.tanggalOnsite,
              receivedVolume: poItem.receivedVolume,
              catatanRusak: poItem.catatanRusak,
              updateLapangan: poItem.updateLapangan,

              procurementStatus: financeStatus,
              isForceClosed: item.isCompleted, // 👈 Bawa status ini ke Frontend
              supplierName:
                poItem.purchaseOrder?.supplier?.name || "Toko Tidak Diketahui",
              poNumber: poItem.purchaseOrder?.poNumber || "Draft PO",
            });
          });
        }

        // SKENARIO 2: SISA BARANG
        let belumDipesan = item.estimatedVolume - totalPoQty;
        belumDipesan = Number(belumDipesan.toFixed(4));

        // 🔥 2. HILANGKAN BARIS SISA JIKA SUDAH DI-FORCE CLOSE / MASUK BORONGAN
        if (belumDipesan > 0 && !item.isCompleted) {
          if (boronganLock) {
            splitItems.push({
              ...item,
              ...requestFields,
              id: `${item.id}_borongan`,
              mrItemId: item.id,
              poItemId: null,
              rapVolume: item.estimatedVolume,
              estimatedVolume: belumDipesan,
              orderedVolume: belumDipesan,
              tanggalOnsite: null,
              receivedVolume: 0,
              catatanRusak: null,
              updateLapangan: null,
              isBundledInBorongan: true,
              boronganPoId: boronganLock.poId,
              boronganPoNumber: boronganLock.poNumber,
              boronganPoStatus: boronganLock.poStatus,
              boronganJasaName: boronganLock.jasaName,
              procurementStatus: "BORONGAN_SUBCON",
              isForceClosed: true,
              supplierName: `Borongan Subcon (${boronganLock.jasaName})`,
              poNumber: boronganLock.poNumber,
            });
          } else {
            splitItems.push({
              ...item,
              ...requestFields,
              id: `${item.id}_sisa`,
              mrItemId: item.id,
              poItemId: null,
              rapVolume: item.estimatedVolume, // 🔥 Volume RAP asli yang tidak berubah
              estimatedVolume: belumDipesan,
              orderedVolume: 0,
              isBundledInBorongan: false,
              tanggalOnsite: null,
              receivedVolume: 0,
              catatanRusak: null,
              updateLapangan: null,
              procurementStatus: financeStatus,
              isForceClosed: item.isCompleted,
              supplierName: "⏳ Belum di-PO",
              poNumber: "-",
            });
          }
        }
      });

      return { ...request, items: splitItems };
    });

    res.json(transformedRequests);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Gagal mengambil data." });
  }
});

/**
 * PUT /api/finance/material-requests/items/:id
 * Auto-Save: Mengupdate status PO, volume, dan catatan dari Dasbor Finance
 */
router.put(
  "/material-requests/items/:id",
  // verifyToken, // Tambahkan auth jika diperlukan
  async (req, res) => {
    try {
      const { id } = req.params;
      const { isCompleted, orderedVolume, catatanFinance } = req.body;

      const updatedItem = await prisma.materialRequestItem.update({
        where: { id: id },
        data: {
          isCompleted: isCompleted !== undefined ? isCompleted : undefined,
          orderedVolume:
            orderedVolume !== undefined ? Number(orderedVolume) : undefined,
          catatanFinance:
            catatanFinance !== undefined ? catatanFinance : undefined,
        },
      });

      res.json({ message: "Data berhasil disimpan!", data: updatedItem });
    } catch (error) {
      console.error("Update Item Error:", error);
      res.status(500).json({ error: "Gagal memperbarui data barang." });
    }
  },
);

router.put("/material-requests/items/:id/receive", async (req, res) => {
  try {
    const { id } = req.params;
    const { receivedVolume, catatanRusak } = req.body;

    // FIX: kolom "lapangan" (receivedVolume, catatanRusak) hidup di PurchaseOrderItem.
    // Dulu endpoint ini selalu menulis ke MaterialRequestItem yang tidak punya kolom itu,
    // jadi setiap penerimaan barang PASTI 500. Sekarang menerima dua-duanya:
    // kirim poItemId (dari GET /finance/projects/:id/material-requests) atau mrItemId.
    const rvAwal = Number(receivedVolume);

    const poItem = await prisma.purchaseOrderItem.findUnique({ where: { id } });
    if (poItem) {
      const target = Number(poItem.qty) || 0;
      const rv = isNaN(rvAwal) ? 0 : rvAwal;
      const updated = await prisma.purchaseOrderItem.update({
        where: { id },
        data: {
          receivedVolume: rv,
          catatanRusak: catatanRusak ?? poItem.catatanRusak,
        },
      });
      await syncStatusPenerimaan(poItem.materialRequestId);
      return res.json({
        message: "Data penerimaan disimpan",
        data: updated,
        status:
          rv >= target ? "COMPLETED" : rv > 0 ? "PARTIAL" : "PENDING",
      });
    }

    // Fallback: dipanggil dengan MaterialRequestItem.id
    const mrItem = await prisma.materialRequestItem.findUnique({
      where: { id },
    });
    if (!mrItem) return res.status(404).json({ error: "Item tidak ditemukan" });

    // tanpa kolom receivedVolume di MR item, status dihitung dari orderedVolume
    const rv = isNaN(rvAwal) ? 0 : rvAwal;
    const newStatus =
      rv >= mrItem.estimatedVolume
        ? "COMPLETED"
        : rv > 0
          ? "PARTIAL"
          : "PENDING";

    const updated = await prisma.materialRequestItem.update({
      where: { id },
      data: {
        orderedVolume: rv,
        status: newStatus,
        isCompleted: newStatus === "COMPLETED",
      },
    });
    res.json({ message: "Data penerimaan disimpan", data: updated });
  } catch (error) {
    console.error("Update Receive Error:", error);
    res.status(500).json({ error: "Gagal update penerimaan barang" });
  }
});

// =====================================================================
// FASE 2: MODUL PURCHASE ORDER (PO) & MASTER SUPPLIER
// =====================================================================

const sanitizeRabItemId = (value) => {
  if (!value || value === "" || value === "null" || value === "undefined") return null;
  return String(value);
};

async function validatePoMutualExclusion({ projectId, isBorongan, normalizedItems, excludePoId = null }) {
  const mrIds = normalizedItems.map((it) => it.materialRequestId).filter(Boolean);
  const mrRows = mrIds.length
    ? await prisma.materialRequestItem.findMany({
        where: { id: { in: mrIds } },
        select: { id: true, rabItemId: true, itemName: true },
      })
    : [];
  const mrRabMap = new Map(mrRows.map((m) => [m.id, m]));

  if (isBorongan) {
    const rabIds = normalizedItems.map((it) => sanitizeRabItemId(it.rabItemId)).filter(Boolean);
    if (rabIds.length !== normalizedItems.length) {
      return { status: 400, error: "Setiap baris PO Borongan wajib terhubung ke baris pekerjaan RAB." };
    }
    const dupRab = rabIds.filter((id, idx) => rabIds.indexOf(id) !== idx);
    if (dupRab.length > 0) {
      return { status: 400, error: "Terdapat baris pekerjaan duplikat dalam satu PO Borongan." };
    }

    const [boronganMap, nonBoronganLocks] = await Promise.all([
      findActiveBoronganRabItemMap(prisma, projectId, { excludePoId }),
      findActiveNonBoronganLocksByRabItem(prisma, projectId, rabIds, { excludePoId }),
    ]);

    for (const item of normalizedItems) {
      const rabId = sanitizeRabItemId(item.rabItemId);
      if (boronganMap.has(rabId)) {
        const lock = boronganMap.get(rabId);
        return {
          status: 409,
          error: `Baris "${item.description}" sudah memiliki PO Borongan aktif (${lock.poNumber}).`,
        };
      }
      if (nonBoronganLocks.has(rabId)) {
        const locks = nonBoronganLocks.get(rabId);
        const refs = [...new Set(locks.map((l) => l.poNumber))].join(", ");
        return {
          status: 409,
          error: `Baris "${item.description}" tidak bisa diborongkan karena sebagian material/jasanya sudah masuk PO aktif (${refs}).`,
        };
      }
    }
    return null;
  }

  // Non-borongan (PO Material / PO Habis Pakai / PO Upah biasa): tidak boleh menabrak PO Borongan aktif
  const checkRabIds = [];
  for (const item of normalizedItems) {
    const directRabId = sanitizeRabItemId(item.rabItemId);
    const mrRabId = item.materialRequestId ? mrRabMap.get(item.materialRequestId)?.rabItemId : null;
    const resolved = directRabId || mrRabId;
    if (resolved) checkRabIds.push({ resolved, name: item.description || mrRabMap.get(item.materialRequestId)?.itemName || "Item" });
  }
  if (checkRabIds.length > 0) {
    const boronganMap = await findActiveBoronganRabItemMap(prisma, projectId, { excludePoId });
    for (const entry of checkRabIds) {
      if (boronganMap.has(entry.resolved)) {
        const lock = boronganMap.get(entry.resolved);
        return {
          status: 409,
          error: `Item "${entry.name}" sudah masuk paket PO Borongan (${lock.poNumber}) dan tidak dapat dibuatkan PO terpisah.`,
        };
      }
    }
  }
  return null;
}

/**
 * POST /api/finance/po
 * Bikin Surat PO Baru (Dan update volume RAB otomatis)
 */
router.post("/po", verifyToken, async (req, res) => {
  try {
    const {
      supplierId,
      jasaId,
      projectId,
      kategori,
      kategoriPO,
      isBorongan: isBoronganRaw,
      sumberPo,
      alasanHabisPakai,
      permintaanHabisPakaiId,
      tanggal,
      deliveryDate,
      perusahaan,
      penerimaBarang,
      caraPembayaran,
      jadwalPenagihan,
      keterangan,
      subTotal,
      globalDiscount,
      taxNominal,
      grandTotal,
      items,
    } = req.body;
    // poNumber dihapus dari destructure — gak diterima dari frontend lagi

    const isBorongan = Boolean(isBoronganRaw) || (Array.isArray(items) && items.some((it) => Boolean(it?.isBorongan)));
    const effectiveKategoriPO = isBorongan ? "JASA" : (kategoriPO || "MATERIAL");
    const isPoJasa = effectiveKategoriPO === "JASA";
    if ((!supplierId && !isPoJasa) || (isPoJasa && !jasaId) || !projectId) {
      return res.status(400).json({ error: "Data wajib kurang lengkap (project + supplier/jasa)." });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Minimal 1 item PO harus diisi" });
    }

    // PO Material hanya boleh dibuat oleh role dengan izin kelola purchasing.
    // PO Jasa / borongan dibiarkan seperti perilaku sebelumnya.
    if (!isPoJasa) {
      const canManagePurchasing = await canManageModule(req.user, "purchasing");
      if (!canManagePurchasing) {
        return res.status(403).json({ error: "Akses membuat PO Material butuh izin Kelola Purchasing." });
      }
    }

    const normalizedItems = items.map((item) => ({
      ...item,
      materialRequestId: sanitizeMaterialRequestId(item.materialRequestId),
      rabItemId: sanitizeRabItemId(item.rabItemId),
      requestItemId: item.requestItemId ? String(item.requestItemId) : null,
      isBorongan: Boolean(isBorongan || item.isBorongan),
      isLumpSum: Boolean(item.isLumpSum),
      originalQty: item.originalQty !== undefined && item.originalQty !== null && item.originalQty !== "" ? Number(item.originalQty) : null,
      originalUnit: item.originalUnit ? String(item.originalUnit) : null,
      qty: toQty2(item.qty),
    }));

    if (normalizedItems.some((item) => Number(item.qty || 0) <= 0)) {
      return res.status(400).json({ error: "Qty item PO harus lebih dari 0 (maksimal 2 desimal)." });
    }

    const mrIds = normalizedItems
      .map((item) => item.materialRequestId)
      .filter(Boolean);
    const duplicateMrIds = mrIds.filter((id, idx) => mrIds.indexOf(id) !== idx);
    if (duplicateMrIds.length > 0) {
      return res.status(400).json({
        error: "Terdapat item MR duplikat dalam satu PO. Pilih tiap item MR hanya sekali.",
      });
    }

    // Validasi requestItemId (permintaan pelaksana) bila ada.
    const requestItemMap = new Map();
    let hasManualRequestItems = false;
    {
      const requestItemIds = [...new Set(normalizedItems.map((i) => i.requestItemId).filter(Boolean))];
      const duplicateRequestIds = requestItemIds.filter((id, idx) => requestItemIds.indexOf(id) !== idx);
      if (duplicateRequestIds.length > 0) {
        return res.status(400).json({ error: "Terdapat baris permintaan pelaksana duplikat dalam satu PO." });
      }
      if (requestItemIds.length > 0) {
        const reqItems = await prisma.materialRequestPelaksanaItem.findMany({
          where: { id: { in: requestItemIds } },
          include: { header: { select: { id: true, projectId: true } } },
        });
        for (const ri of reqItems) {
          if (ri.header?.projectId !== projectId) {
            return res.status(400).json({ error: "Baris permintaan pelaksana bukan milik project ini." });
          }
          if (ri.cancelledAt) {
            return res.status(400).json({ error: `Baris permintaan "${ri.itemName}" sudah dibatalkan.` });
          }
          requestItemMap.set(ri.id, ri);
        }
        if (normalizedItems.some((i) => i.requestItemId && !requestItemMap.has(i.requestItemId))) {
          return res.status(400).json({ error: "Baris permintaan pelaksana tidak ditemukan." });
        }

        const manualCount = normalizedItems.filter(
          (i) => requestItemMap.get(i.requestItemId)?.type === "MANUAL",
        ).length;
        if (manualCount > 0 && manualCount !== normalizedItems.length) {
          return res.status(400).json({
            error: "Item manual dan item RAB tidak boleh dicampur dalam satu PO. Buat PO terpisah.",
          });
        }
        if (manualCount > 0) {
          hasManualRequestItems = true;
          for (const item of normalizedItems) {
            item.materialRequestId = null;
            item.rabItemId = null;
          }
        } else {
          for (const item of normalizedItems) {
            const ri = requestItemMap.get(item.requestItemId);
            if (!ri) continue;
            if (!item.materialRequestId && ri.materialRequestItemId) {
              item.materialRequestId = ri.materialRequestItemId;
            }
            if (!item.rabItemId && ri.rabItemId) {
              item.rabItemId = ri.rabItemId;
            }
          }
        }
      }
    }

    const exclusionError = await validatePoMutualExclusion({
      projectId,
      isBorongan,
      normalizedItems,
    });
    if (exclusionError) {
      return res.status(exclusionError.status).json({ error: exclusionError.error });
    }

    // Cegah request item yang sudah terpenuhi di-PO ulang.
    for (const item of normalizedItems) {
      if (!item.requestItemId) continue;
      const ri = requestItemMap.get(item.requestItemId);
      if (!ri) continue;
      const existingOrdered = await getActiveOrderedQtyForRequestItem(ri.id);
      if (existingOrdered + 1e-9 >= Number(ri.qty || 0)) {
        return res.status(400).json({
          error: `Baris permintaan "${ri.itemName}" sudah selesai di-PO dan tidak bisa di-PO lagi.`,
        });
      }
    }

    if (isPoJasa) {
      const pendingPoItems = await prisma.purchaseOrderItem.findMany({
        where: {
          isRejected: false,
          purchaseOrder: {
            projectId,
            kategoriPO: "JASA",
            status: { in: ["BELUM_APPROVE", "MENUNGGU_ATASAN"] },
          },
        },
        select: {
          rabItemId: true,
          isBorongan: true,
          isRejected: true,
          description: true,
          purchaseOrder: { select: { poNumber: true, status: true, isBorongan: true } },
        },
      });

      for (const item of normalizedItems) {
        const conflict = findPendingPoJasaConflict(item, pendingPoItems);
        if (conflict) {
          const statusLabel = conflict.purchaseOrder?.status === "MENUNGGU_ATASAN"
            ? "menunggu approval atasan"
            : "menunggu approval finance";
          return res.status(400).json({
            error: `Item "${item.description}" masih ${statusLabel} pada PO ${conflict.purchaseOrder?.poNumber || ""} dan belum bisa dibuatkan PO baru.`,
          });
        }
      }
    }

    // Kumpulkan warning kalau ada item yang melebihi estimasi
    const qtyWarnings = [];
    for (const item of normalizedItems) {
      if (!item.materialRequestId) continue;
      const mrItem = await prisma.materialRequestItem.findUnique({
        where: { id: item.materialRequestId },
      });
      if (!mrItem) continue;
      const sisa = mrItem.estimatedVolume - (mrItem.receivedVolume || 0);
      if (Number(item.qty) > sisa) {
        qtyWarnings.push(`"${mrItem.itemName}" melebihi sisa kebutuhan (${Number(item.qty).toFixed(2)} > ${sisa.toFixed(2)})`);
      }
    }

    // Warning over untuk baris permintaan pelaksana (tetap diizinkan).
    for (const item of normalizedItems) {
      if (!item.requestItemId) continue;
      const ri = requestItemMap.get(item.requestItemId);
      if (!ri) continue;
      const linkedPoItems = await prisma.purchaseOrderItem.findMany({
        where: {
          requestItemId: ri.id,
          isRejected: false,
          purchaseOrder: { status: { not: "REJECTED" } },
        },
        select: { qty: true },
      });
      const ordered = linkedPoItems.reduce((sum, p) => sum + Number(p.qty || 0), 0);
      const sisaPermintaan = Math.max(0, Number(ri.qty || 0) - ordered);
      if (Number(item.qty) > sisaPermintaan) {
        qtyWarnings.push(
          `"${ri.itemName}" melebihi sisa permintaan pelaksana (${Number(item.qty).toFixed(2)} > ${sisaPermintaan.toFixed(2)})`,
        );
      }
    }

    const newPO = await prisma.$transaction(async (tx) => {
      // 0. Validasi materialRequestId — hanya ID MR yang benar-benar ada yang dipakai
      const validMrIds = new Set();
      const mrRabItemMap = new Map();
      for (const item of normalizedItems) {
        const mrId = item.materialRequestId;
        if (!mrId) continue;
        const exists = await tx.materialRequestItem.findUnique({
          where: { id: mrId },
          select: { id: true, rabItemId: true },
        });
        if (exists) {
          validMrIds.add(mrId);
          if (exists.rabItemId) mrRabItemMap.set(mrId, exists.rabItemId);
        }
      }

      // Hitung ulang subTotal & grandTotal dari items jika tidak valid
      const calculatedSubTotal = normalizedItems.reduce((sum, item) => sum + Number(item.total || 0), 0);
      const finalSubTotal = Number(subTotal || 0) > 0 ? Number(subTotal || 0) : calculatedSubTotal;
      const finalGrandTotal = Number(grandTotal || 0) > 0 ? Number(grandTotal || 0) : finalSubTotal;

      // 1. create dulu tanpa poNumber, biar seq auto-increment kegenerate
      const created = await tx.purchaseOrder.create({
        data: {
          supplierId: isPoJasa ? null : (!supplierId || supplierId === "null" || supplierId === "undefined" || supplierId === "" ? null : supplierId),
          jasaId: isPoJasa ? (!jasaId || jasaId === "null" || jasaId === "undefined" || jasaId === "" ? null : jasaId) : null,
          projectId,
          kategori,
          kategoriPO: effectiveKategoriPO,
          isBorongan: Boolean(isBorongan),
          createdById: req.user?.userId || req.user?.id || null,
          sumberPo: hasManualRequestItems ? "MANUAL_NON_RAP" : (sumberPo || null),
          alasanHabisPakai: alasanHabisPakai || null,
          tanggal: new Date(tanggal),
          deliveryDate: deliveryDate ? new Date(deliveryDate) : null,
          perusahaan,
          penerimaBarang,
          caraPembayaran,
          jadwalPenagihan,
          keterangan,
          subTotal: finalSubTotal,
          globalDiscount: Number(globalDiscount || 0),
          taxNominal: Number(taxNominal || 0),
          grandTotal: finalGrandTotal,
          items: {
            create: normalizedItems.map((item) => {
              const mrId = item.materialRequestId && validMrIds.has(item.materialRequestId)
                ? item.materialRequestId
                : null;

              return {
                materialRequestId: mrId, // <-- Pakai ID yang sudah dicuci
                rabItemId:
                  !item.rabItemId || item.rabItemId === "null" || item.rabItemId === "undefined" || item.rabItemId === ""
                    ? (mrId ? mrRabItemMap.get(mrId) || null : null)
                    : item.rabItemId,
                requestItemId: item.requestItemId || null,
                description: item.description || "Tanpa Deskripsi",
                description2: item.description2 || null,
                qty: toQty2(item.qty || 0),
                unit: item.unit || "-",
                unitPrice: Number(item.unitPrice || 0),
                disc1Percent: Number(item.disc1Percent || 0),
                disc2Percent: Number(item.disc2Percent || 0),
                disc2Nominal: Number(item.disc2Nominal || 0),
                kategoriItem: item.kategoriItem || null,
                isBorongan: Boolean(item.isBorongan),
                isLumpSum: Boolean(item.isLumpSum),
                originalQty: item.originalQty,
                originalUnit: item.originalUnit,
                total: Number(item.total || 0),
              };
            }),
          },
        },
        include: { items: true },
      });

      // 2. generate poNumber sesuai kategori PO
      const now = created.tanggal;
      const urutan = String(created.seq).padStart(3, "0");
      const poNumber =
        created.kategoriPO === "HABIS_PAKAI"
          ? `PHB-${urutan}`
          : created.kategoriPO === "JASA"
            ? `POJ-${urutan}`
            : `PO/GLD/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}/${urutan}`;

      const po = await tx.purchaseOrder.update({
        where: { id: created.id },
        data: { poNumber },
        include: { items: true },
      });

      // 2. Sinkron orderedVolume MR agar item yang sudah dipilih PO
      //    tidak bisa dipilih lagi saat susun PO berikutnya.
      //    Over volume tetap diizinkan (hanya warning), jadi tidak dibatasi di sini.
      for (const item of normalizedItems) {
        const mrId = item.materialRequestId;
        if (!mrId || !validMrIds.has(mrId)) continue;

        const mrItem = await tx.materialRequestItem.findUnique({
          where: { id: mrId },
          select: { orderedVolume: true },
        });
        if (!mrItem) continue;

        const newOrderedVolume = (mrItem.orderedVolume || 0) + Number(item.qty || 0);
        await tx.materialRequestItem.update({
          where: { id: mrId },
          data: { orderedVolume: newOrderedVolume },
        });
      }

      // 3. Tautkan PO HABIS_PAKAI ke permintaan lapangan (kalau ada)
      if (permintaanHabisPakaiId && (kategoriPO || "MATERIAL") === "HABIS_PAKAI") {
        await tx.permintaanHabisPakai.update({
          where: { id: permintaanHabisPakaiId },
          data: { poHabisPakaiId: po.id, status: "PO_DIBUAT" },
        });
      }

      return po;
    });

    res.json({
      message: "Berhasil! Surat PO tercipta dan status RAB terupdate otomatis.",
      data: newPO,
      warnings: qtyWarnings.length ? qtyWarnings : undefined,
    });
  } catch (error) {
    console.error("Create PO Error:", error);
    if (error.code === "P2002") {
      return res.status(409).json({ error: "Nomor PO sudah dipakai" });
    }
    if (error.code === "P2003") {
      // Foreign key constraint violation
      console.error("P2003 Meta:", error.meta);
      require('fs').writeFileSync('d:/projekbaru/backend/adalahpokoknya/p2003_log.txt', JSON.stringify({ meta: error.meta, body: req.body }, null, 2));
      return res.status(400).json({ error: "Referensi data tidak valid (foreign key). Periksa supplier, project, atau material request ID." });
    }
    res.status(500).json({ error: "Gagal membuat surat PO: " + error.message });
  }
});

router.get("/po", verifyToken, async (req, res) => {
  try {
    const { projectId, status, kategoriPO } = req.query;
    const where = {};
    if (projectId) where.projectId = projectId;
    if (status) where.status = { in: String(status).split(",") };
    if (kategoriPO) where.kategoriPO = kategoriPO;

    const pos = await prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: true,
        jasa: true,
        project: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true, role: true } },
        verifiedBy: { select: { id: true, name: true, role: true } },
        approvedBy: { select: { id: true, name: true, role: true } },
        permintaanHabisPakai: { select: { id: true, poId: true } },
        items: {
          orderBy: { id: "asc" },
          include: {
            materialRequest: {
              select: { groupName: true, jobName: true, estimatedVolume: true, pricePerUnit: true },
            },
            rabItem: {
              include: {
                dailyProgress: true,
                components: true,
              },
            },
            requestItem: {
              select: {
                id: true,
                type: true,
                itemName: true,
                qty: true,
                unit: true,
                tanggalDibutuhkan: true,
                rabItemName: true,
                header: { select: { id: true, requestedByName: true, tanggalDibutuhkan: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // Enrich setiap PO dengan keterangan over/under volume & harga
    const enrichedPos = await Promise.all(
      pos.map(async (po) => {
        const ket = await getKeteranganVolumeHarga(po).catch((e) => {
          console.error("getKeteranganVolumeHarga error:", e);
          return { ketVolume: "-", ketHarga: "-" };
        });
        return attachJasaRapFields({
          ...po,
          keteranganVolume: ket.ketVolume,
          keteranganHarga: ket.ketHarga,
        });
      })
    );
    await attachSubconProgressToPos(prisma, enrichedPos);
    res.json(enrichedPos);
  } catch (error) {
    console.error("Get PO Error:", error);
    res.status(500).json({ error: "Gagal mengambil data PO" });
  }
});

/**
 * GET /api/finance/po-plan?projectId=xxx
 * Nyiapin draft PO dari data RAB: item MR yang belum terpenuhi dikelompokkan
 * PER SUPPLIER (lewat AhspItemMapping -> SupplierItem -> Supplier).
 * Hasilnya langsung bisa dipakai buat bikin PO per supplier.
 */
router.get("/po-plan", verifyToken, async (req, res) => {
  try {
    const { projectId } = req.query;
    if (!projectId) {
      return res.status(400).json({ error: "projectId wajib diisi" });
    }

    const [mrItems, boronganMap] = await Promise.all([
      prisma.materialRequestItem.findMany({
        where: {
          header: { projectId },
          isCompleted: false,
        },
        include: { header: { select: { projectId: true } } },
        orderBy: { itemName: "asc" },
      }),
      findActiveBoronganRabItemMap(prisma, projectId),
    ]);

    const mappings = await prisma.ahspItemMapping.findMany({
      include: {
        supplierItem: {
          include: { supplier: { select: { id: true, name: true } } },
        },
      },
    });
    const mapByItemName = new Map(mappings.map((m) => [m.itemName, m]));

    const groups = new Map(); // supplierId -> group
    const belumAdaSupplier = [];

    for (const it of mrItems) {
      if (it.rabItemId && boronganMap.has(it.rabItemId)) continue;
      const sisa = Math.max(
        0,
        (it.estimatedVolume || 0) - (it.orderedVolume || 0),
      );
      if (sisa <= 0) continue;

      const row = {
        mrItemId: it.id,
        itemName: it.itemName,
        unit: it.unit,
        groupName: it.groupName,
        jobName: it.jobName,
        estimatedVolume: it.estimatedVolume,
        orderedVolume: it.orderedVolume || 0,
        sisa,
        pricePerUnit: it.pricePerUnit,
        estimasiTotal: sisa * (it.pricePerUnit || 0),
      };

      const mapping = mapByItemName.get(it.itemName);
      const supplier = mapping?.supplierItem?.supplier;
      if (!supplier) {
        belumAdaSupplier.push(row);
        continue;
      }

      if (!groups.has(supplier.id)) {
        groups.set(supplier.id, {
          supplierId: supplier.id,
          supplierName: supplier.name,
          items: [],
          subTotal: 0,
        });
      }
      const g = groups.get(supplier.id);
      const harga = Number(mapping.supplierItem.currentPrice || 0) || row.pricePerUnit || 0;
      const total = sisa * harga;
      g.items.push({
        ...row,
        supplierItemId: mapping.supplierItemId,
        variantName: mapping.supplierItem?.variantName || null,
        hargaSupplier: harga,
        estimasiTotal: total,
      });
      g.subTotal += total;
    }

    const result = [...groups.values()].sort((a, b) =>
      a.supplierName.localeCompare(b.supplierName),
    );

    res.json({
      projectId,
      totalItemBelumTerpenuhi: mrItems.length,
      jmlSupplier: result.length,
      suppliers: result,
      belumAdaSupplier,
    });
  } catch (error) {
    console.error("Get PO Plan Error:", error);
    res.status(500).json({ error: "Gagal menyusun rencana PO" });
  }
});

/**
 * GET /api/finance/po/inbox-atasan?projectId=xxx
 * Daftar PO yang sudah di-ACC finance dan nunggu persetujuan atasan (PM).
 */
router.get("/po/inbox-atasan", verifyToken, async (req, res) => {
  try {
    const { projectId } = req.query;
    const where = { status: "MENUNGGU_ATASAN" };
    if (projectId) where.projectId = projectId;

    const pos = await prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: true,
        jasa: true,
        project: { select: { id: true, name: true } },
        verifiedBy: { select: { id: true, name: true, role: true } },
        items: {
          include: {
            rabItem: { include: { components: true } },
            materialRequest: true,
          },
          orderBy: { id: "asc" },
        },
      },
      orderBy: { verifiedAt: "asc" },
    });
    res.json(pos.map(attachJasaRapFields));
  } catch (error) {
    console.error("Get Inbox Atasan Error:", error);
    res.status(500).json({ error: "Gagal mengambil inbox approval atasan" });
  }
});

/**
 * GET /api/finance/po/inbox-finance?projectId=xxx
 * Daftar PO baru yang nunggu verifikasi Finance (tingkat 1).
 */
router.get("/po/inbox-finance", verifyToken, async (req, res) => {
  try {
    const { projectId } = req.query;
    const where = { status: "BELUM_APPROVE" };
    if (projectId) where.projectId = projectId;

    const pos = await prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: true,
        jasa: true,
        project: { select: { id: true, name: true } },
        items: {
          include: {
            rabItem: { include: { components: true } },
            materialRequest: true,
          },
          orderBy: { id: "asc" },
        },
      },
      orderBy: { createdAt: "asc" },
    });
    res.json(pos.map(attachJasaRapFields));
  } catch (error) {
    console.error("Get Inbox Finance Error:", error);
    res.status(500).json({ error: "Gagal mengambil inbox verifikasi finance" });
  }
});

/**
 * GET /api/finance/po/:id
 * Mengambil detail 1 PO secara spesifik untuk halaman Cetak PDF
 */
router.get("/po/:id", verifyToken, async (req, res) => {
  try {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: {
        supplier: true,
        jasa: true,
        project: { select: { id: true, name: true } },
        verifiedBy: { select: { id: true, name: true, role: true } },
        approvedBy: { select: { id: true, name: true, role: true } },
        items: {
          orderBy: { id: "asc" },
          include: {
            materialRequest: { select: { groupName: true, jobName: true } },
            rabItem: { include: { components: true } },
          },
        },
      },
    });
    if (!po) return res.status(404).json({ error: "PO tidak ditemukan" });
    res.json(attachJasaRapFields(po));
  } catch (error) {
    res.status(500).json({ error: "Gagal mengambil data PO" });
  }
});

/**
 * PUT /api/finance/po/:id/verify
 * TINGKAT 1 — Finance verifikasi isi & harga PO.
 * BELUM_APPROVE -> MENUNGGU_ATASAN
 */
router.put(
  "/po/:id/verify",
  verifyToken,
  authorizeRoles("OWNER", "FINANCE"),
  async (req, res) => {
    try {
      const { catatanFinance } = req.body || {};

      const existing = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
      });
      if (!existing)
        return res.status(404).json({ error: "PO tidak ditemukan" });
      if (existing.status !== "BELUM_APPROVE") {
        return res.status(400).json({
          error: `Hanya PO status BELUM_APPROVE yang bisa diverifikasi finance. Status sekarang: ${existing.status}`,
        });
      }

      const po = await prisma.purchaseOrder.update({
        where: { id: req.params.id },
        data: {
          status: "MENUNGGU_ATASAN",
          verifiedById: req.user?.userId || null,
          verifiedAt: new Date(),
          catatanFinance: catatanFinance ? String(catatanFinance).trim() : null,
        },
        include: { supplier: true, jasa: true, items: true, project: { select: { id: true, name: true } } },
      });

      // Otomatis buat Pengajuan Pembayaran agar atasan bisa approve
      let pengajuan = null;
      try {
        const existingPengajuan = await prisma.pengajuanPembayaran.findFirst({
          where: { poId: req.params.id, status: { notIn: ["REJECTED", "APPROVED"] } },
        });
        if (!existingPengajuan) {
          const created = await prisma.pengajuanPembayaran.create({
            data: {
              supplierId: po.supplierId || null,
              jasaId: po.jasaId || null,
              poId: po.id,
              projectId: po.projectId,
              tanggal: new Date(),
              totalTagihan: po.grandTotal || po.subTotal || 0,
              status: "APPROVED_FINANCE",
              catatanFinance: po.catatanFinance,
              verifiedById: req.user?.userId || null,
              verifiedAt: new Date(),
              items: po.items.map((it) => ({
                description: it.description,
                qty: it.qty,
                unit: it.unit,
                unitPrice: it.unitPrice,
                total: it.total,
              })),
            },
          });
          const noPengajuan = `PJB-${String(created.seq).padStart(5, "0")}`;
          pengajuan = await prisma.pengajuanPembayaran
            .update({ where: { id: created.id }, data: { noPengajuan } })
            .catch(async () =>
              prisma.pengajuanPembayaran.update({
                where: { id: created.id },
                data: { noPengajuan: `${noPengajuan}-${created.id.slice(-4)}` },
              }),
            );
        }
      } catch (e) {
        console.error("Gagal membuat Pengajuan Pembayaran otomatis:", e);
      }

      // Update status permintaan habis pakai terkait jika ada
    try {
      const linked = await prisma.permintaanHabisPakai.findFirst({
        where: { poHabisPakaiId: req.params.id },
      });
      if (linked) {
        let nextStatus = "PO_DIBUAT";
        if (po.status === "MENUNGGU_ATASAN") nextStatus = "FINANCE_APPROVED";
        else if (po.status === "APPROVED") nextStatus = "ATASAN_APPROVED";
        else if (po.status === "REJECTED") nextStatus = "REJECTED";
        await prisma.permintaanHabisPakai.update({
          where: { id: linked.id },
          data: { status: nextStatus },
        });
      }
    } catch (e) {
      console.error("Gagal sinkron status permintaan habis pakai:", e);
    }

    res.json({ message: "PO diverifikasi Finance, menunggu persetujuan atasan.", po, pengajuan });
    } catch (error) {
      console.error("Verify PO Error:", error);
      if (error.code === "P2025") {
        return res.status(404).json({ error: "PO tidak ditemukan" });
      }
      res.status(500).json({ error: "Gagal memverifikasi PO" });
    }
  },
);

/**
 * PUT /api/finance/po/:id/approve
 * TINGKAT 2 — Atasan (ADMIN) menyetujui.
 * MENUNGGU_ATASAN -> APPROVED
 * Tetap menerima BELUM_APPROVE untuk kompatibilitas data lama / OWNER.
 */
router.put(
  "/po/:id/approve",
  verifyToken,
  authorizeRoles("OWNER", "ADMIN"),
  async (req, res) => {
    try {
      const existing = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
      });
      if (!existing)
        return res.status(404).json({ error: "PO tidak ditemukan" });

      if (existing.status === "APPROVED") {
        return res.status(400).json({ error: "PO ini sudah disetujui." });
      }
      if (existing.status === "REJECTED") {
        return res
          .status(400)
          .json({ error: "PO sudah ditolak, batalkan reject dulu." });
      }

      const po = await prisma.purchaseOrder.update({
        where: { id: req.params.id },
        data: {
          status: "APPROVED",
          approvedAt: new Date(),
          approvedById: req.user?.userId || null,
          rejectReason: null,
          rejectedAt: null,
          rejectedById: null,
        },
        include: { supplier: true, jasa: true },
      });

      // Otomatis buat draft Pembayaran Supplier untuk PO yang sudah disetujui
      let pembayaran = null;
      try {
        if (po.kategoriPO === "MATERIAL" || po.kategoriPO === "JASA" || po.kategoriPO === "HABIS_PAKAI") {
          const sudahAda = await prisma.pembayaranSupplier.findFirst({
            where: { poId: po.id },
          });
          if (!sudahAda) {
            const totalTagihan = Number(po.grandTotal || po.subTotal || 0);
            const cara = String(po.caraPembayaran || "").toLowerCase();
            let metodeDefault = "TRANSFER";
            if (cara.includes("cash")) metodeDefault = "CASH";
            else if (cara.includes("cek")) metodeDefault = "CEK";
            else if (cara.includes("giro")) metodeDefault = "GIRO";
            else if (cara.includes("tempo") || cara.includes("cicil") || cara.includes("termin") || cara.includes("kredit")) {
              metodeDefault = "TEMPO";
            }

            const created = await prisma.pembayaranSupplier.create({
              data: {
                supplierId: po.supplierId,
                jasaId: po.jasaId,
                poId: po.id,
                tanggal: new Date(),
                totalTagihan,
                jumlahBayar: 0,
                totalTerbayar: 0,
                sisaBayar: totalTagihan,
                metodeBayar: metodeDefault,
                keterangan: `Pembayaran otomatis PO ${po.poNumber || po.id}`,
                status: "BELUM_BAYAR",
              },
            });

            const noPembayaran = await buildNoPembayaran({
              pembayaranId: created.id,
              tanggal: created.tanggal,
            });

            pembayaran = await prisma.pembayaranSupplier.update({
              where: { id: created.id },
              data: { noPembayaran },
            });
          } else {
            pembayaran = sudahAda;
          }
        }
      } catch (e) {
        console.error("Gagal membuat Pembayaran Supplier otomatis:", e);
      }

      // Finalkan PengajuanPembayaran yang sudah ada (kalau ada)
      let pengajuan = null;
      try {
        const existingPengajuan = await prisma.pengajuanPembayaran.findFirst({
          where: {
            poId: req.params.id,
            status: { notIn: ["REJECTED", "APPROVED"] },
          },
        });

        if (existingPengajuan) {
          pengajuan = await prisma.pengajuanPembayaran.update({
            where: { id: existingPengajuan.id },
            data: {
              status: "APPROVED",
              approvedById: req.user?.userId || null,
              approvedAt: new Date(),
              verifiedById: po.verifiedById,
              verifiedAt: po.verifiedAt,
              rejectReason: null,
            },
          });
        } else {
          const created = await prisma.pengajuanPembayaran.create({
            data: {
              supplierId: po.supplierId || null,
              jasaId: po.jasaId || null,
              poId: po.id,
              projectId: po.projectId,
              tanggal: new Date(),
              totalTagihan: po.grandTotal || po.subTotal || 0,
              status: "APPROVED",
              verifiedById: po.verifiedById || null,
              verifiedAt: po.verifiedAt || null,
              approvedById: req.user?.userId || null,
              approvedAt: new Date(),
              rejectReason: null,
              items: null,
            },
          });
          const noPengajuan = `PJB-${String(created.seq).padStart(5, "0")}`;
          pengajuan = await prisma.pengajuanPembayaran
            .update({ where: { id: created.id }, data: { noPengajuan } })
            .catch(async () =>
              prisma.pengajuanPembayaran.update({
                where: { id: created.id },
                data: { noPengajuan: `${noPengajuan}-${created.id.slice(-4)}` },
              }),
            );
        }
      } catch (e) {
        console.error("Gagal finalkan Pengajuan Pembayaran:", e);
      }

      // Update status permintaan habis pakai terkait jika ada
      try {
        const linked = await prisma.permintaanHabisPakai.findFirst({
          where: { poHabisPakaiId: req.params.id },
        });
        if (linked) {
          let nextStatus = "PO_DIBUAT";
          if (po.status === "MENUNGGU_ATASAN") nextStatus = "FINANCE_APPROVED";
          else if (po.status === "APPROVED") nextStatus = "ATASAN_APPROVED";
          else if (po.status === "REJECTED") nextStatus = "REJECTED";
          await prisma.permintaanHabisPakai.update({
            where: { id: linked.id },
            data: { status: nextStatus },
          });
        }
      } catch (e) {
        console.error("Gagal sinkron status permintaan habis pakai:", e);
      }

      res.json({
        message: "PO berhasil di-Approve!",
        po,
        pengajuan,
        pembayaran,
      });
    } catch (error) {
      console.error("Approve PO Error:", error);
      if (error.code === "P2025") {
        return res.status(404).json({ error: "PO tidak ditemukan" });
      }
      res.status(500).json({ error: "Gagal menyetujui PO" });
    }
  },
);

/**
 * PUT /api/finance/po/:id/reject
 * Mengubah status PO menjadi "REJECTED" dengan alasan
 */
router.put(
  "/po/:id/reject",
  verifyToken,
  authorizeRoles("OWNER", "FINANCE", "ADMIN"),
  async (req, res) => {
    try {
      const { rejectReason } = req.body;
      if (!rejectReason || String(rejectReason).trim() === "") {
        return res.status(400).json({ error: "Alasan tolak wajib diisi." });
      }

      const existing = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true },
      });
      if (!existing)
        return res.status(404).json({ error: "PO tidak ditemukan" });
      if (!["BELUM_APPROVE", "MENUNGGU_ATASAN"].includes(existing.status)) {
        return res.status(400).json({
          error: "Hanya PO yang belum final (BELUM_APPROVE / MENUNGGU_ATASAN) yang bisa ditolak.",
        });
      }

      const po = await prisma.$transaction(async (tx) => {
        const updated = await tx.purchaseOrder.update({
          where: { id: req.params.id },
          data: {
            status: "REJECTED",
            rejectedAt: new Date(),
            rejectedById: req.user?.userId || null,
            rejectReason: String(rejectReason).trim(),
          },
        });

        // Kembalikan orderedVolume MaterialRequestItem agar progres kembali dan bisa di-PO ulang
        for (const item of existing.items || []) {
          if (!item.materialRequestId) continue;
          const mrItem = await tx.materialRequestItem.findUnique({
            where: { id: item.materialRequestId },
            select: { id: true, orderedVolume: true },
          });
          if (!mrItem) continue;
          const rolledBack = Math.max(0, Number(mrItem.orderedVolume || 0) - Number(item.qty || 0));
          await tx.materialRequestItem.update({
            where: { id: mrItem.id },
            data: { orderedVolume: rolledBack },
          });
        }

        return updated;
      });

      // Update status permintaan habis pakai terkait jika ada
      try {
        const linked = await prisma.permintaanHabisPakai.findFirst({
          where: { poHabisPakaiId: req.params.id },
        });
        if (linked) {
          await prisma.permintaanHabisPakai.update({
            where: { id: linked.id },
            data: { status: "REJECTED" },
          });
        }
      } catch (e) {
        console.error("Gagal sinkron status permintaan habis pakai:", e);
      }

      res.json({ message: "PO berhasil ditolak.", po });
    } catch (error) {
      console.error("Reject PO Error:", error);
      res.status(500).json({ error: "Gagal menolak PO." });
    }
  },
);

/**
 * PUT /api/finance/po/:id/cancel-reject
 * Membatalkan penolakan, status kembali ke BELUM_APPROVE
 */
router.put(
  "/po/:id/cancel-reject",
  verifyToken,
  authorizeRoles("OWNER", "FINANCE", "ADMIN"),
  async (req, res) => {
    try {
      const existing = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true },
      });
      if (!existing)
        return res.status(404).json({ error: "PO tidak ditemukan" });
      if (existing.status !== "REJECTED") {
        return res
          .status(400)
          .json({ error: "Hanya PO REJECTED yang bisa cancel reject." });
      }

      const po = await prisma.$transaction(async (tx) => {
        const updated = await tx.purchaseOrder.update({
          where: { id: req.params.id },
          data: {
            status: "BELUM_APPROVE",
            rejectedAt: null,
            rejectedById: null,
            rejectReason: null,
          },
        });

        for (const item of existing.items || []) {
          if (!item.materialRequestId) continue;
          const mrItem = await tx.materialRequestItem.findUnique({
            where: { id: item.materialRequestId },
            select: { id: true, orderedVolume: true },
          });
          if (!mrItem) continue;
          await tx.materialRequestItem.update({
            where: { id: mrItem.id },
            data: { orderedVolume: Number(mrItem.orderedVolume || 0) + Number(item.qty || 0) },
          });
        }

        return updated;
      });
      res.json({ message: "Penolakan PO dibatalkan.", po });
    } catch (error) {
      console.error("Cancel Reject PO Error:", error);
      res.status(500).json({ error: "Gagal membatalkan penolakan PO." });
    }
  },
);

/**
 * PUT /api/finance/po/:id
 * Edit PO — bisa banyak item sekaligus, auto rollback+reapply volume RAB
 */
router.put("/po/:id", verifyToken, async (req, res) => {
  try {
    const {
      // poNumber dihapus dari destructure — gak diterima dari body, biar gak ke-overwrite
      supplierId,
      jasaId,
      projectId,
      kategori,
      isBorongan: isBoronganRaw,
      tanggal,
      deliveryDate,
      perusahaan,
      penerimaBarang,
      caraPembayaran,
      jadwalPenagihan,
      keterangan,
      subTotal,
      globalDiscount,
      taxNominal,
      grandTotal,
      items,
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Minimal 1 item PO harus diisi" });
    }

    const existingHeader = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      select: { id: true, projectId: true, isBorongan: true, kategoriPO: true },
    });
    if (!existingHeader) {
      return res.status(404).json({ error: "PO tidak ditemukan" });
    }

    const isBorongan =
      isBoronganRaw !== undefined
        ? Boolean(isBoronganRaw)
        : existingHeader.isBorongan || items.some((it) => Boolean(it?.isBorongan));

    // Guard PO material; PO Jasa/borongan dibiarkan seperti perilaku sebelumnya.
    if (existingHeader.kategoriPO !== "JASA" && !isBorongan) {
      const canManagePurchasing = await canManageModule(req.user, "purchasing");
      if (!canManagePurchasing) {
        return res.status(403).json({ error: "Akses mengubah PO Material butuh izin Kelola Purchasing." });
      }
    }

    const normalizedItems = items.map((item) => ({
      ...item,
      materialRequestId: sanitizeMaterialRequestId(item.materialRequestId),
      rabItemId: sanitizeRabItemId(item.rabItemId),
      requestItemId: item.requestItemId ? String(item.requestItemId) : null,
      isBorongan: Boolean(isBorongan || item.isBorongan),
      isLumpSum: Boolean(item.isLumpSum),
      originalQty:
        item.originalQty !== undefined && item.originalQty !== null && item.originalQty !== ""
          ? Number(item.originalQty)
          : null,
      originalUnit: item.originalUnit ? String(item.originalUnit) : null,
      qty: toQty2(item.qty),
    }));

    if (normalizedItems.some((item) => Number(item.qty || 0) <= 0)) {
      return res.status(400).json({ error: "Qty item PO harus lebih dari 0 (maksimal 2 desimal)." });
    }

    const mrIds = normalizedItems
      .map((item) => item.materialRequestId)
      .filter(Boolean);
    const duplicateMrIds = mrIds.filter((id, idx) => mrIds.indexOf(id) !== idx);
    if (duplicateMrIds.length > 0) {
      return res.status(400).json({
        error: "Terdapat item MR duplikat dalam satu PO. Pilih tiap item MR hanya sekali.",
      });
    }

    // Validasi requestItemId (permintaan pelaksana) bila ada.
    const requestItemMap = new Map();
    let hasManualRequestItems = false;
    {
      const requestItemIds = [...new Set(normalizedItems.map((i) => i.requestItemId).filter(Boolean))];
      const duplicateRequestIds = requestItemIds.filter((id, idx) => requestItemIds.indexOf(id) !== idx);
      if (duplicateRequestIds.length > 0) {
        return res.status(400).json({ error: "Terdapat baris permintaan pelaksana duplikat dalam satu PO." });
      }
      if (requestItemIds.length > 0) {
        const reqItems = await prisma.materialRequestPelaksanaItem.findMany({
          where: { id: { in: requestItemIds } },
          include: { header: { select: { id: true, projectId: true } } },
        });
        for (const ri of reqItems) {
          if (ri.header?.projectId !== (projectId || existingHeader.projectId)) {
            return res.status(400).json({ error: "Baris permintaan pelaksana bukan milik project ini." });
          }
          if (ri.cancelledAt) {
            return res.status(400).json({ error: `Baris permintaan "${ri.itemName}" sudah dibatalkan.` });
          }
          requestItemMap.set(ri.id, ri);
        }
        if (normalizedItems.some((i) => i.requestItemId && !requestItemMap.has(i.requestItemId))) {
          return res.status(400).json({ error: "Baris permintaan pelaksana tidak ditemukan." });
        }
        const manualCount = normalizedItems.filter(
          (i) => requestItemMap.get(i.requestItemId)?.type === "MANUAL",
        ).length;
        if (manualCount > 0 && manualCount !== normalizedItems.length) {
          return res.status(400).json({
            error: "Item manual dan item RAB tidak boleh dicampur dalam satu PO. Buat PO terpisah.",
          });
        }
        if (manualCount > 0) {
          hasManualRequestItems = true;
          for (const item of normalizedItems) {
            item.materialRequestId = null;
            item.rabItemId = null;
          }
        } else {
          for (const item of normalizedItems) {
            const ri = requestItemMap.get(item.requestItemId);
            if (!ri) continue;
            if (!item.materialRequestId && ri.materialRequestItemId) {
              item.materialRequestId = ri.materialRequestItemId;
            }
            if (!item.rabItemId && ri.rabItemId) {
              item.rabItemId = ri.rabItemId;
            }
          }
        }
      }
    }

    const exclusionError = await validatePoMutualExclusion({
      projectId: String(projectId || existingHeader.projectId),
      isBorongan,
      normalizedItems,
      excludePoId: req.params.id,
    });
    if (exclusionError) {
      return res.status(exclusionError.status).json({ error: exclusionError.error });
    }

    // Cegah request item yang sudah terpenuhi (oleh PO lain) di-PO ulang.
    for (const item of normalizedItems) {
      if (!item.requestItemId) continue;
      const ri = requestItemMap.get(item.requestItemId);
      if (!ri) continue;
      const existingOrdered = await getActiveOrderedQtyForRequestItem(ri.id, { excludePoId: req.params.id });
      if (existingOrdered + 1e-9 >= Number(ri.qty || 0)) {
        return res.status(400).json({
          error: `Baris permintaan "${ri.itemName}" sudah selesai di-PO dan tidak bisa di-PO lagi.`,
        });
      }
    }

    const qtyWarnings = [];

    // Warning over untuk baris permintaan pelaksana (tetap diizinkan).
    for (const item of normalizedItems) {
      if (!item.requestItemId) continue;
      const ri = requestItemMap.get(item.requestItemId);
      if (!ri) continue;
      const linkedPoItems = await prisma.purchaseOrderItem.findMany({
        where: {
          requestItemId: ri.id,
          isRejected: false,
          poId: { not: req.params.id },
          purchaseOrder: { status: { not: "REJECTED" } },
        },
        select: { qty: true },
      });
      const ordered = linkedPoItems.reduce((sum, p) => sum + Number(p.qty || 0), 0);
      const sisaPermintaan = Math.max(0, Number(ri.qty || 0) - ordered);
      if (Number(item.qty) > sisaPermintaan) {
        qtyWarnings.push(
          `"${ri.itemName}" melebihi sisa permintaan pelaksana (${Number(item.qty).toFixed(2)} > ${sisaPermintaan.toFixed(2)})`,
        );
      }
    }

    const updatedPO = await prisma.$transaction(async (tx) => {
      const oldPO = await tx.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true },
      });
      if (!oldPO) throw new Error("PO tidak ditemukan");

      // 2. ROLLBACK: kurangi volume RAB sesuai item lama
      // Hanya rollback item MR yang masih ada di payload update;
      // item MR yang dihapus dari PO sengaja tidak di-rollback agar
      // tetap tidak muncul lagi di picker PO (sesuai alur bisnis saat ini).
      const incomingMrIds = new Set(
        normalizedItems
          .map((it) => it.materialRequestId)
          .filter(Boolean),
      );

      if (oldPO.status !== "REJECTED") {
        for (const oldItem of oldPO.items) {
          if (!oldItem.materialRequestId || !incomingMrIds.has(oldItem.materialRequestId)) continue;
          const mrItem = await tx.materialRequestItem.findUnique({
            where: { id: oldItem.materialRequestId },
          });
          if (!mrItem) continue;

          const rolledBack = (mrItem.orderedVolume || 0) - Number(oldItem.qty);
          await tx.materialRequestItem.update({
            where: { id: oldItem.materialRequestId },
            data: { orderedVolume: rolledBack < 0 ? 0 : rolledBack },
          });
        }
      }

      for (const item of normalizedItems) {
        if (!item.materialRequestId) continue;
        const mrItem = await tx.materialRequestItem.findUnique({
          where: { id: item.materialRequestId },
        });
        if (!mrItem) {
          throw new Error(`Material request item tidak ditemukan (${item.materialRequestId})`);
        }
        const sisa = mrItem.estimatedVolume - (mrItem.receivedVolume || 0);
        if (Number(item.qty) > sisa) {
          qtyWarnings.push(
            `"${mrItem.itemName}" melebihi sisa kebutuhan (${Number(item.qty).toFixed(2)} > ${Number(sisa || 0).toFixed(2)})`,
          );
        }
      }

      // 3. Hapus item lama, ganti item baru (paling aman utk qty item berubah)
      await tx.purchaseOrderItem.deleteMany({
        where: { poId: req.params.id },
      });

      // 4. Update header PO + create item baru
      const po = await tx.purchaseOrder.update({
        where: { id: req.params.id },
        data: {
          supplierId: supplierId ? String(supplierId) : null,
          jasaId: jasaId ? String(jasaId) : null,
          projectId: String(projectId),
          kategori,
          isBorongan: Boolean(isBorongan),
          sumberPo: hasManualRequestItems ? "MANUAL_NON_RAP" : undefined,
          tanggal: tanggal ? new Date(tanggal) : undefined,
          deliveryDate: deliveryDate ? new Date(deliveryDate) : null,
          perusahaan,
          penerimaBarang,
          caraPembayaran,
          jadwalPenagihan,
          keterangan,
          subTotal: Number(subTotal || 0),
          globalDiscount: Number(globalDiscount || 0),
          taxNominal: Number(taxNominal || 0),
          grandTotal: Number(grandTotal || 0),
          // Kalau PO sedang REJECTED dan di-edit, anggap revisi ulang
          status: oldPO.status === "REJECTED" ? "BELUM_APPROVE" : undefined,
          rejectReason: oldPO.status === "REJECTED" ? null : undefined,
          rejectedAt: oldPO.status === "REJECTED" ? null : undefined,
          rejectedById: oldPO.status === "REJECTED" ? null : undefined,
          items: {
            create: normalizedItems.map((item) => ({
              materialRequestId: item.materialRequestId,
              rabItemId: !item.rabItemId || item.rabItemId === "null" || item.rabItemId === "undefined" || item.rabItemId === "" ? null : item.rabItemId,
              requestItemId: item.requestItemId || null,
              description: item.description,
              description2: item.description2 || null,
              qty: toQty2(item.qty),
              unit: item.unit,
              unitPrice: Number(item.unitPrice),
              disc1Percent: Number(item.disc1Percent || 0),
              disc2Percent: Number(item.disc2Percent || 0),
              disc2Nominal: Number(item.disc2Nominal || 0),
              kategoriItem: item.kategoriItem || null,
              isBorongan: Boolean(item.isBorongan),
              isLumpSum: Boolean(item.isLumpSum),
              originalQty: item.originalQty,
              originalUnit: item.originalUnit,
              isRejected: false,
              total: Number(item.total),
            })),
          },
        },
        include: { items: true },
      });

      // 5. REAPPLY: tambah volume RAB sesuai item baru + recalc status
      for (const item of normalizedItems) {
        if (!item.materialRequestId) continue;
        const mrItem = await tx.materialRequestItem.findUnique({
          where: { id: item.materialRequestId },
        });
        if (!mrItem) {
          throw new Error(`Material request item tidak ditemukan (${item.materialRequestId})`);
        }

        const newOrderedVolume = (mrItem.orderedVolume || 0) + Number(item.qty);

        await tx.materialRequestItem.update({
          where: { id: item.materialRequestId },
          data: { orderedVolume: newOrderedVolume },
        });
      }

      return po;
    });

    res.json({
      message: "PO berhasil diupdate!",
      data: updatedPO,
      warnings: qtyWarnings.length ? qtyWarnings : undefined,
    });
  } catch (error) {
    console.error("Update PO Error:", error);
    if (error.message === "PO tidak ditemukan") {
      return res.status(404).json({ error: error.message });
    }
    if (error.code === "P2002") {
      return res.status(409).json({ error: "Nomor PO sudah dipakai" });
    }
    if (error.message?.includes("melebihi sisa kebutuhan")) {
      return res.status(400).json({ error: error.message });
    }
    if (error.message?.includes("Material request item tidak ditemukan")) {
      return res.status(400).json({ error: error.message });
    }
    res.status(500).json({ error: "Gagal update PO." });
  }
});
/**
 * GET /api/finance/ahsp-mapping/suggest?itemName=...
 * Cek apakah item ini sudah pernah di-mapping
 */
router.get("/ahsp-mapping/suggest", async (req, res) => {
  try {
    const raw = req.query.itemName;
    if (!raw) return res.status(400).json({ error: "itemName wajib diisi" });

    const itemName = raw.trim().toLowerCase();
    const mapping = await prisma.ahspItemMapping.findUnique({
      where: { itemName },
      include: { supplierItem: { include: { supplier: true } } },
    });

    res.json(mapping || null);
  } catch (error) {
    console.error("Suggest Mapping Error:", error);
    res.status(500).json({ error: "Gagal mencari mapping" });
  }
});

/**
 * POST /api/finance/ahsp-mapping
 * Simpan/update mapping (upsert by itemName)
 */
router.post("/ahsp-mapping", async (req, res) => {
  try {
    const { itemName: raw, supplierItemId } = req.body;
    if (!raw || !supplierItemId) {
      return res
        .status(400)
        .json({ error: "itemName dan supplierItemId wajib diisi" });
    }
    const itemName = raw.trim().toLowerCase();

    const mapping = await prisma.ahspItemMapping.upsert({
      where: { itemName },
      update: { supplierItemId },
      create: { itemName, supplierItemId },
    });

    res.json(mapping);
  } catch (error) {
    console.error("Save Mapping Error:", error);
    res.status(500).json({ error: "Gagal menyimpan mapping" });
  }
});

/**
 * GET /api/finance/projects/:projectId/price-comparison
 * Bandingkan harga estimasi (RAB) vs harga aktual (supplier) via mapping
 */
router.get("/finance/:projectId/price-comparison", async (req, res) => {
  try {
    const { projectId } = req.params;

    const requests = await prisma.materialRequest.findMany({
      where: { projectId },
      include: { items: true },
    });

    const allItems = requests.flatMap((r) => r.items);

    if (!allItems.length) {
      return res.json([]);
    }

    const results = [];
    for (const item of allItems) {
      const key = item.itemName.trim().toLowerCase();

      const mapping = await prisma.ahspItemMapping.findUnique({
        where: { itemName: key },
        include: { supplierItem: { include: { supplier: true } } },
      });

      const estimasi = item.pricePerUnit;
      const aktual = mapping ? Number(mapping.supplierItem.currentPrice) : null;
      const selisih = aktual !== null ? aktual - estimasi : null;
      const selisihPercent =
        aktual !== null && estimasi
          ? Number(((selisih / estimasi) * 100).toFixed(1))
          : null;

      results.push({
        materialRequestItemId: item.id,
        itemName: item.itemName,
        unit: item.unit,
        estimasi,
        aktual,
        selisih,
        selisihPercent,
        supplierName: mapping?.supplierItem?.supplier?.name ?? null,
        hasMapping: !!mapping,
      });
    }

    res.json(results);
  } catch (error) {
    console.error("Price Comparison Error:", error);
    res.status(500).json({ error: "Gagal membandingkan harga" });
  }
});

router.post("/po-jasa/rap-plan", verifyToken, async (req, res) => {
  try {
    const { projectId } = req.body || {};
    if (!projectId) return res.status(400).json({ error: "projectId wajib diisi" });

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, rabStatus: true },
    });
    if (!project) return res.status(404).json({ error: "Project tidak ditemukan" });

    if (project.rabStatus !== "LOCKED") {
      return res.json({
        projectId,
        rabStatus: project.rabStatus,
        locked: false,
        items: [],
        boronganItems: [],
      });
    }

    // 1. Ambil RabItem yang ditujukan ke PO Jasa (input manual JASA, atau legacy category JASA/UPAH)
    const rabItems = await prisma.rabItem.findMany({
      where: {
        projectId,
        isHeaderOnly: false,
        isByOwner: false,
        isStip: false,
        children: { none: {} },
        OR: [
          { manualPoTarget: "JASA" },
          {
            manualPoTarget: null,
            category: { in: ["UPAH", "JASA", "Upah", "Jasa", "upah", "jasa"] },
          },
        ],
      },
      orderBy: [{ order: "asc" }],
      include: {
        group: { include: { parent: true } },
        parent: {
          include: {
            parent: true,
            workCategory: true,
            workSubCategory: true,
            bvItem: {
              include: {
                workCategory: true,
                workSubCategory: true,
              },
            },
          },
        },
        workCategory: true,
        workSubCategory: true,
        bvItem: {
          include: {
            workCategory: true,
            workSubCategory: true,
          },
        },
      },
    });

    // 2. Ambil RabItemComponent yang section-nya UPAH
    const rabItemComps = await prisma.rabItemComponent.findMany({
      where: {
        section: "UPAH",
        rabItem: {
          projectId,
          isHeaderOnly: false,
          isByOwner: false,
          isStip: false,
        },
      },
      include: {
        rabItem: {
          include: {
            group: { include: { parent: true } },
            parent: {
              include: {
                parent: true,
                workCategory: true,
                workSubCategory: true,
                bvItem: {
                  include: {
                    workCategory: true,
                    workSubCategory: true,
                  },
                },
              },
            },
            workCategory: true,
            workSubCategory: true,
            bvItem: {
              include: {
                workCategory: true,
                workSubCategory: true,
              },
            },
          },
        },
      },
    });

    // 3. Ambil seluruh RabItem leaf beserta semua komponennya untuk mode PO Per Baris (Borongan)
    const allLeafRabItems = await prisma.rabItem.findMany({
      where: {
        projectId,
        isHeaderOnly: false,
        isByOwner: false,
        isStip: false,
        children: { none: {} },
      },
      orderBy: [{ order: "asc" }],
      include: {
        components: { orderBy: [{ order: "asc" }, { id: "asc" }] },
        group: { include: { parent: true } },
        parent: {
          include: {
            parent: true,
            workCategory: true,
            workSubCategory: true,
            bvItem: {
              include: {
                workCategory: true,
                workSubCategory: true,
              },
            },
          },
        },
        workCategory: true,
        workSubCategory: true,
        bvItem: {
          include: {
            workCategory: true,
            workSubCategory: true,
          },
        },
      },
    });

    const resultRaw = buildPoJasaRapPlanItems(rabItems, rabItemComps);
    const boronganRaw = buildPoBoronganRapPlanItems(allLeafRabItems);
    const [boronganMap, nonBoronganLocks] = await Promise.all([
      findActiveBoronganRabItemMap(prisma, projectId),
      findActiveNonBoronganLocksByRabItem(
        prisma,
        projectId,
        boronganRaw.map((r) => r.rabItemId),
      ),
    ]);

    const result = resultRaw.map((it) => {
      const borLock = it.rabItemId ? boronganMap.get(it.rabItemId) || null : null;
      return {
        ...it,
        lockedByBoronganPo: borLock ? borLock.poNumber : null,
        boronganLockDetail: borLock,
      };
    });

    const boronganItems = boronganRaw.map((it) => {
      const nonBorLocks = nonBoronganLocks.get(it.rabItemId) || [];
      const activeBor = boronganMap.get(it.rabItemId) || null;
      return {
        ...it,
        lockedByNonBoronganPo: [...new Set(nonBorLocks.map((l) => l.poNumber))],
        nonBoronganLockDetails: nonBorLocks,
        activeBoronganPo: activeBor,
      };
    });

    res.json({
      projectId,
      rabStatus: project.rabStatus,
      locked: true,
      items: result,
      boronganItems,
    });
  } catch (error) {
    console.error("Get PO Jasa RAP Plan Error:", error);
    res.status(500).json({ error: "Gagal mengambil rencana PO Jasa dari RAP" });
  }
});

module.exports = router;
