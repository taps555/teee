const express = require("express");
const router = express.Router();
const prisma = require("../../lib/prisma"); // Sesuaikan path menuju file prisma Anda
const { verifyToken, authorizeRoles } = require("../../middleware/auth");
const supplierService = require("../../services/supplier");
const ExcelJS = require("exceljs");
const upload = require("../../middleware/upload");

const normalizeMoneyInput = (value) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = String(value).trim();
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return null;
  const num = Number(digits);
  return Number.isFinite(num) ? num : null;
};
/**
 * GET /api/finance/suppliers
 * List semua supplier
 */
router.get("/suppliers", async (req, res) => {
  try {
    const suppliers = await prisma.supplier.findMany({
      orderBy: { name: "asc" },
    });
    res.json(suppliers);
  } catch (error) {
    console.error("Get Suppliers Error:", error);
    res.status(500).json({ error: "Gagal mengambil data toko/supplier" });
  }
});
/**
 * GET /api/finance/suppliers/:id
 * Detail satu supplier
 */
router.get("/suppliers/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const supplier = await prisma.supplier.findUnique({ where: { id } });

    if (!supplier) {
      return res.status(404).json({ error: "Supplier tidak ditemukan" });
    }
    res.json(supplier);
  } catch (error) {
    console.error("Get Supplier Detail Error:", error);
    res.status(500).json({ error: "Gagal mengambil detail supplier" });
  }
});

/**
 * ==========================
 * MASTER JASA
 * ==========================
 */
router.get("/jasa", async (req, res) => {
  try {
    const onlyActive = String(req.query.onlyActive || "").toLowerCase() === "true";
    const q = String(req.query.q || "").trim();
    const jasas = await prisma.jasa.findMany({
      where: {
        ...(onlyActive ? { isActive: true } : {}),
        ...(q ? { nama: { contains: q, mode: "insensitive" } } : {}),
      },
      orderBy: { nama: "asc" },
    });
    res.json(jasas);
  } catch (error) {
    console.error("Get Jasa Error:", error);
    res.status(500).json({ error: "Gagal mengambil data jasa" });
  }
});

router.get("/jasa/:id", async (req, res) => {
  try {
    const jasa = await prisma.jasa.findUnique({ where: { id: req.params.id } });
    if (!jasa) return res.status(404).json({ error: "Jasa tidak ditemukan" });
    res.json(jasa);
  } catch (error) {
    console.error("Get Jasa Detail Error:", error);
    res.status(500).json({ error: "Gagal mengambil detail jasa" });
  }
});

router.post("/jasa", verifyToken, async (req, res) => {
  try {
    const {
      nama,
      nilaiKontrak = null,
      bank = null,
      noRekening = null,
      atasNama = null,
      kontakPerson = null,
      isActive = true,
    } = req.body || {};

    if (!nama || !String(nama).trim()) {
      return res.status(400).json({ error: "Nama jasa wajib diisi" });
    }

    const created = await prisma.jasa.create({
      data: {
        nama: String(nama).trim(),
        nilaiKontrak: nilaiKontrak === null || nilaiKontrak === "" ? null : Number(nilaiKontrak),
        bank,
        noRekening,
        atasNama,
        kontakPerson,
        isActive: Boolean(isActive),
      },
    });

    const code = String(created.seq).padStart(5, "0");
    const jasa = await prisma.jasa.update({
      where: { id: created.id },
      data: { code },
    });

    res.json(jasa);
  } catch (error) {
    console.error("Create Jasa Error:", error);
    res.status(500).json({ error: "Gagal menambah jasa" });
  }
});

router.put("/jasa/:id", verifyToken, async (req, res) => {
  try {
    const {
      nama,
      nilaiKontrak,
      bank,
      noRekening,
      atasNama,
      kontakPerson,
      isActive,
    } = req.body || {};

    const jasa = await prisma.jasa.update({
      where: { id: req.params.id },
      data: {
        ...(nama !== undefined ? { nama: String(nama || "").trim() } : {}),
        ...(nilaiKontrak !== undefined
          ? { nilaiKontrak: nilaiKontrak === null || nilaiKontrak === "" ? null : Number(nilaiKontrak) }
          : {}),
        ...(bank !== undefined ? { bank } : {}),
        ...(noRekening !== undefined ? { noRekening } : {}),
        ...(atasNama !== undefined ? { atasNama } : {}),
        ...(kontakPerson !== undefined ? { kontakPerson } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
    });

    res.json(jasa);
  } catch (error) {
    console.error("Update Jasa Error:", error);
    if (error.code === "P2025") return res.status(404).json({ error: "Jasa tidak ditemukan" });
    res.status(500).json({ error: "Gagal update jasa" });
  }
});

router.delete("/jasa/:id", verifyToken, async (req, res) => {
  try {
    await prisma.jasa.delete({ where: { id: req.params.id } });
    res.json({ message: "Jasa berhasil dihapus" });
  } catch (error) {
    console.error("Delete Jasa Error:", error);
    if (error.code === "P2025") return res.status(404).json({ error: "Jasa tidak ditemukan" });
    if (error.code === "P2003") {
      return res.status(409).json({ error: "Jasa tidak bisa dihapus, masih dipakai di PO/pembayaran" });
    }
    res.status(500).json({ error: "Gagal menghapus jasa" });
  }
});

/**
 * GET /api/jasa/:jasaId/nilai-kontrak
 * Mengambil histori nilai kontrak untuk satu jasa
 */
router.get("/jasa/:jasaId/nilai-kontrak", async (req, res) => {
  try {
    const rows = await prisma.jasaNilaiKontrak.findMany({
      where: { jasaId: req.params.jasaId },
      orderBy: { tanggal: "desc" },
    });
    res.json(rows);
  } catch (error) {
    console.error("Get JasaNilaiKontrak Error:", error);
    res.status(500).json({ error: "Gagal mengambil histori nilai kontrak" });
  }
});

/**
 * POST /api/jasa/:jasaId/nilai-kontrak
 * Tambah entri baru histori nilai kontrak
 */
router.post("/jasa/:jasaId/nilai-kontrak", verifyToken, async (req, res) => {
  try {
    const { nilaiKontrak, keterangan, tanggal } = req.body || {};
    if (!nilaiKontrak || isNaN(Number(nilaiKontrak))) {
      return res.status(400).json({ error: "nilaiKontrak wajib diisi dan harus angka" });
    }
    const created = await prisma.jasaNilaiKontrak.create({
      data: {
        jasaId: req.params.jasaId,
        nilaiKontrak: Number(nilaiKontrak),
        keterangan: keterangan || null,
        tanggal: tanggal ? new Date(tanggal) : new Date(),
      },
    });
    res.json(created);
  } catch (error) {
    console.error("Create JasaNilaiKontrak Error:", error);
    res.status(500).json({ error: "Gagal menambah nilai kontrak" });
  }
});

/**
 * DELETE /api/jasa/nilai-kontrak/:id
 * Hapus entri histori nilai kontrak
 */
router.delete("/jasa/nilai-kontrak/:id", verifyToken, async (req, res) => {
  try {
    await prisma.jasaNilaiKontrak.delete({ where: { id: req.params.id } });
    res.json({ message: "Entri nilai kontrak dihapus" });
  } catch (error) {
    console.error("Delete JasaNilaiKontrak Error:", error);
    if (error.code === "P2025") return res.status(404).json({ error: "Data tidak ditemukan" });
    res.status(500).json({ error: "Gagal menghapus nilai kontrak" });
  }
});

/**
 * GET /api/finance/po
 * Mengambil daftar semua Surat PO untuk ditampilkan di tabel
 */
/**
 * GET /api/finance/po/supplier/:supplierId
 * Mengambil SEMUA PO berdasarkan 1 Supplier untuk Cetak PDF Massal
 */
router.get("/po/supplier/:supplierId", async (req, res) => {
  try {
    const pos = await prisma.purchaseOrder.findMany({
      where: {
        supplierId: req.params.supplierId,
        // status: "APPROVED" // (Opsional) Buka komen ini kalau cuma mau nge-print PO yang udah di-Approve
      },
      include: {
        supplier: true,
        items: {
          orderBy: { id: "asc" },
          include: {
            materialRequest: { select: { groupName: true, jobName: true } },
          },
        },
      },
      orderBy: { tanggal: "asc" }, // Urutkan dari PO tanggal terlama ke terbaru
    });

    if (!pos || pos.length === 0) {
      return res
        .status(404)
        .json({ error: "Tidak ada data PO untuk supplier ini" });
    }

    res.json(pos);
  } catch (error) {
    console.error("Get PO by Supplier Error:", error);
    res.status(500).json({ error: "Gagal mengambil data PO gabungan" });
  }
});

/**
 * POST /api/finance/suppliers
 * Tambah supplier (Toko) baru
 */
router.post("/suppliers", async (req, res) => {
  try {
    const {
      name,
      type,
      address,
      address2,
      phone,
      fax,
      taxGroup,
      npwp,
      email,
      contactName,
      creditLimit,
      bankAccount,
      status,
    } = req.body;

    if (!name) {
      return res.status(400).json({ error: "Nama supplier wajib diisi" });
    }

    // create dulu tanpa code, biar seq auto-increment kegenerate
    const created = await prisma.supplier.create({
      data: {
        name,
        type,
        address,
        address2,
        phone,
        fax,
        taxGroup,
        npwp,
        email,
        contactName,
        creditLimit,
        bankAccount,
        status,
      },
    });

    const code = String(created.seq).padStart(5, "0");

    const newSupplier = await prisma.supplier.update({
      where: { id: created.id },
      data: { code },
    });

    res.json(newSupplier);
  } catch (error) {
    console.error("Create Supplier Error:", error);
    res.status(500).json({ error: "Gagal menambah supplier baru" });
  }
});

/**
 * PUT /api/finance/suppliers/:id
 * Update supplier
 */
router.put("/suppliers/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const {
      code,
      name,
      type,
      address,
      address2,
      phone,
      fax,
      taxGroup,
      npwp,
      email,
      contactName,
      creditLimit,
      bankAccount,
      status,
    } = req.body;

    const updated = await prisma.supplier.update({
      where: { id },
      data: {
        code,
        name,
        type,
        address,
        address2,
        phone,
        fax,
        taxGroup,
        npwp,
        email,
        contactName,
        creditLimit,
        bankAccount,
        status,
      },
    });
    res.json(updated);
  } catch (error) {
    console.error("Update Supplier Error:", error);
    if (error.code === "P2002") {
      return res.status(409).json({ error: "Kode supplier sudah dipakai" });
    }
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Supplier tidak ditemukan" });
    }
    res.status(500).json({ error: "Gagal update supplier" });
  }
});

/**
 * DELETE /api/finance/suppliers/:id
 * Hapus supplier
 */
router.delete("/suppliers/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.supplier.delete({ where: { id } });
    res.json({ message: "Supplier berhasil dihapus" });
  } catch (error) {
    console.error("Delete Supplier Error:", error);
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Supplier tidak ditemukan" });
    }
    if (error.code === "P2003") {
      return res
        .status(409)
        .json({ error: "Supplier tidak bisa dihapus, masih dipakai di PO" });
    }
    res.status(500).json({ error: "Gagal menghapus supplier" });
  }
});

/**
 * GET /api/finance/supplier-items
 * List semua item supplier, bisa filter by supplierId & search nama
 */
router.get("/supplier-items", async (req, res) => {
  try {
    const { supplierId, search } = req.query;

    const items = await prisma.supplierItem.findMany({
      where: {
        ...(supplierId && { supplierId }),
        ...(search && {
          OR: [
            { itemName: { contains: search, mode: "insensitive" } },
            { variantName: { contains: search, mode: "insensitive" } },
          ],
        }),
      },
      include: { supplier: { select: { id: true, name: true, code: true } } },
      orderBy: { itemName: "asc" },
    });

    res.json(items);
  } catch (error) {
    console.error("Get Supplier Items Error:", error);
    res.status(500).json({ error: "Gagal mengambil data item supplier" });
  }
});

/**
 * GET /api/finance/supplier-items/:id
 * Detail satu item supplier
 */
router.get("/supplier-items/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const item = await prisma.supplierItem.findUnique({
      where: { id },
      include: { supplier: true },
    });

    if (!item) {
      return res.status(404).json({ error: "Item supplier tidak ditemukan" });
    }
    res.json(item);
  } catch (error) {
    console.error("Get Supplier Item Detail Error:", error);
    res.status(500).json({ error: "Gagal mengambil detail item supplier" });
  }
});

/**
 * GET /api/finance/supplier-items/:id/history
 * Riwayat harga satu item supplier
 */
router.get("/supplier-items/:id/history", async (req, res) => {
  try {
    const { id } = req.params;

    const history = await prisma.supplierPriceHistory.findMany({
      where: { supplierItemId: id },
      orderBy: { effectiveDate: "desc" },
    });

    res.json(history);
  } catch (error) {
    console.error("Get Price History Error:", error);
    res.status(500).json({ error: "Gagal mengambil riwayat harga" });
  }
});

/**
 * POST /api/finance/supplier-items
 * Tambah item supplier baru (harga awal langsung tercatat ke histori)
 */
router.post("/supplier-items", async (req, res) => {
  try {
    const { supplierId, itemName, variantName, unit, price, promoPrice, kategori } =
      req.body;

    const priceValue = normalizeMoneyInput(price);
    const promoPriceValue = normalizeMoneyInput(promoPrice);

    if (!supplierId || !itemName || !unit || priceValue === null) {
      return res.status(400).json({
        error: "supplierId, itemName, unit, dan price wajib diisi",
      });
    }

    if (priceValue <= 0) {
      return res.status(400).json({ error: "Harga item harus lebih dari 0" });
    }

    const duplicate = await prisma.supplierItem.findFirst({
      where: {
        supplierId,
        itemName: { equals: String(itemName).trim(), mode: "insensitive" },
      },
    });
    if (duplicate) {
      return res.status(409).json({
        error: `Item "${itemName}" sudah ada di supplier ini. Gunakan nama yang berbeda.`,
      });
    }

    const created = await prisma.supplierItem.create({
      data: {
        supplierId,
        itemName,
        variantName: variantName || null,
        unit,
        currentPrice: priceValue,
        currentPromoPrice: promoPriceValue,
        kategori: kategori || null,
      },
    });

    await prisma.supplierPriceHistory.create({
      data: {
        supplierItemId: created.id,
        price: priceValue,
        promoPrice: promoPriceValue,
        effectiveDate: new Date(),
      },
    });

    res.json(created);
  } catch (error) {
    console.error("Create Supplier Item Error:", error);
    if (error.code === "P2003") {
      return res.status(400).json({ error: "Supplier tidak ditemukan" });
    }
    res.status(500).json({ error: "Gagal menambah item supplier" });
  }
});
/**
 * POST /api/finance/supplier-items/bulk
 * Tambah banyak varian item sekaligus (mis: Amplas Klassik 80,100,120,...)
 */
router.post("/supplier-items/bulk", async (req, res) => {
  try {
    const { supplierId, itemName, unit, items } = req.body;
    // items: [{ variantName, price, promoPrice }, ...]

    if (
      !supplierId ||
      !itemName ||
      !unit ||
      !Array.isArray(items) ||
      !items.length
    ) {
      return res.status(400).json({
        error: "supplierId, itemName, unit, dan items (array) wajib diisi",
      });
    }

    const results = [];
    for (const it of items) {
      const priceValue = normalizeMoneyInput(it.price);
      const promoPriceValue = normalizeMoneyInput(it.promoPrice);
      if (priceValue === null || priceValue <= 0) continue;

      const created = await prisma.supplierItem.create({
        data: {
          supplierId,
          itemName,
          variantName: it.variantName || null,
          unit,
          currentPrice: priceValue,
          currentPromoPrice: promoPriceValue,
        },
      });

      await prisma.supplierPriceHistory.create({
        data: {
          supplierItemId: created.id,
          price: priceValue,
          promoPrice: promoPriceValue,
          effectiveDate: new Date(),
        },
      });

      results.push(created);
    }

    res.json({ created: results.length, items: results });
  } catch (error) {
    console.error("Bulk Create Supplier Item Error:", error);
    if (error.code === "P2003") {
      return res.status(400).json({ error: "Supplier tidak ditemukan" });
    }
    res.status(500).json({ error: "Gagal menambah item supplier (bulk)" });
  }
});
/**
 * PUT /api/finance/supplier-items/:id
 * Update data item supplier (nama, unit, kategori, harga)
 */
router.put("/supplier-items/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { itemName, unit, kategori, price, promoPrice, supplierId } = req.body;

    const current = await prisma.supplierItem.findUnique({
      where: { id },
      select: { id: true, currentPrice: true, currentPromoPrice: true, supplierId: true },
    });
    if (!current) {
      return res.status(404).json({ error: "Item supplier tidak ditemukan" });
    }

    const effectiveSupplierId = supplierId !== undefined ? supplierId : current.supplierId;
    if (itemName !== undefined) {
      const duplicate = await prisma.supplierItem.findFirst({
        where: {
          itemName: { equals: String(itemName).trim(), mode: "insensitive" },
          ...(effectiveSupplierId ? { supplierId: effectiveSupplierId } : {}),
          id: { not: id },
        },
      });
      if (duplicate) {
        return res.status(409).json({
          error: `Item "${itemName}" sudah ada di supplier ini. Gunakan nama yang berbeda.`,
        });
      }
    }

    if (supplierId !== undefined) {
      const supplier = await prisma.supplier.findUnique({
        where: { id: supplierId },
      });
      if (!supplier) {
        return res.status(404).json({ error: "Supplier tidak ditemukan" });
      }
    }

    const hasPriceInPayload = price !== undefined;
    const priceValue = hasPriceInPayload ? normalizeMoneyInput(price) : null;
    if (hasPriceInPayload && (priceValue === null || priceValue <= 0)) {
      return res.status(400).json({ error: "Harga item harus lebih dari 0" });
    }
    const promoPriceValue = promoPrice !== undefined ? normalizeMoneyInput(promoPrice) : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.supplierItem.update({
        where: { id },
        data: {
          ...(supplierId !== undefined ? { supplierId } : {}),
          ...(itemName !== undefined ? { itemName } : {}),
          ...(unit !== undefined ? { unit } : {}),
          ...(kategori !== undefined ? { kategori: kategori || null } : {}),
          ...(hasPriceInPayload ? { currentPrice: priceValue } : {}),
          ...(promoPrice !== undefined ? { currentPromoPrice: promoPriceValue } : {}),
        },
      });

      const isPriceChanged = hasPriceInPayload && Number(priceValue) !== Number(current.currentPrice || 0);
      const isPromoChanged =
        promoPrice !== undefined &&
        Number(promoPriceValue || 0) !== Number(current.currentPromoPrice || 0);

      if (isPriceChanged || isPromoChanged) {
        await tx.supplierPriceHistory.create({
          data: {
            supplierItemId: id,
            price: isPriceChanged ? priceValue : Number(current.currentPrice || 0),
            promoPrice:
              promoPrice !== undefined
                ? promoPriceValue
                : Number(current.currentPromoPrice || 0) || null,
            effectiveDate: new Date(),
          },
        });
      }

      return saved;
    });

    res.json(updated);
  } catch (error) {
    console.error("Update Supplier Item Error:", error);
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Item supplier tidak ditemukan" });
    }
    res.status(500).json({ error: "Gagal update item supplier" });
  }
});

/**
 * PATCH /api/finance/supplier-items/:id/price
 * Update harga — otomatis catat ke histori
 */
router.patch("/supplier-items/:id/price", async (req, res) => {
  try {
    const { id } = req.params;
    const { price, promoPrice, effectiveDate } = req.body;

    const priceValue = normalizeMoneyInput(price);
    const promoPriceValue = normalizeMoneyInput(promoPrice);

    if (priceValue === null || priceValue <= 0) {
      return res.status(400).json({ error: "Harga wajib diisi dan harus > 0" });
    }

    const [, updated] = await prisma.$transaction([
      prisma.supplierPriceHistory.create({
        data: {
          supplierItemId: id,
          price: priceValue,
          promoPrice: promoPriceValue,
          effectiveDate: effectiveDate ? new Date(effectiveDate) : new Date(),
        },
      }),
      prisma.supplierItem.update({
        where: { id },
        data: { currentPrice: priceValue, currentPromoPrice: promoPriceValue },
      }),
    ]);

    res.json(updated);
  } catch (error) {
    console.error("Update Supplier Item Price Error:", error);
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Item supplier tidak ditemukan" });
    }
    res.status(500).json({ error: "Gagal update harga item supplier" });
  }
});

/**
 * DELETE /api/finance/supplier-items/:id
 * Hapus item supplier
 */
router.delete("/supplier-items/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.$transaction([
      prisma.supplierPriceHistory.deleteMany({ where: { supplierItemId: id } }),
      prisma.ahspItemMapping.deleteMany({ where: { supplierItemId: id } }),
      prisma.supplierItem.delete({ where: { id } }),
    ]);
    res.json({ message: "Item supplier berhasil dihapus" });
  } catch (error) {
    console.error("Delete Supplier Item Error:", error);
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Item supplier tidak ditemukan" });
    }
    if (error.code === "P2003") {
      return res.status(409).json({
        error: "Item supplier tidak bisa dihapus, masih dipakai di mapping/PO",
      });
    }
    res.status(500).json({ error: "Gagal menghapus item supplier" });
  }
});

// ===================== IMPORT EXCEL: SUPPLIER =====================

const SUPPLIER_TYPE_VALUES = ["BAHAN", "ALAT", "BAHAN_ALAT", "JASA"];
const TAX_GROUP_VALUES = ["PPN", "NON_PPN"];
const SUPPLIER_STATUS_VALUES = ["ACTIVE", "INACTIVE"];

const cellText = (v) => {
  if (v === null || v === undefined) return "";
  return String(v).trim();
};

const parseEnumCell = (v, allowed) => {
  const raw = cellText(v).toUpperCase().replace(/[\s&-]+/g, "_");
  if (!raw) return { value: null };
  if (allowed.includes(raw)) return { value: raw };
  return { value: null, invalid: raw };
};

const styleHeaderRow = (sheet, row) => {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2937" } };
  row.alignment = { vertical: "middle", wrapText: true };
  row.height = 28;
};

const markRequired = (cell) => {
  cell.font = { bold: true, color: { argb: "FF9C0006" } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFC7CE" } };
};

const addPetunjukSheet = (workbook, lines) => {
  const ws = workbook.addWorksheet("Petunjuk");
  ws.getColumn(1).width = 100;
  lines.forEach((line, i) => {
    const row = ws.getRow(i + 1);
    row.getCell(1).value = line;
    row.getCell(1).alignment = { wrapText: true, vertical: "top" };
  });
};

// GET /api/supplier/import-template
router.get("/supplier/import-template", async (req, res) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Data Supplier");

    ws.columns = [
      { header: "Nama Supplier *", key: "name", width: 30 },
      { header: "Tipe Supplier * (BAHAN / ALAT / BAHAN_ALAT / JASA)", key: "type", width: 32 },
      { header: "Alamat Utama (boleh kosong)", key: "address", width: 35 },
      { header: "Alamat Cabang (boleh kosong)", key: "address2", width: 35 },
      { header: "No. Telepon (boleh kosong)", key: "phone", width: 18 },
      { header: "Fax (boleh kosong)", key: "fax", width: 18 },
      { header: "Grup Pajak * (PPN / NON_PPN)", key: "taxGroup", width: 24 },
      { header: "NPWP (boleh kosong)", key: "npwp", width: 22 },
      { header: "Email (boleh kosong)", key: "email", width: 25 },
      { header: "Nama Kontak / Attn (boleh kosong)", key: "contactName", width: 22 },
      { header: "Batas Kredit / angka (boleh kosong)", key: "creditLimit", width: 22 },
      { header: "Rekening Bank (boleh kosong)", key: "bankAccount", width: 28 },
      { header: "Status * (ACTIVE / INACTIVE)", key: "status", width: 22 },
    ];
    styleHeaderRow(ws, ws.getRow(1));
    ws.getRow(1).eachCell((cell) => {
      if (String(cell.value || "").includes("*")) markRequired(cell);
    });

    // contoh 1 baris
    ws.addRow({
      name: "TB. Makmur Jaya",
      type: "BAHAN",
      address: "Jl. Contoh No. 123, Surabaya",
      address2: "",
      phone: "08123456789",
      fax: "",
      taxGroup: "NON_PPN",
      npwp: "",
      email: "tbmakmur@gmail.com",
      contactName: "Bpk. Budi",
      creditLimit: 50000000,
      bankAccount: "BCA 123456789 a/n Makmur",
      status: "ACTIVE",
    });
    ws.getRow(2).eachCell((cell) => {
      cell.font = { italic: true, color: { argb: "FF808080" } };
    });

    addPetunjukSheet(wb, [
      "PETUNJUK IMPORT SUPPLIER",
      "1. Isi data mulai baris ke-3 di sheet 'Data Supplier' (baris ke-2 hanya contoh, boleh dihapus).",
      "2. Kolom bertanda * WAJIB diisi: Nama Supplier, Tipe Supplier, Grup Pajak, Status.",
      "3. Kolom lainnya boleh dikosongkan (NULL).",
      "4. Tipe Supplier harus salah satu dari: BAHAN, ALAT, BAHAN_ALAT, JASA.",
      "5. Grup Pajak harus salah satu dari: PPN, NON_PPN.",
      "6. Status harus salah satu dari: ACTIVE, INACTIVE.",
      "7. Batas Kredit diisi angka tanpa titik/koma (contoh: 50000000).",
      "8. Kode supplier dibuat otomatis oleh sistem, tidak perlu diisi.",
      "9. Baris dengan Nama Supplier kosong akan dilewati.",
      "10. Supplier dengan nama yang sudah ada di database akan dilewati (tidak diduplikat).",
    ]);

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="Template_Import_Supplier.xlsx"'
    );
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("Supplier Import Template Error:", error);
    res.status(500).json({ error: "Gagal membuat template import supplier" });
  }
});

// POST /api/supplier/import-bulk  (multipart: file)
router.post(
  "/supplier/import-bulk",
  upload.single("file"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "File Excel wajib diupload" });
      }
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer);
      const ws = wb.getWorksheet("Data Supplier") || wb.worksheets[0];
      if (!ws) {
        return res.status(400).json({ error: "Sheet data tidak ditemukan" });
      }

      const existing = await prisma.supplier.findMany({
        select: { name: true },
      });
      const existingNames = new Set(
        existing.map((s) => s.name.trim().toLowerCase())
      );

      const created = [];
      const skipped = [];
      for (let r = 3; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const name = cellText(row.getCell(1).value);
        if (!name) continue; // baris nama kosong -> skip total

        const key = name.toLowerCase();
        if (existingNames.has(key)) {
          skipped.push({ row: r, name, reason: "Nama supplier sudah ada" });
          continue;
        }

        const type = parseEnumCell(row.getCell(2).value, SUPPLIER_TYPE_VALUES);
        const taxGroup = parseEnumCell(
          row.getCell(7).value,
          TAX_GROUP_VALUES
        );
        const status = parseEnumCell(
          row.getCell(13).value,
          SUPPLIER_STATUS_VALUES
        );

        if (type.invalid) {
          skipped.push({ row: r, name, reason: `Tipe Supplier tidak valid: ${type.invalid}` });
          continue;
        }
        if (taxGroup.invalid) {
          skipped.push({ row: r, name, reason: `Grup Pajak tidak valid: ${taxGroup.invalid}` });
          continue;
        }
        if (status.invalid) {
          skipped.push({ row: r, name, reason: `Status tidak valid: ${status.invalid}` });
          continue;
        }

        const creditLimit = normalizeMoneyInput(row.getCell(11).value);
        if (row.getCell(11).value !== null && row.getCell(11).value !== "" && creditLimit === null) {
          skipped.push({ row: r, name, reason: "Batas Kredit bukan angka yang valid" });
          continue;
        }

        const data = {
          name,
          type: type.value,
          address: cellText(row.getCell(3).value) || null,
          address2: cellText(row.getCell(4).value) || null,
          phone: cellText(row.getCell(5).value) || null,
          fax: cellText(row.getCell(6).value) || null,
          taxGroup: taxGroup.value || "NON_PPN",
          npwp: cellText(row.getCell(8).value) || null,
          email: cellText(row.getCell(9).value) || null,
          contactName: cellText(row.getCell(10).value) || null,
          creditLimit,
          bankAccount: cellText(row.getCell(12).value) || null,
          status: status.value || "ACTIVE",
        };

        const sup = await prisma.supplier.create({ data });
        await prisma.supplier.update({
          where: { id: sup.id },
          data: { code: String(sup.seq).padStart(5, "0") },
        });
        existingNames.add(key);
        created.push(sup);
      }

      res.json({
        created: created.length,
        skippedCount: skipped.length,
        skipped,
      });
    } catch (error) {
      console.error("Supplier Import Bulk Error:", error);
      res.status(500).json({ error: "Gagal import supplier dari Excel" });
    }
  }
);

// ===================== IMPORT EXCEL: ITEM SUPPLIER =====================

const KATEGORI_ITEM_VALUES = ["BAHAN", "ALAT"];

// GET /api/supplier-item/import-template
router.get("/supplier-item/import-template", async (req, res) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Data Item");

    ws.columns = [
      { header: "Nama Item *", key: "itemName", width: 32 },
      { header: "Varian (boleh kosong, cth: 80 / 100 / 120)", key: "variantName", width: 28 },
      { header: "Satuan / Unit * (cth: Pcs, Sak, Kg, m)", key: "unit", width: 18 },
      { header: "Harga Satuan * / angka tanpa titik", key: "price", width: 20 },
      { header: "Harga Promo / angka (boleh kosong)", key: "promoPrice", width: 22 },
      { header: "Kategori Item * (BAHAN / ALAT)", key: "kategori", width: 22 },
    ];
    styleHeaderRow(ws, ws.getRow(1));
    ws.getRow(1).eachCell((cell) => {
      if (String(cell.value || "").includes("*")) markRequired(cell);
    });

    ws.addRow({
      itemName: "Amplas Klassik",
      variantName: "80",
      unit: "Pcs",
      price: 5000,
      promoPrice: "",
      kategori: "BAHAN",
    });
    ws.getRow(2).eachCell((cell) => {
      cell.font = { italic: true, color: { argb: "FF808080" } };
    });

    addPetunjukSheet(wb, [
      "PETUNJUK IMPORT ITEM SUPPLIER",
      "1. Pilih supplier di aplikasi terlebih dahulu, baru upload file ini (supplier tidak diisi di Excel).",
      "2. Isi data mulai baris ke-3 di sheet 'Data Item' (baris ke-2 hanya contoh, boleh dihapus).",
      "3. Kolom bertanda * WAJIB diisi: Nama Item, Satuan/Unit, Harga Satuan, Kategori Item.",
      "4. Kolom Varian dan Harga Promo boleh dikosongkan (NULL).",
      "5. Kategori Item harus salah satu dari: BAHAN, ALAT.",
      "6. Harga diisi angka tanpa titik/koma (contoh: 5000). Harga harus lebih dari 0.",
      "7. Item dengan Nama Item + Varian + Satuan yang sama untuk supplier ini akan dilewati (tidak diduplikat).",
    ]);

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="Template_Import_Item_Supplier.xlsx"'
    );
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("Item Import Template Error:", error);
    res.status(500).json({ error: "Gagal membuat template import item" });
  }
});

// POST /api/supplier-item/import-bulk  (multipart: file, field: supplierId)
router.post(
  "/supplier-item/import-bulk",
  upload.single("file"),
  async (req, res) => {
    try {
      const supplierId = cellText(req.body.supplierId);
      if (!supplierId) {
        return res
          .status(400)
          .json({ error: "Supplier wajib dipilih sebelum upload" });
      }
      const supplier = await prisma.supplier.findUnique({
        where: { id: supplierId },
      });
      if (!supplier) {
        return res.status(404).json({ error: "Supplier tidak ditemukan" });
      }
      if (!req.file) {
        return res.status(400).json({ error: "File Excel wajib diupload" });
      }

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer);
      const ws = wb.getWorksheet("Data Item") || wb.worksheets[0];
      if (!ws) {
        return res.status(400).json({ error: "Sheet data tidak ditemukan" });
      }

      const existing = await prisma.supplierItem.findMany({
        where: { supplierId },
        select: {
          itemName: true,
          variantName: true,
          unit: true,
        },
      });
      const existingKeys = new Set(
        existing.map((i) =>
          [i.itemName.toLowerCase(), (i.variantName || "").toLowerCase(), i.unit.toLowerCase()].join("|")
        )
      );

      const created = [];
      const skipped = [];
      for (let r = 3; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const itemName = cellText(row.getCell(1).value);
        if (!itemName) continue;

        const variantName = cellText(row.getCell(2).value) || null;
        const unit = cellText(row.getCell(3).value);
        const price = normalizeMoneyInput(row.getCell(4).value);
        const promoPrice = normalizeMoneyInput(row.getCell(5).value);
        const kategori = parseEnumCell(
          row.getCell(6).value,
          KATEGORI_ITEM_VALUES
        );

        if (!unit) {
          skipped.push({ row: r, itemName, reason: "Satuan/Unit kosong" });
          continue;
        }
        if (price === null || price <= 0) {
          skipped.push({ row: r, itemName, reason: "Harga Satuan wajib angka lebih dari 0" });
          continue;
        }
        if (kategori.invalid) {
          skipped.push({ row: r, itemName, reason: `Kategori Item tidak valid: ${kategori.invalid}` });
          continue;
        }

        const key = [itemName.toLowerCase(), (variantName || "").toLowerCase(), unit.toLowerCase()].join("|");
        if (existingKeys.has(key)) {
          skipped.push({ row: r, itemName, reason: "Item sudah ada untuk supplier ini" });
          continue;
        }

        const item = await prisma.supplierItem.create({
          data: {
            supplierId,
            itemName,
            variantName,
            unit,
            currentPrice: price,
            currentPromoPrice: promoPrice,
            kategori: kategori.value,
          },
        });
        await prisma.supplierPriceHistory.create({
          data: {
            supplierItemId: item.id,
            price,
            promoPrice,
            effectiveDate: new Date(),
          },
        });
        existingKeys.add(key);
        created.push(item);
      }

      res.json({
        supplier: { id: supplier.id, name: supplier.name },
        created: created.length,
        skippedCount: skipped.length,
        skipped,
      });
    } catch (error) {
      console.error("Item Import Bulk Error:", error);
      res.status(500).json({ error: "Gagal import item supplier dari Excel" });
    }
  }
);

module.exports = router;
