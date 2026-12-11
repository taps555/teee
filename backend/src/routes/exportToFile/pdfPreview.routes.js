"use strict";

const express = require("express");
const { getPdfPreviewTicket } = require("../../services/pdfPreviewStore");

const router = express.Router();

function servePreviewPdf(req, res) {
  const entry = getPdfPreviewTicket(req.params.ticket);
  if (!entry) {
    return res
      .status(404)
      .type("text/plain; charset=utf-8")
      .send("Preview PDF sudah kedaluwarsa. Silakan klik Export PDF kembali.");
  }

  res.setHeader("Content-Type", entry.contentType || "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${entry.fileName}"; filename*=UTF-8''${encodeURIComponent(entry.fileName)}`,
  );
  res.setHeader("Cache-Control", "private, max-age=300");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Length", String(entry.buffer.length));
  return res.send(entry.buffer);
}

router.get("/pdf-preview/:ticket/:filename", servePreviewPdf);
router.get("/pdf-preview/:ticket", servePreviewPdf);

module.exports = router;
