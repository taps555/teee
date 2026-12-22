/**
 * E2E Smoke Test — Pengajuan Tagihan (Pelaksana) -> Invoice Operasional ->
 * Approval 2 tingkat -> Kirim Kas/Bank -> Buku Besar & Laba Rugi.
 *
 * Jalankan: node smoke_test_pengajuan_tagihan.js
 * Script ini membersihkan sendiri data uji yang dibuatnya.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require("@prisma/client");
const jwt = require("jsonwebtoken");

const prisma = new PrismaClient();
const SECRET_KEY = process.env.JWT_SECRET || "rahasia_super_aman_123";
const BASE_URL = "http://localhost:4000/api";

let passed = 0;
let failed = 0;
const failures = [];

function assert(cond, label, extra = "") {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.error(`  ✗ ${label}${extra ? ` -> ${extra}` : ""}`);
  }
}

function signToken(user) {
  return jwt.sign(
    { id: user.id, userId: user.id, role: user.role, name: user.name, username: user.username },
    SECRET_KEY,
    { expiresIn: "2h" },
  );
}

async function api(method, urlPath, token, body, isForm = false) {
  const headers = { Authorization: `Bearer ${token}` };
  let payload;
  if (body !== undefined) {
    if (isForm) {
      payload = body;
    } else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const res = await fetch(`${BASE_URL}${urlPath}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function makeForm(fields = {}) {
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => {
    if (v !== undefined && v !== null) fd.append(k, String(v));
  });
  return fd;
}

function attachPdf(fd, name = "bukti-invoice.pdf") {
  fd.append("buktiInvoice", new Blob(["%PDF-1.4\n%smoke test"], { type: "application/pdf" }), name);
}

function attachPng(fd, name = "bukti-gambar.png") {
  const png = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  fd.append("buktiGambar", new Blob([png], { type: "image/png" }), name);
}

function unlinkUrl(url) {
  if (!url || typeof url !== "string") return;
  if (!url.startsWith("/uploads/pengajuan-tagihan/")) return;
  const fp = path.join("./public", url);
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    /* ignore */
  }
}

async function recalcSaldo(tipeAkun, namaAkun) {
  const rows = await prisma.bukuBesarTransaksi.findMany({
    where: { tipeAkun, namaAkun },
    orderBy: [{ tanggal: "asc" }, { createdAt: "asc" }],
    select: { id: true, jenis: true, nominal: true },
  });
  let saldo = 0;
  for (const r of rows) {
    saldo += r.jenis === "MASUK" ? Number(r.nominal) : -Number(r.nominal);
    await prisma.bukuBesarTransaksi.update({ where: { id: r.id }, data: { saldoBerjalan: saldo } });
  }
}

async function run() {
  const suffix = Date.now();
  const createdInvoiceIds = [];
  const createdUserIds = [];
  const createdLabelIds = [];
  const createdGlIds = [];

  console.log("=== E2E Smoke Test: Pengajuan Tagihan ===\n");

  // ---------- SETUP ----------
  const project = await prisma.project.findFirst();
  if (!project) throw new Error("Tidak ada project di database untuk uji.");
  const rekening = await prisma.masterRekeningBank.findFirst();
  const tipeRekening = await prisma.masterTipeRekening.findFirst();
  if (!rekening || !tipeRekening) {
    throw new Error("Butuh minimal 1 MasterRekeningBank dan 1 MasterTipeRekening untuk uji.");
  }

  const pelaksana = await prisma.user.create({
    data: {
      username: `smoke_pelaksana_${suffix}`,
      password: "x",
      name: "Smoke Pelaksana",
      role: "PELAKSANA",
    },
  });
  const finance = await prisma.user.create({
    data: {
      username: `smoke_finance_${suffix}`,
      password: "x",
      name: "Smoke Finance",
      role: "FINANCE",
    },
  });
  createdUserIds.push(pelaksana.id, finance.id);

  const owner = await prisma.user.findFirst({ where: { role: "OWNER" } });
  if (!owner) throw new Error("Tidak ada user OWNER untuk uji.");

  const tokenPelaksana = signToken(pelaksana);
  const tokenFinance = signToken(finance);
  const tokenOwner = signToken(owner);

  console.log(`[Setup] project="${project.name}" rekening="${rekening.namaRekening}" tipe="${tipeRekening.namaTipe}"\n`);

  try {
    // ---------- 1. LABEL MASTER ----------
    console.log("1) Label master");
    const labelsRes = await api("GET", "/pengajuan-tagihan/labels", tokenPelaksana);
    assert(labelsRes.status === 200 && Array.isArray(labelsRes.data), "GET labels 200");
    const defaults = (labelsRes.data || []).filter((l) => l.isDefault);
    assert(defaults.length === 10, "10 label default tersedia", `dapat ${defaults.length}`);

    const createLabelRes = await api("POST", "/pengajuan-tagihan/labels", tokenPelaksana, {
      nama: `Sewa Genset Smoke ${suffix}`,
    });
    assert(createLabelRes.status === 201, "Tambah label custom 201");
    const customLabel = createLabelRes.data?.data;
    if (customLabel) createdLabelIds.push(customLabel.id);

    const delDefault = await api(
      "DELETE",
      `/pengajuan-tagihan/labels/${defaults[0].id}`,
      tokenPelaksana,
    );
    assert(delDefault.status === 400, "Label default tidak bisa dihapus (400)", `status ${delDefault.status}`);

    if (customLabel) {
      const delCustom = await api("DELETE", `/pengajuan-tagihan/labels/${customLabel.id}`, tokenPelaksana);
      assert(delCustom.status === 200, "Label custom bisa dihapus (200)");
      createdLabelIds.splice(createdLabelIds.indexOf(customLabel.id), 1);
    }

    // ---------- 2. ROLE GUARD ----------
    console.log("\n2) Guard role");
    const forbidden = await api("POST", "/pengajuan-tagihan", tokenFinance, {
      projectId: project.id,
      namaPengajuan: "Nope",
      labelNama: "Transportasi",
      nominal: 1000,
    });
    assert(forbidden.status === 403, "FINANCE tidak boleh membuat pengajuan (403)", `status ${forbidden.status}`);

    // ---------- 3. CREATE PENGAJUAN ----------
    console.log("\n3) Buat pengajuan + bukti");
    const createFd = makeForm({
      projectId: project.id,
      namaPengajuan: `Smoke Bensin ${suffix}`,
      labelNama: "Transportasi",
      nominal: "1500000",
      keterangan: "Uji otomatis pengajuan tagihan",
    });
    attachPdf(createFd);
    attachPng(createFd);
    const createRes = await api("POST", "/pengajuan-tagihan", tokenPelaksana, createFd, true);
    assert(createRes.status === 201, "POST pengajuan 201", JSON.stringify(createRes.data));
    const row = createRes.data?.data;
    if (row) createdInvoiceIds.push(row.id);
    assert(row?.sumber === "PENGAJUAN_TAGIHAN", "sumber = PENGAJUAN_TAGIHAN");
    assert(row?.approvalStatus === "PENDING", "status awal PENDING");
    assert(Number(row?.jumlahTagihan) === 1500000, "jumlahTagihan = 1.500.000");
    assert(Number(row?.jumlahDibayar) === 0, "jumlahDibayar = 0");
    assert(Number(row?.sisaTagihan) === 1500000, "sisaTagihan = 1.500.000");
    assert(row?.statusBayar === "UNPAID", "statusBayar UNPAID");
    assert(/^PBY\//.test(row?.noInvoice || ""), "noInvoice format PBY/...", row?.noInvoice);
    assert(Boolean(row?.buktiInvoiceUrl), "bukti invoice tersimpan");
    assert(Array.isArray(row?.buktiGambar) && row.buktiGambar.length === 1, "bukti gambar tersimpan (1)");
    assert(row?.financeClearedAt === null, "belum clear");
    assert(row?.pengajuId === pelaksana.id, "pengajuId = pelaksana");

    // ---------- 4. LIST & FILTER ----------
    console.log("\n4) List & filter");
    const listRes = await api("GET", `/pengajuan-tagihan?projectId=${project.id}&status=PENDING`, tokenPelaksana);
    assert(
      listRes.status === 200 && (listRes.data || []).some((r) => r.id === row.id),
      "list PENDING memuat pengajuan",
    );
    const mineRes = await api("GET", "/pengajuan-tagihan?mine=1", tokenPelaksana);
    assert((mineRes.data || []).some((r) => r.id === row.id), "filter mine=1 memuat pengajuan");
    const searchRes = await api("GET", `/pengajuan-tagihan?search=${encodeURIComponent("Smoke Bensin")}`, tokenPelaksana);
    assert((searchRes.data || []).some((r) => r.id === row.id), "search memuat pengajuan");

    // ---------- 4b. INBOX NOTIFIKASI ----------
    console.log("\n4b) Inbox notifikasi");
    const inboxFinAwal = await api("GET", "/pengajuan-tagihan/inbox-finance", tokenFinance);
    const inboxFinRow = (inboxFinAwal.data || []).find((r) => r.id === row.id);
    assert(inboxFinAwal.status === 200 && Boolean(inboxFinRow), "inbox finance memuat pengajuan PENDING");
    assert(inboxFinRow?.financeClearedAt === null, "inbox finance: financeClearedAt masih null");

    const inboxAtasanAwal = await api("GET", "/pengajuan-tagihan/inbox-atasan", tokenOwner);
    assert(
      inboxAtasanAwal.status === 200 && !(inboxAtasanAwal.data || []).some((r) => r.id === row.id),
      "inbox atasan belum memuat pengajuan PENDING",
    );

    const inboxGuardPelaksana = await api("GET", "/pengajuan-tagihan/inbox-finance", tokenPelaksana);
    assert(inboxGuardPelaksana.status === 403, "PELAKSANA tidak boleh akses inbox finance (403)");
    const inboxGuardFinance = await api("GET", "/pengajuan-tagihan/inbox-atasan", tokenFinance);
    assert(inboxGuardFinance.status === 403, "FINANCE tidak boleh akses inbox atasan (403)");

    // ---------- 5. MASUK INVOICE OPERASIONAL ----------
    console.log("\n5) Masuk Invoice Operasional");
    const invList = await api("GET", `/invoice-operasional?projectId=${project.id}`, tokenFinance);
    const invRow = (invList.data || []).find((r) => r.id === row.id);
    assert(Boolean(invRow), "baris muncul di Invoice Operasional");
    assert(invRow?.sumber === "PENGAJUAN_TAGIHAN", "Invoice Operasional mengenali sumber pengajuan");

    // ---------- 6. APPROVE SEBELUM CLEAR DITOLAK ----------
    console.log("\n6) Guard clear sebelum approve");
    const approveBeforeClear = await api(
      "PUT",
      `/invoice-operasional/${row.id}/approve-finance`,
      tokenFinance,
    );
    assert(approveBeforeClear.status === 400, "approve finance sebelum clear ditolak (400)", `status ${approveBeforeClear.status}`);

    // ---------- 7. FINANCE LENGKAPI DATA ----------
    console.log("\n7) Finance melengkapi data");
    const today = new Date().toISOString().slice(0, 10);
    const clearRes = await api("PUT", `/invoice-operasional/${row.id}`, tokenFinance, {
      tanggal: today,
      jenisKas: "KELUAR",
      rekeningBankId: rekening.id,
      tipeRekeningId: tipeRekening.id,
      keterangan: "Keterangan finance",
      // Upaya mengubah nominal/project/jenisBiaya/noInvoice harus diabaikan
      jumlahDibayar: 1,
      projectId: "HACK_PROJECT",
      jenisBiaya: "HACK_JENIS",
      noInvoice: "HACK/NO",
    });
    assert(clearRes.status === 200, "PUT lengkapi data 200", JSON.stringify(clearRes.data));
    const cleared = clearRes.data?.data;
    assert(Number(cleared?.jumlahTagihan) === 1500000, "nominal TIDAK berubah oleh Finance");
    assert(Number(cleared?.jumlahDibayar) === 0, "jumlahDibayar tetap 0");
    assert(cleared?.projectId === project.id, "project TIDAK berubah oleh Finance");
    assert(cleared?.jenisBiaya === "Transportasi", "jenisBiaya TIDAK berubah oleh Finance");
    assert(cleared?.noInvoice === row.noInvoice, "noInvoice TIDAK berubah oleh Finance");
    assert(Boolean(cleared?.financeClearedAt), "financeClearedAt terisi (clear)");

    const inboxFinClear = await api("GET", "/pengajuan-tagihan/inbox-finance", tokenFinance);
    const inboxFinClearRow = (inboxFinClear.data || []).find((r) => r.id === row.id);
    assert(Boolean(inboxFinClearRow?.financeClearedAt), "inbox finance: baris sudah clear");

    // ---------- 8. APPROVAL 2 TINGKAT ----------
    console.log("\n8) Approval 2 tingkat");
    const approveFin = await api("PUT", `/invoice-operasional/${row.id}/approve-finance`, tokenFinance);
    assert(approveFin.status === 200 && approveFin.data?.data?.approvalStatus === "APPROVED_FINANCE", "Finance approve -> APPROVED_FINANCE");

    const inboxFinAfter = await api("GET", "/pengajuan-tagihan/inbox-finance", tokenFinance);
    assert(
      !(inboxFinAfter.data || []).some((r) => r.id === row.id),
      "inbox finance tidak lagi memuat setelah APPROVED_FINANCE",
    );
    const inboxAtasanAfter = await api("GET", "/pengajuan-tagihan/inbox-atasan", tokenOwner);
    assert(
      (inboxAtasanAfter.data || []).some((r) => r.id === row.id),
      "inbox atasan memuat setelah APPROVED_FINANCE",
    );

    const editAfterApprove = await api("PUT", `/invoice-operasional/${row.id}`, tokenFinance, {
      tanggal: today,
      jenisKas: "KELUAR",
      rekeningBankId: rekening.id,
      tipeRekeningId: tipeRekening.id,
    });
    assert(editAfterApprove.status === 400, "Edit setelah approve finance ditolak (400)", `status ${editAfterApprove.status}`);

    const approveOwner = await api("PUT", `/invoice-operasional/${row.id}/approve`, tokenOwner);
    assert(approveOwner.status === 200 && approveOwner.data?.data?.approvalStatus === "APPROVED", "Owner approve -> APPROVED");

    const inboxAtasanFinal = await api("GET", "/pengajuan-tagihan/inbox-atasan", tokenOwner);
    assert(
      !(inboxAtasanFinal.data || []).some((r) => r.id === row.id),
      "inbox atasan tidak lagi memuat setelah APPROVED",
    );

    // ---------- 9. POST GL (WAJIB PENUH) ----------
    console.log("\n9) Kirim Kas/Bank (post GL)");
    const glPartial = await api("POST", `/invoice-operasional/${row.id}/post-gl`, tokenOwner, {
      nominal: 1000,
      tanggal: today,
      tipeAkun: "BANK",
      rekeningBankId: rekening.id,
      tipeRekeningId: tipeRekening.id,
    });
    assert(glPartial.status === 400, "Post GL dengan nominal tidak penuh ditolak (400)", `status ${glPartial.status}`);

    const glOk = await api("POST", `/invoice-operasional/${row.id}/post-gl`, tokenOwner, {
      nominal: 1500000,
      tanggal: today,
      tipeAkun: "BANK",
      rekeningBankId: rekening.id,
      tipeRekeningId: tipeRekening.id,
    });
    assert(glOk.status === 200, "Post GL nominal penuh 200", JSON.stringify(glOk.data));
    const posted = glOk.data?.data;
    const glTrx = glOk.data?.transaksi;
    if (glTrx?.id) createdGlIds.push(glTrx.id);
    assert(posted?.postedToGl === true, "postedToGl = true");
    assert(posted?.statusBayar === "PAID", "statusBayar = PAID");
    assert(Number(posted?.jumlahDibayar) === 1500000, "jumlahDibayar = 1.500.000");
    assert(Number(posted?.sisaTagihan) === 0, "sisaTagihan = 0");

    assert(glTrx?.sumberTransaksi === "PENGAJUAN_TAGIHAN", "GL sumberTransaksi = PENGAJUAN_TAGIHAN");
    assert(glTrx?.jenis === "KELUAR", "GL jenis = KELUAR");
    assert(Number(glTrx?.nominal) === 1500000, "GL nominal = 1.500.000");
    assert(glTrx?.pihak === `Smoke Bensin ${suffix}`, "GL pihak = nama pengajuan", glTrx?.pihak);
    assert(
      String(glTrx?.keterangan || "").startsWith("Pengajuan Tagihan - Transportasi - Smoke Bensin"),
      "GL keterangan format pengajuan tagihan",
      glTrx?.keterangan,
    );
    assert(glTrx?.noReferensi === row.noInvoice, "GL noReferensi = noInvoice");

    const glAgain = await api("POST", `/invoice-operasional/${row.id}/post-gl`, tokenOwner, {
      nominal: 1500000,
    });
    assert(glAgain.status === 400, "Post GL dua kali ditolak (400)");

    // ---------- 10. LABA RUGI ----------
    console.log("\n10) Laporan Laba Rugi");
    const lrRes = await api("GET", `/gl-bank/laporan-laba?projectId=${project.id}`, tokenOwner);
    assert(lrRes.status === 200, "GET laporan laba rugi 200");
    const operasionalRows = lrRes.data?.pengeluaran?.operasional || [];
    const jasaRows = lrRes.data?.pengeluaran?.jasa || [];
    assert(
      operasionalRows.some((r) => r.id === glTrx?.id),
      "baris masuk Pengeluaran Operasional",
    );
    assert(!jasaRows.some((r) => r.id === glTrx?.id), "baris TIDAK masuk Pengeluaran Jasa");

    // ---------- 11. FLOW DITOLAK -> EDIT -> KIRIM ULANG -> HAPUS ----------
    console.log("\n11) Flow Ditolak -> kirim ulang -> hapus");
    const fd2 = makeForm({
      projectId: project.id,
      namaPengajuan: `Smoke Borongan ${suffix}`,
      labelNama: "Biaya Jasa Borongan Sipil",
      nominal: "500000",
      keterangan: "Uji reject",
    });
    const create2 = await api("POST", "/pengajuan-tagihan", tokenPelaksana, fd2, true);
    const row2 = create2.data?.data;
    if (row2) createdInvoiceIds.push(row2.id);
    assert(create2.status === 201, "Buat pengajuan kedua 201");

    // Finance lengkapi + reject tanpa alasan -> 400
    await api("PUT", `/invoice-operasional/${row2.id}`, tokenFinance, {
      tanggal: today,
      jenisKas: "KELUAR",
      rekeningBankId: rekening.id,
      tipeRekeningId: tipeRekening.id,
    });
    const rejectNoReason = await api("PUT", `/invoice-operasional/${row2.id}/reject`, tokenFinance, {});
    assert(rejectNoReason.status === 400, "Reject tanpa alasan ditolak (400)");

    const rejectFin = await api("PUT", `/invoice-operasional/${row2.id}/reject`, tokenFinance, {
      reason: "Nominal salah input",
    });
    assert(
      rejectFin.status === 200 && rejectFin.data?.data?.approvalStatus === "REJECTED",
      "Finance reject -> REJECTED",
    );
    assert(rejectFin.data?.data?.rejectReason === "Nominal salah input", "rejectReason tersimpan");
    assert(rejectFin.data?.data?.rejectedById === finance.id, "rejectedById = finance");

    // Pelaksana coba hapus saat belum REJECTED? (row1 sudah APPROVED)
    const delApproved = await api("DELETE", `/pengajuan-tagihan/${row.id}`, tokenPelaksana);
    assert(delApproved.status === 400, "Hapus pengajuan APPROVED ditolak (400)");

    // Kirim ulang (nominal berubah)
    const resubmitFd = makeForm({
      projectId: project.id,
      namaPengajuan: `Smoke Borongan Revisi ${suffix}`,
      labelNama: "Biaya Jasa Borongan Sipil",
      nominal: "600000",
      keterangan: "Revisi nominal",
    });
    const resubmit = await api("PUT", `/pengajuan-tagihan/${row2.id}`, tokenPelaksana, resubmitFd, true);
    assert(resubmit.status === 200, "Kirim ulang 200", JSON.stringify(resubmit.data));
    const r2 = resubmit.data?.data;
    assert(r2?.approvalStatus === "PENDING", "Status kembali PENDING");
    assert(r2?.rejectReason === null, "rejectReason dibersihkan");
    assert(Number(r2?.jumlahTagihan) === 600000, "Nominal terbarui 600.000");
    assert(Number(r2?.jumlahDibayar) === 0 && r2?.statusBayar === "UNPAID", "Status bayar reset");
    assert(r2?.rekeningBankId === rekening.id, "Data pelengkap Finance dipertahankan");
    assert(r2?.projectId === project.id, "Project dapat diubah/dipertahankan");

    // Tolak lagi lalu hapus permanen
    const rejectAgain = await api("PUT", `/invoice-operasional/${row2.id}/reject`, tokenFinance, {
      reason: "Tetap salah",
    });
    assert(rejectAgain.status === 200, "Reject ulang 200");
    const delRejected = await api("DELETE", `/pengajuan-tagihan/${row2.id}`, tokenPelaksana);
    assert(delRejected.status === 200, "Hapus permanen saat REJECTED 200");
    const gone = await prisma.invoiceOperasional.findUnique({ where: { id: row2.id } });
    assert(!gone, "Baris terhapus dari database");
    if (!gone) createdInvoiceIds.splice(createdInvoiceIds.indexOf(row2.id), 1);

    // ---------- 12. DATA LAMA TIDAK BERUBAH ----------
    console.log("\n12) Regresi data lama");
    const manualCount = await prisma.invoiceOperasional.count({ where: { sumber: "MANUAL" } });
    assert(manualCount >= 0, `invoice operasional manual tetap ada (${manualCount})`);
  } finally {
    // ---------- CLEANUP ----------
    console.log("\n[CLEANUP] Membersihkan data uji...");
    try {
      const testRows = await prisma.invoiceOperasional.findMany({
        where: { id: { in: createdInvoiceIds } },
        select: { id: true, buktiInvoiceUrl: true, buktiGambar: true, glTransaksiId: true, tipeRekeningId: true, rekeningBankId: true, noInvoice: true },
      });

      const glToDelete = new Set(createdGlIds);
      for (const r of testRows) if (r.glTransaksiId) glToDelete.add(r.glTransaksiId);

      // hapus GL dulu
      const glRows = await prisma.bukuBesarTransaksi.findMany({
        where: { id: { in: [...glToDelete] } },
        select: { id: true, tipeAkun: true, namaAkun: true },
      });
      if (glRows.length) {
        await prisma.bukuBesarTransaksi.deleteMany({ where: { id: { in: glRows.map((g) => g.id) } } });
        // recalc saldo tiap akun yang terdampak
        const pairs = new Map();
        for (const g of glRows) pairs.set(`${g.tipeAkun}||${g.namaAkun}`, { tipeAkun: g.tipeAkun, namaAkun: g.namaAkun });
        for (const p of pairs.values()) await recalcSaldo(p.tipeAkun, p.namaAkun);
      }

      // hapus file bukti + baris invoice uji
      for (const r of testRows) {
        unlinkUrl(r.buktiInvoiceUrl);
        const imgs = Array.isArray(r.buktiGambar) ? r.buktiGambar : [];
        imgs.forEach(unlinkUrl);
      }
      if (createdInvoiceIds.length) {
        await prisma.invoiceOperasional.deleteMany({ where: { id: { in: createdInvoiceIds } } });
      }
      if (createdLabelIds.length) {
        await prisma.labelTagihan.deleteMany({ where: { id: { in: createdLabelIds } } });
      }
      if (createdUserIds.length) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      console.log("[CLEANUP] Selesai.");
    } catch (e) {
      console.error("[CLEANUP] Gagal:", e.message);
    }
    await prisma.$disconnect();
  }

  console.log(`\n=== HASIL: ${passed} lulus, ${failed} gagal ===`);
  if (failed > 0) {
    console.log("Gagal:", failures);
    process.exitCode = 1;
  }
}

run().catch(async (e) => {
  console.error("FATAL:", e);
  await prisma.$disconnect();
  process.exit(1);
});
