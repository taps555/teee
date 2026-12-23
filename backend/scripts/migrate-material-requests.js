"use strict";

/**
 * CATATAN PERUBAHAN ALUR:
 * Data lama (MaterialRequestItem yang belum ter-PO) TIDAK lagi dibuatkan
 * request "Sistem / Migrasi". Halaman Kelola Material membaca langsung
 * MaterialRequestItem, sehingga data lama otomatis muncul sebagai baris
 * yang bisa dipilih pelaksana untuk dikirim ke purchasing.
 *
 * Script ini berfungsi membersihkan header migrasi lama (isMigration=true)
 * yang mungkin sudah terlanjur dibuat oleh versi sebelumnya.
 * Idempotent: aman dijalankan berulang.
 *
 * Jalankan:
 *   node scripts/migrate-material-requests.js
 */

require("dotenv").config();
const prisma = require("../src/lib/prisma");

async function cleanup() {
  const headers = await prisma.materialRequestPelaksana.findMany({
    where: { isMigration: true },
    select: { id: true, projectId: true },
  });

  if (headers.length === 0) {
    console.log(
      "Tidak ada header migrasi lama. Data lama otomatis tampil di Kelola Material (belum dianggap terkirim).",
    );
    return;
  }

  const deleted = await prisma.materialRequestPelaksana.deleteMany({
    where: { isMigration: true },
  });

  console.log(
    `Header migrasi lama dihapus: ${deleted.count}. Data lama sekarang tampil di Kelola Material dan belum dianggap terkirim ke purchasing.`,
  );
}

cleanup()
  .catch((error) => {
    console.error("Gagal membersihkan header migrasi lama:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
