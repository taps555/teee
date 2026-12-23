"use strict";

const express = require("express");
const router = express.Router();
const { verifyToken } = require("../../middleware/auth");
const { requireModuleRead, requireModuleManage } = require("../../middleware/moduleAccess");
const service = require("../../services/materialRequestPelaksanaService");

const requireKelolaRead = requireModuleRead("kelola_material", "Kelola Material");
const requireKelolaManage = requireModuleManage("kelola_material", "Kelola Material");

function sendError(res, error) {
  const status = error?.statusCode || 500;
  if (status >= 500) console.error("Kelola Material Error:", error);
  return res.status(status).json({ error: error?.message || "Terjadi kesalahan pada Kelola Material." });
}

/**
 * GET /api/kelola-material/board?projectId=...
 * Baris RAB (RabItem leaf) + material + progress + status request aktif.
 */
router.get("/kelola-material/board", verifyToken, requireKelolaRead, async (req, res) => {
  try {
    const { projectId } = req.query;
    if (!projectId) return res.status(400).json({ error: "projectId wajib diisi." });
    const data = await service.buildBoard(projectId);
    res.json(data);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/kelola-material/requests?projectId=...
 * Daftar pengiriman (batch) + item + status + PO terkait.
 */
router.get("/kelola-material/requests", verifyToken, requireKelolaRead, async (req, res) => {
  try {
    const { projectId } = req.query;
    if (!projectId) return res.status(400).json({ error: "projectId wajib diisi." });
    const requests = await service.listRequests(projectId);
    res.json(requests);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/kelola-material/requests
 * Body: { projectId, tanggalDibutuhkan, targets: [{ rabItemId?, materialRequestItemId? }], manualItems: [...] }
 */
router.post("/kelola-material/requests", verifyToken, requireKelolaManage, async (req, res) => {
  try {
    const { projectId, tanggalDibutuhkan, targets, manualItems } = req.body || {};
    const created = await service.createRequest({
      projectId,
      tanggalDibutuhkan,
      targets,
      manualItems,
      user: req.user,
    });
    res.status(201).json({ message: "Permintaan material berhasil dikirim ke purchasing.", data: created });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * PUT /api/kelola-material/requests/:id/tanggal
 * Ubah tanggal batch selama belum ada PO pada batch tersebut.
 */
router.put("/kelola-material/requests/:id/tanggal", verifyToken, requireKelolaManage, async (req, res) => {
  try {
    const { tanggalDibutuhkan } = req.body || {};
    const updated = await service.updateRequestDate(req.params.id, tanggalDibutuhkan);
    res.json({ message: "Tanggal barang harus datang berhasil diperbarui.", data: updated });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/kelola-material/requests/:id/cancel-items
 * Body: { itemIds: [] }
 */
router.post("/kelola-material/requests/:id/cancel-items", verifyToken, requireKelolaManage, async (req, res) => {
  try {
    const { itemIds } = req.body || {};
    const updated = await service.cancelRequestItems(req.params.id, itemIds);
    res.json({ message: "Baris permintaan berhasil dibatalkan.", data: updated });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/kelola-material/requests/:id/cancel
 */
router.post("/kelola-material/requests/:id/cancel", verifyToken, requireKelolaManage, async (req, res) => {
  try {
    const updated = await service.cancelRequestHeader(req.params.id);
    res.json({ message: "Pengiriman berhasil dibatalkan.", data: updated });
  } catch (error) {
    sendError(res, error);
  }
});

module.exports = router;
