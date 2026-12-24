"use strict";

/**
 * "Project Lain-Lain" untuk pengajuan tagihan di luar project yang ada.
 *
 * - Frontend mengirim projectId = PROJECT_LAIN_LAIN_VALUE.
 * - Di database, InvoiceOperasional.projectId = null dan nama project bebas
 *   disimpan di InvoiceOperasional.projectNamaManual.
 */
const PROJECT_LAIN_LAIN_VALUE = "__LAIN_LAIN__";
const MAX_PROJECT_NAMA_MANUAL = 100;

function isProjectLainLainValue(value) {
  return String(value || "").trim() === PROJECT_LAIN_LAIN_VALUE;
}

/**
 * Label tampilan project untuk InvoiceOperasional / pengajuan tagihan.
 * Project asli -> nama project; lain-lain -> "Lain-lain: <nama>"; kosong -> null.
 */
function projectDisplayName(row) {
  if (!row) return null;
  if (row.project?.name) return row.project.name;
  const manual = String(row.projectNamaManual || "").trim();
  if (manual) return `Lain-lain: ${manual}`;
  return null;
}

module.exports = {
  PROJECT_LAIN_LAIN_VALUE,
  MAX_PROJECT_NAMA_MANUAL,
  isProjectLainLainValue,
  projectDisplayName,
};
