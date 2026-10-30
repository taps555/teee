const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

async function generateManual() {
  console.log('Memulai pembuatan PDF Panduan Pelaksanaan DIVES CORP...');

  const htmlContent = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Buku Panduan Operasional - Bagian Pelaksanaan DIVES CORP</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;600&display=swap');

    @page {
      size: A4 portrait;
      margin: 12mm 14mm 12mm 14mm;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    body {
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      font-size: 9.5pt;
      line-height: 1.55;
      color: #1e293b;
      background-color: #ffffff;
    }

    .page {
      page-break-after: always;
      min-height: 268mm;
      max-height: 268mm;
      position: relative;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }

    .page:last-child {
      page-break-after: auto;
    }

    /* HEADER & FOOTER */
    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 8px;
      border-bottom: 1.5px solid #e2e8f0;
      margin-bottom: 14px;
    }

    .header-logo {
      font-size: 11pt;
      font-weight: 800;
      letter-spacing: 0.1em;
      color: #0c0b09;
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .header-logo span {
      color: #b8860b;
    }

    .header-title {
      font-size: 8pt;
      font-weight: 600;
      color: #64748b;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .page-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      font-size: 7.5pt;
      color: #94a3b8;
      margin-top: auto;
    }

    .page-content {
      flex: 1;
    }

    /* TYPOGRAPHY */
    h1.section-title {
      font-size: 16pt;
      font-weight: 800;
      color: #0f172a;
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .section-title-badge {
      font-size: 8pt;
      background: #b8860b;
      color: #fff;
      padding: 2px 8px;
      border-radius: 4px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }

    p.section-subtitle {
      font-size: 9pt;
      color: #475569;
      margin-bottom: 14px;
    }

    h2.block-title {
      font-size: 10.5pt;
      font-weight: 700;
      color: #0f172a;
      border-left: 3.5px solid #b8860b;
      padding-left: 8px;
      margin: 12px 0 6px 0;
    }

    h3.subblock-title {
      font-size: 9pt;
      font-weight: 700;
      color: #1e293b;
      margin: 8px 0 4px 0;
    }

    /* COVER PAGE */
    .cover-container {
      background: linear-gradient(135deg, #0c0b09 0%, #1a1814 60%, #2a2415 100%);
      color: #f8fafc;
      height: 268mm;
      padding: 30mm 20mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      border-radius: 4px;
      position: relative;
      border: 1px solid #d4af37;
    }

    .cover-gold-bar {
      width: 60px;
      height: 4px;
      background: #d4af37;
      margin-bottom: 24px;
      border-radius: 2px;
    }

    .cover-brand {
      font-size: 26pt;
      font-weight: 900;
      letter-spacing: 0.15em;
      color: #d4af37;
      margin-bottom: 4px;
    }

    .cover-tagline {
      font-size: 10pt;
      letter-spacing: 0.25em;
      text-transform: uppercase;
      color: #a8a29e;
      font-weight: 600;
    }

    .cover-hero {
      margin-top: 40px;
    }

    .cover-badge {
      display: inline-block;
      padding: 5px 14px;
      background: rgba(212, 175, 55, 0.15);
      border: 1px solid #d4af37;
      color: #f5d77f;
      border-radius: 20px;
      font-size: 8.5pt;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      margin-bottom: 16px;
    }

    .cover-title {
      font-size: 25pt;
      font-weight: 800;
      line-height: 1.25;
      color: #ffffff;
      margin-bottom: 14px;
    }

    .cover-title span {
      color: #d4af37;
    }

    .cover-desc {
      font-size: 10.5pt;
      color: #cbd5e1;
      max-width: 90%;
      line-height: 1.6;
    }

    .cover-meta {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(212, 175, 55, 0.3);
      border-radius: 8px;
      padding: 16px 20px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
    }

    .cover-meta-item small {
      display: block;
      color: #94a3b8;
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 2px;
    }

    .cover-meta-item strong {
      font-size: 9pt;
      color: #f1f5f9;
      font-weight: 600;
    }

    /* CARDS & CONTAINERS */
    .card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 12px;
      margin-bottom: 10px;
    }

    .card-highlight {
      background: #fffdf5;
      border: 1px solid #f2e2b0;
    }

    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }

    .grid-3 {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 10px;
    }

    .grid-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
    }

    /* BADGES */
    .badge {
      display: inline-block;
      padding: 1.5px 6px;
      border-radius: 4px;
      font-size: 7.5pt;
      font-weight: 700;
      letter-spacing: 0.02em;
    }

    .badge-gold { background: #fef9c3; color: #854d0e; border: 1px solid #fde047; }
    .badge-green { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .badge-blue { background: #dbeafe; color: #1e40af; border: 1px solid #93c5fd; }
    .badge-red { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
    .badge-purple { background: #f3e8ff; color: #6b21a8; border: 1px solid #d8b4fe; }
    .badge-gray { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }

    /* TABLES */
    table.custom-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8pt;
      margin: 6px 0 10px 0;
    }

    table.custom-table th {
      background: #0f172a;
      color: #ffffff;
      padding: 6px 8px;
      text-align: left;
      font-weight: 600;
      font-size: 7.8pt;
      letter-spacing: 0.03em;
    }

    table.custom-table td {
      padding: 5px 8px;
      border-bottom: 1px solid #e2e8f0;
      color: #334155;
    }

    table.custom-table tr:nth-child(even) td {
      background: #f8fafc;
    }

    /* CALLOUT BOXES */
    .callout {
      border-radius: 5px;
      padding: 8px 12px;
      margin: 8px 0;
      font-size: 8.5pt;
      display: flex;
      gap: 10px;
      align-items: flex-start;
    }

    .callout-icon {
      font-weight: 800;
      font-size: 11pt;
      line-height: 1;
    }

    .callout-info { background: #eff6ff; border-left: 3.5px solid #3b82f6; color: #1e3a8a; }
    .callout-warning { background: #fffbeb; border-left: 3.5px solid #f59e0b; color: #78350f; }
    .callout-success { background: #f0fdf4; border-left: 3.5px solid #22c55e; color: #14532d; }
    .callout-gold { background: #fbf8ed; border-left: 3.5px solid #b8860b; color: #714e04; }

    /* STEP FLOW BOXES */
    .flow-steps {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin: 8px 0;
    }

    .flow-step-item {
      display: flex;
      align-items: center;
      gap: 10px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 5px;
      padding: 7px 10px;
    }

    .flow-step-num {
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: #0f172a;
      color: #d4af37;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 8pt;
      font-weight: 800;
      shrink: 0;
    }

    .flow-step-content {
      flex: 1;
      font-size: 8.5pt;
    }

    .flow-step-content strong {
      color: #0f172a;
    }

    /* FEATURE BULLET */
    ul.feature-list {
      list-style: none;
      padding-left: 0;
      margin: 6px 0;
    }

    ul.feature-list li {
      position: relative;
      padding-left: 14px;
      margin-bottom: 5px;
      font-size: 8.7pt;
      color: #334155;
    }

    ul.feature-list li::before {
      content: '■';
      position: absolute;
      left: 0;
      top: 1px;
      color: #b8860b;
      font-size: 6.5pt;
    }

    /* MINI UI MOCKUP STYLING */
    .mini-ui {
      background: #11100e;
      color: #f2ead9;
      border-radius: 5px;
      padding: 8px 10px;
      border: 1px solid #2a261e;
      font-family: 'JetBrains Mono', monospace;
      font-size: 7.5pt;
      margin: 6px 0;
    }

    .mini-ui-header {
      display: flex;
      justify-content: space-between;
      color: #d4af37;
      font-weight: 700;
      border-bottom: 1px solid #2a261e;
      padding-bottom: 4px;
      margin-bottom: 6px;
    }

    .mini-ui-row {
      display: flex;
      justify-content: space-between;
      padding: 2px 0;
      color: #cbd5e1;
    }

    .mini-ui-tag {
      background: #23201b;
      color: #d4af37;
      border: 1px solid #4a4231;
      padding: 1px 4px;
      border-radius: 3px;
    }
  </style>
</head>
<body>

  <!-- ==================== HALAMAN 1: COVER ==================== -->
  <div class="page" style="padding: 0;">
    <div class="cover-container">
      <div>
        <div class="cover-gold-bar"></div>
        <div class="cover-brand">DIVES CORP.</div>
        <div class="cover-tagline">Interior &amp; Contractor Management System</div>
      </div>

      <div class="cover-hero">
        <div class="cover-badge">Buku Panduan Operasional Resmi • Versi 2.0</div>
        <h1 class="cover-title">PANDUAN OPERASIONAL<br><span>BAGIAN PELAKSANAAN</span></h1>
        <p class="cover-desc">
          Dokumentasi komprehensif alur kerja, navigasi antarmuka, dan fitur-fitur teknis bagi 
          <strong>Site Supervisor, Site Engineer, Pelaksana Lapangan,</strong> dan <strong>Project Manager</strong> 
          dalam mengawal proyek dari penjadwalan, pengadaan mandor, penerimaan material, pengukuran progres fisik harian, 
          hingga serah terima akhir dan masa pemeliharaan.
        </p>
      </div>

      <div>
        <div class="cover-meta">
          <div class="cover-meta-item">
            <small>Target Pengguna</small>
            <strong>Pelaksana &amp; Tim Lapangan</strong>
          </div>
          <div class="cover-meta-item">
            <small>Cakupan Modul</small>
            <strong>6 Halaman Inti Pelaksanaan</strong>
          </div>
          <div class="cover-meta-item">
            <small>Status Dokumen</small>
            <strong>Standard Operating Procedure</strong>
          </div>
        </div>
        <div style="margin-top: 15px; font-size: 7.5pt; color: #78716c; text-align: right;">
          DIVES CORP. • Confidential &amp; Proprietary Documentation • 2026
        </div>
      </div>
    </div>
  </div>

  <!-- ==================== HALAMAN 2: DAFTAR ISI & STRUKTUR PERAN ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Overview</span>
        Struktur Modul &amp; Peran Pelaksana
      </h1>
      <p class="section-subtitle">
        Memahami posisi strategis tim pelaksana lapangan dalam siklus hidup proyek DIVES CORP.
      </p>

      <div class="grid-2" style="margin-bottom: 12px;">
        <div class="card card-highlight">
          <h2 class="block-title" style="margin-top: 0;">Posisi Pelaksana Proyek</h2>
          <p style="font-size: 8.5pt; color: #334155; line-height: 1.5;">
            Pelaksana (Site Supervisor/Site Engineer) adalah ujung tombak eksekusi proyek di lapangan. 
            Pelaksana bertanggung jawab memastikan apa yang telah direncanakan di <strong>RAB &amp; RAP</strong> 
            terealisasi secara presisi, tepat waktu, sesuai spesifikasi mutu, dan terkendali dari segi biaya.
          </p>
        </div>

        <div class="card">
          <h2 class="block-title" style="margin-top: 0;">3 Prinsip Utama Pelaksana</h2>
          <ul class="feature-list" style="margin-top: 4px;">
            <li><strong>Disiplin Harian:</strong> Mengisi Join Opname &amp; foto fisik setiap hari kerja.</li>
            <li><strong>Verifikasi Logistik:</strong> Mencatat Surat Jalan material saat barang tiba di lokasi.</li>
            <li><strong>Kontrol Mutu:</strong> Memastikan pekerjaan mandor sesuai SPK &amp; defect diselesaikan tuntas.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Peta Menu Bagian Pelaksanaan (Sidebar Navigasi)</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 25%;">Nama Menu</th>
            <th style="width: 18%;">Path / Route</th>
            <th style="width: 32%;">Fungsi Utama</th>
            <th style="width: 25%;">Output / Dokumen</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>1. Global Schedule</strong></td>
            <td><code>/global-schedule</code></td>
            <td>Monitoring timeline multi-proyek dalam 1 layar Gantt horizontal</td>
            <td>Matriks Jadwal &amp; Akumulasi Bobot JO</td>
          </tr>
          <tr>
            <td><strong>2. Time Schedule</strong></td>
            <td><code>/time-schedule</code></td>
            <td>Penyusunan jadwal item RAP, durasi hari, dan Kurva S rencana</td>
            <td>Kurva S &amp; Export Excel Jadwal</td>
          </tr>
          <tr>
            <td><strong>3. Join Opname</strong></td>
            <td><code>/join-opname</code></td>
            <td>Perekaman progres fisik riil harian, upload foto, &amp; rekap bobot</td>
            <td>Rekap Harian/Mingguan (PDF &amp; Excel)</td>
          </tr>
          <tr>
            <td><strong>4. Kelola Jasa (PO Jasa)</strong></td>
            <td><code>/kelola-jasa</code></td>
            <td>Pengadaan mandor/subkon dari pos Upah RAP &amp; termin pembayaran</td>
            <td>Surat Perintah Kerja Jasa (Print PO)</td>
          </tr>
          <tr>
            <td><strong>5. Item Tracking</strong></td>
            <td><code>/item-tracking</code></td>
            <td>Monitoring kedatangan material, input Surat Jalan &amp; habis pakai</td>
            <td>Bukti Terima Surat Jalan (Foto &amp; Qty)</td>
          </tr>
          <tr>
            <td><strong>6. Complain (Defect List)</strong></td>
            <td><code>/complain</code></td>
            <td>Pencatatan cacat fisik before/after &amp; generate dokumen BAST 2</td>
            <td>Laporan Defect List &amp; Dokumen BAST II</td>
          </tr>
        </tbody>
      </table>

      <h2 class="block-title">Korelasi Antar Modul Sistem</h2>
      <div class="card" style="font-size: 8.3pt; line-height: 1.5; background: #fafafa;">
        <div style="display: flex; justify-content: space-between; align-items: center; text-align: center;">
          <div style="background: #e2e8f0; padding: 6px 10px; border-radius: 4px; width: 18%;">
            <strong style="color: #0f172a; display: block;">RAB &amp; RAP</strong>
            <small style="color: #64748b;">Baseline Anggaran</small>
          </div>
          <span style="color: #b8860b; font-weight: 800;">➔</span>
          <div style="background: #fef3c7; border: 1px solid #fde047; padding: 6px 10px; border-radius: 4px; width: 22%;">
            <strong style="color: #854d0e; display: block;">Time Schedule</strong>
            <small style="color: #a16207;">Jadwal &amp; Kurva S</small>
          </div>
          <span style="color: #b8860b; font-weight: 800;">➔</span>
          <div style="background: #dbeafe; border: 1px solid #bfdbfe; padding: 6px 10px; border-radius: 4px; width: 22%;">
            <strong style="color: #1e40af; display: block;">Eksekusi Lapangan</strong>
            <small style="color: #2563eb;">PO Jasa &amp; Tracking</small>
          </div>
          <span style="color: #b8860b; font-weight: 800;">➔</span>
          <div style="background: #dcfce7; border: 1px solid #86efac; padding: 6px 10px; border-radius: 4px; width: 22%;">
            <strong style="color: #166534; display: block;">Join Opname</strong>
            <small style="color: #15803d;">Progres Aktual &amp; Foto</small>
          </div>
        </div>
      </div>

      <div class="callout callout-info">
        <div class="callout-icon">ℹ️</div>
        <div>
          <strong>Informasi Penting:</strong> Modul pelaksanaan saling mengunci secara otomatis. Data pekerjaan di 
          <em>Time Schedule</em> dan <em>Join Opname</em> diambil langsung dari master pekerjaan <strong>RAB/RAP</strong> yang telah disetujui, 
          sehingga pelaksana tidak dapat mengubah volume atau deskripsi pekerjaan tanpa melalui prosedur addendum resmi.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 2</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 3: END-TO-END WORKFLOW PELAKSANA ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Alur Kerja</span>
        Diagram Alur Kerja Terpadu (End-to-End)
      </h1>
      <p class="section-subtitle">
        Alur sistematis yang wajib dijalankan pelaksana mulai dari kick-off proyek hingga serah terima kedua.
      </p>

      <div class="flow-steps">
        <div class="flow-step-item">
          <div class="flow-step-num">1</div>
          <div class="flow-step-content">
            <strong>Tahap Persiapan &amp; Penjadwalan (Time Schedule)</strong><br>
            Pilih project ➔ Tentukan <em>Tanggal Mulai Proyek</em> ➔ Masukkan tanggal mulai dan selesai pada setiap baris item pekerjaan RAP ➔ 
            Cek distribusi bobot mingguan &amp; bentuk Kurva S rencana ➔ Klik <em>Simpan Semua Perubahan</em>.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">2</div>
          <div class="flow-step-content">
            <strong>Tahap Pengadaan Tenaga Kerja (Kelola Jasa / PO Jasa)</strong><br>
            Buka menu <em>Kelola Jasa</em> ➔ Cek pos upah/subkon dari RAP Plan ➔ Centang item yang akan dikerjakan mandor ➔ 
            Pilih vendor/mandor, masukkan nilai kontrak &amp; termin pembayaran ➔ Ajukan approval ke Atasan ➔ Cetak PO Jasa resmi.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">3</div>
          <div class="flow-step-content">
            <strong>Tahap Penerimaan Material Lapangan (Item Tracking)</strong><br>
            Pantau material berstatus PO APPROVED dari Purchasing ➔ Saat barang tiba di lokasi proyek, lakukan QC fisik ➔ 
            Klik <em>Surat Jalan</em> (atau Bulk SJ) ➔ Isi volume tiba, nomor SJ, foto dokumen fisik SJ &amp; foto material ➔ Simpan penerimaan.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">4</div>
          <div class="flow-step-content">
            <strong>Tahap Pelaksanaan Harian &amp; Join Opname (Setiap Hari Kerja)</strong><br>
            Pilih tanggal hari kerja ➔ Input persentase progres aktual per item ➔ Upload minimal 1 foto dokumentasi pekerjaan riil ➔ 
            Simpan progres (Batch Save) ➔ Cek banner <em>Unfilled Days</em> untuk memastikan tidak ada tanggal kosong ➔ Pantau Kurva S aktual.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">5</div>
          <div class="flow-step-content">
            <strong>Tahap Penyelesaian 100% &amp; Serah Terima I (BAST 1)</strong><br>
            Akumulasi bobot Join Opname mencapai 100% ➔ Lakukan opname bersama pihak owner/klien ➔ Cetak Berita Acara Serah Terima I (BAST 1) 
            di menu Document BAST ➔ Proyek memasuki masa retensi/pemeliharaan.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">6</div>
          <div class="flow-step-content">
            <strong>Tahap Masa Pemeliharaan, Penanganan Defect &amp; BAST 2 (Complain)</strong><br>
            Input temuan cacat per area beserta Foto Before ➔ Tugaskan perbaikan ke mandor ➔ Setelah selesai, upload Foto After &amp; ubah status ke DONE ➔ 
            Jika seluruh defect 100% DONE, klik <em>Buat BAST 2</em> ➔ Terbitkan BAST II untuk pencairan dana retensi.
          </div>
        </div>
      </div>

      <h2 class="block-title">Matriks Ritme Kerja Pelaksana Lapangan</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 20%;">Frekuensi</th>
            <th style="width: 30%;">Aktivitas Pelaksana</th>
            <th style="width: 25%;">Menu Aplikasi</th>
            <th style="width: 25%;">Validasi Sukses</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><span class="badge badge-green">Harian (Pagi)</span></td>
            <td>Cek Papan Tugas, cek jadwal kedatangan material hari ini</td>
            <td>Papan Tugas, Item Tracking</td>
            <td>Kesiapan tim &amp; logistik kerja</td>
          </tr>
          <tr>
            <td><span class="badge badge-blue">Harian (Siang/Sore)</span></td>
            <td>Input Surat Jalan material tiba, verifikasi volume fisik</td>
            <td>Item Tracking (Surat Jalan)</td>
            <td>Volume diterima ter-update di sistem</td>
          </tr>
          <tr>
            <td><span class="badge badge-gold">Harian (Akhir Kerja)</span></td>
            <td>Input progres Join Opname harian + Upload foto dokumentasi</td>
            <td>RAP Join Opname</td>
            <td>Banner Unfilled Days = 0 hari</td>
          </tr>
          <tr>
            <td><span class="badge badge-purple">Mingguan</span></td>
            <td>Export laporan progres mingguan, evaluasi Kurva S Rencana vs Aktual</td>
            <td>Time Schedule, Join Opname</td>
            <td>Deviasi terdeteksi sejak dini</td>
          </tr>
          <tr>
            <td><span class="badge badge-red">Insidental</span></td>
            <td>Pengajuan pembelian habis pakai darurat, pencatatan defect list</td>
            <td>Item Tracking, Complain</td>
            <td>Approval cepat, perbaikan tuntas</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 3</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 4: MODUL 1 - GLOBAL SCHEDULE ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 1</span>
        Global Schedule (Monitoring Multi-Proyek)
      </h1>
      <p class="section-subtitle">
        Tampilan helikopter terpadu untuk memantau linimasa seluruh proyek yang sedang berlangsung secara simultan.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.5pt; color: #451a03;">
          <strong>Tujuan Halaman:</strong> Memudahkan Manajemen dan Tim Pelaksana melihat irisan jadwal, waktu mulai, 
          tenggat waktu serah terima, serta proyek-proyek yang membutuhkan alokasi sumber daya darurat tanpa harus membuka halaman proyek satu per satu.
        </div>
      </div>

      <h2 class="block-title">Fitur-Fitur Utama Global Schedule</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">1. Timeline Gantt Multi-Proyek</h3>
          <ul class="feature-list">
            <li>Menampilkan seluruh proyek aktif dalam bentuk bar horizontal.</li>
            <li>Header tanggal otomatis mengelompokkan <strong>Bulan</strong> dan <strong>Nomor Minggu (Mg 1, Mg 2, dst)</strong>.</li>
            <li>Kolom <em>Current Week</em> diberi penanda visual kontras untuk mengetahui posisi minggu saat ini.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">2. Interaksi Drag-to-Scroll</h3>
          <ul class="feature-list">
            <li>Tabel timeline dapat digeser dengan mudah menggunakan drag mouse (tahan klik kiri dan geser ke kiri/kanan).</li>
            <li>Sangat responsif untuk memantau proyek berdurasi panjang (multi-bulan hingga tahunan).</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">3. Filter Cepat Proyek</h3>
          <ul class="feature-list">
            <li><strong>Filter Proyek Selesai:</strong> Menampilkan atau menyembunyikan proyek yang sudah melewati tanggal akhir jadwal.</li>
            <li><strong>Filter Proyek Belum Terjadwal:</strong> Menampilkan proyek baru yang belum diatur jadwal pelaksanaannya.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">4. Modal Detail Akumulasi Bobot JO</h3>
          <ul class="feature-list">
            <li>Klik pada bar warna proyek untuk membuka pop-up ringkasan.</li>
            <li>Menampilkan nama klien, rentang tanggal SPK, dan <strong>Akumulasi Bobot Riil Lapangan</strong> yang diambil langsung dari data Join Opname.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Simulasi Tampilan &amp; Elemen Antarmuka</h2>
      <div class="mini-ui">
        <div class="mini-ui-header">
          <span>📅 GLOBAL SCHEDULE • MULTI-PROJECT TIMELINE</span>
          <span class="mini-ui-tag">[FILTER: AKTIF SAJA]</span>
        </div>
        <div class="mini-ui-row" style="color: #d4af37; font-weight: bold;">
          <span style="width: 35%;">INFO PROYEK &amp; KLIEN</span>
          <span style="width: 20%; text-align: center;">OKTOBER 2026 (Mg 1 - 4)</span>
          <span style="width: 25%; text-align: center;">NOVEMBER 2026 (Mg 5 - 8)</span>
          <span style="width: 20%; text-align: center;">DESEMBER 2026</span>
        </div>
        <div class="mini-ui-row" style="border-top: 1px dashed #333; padding-top: 4px;">
          <span style="width: 35%;">Project Interior Neuna Beute - SBY</span>
          <span style="width: 45%; background: #d4af37; color: #000; text-align: center; border-radius: 4px; font-weight: bold; font-size: 7pt;">
            ██████████ [DURASI 8 MINGGU] ██████████ (Bobot JO: 42.50%)
          </span>
          <span style="width: 20%; text-align: center; color: #666;">-</span>
        </div>
        <div class="mini-ui-row" style="border-top: 1px dashed #333; padding-top: 4px;">
          <span style="width: 35%;">Renovasi Kantor PT. Samudera Raya</span>
          <span style="width: 20%; text-align: center; color: #666;">-</span>
          <span style="width: 45%; background: #3b82f6; color: #fff; text-align: center; border-radius: 4px; font-weight: bold; font-size: 7pt;">
            ██████████ [DURASI 6 MINGGU] ██████████ (Bobot JO: 15.00%)
          </span>
        </div>
      </div>

      <div class="callout callout-warning">
        <div class="callout-icon">⚠️</div>
        <div>
          <strong>Catatan Pelaksana:</strong> Jika sebuah proyek muncul dengan keterangan <em>"Belum ada jadwal pekerjaan"</em> di Global Schedule, 
          artinya tim pelaksana belum menginput <strong>Start Date</strong> dan tanggal item pekerjaan di menu <strong>Time Schedule</strong>. 
          Segera lakukan input agar linimasa perusahaan tersinkronisasi.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 4</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 5: MODUL 2 - TIME SCHEDULE & KURVA S ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 2</span>
        RAP Time Schedule &amp; Kurva S
      </h1>
      <p class="section-subtitle">
        Menyusun jadwal per item pekerjaan RAP, durasi kerja, alokasi bobot mingguan, dan visualisasi Kurva S.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.5pt; color: #451a03;">
          <strong>Tujuan Halaman:</strong> Menjadi tolok ukur rencana kerja (baseline). Keterlambatan atau percepatan proyek diukur dari perbandingan 
          antara Kurva S Rencana di halaman ini dengan Kurva S Aktual dari input Join Opname.
        </div>
      </div>

      <h2 class="block-title">Langkah demi Langkah Penyusunan Jadwal</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">Langkah 1: Tentukan Start Date</h3>
          <p style="font-size: 8pt; color: #475569;">
            Pilih proyek di <em>Project Selector</em>. Pada kartu <strong>Tanggal Mulai Proyek</strong>, pilih tanggal kickoff pekerjaan fisik di lapangan, lalu klik <strong>Simpan Tanggal Mulai</strong>.
            Tanggal ini menjadi acuan dimulainya <em>Minggu ke-1 Proyek</em>.
          </p>
        </div>

        <div class="card">
          <h3 class="subblock-title">Langkah 2: Filter Label / Kategori</h3>
          <p style="font-size: 8pt; color: #475569;">
            Gunakan filter <strong>Label Utama</strong> (misal: <em>General, Sipil, Interior, MEP</em>) dan <strong>Sub Label</strong> untuk memfokuskan pengisian jadwal per divisi pekerjaan tanpa terganggu item lain.
          </p>
        </div>

        <div class="card">
          <h3 class="subblock-title">Langkah 3: Input Tanggal per Item</h3>
          <p style="font-size: 8pt; color: #475569;">
            Pada tab <strong>Input Jadwal</strong>, isi kolom <em>Tgl Mulai</em> dan <em>Tgl Selesai</em> pada setiap baris item pekerjaan. 
            Sistem secara otomatis menghitung durasi hari kerja dan menyebarkan persentase bobot item ke minggu-minggu bersangkutan.
          </p>
        </div>

        <div class="card">
          <h3 class="subblock-title">Langkah 4: Simpan Batch (Sekaligus)</h3>
          <p style="font-size: 8pt; color: #475569;">
            Setelah mengubah jadwal beberapa item, tombol hijau <strong>Simpan Semua Perubahan</strong> akan muncul di pojok kanan atas tabel. 
            Klik tombol tersebut untuk menyimpan seluruh draft perubahan sekaligus dalam 1 transaksi cepat.
          </p>
        </div>
      </div>

      <h2 class="block-title">Tab "Lihat Kalender Jadwal" &amp; Kurva S</h2>
      <ul class="feature-list">
        <li><strong>Visualisasi Gantt Chart Kalender:</strong> Menampilkan blok bar horizontal pekerjaan per minggu kalender proyek.</li>
        <li><strong>Perhitungan Kurva S Kumulatif:</strong> Menghitung akumulasi bobot rencana per minggu (0% hingga mencapai 100% di akhir proyek).</li>
        <li><strong>Integrasi Kurva S Aktual:</strong> Menampilkan garis progres riil yang diambil dari Join Opname untuk mendeteksi <em>Deviasi Proyek</em> (+ Cepat / - Terlambat).</li>
      </ul>

      <h2 class="block-title">Fitur Ekspor Laporan</h2>
      <div class="card" style="display: flex; justify-content: space-between; align-items: center;">
        <div>
          <strong style="color: #0f172a; font-size: 8.8pt;">Tombol "Export Excel" Time Schedule</strong>
          <p style="font-size: 8pt; color: #64748b; margin-top: 2px;">
            Menghasilkan file format <code>.xlsx</code> lengkap dengan tabel pekerjaan, bobot, durasi minggu, dan formula Kurva S siap cetak untuk lampiran rapat koordinasi atau pelaporan berkala ke owner.
          </p>
        </div>
        <span class="badge badge-green" style="font-size: 8pt; padding: 4px 8px;">FORMAT EXCEL RESMI</span>
      </div>

      <div class="callout callout-info">
        <div class="callout-icon">💡</div>
        <div>
          <strong>Tips Efisiensi:</strong> Jika ada perubahan jadwal akibat cuaca buruk atau keterlambatan material, 
          pelaksana cukup menggeser <em>Tgl Selesai</em> item terkait di tab Input Jadwal lalu klik simpan. Sistem akan menghitung ulang Kurva S secara otomatis tanpa perlu mengubah rumus manual.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 5</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 6: MODUL 3 - RAP JOIN OPNAME ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 3</span>
        RAP Join Opname (Progress Harian &amp; Bukti Foto)
      </h1>
      <p class="section-subtitle">
        Pencatatan realisasi progres fisik riil pekerjaan di lapangan, bukti foto dokumentasi, dan perhitungan akumulasi bobot.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.5pt; color: #451a03;">
          <strong>Inti Aktivitas Lapangan:</strong> Halaman Join Opname adalah cermin kondisi nyata proyek. 
          Setiap pengeluaran kas, klaim termin ke klien, dan performa kontraktor bertumpu pada keabsahan data Join Opname yang diisi oleh tim pelaksana.
        </div>
      </div>

      <h2 class="block-title">6 Kartu Indikator Kinerja (KPI Summary Cards)</h2>
      <div class="grid-3" style="margin-bottom: 8px;">
        <div class="card" style="border-top: 3px solid #64748b; text-align: center; padding: 6px;">
          <small style="color: #64748b;">TOTAL ITEM PEKERJAAN</small>
          <div style="font-size: 13pt; font-weight: 800; color: #0f172a;">Total Items</div>
        </div>
        <div class="card" style="border-top: 3px solid #ef4444; text-align: center; padding: 6px;">
          <small style="color: #ef4444;">BELUM MULAI (0%)</small>
          <div style="font-size: 13pt; font-weight: 800; color: #ef4444;">Not Started</div>
        </div>
        <div class="card" style="border-top: 3px solid #eab308; text-align: center; padding: 6px;">
          <small style="color: #ca8a04;">SEDANG PROGRES</small>
          <div style="font-size: 13pt; font-weight: 800; color: #ca8a04;">On Progress</div>
        </div>
        <div class="card" style="border-top: 3px solid #d946ef; text-align: center; padding: 6px;">
          <small style="color: #c026d3;">QUALITY CHECK</small>
          <div style="font-size: 13pt; font-weight: 800; color: #c026d3;">Inspeksi Mutu</div>
        </div>
        <div class="card" style="border-top: 3px solid #22c55e; text-align: center; padding: 6px;">
          <small style="color: #16a34a;">SELESAI (100%)</small>
          <div style="font-size: 13pt; font-weight: 800; color: #16a34a;">Completed</div>
        </div>
        <div class="card" style="border-top: 3px solid #b8860b; text-align: center; padding: 6px;">
          <small style="color: #b8860b;">AKUMULASI BOBOT FISIK</small>
          <div style="font-size: 13pt; font-weight: 800; color: #b8860b;">0.00% - 100.00%</div>
        </div>
      </div>

      <div class="callout callout-warning" style="margin-top: 0; margin-bottom: 8px;">
        <div class="callout-icon">⚠️</div>
        <div>
          <strong>Sistem Deteksi Hari Terlewat (Unfilled Days Alert):</strong> Sistem secara cerdas mendeteksi hari kerja yang belum diisi progres harian secara lengkap. 
          Jika terdapat tanggal yang kosong, banner merah peringatan akan menyala. Pelaksana wajib mengisi tanggal tersebut hingga banner berubah hijau <em>"Semua hari kerja telah diisi dengan lengkap sejauh ini"</em>.
        </div>
      </div>

      <h2 class="block-title">Fitur-Fitur Tabel Join Opname</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">1. Tabel Rekap Progress</h3>
          <ul class="feature-list">
            <li><strong>Pilih Tanggal Opname:</strong> Pilih tanggal hari kerja yang ingin dilaporkan.</li>
            <li><strong>Input Progress (%):</strong> Masukkan capaian progres fisik kumulatif pekerjaan. Volume terpasang terhitung otomatis.</li>
            <li><strong>Upload Foto Aktual:</strong> Unggah foto dokumentasi fisik pekerjaan pada tanggal tersebut (multi-upload file gambar).</li>
            <li><strong>Simpan Batch:</strong> Tombol <em>Simpan Semua Perubahan</em> untuk menyimpan beberapa progres item sekaligus.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">2. Matriks Breakdown Harian</h3>
          <ul class="feature-list">
            <li><strong>Kolom Hari 1 s.d N:</strong> Matriks horizontal kronologis seluruh hari kerja proyek.</li>
            <li><strong>Penanda Hari Ini:</strong> Kolom hari tanggal aktif ditandai warna kuning keemasan.</li>
            <li><strong>Missed Schedule Alert:</strong> Angka progres berwarna merah jika ada item yang terjadwal di Time Schedule tetapi belum ada progres fisik.</li>
            <li><strong>Tombol Lihat Foto:</strong> Klik ikon foto pada cell tanggal untuk melihat dokumentasi tanpa meninggalkan tabel.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Ekspor Laporan Multi-Format (Excel &amp; PDF)</h2>
      <p style="font-size: 8.2pt; color: #475569; margin-bottom: 4px;">
        Di samping tombol simpan, tersedia dua dropdown export untuk mengunduh laporan resmi:
      </p>
      <div class="grid-2">
        <div class="card" style="background: #f1f5f9; padding: 6px 10px;">
          <strong>Dropdown Excel:</strong> Harian • Mingguan • Bulanan • Keseluruhan
        </div>
        <div class="card" style="background: #f1f5f9; padding: 6px 10px;">
          <strong>Dropdown PDF:</strong> Format resmi bertanda tangan (Harian, Mingguan, Bulanan, Overall)
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 6</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 7: MODUL 4 - KELOLA JASA (PO JASA) ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 4</span>
        Kelola Jasa &amp; PO Jasa (Mandor / Subkon)
      </h1>
      <p class="section-subtitle">
        Pengadaan tenaga kerja/mandor/subkontraktor dari pos upah RAP, penerbitan PO Jasa, dan kontrol termin pembayaran.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.5pt; color: #451a03;">
          <strong>Tujuan Halaman:</strong> Memastikan penunjukan mandor atau subkontraktor spesialis memiliki dasar kontrak yang kuat, 
          sesuai pagu anggaran upah di RAP, dan memiliki termin pembayaran terstruktur berbasis prestasi kerja lapangan.
        </div>
      </div>

      <h2 class="block-title">Tab 1: Buat PO Jasa (RAP Plan Analysis)</h2>
      <p style="font-size: 8.2pt; color: #475569; margin-bottom: 6px;">
        Halaman ini menampilkan seluruh pos upah pekerjaan yang tercantum di RAP proyek.
      </p>

      <div class="grid-2" style="margin-bottom: 8px;">
        <div class="card">
          <h3 class="subblock-title">Indikator Nada Warna Volume (Volume Tone)</h3>
          <ul class="feature-list">
            <li><span class="badge badge-green">Warna Hijau:</span> Volume yang di-PO-kan sama persis dengan volume rencana RAP.</li>
            <li><span class="badge badge-gold">Warna Kuning:</span> Volume yang di-PO-kan masih lebih kecil dari rencana RAP (parsial).</li>
            <li><span class="badge badge-red">Warna Merah:</span> Peringatan overbudget! Volume pesanan melebihi anggaran RAP.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">Checklist Pemilihan Pekerjaan</h3>
          <ul class="feature-list">
            <li>Centang kotak di sebelah kiri item upah yang ingin dimasukkan ke dalam kontrak mandor.</li>
            <li>Satu PO Jasa dapat mencakup beberapa item upah sekaligus (misal: Pasang Dinding Bata + Plesteran + Acian untuk 1 Mandor Sipil).</li>
            <li>Klik tombol <strong>+ Buat PO Jasa</strong> untuk membuka modal kontrak.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Pengisian Formulir PO Jasa Modal</h2>
      <div class="flow-steps">
        <div class="flow-step-item">
          <div class="flow-step-num">A</div>
          <div class="flow-step-content">
            <strong>Pilih Vendor / Mandor:</strong> Pilih data mandor/subkontraktor terdaftar, atau klik <em>+ Tambah Mandor Baru</em> jika belum ada di database.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">B</div>
          <div class="flow-step-content">
            <strong>Penetapan Harga Satuan &amp; Volume:</strong> Masukkan harga satuan negosiasi. Sistem akan menghitung total nilai PO secara otomatis.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">C</div>
          <div class="flow-step-content">
            <strong>Ketentuan Pembayaran (Termin / DP / Retensi):</strong> Tetapkan apakah pembayaran berupa DP, Termin bertahap berdasarkan progres opname, atau ada retensi garansi pekerjaan.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">D</div>
          <div class="flow-step-content">
            <strong>Catatan &amp; Syarat Teknis:</strong> Masukkan uraian standar kualitas kerja, tenggat waktu pengerjaan, dan sanksi jika terjadi keterlambatan.
          </div>
        </div>
      </div>

      <h2 class="block-title">Tab 2: Riwayat PO Jasa &amp; Status Approval</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th>Status PO</th>
            <th>Arti Status</th>
            <th>Aksi yang Dapat Dilakukan</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><span class="badge badge-gray">Belum Approve / Draft</span></td>
            <td>PO Jasa baru dibuat, belum diajukan approval</td>
            <td>Edit rincian, hapus, atau ajukan ke atasan</td>
          </tr>
          <tr>
            <td><span class="badge badge-gold">Menunggu Atasan</span></td>
            <td>Sedang ditinjau oleh Project Manager / Direksi</td>
            <td>Menunggu persetujuan manajemen</td>
          </tr>
          <tr>
            <td><span class="badge badge-green">Approved</span></td>
            <td>Telah disetujui resmi oleh manajemen</td>
            <td><strong>Cetak PO Jasa</strong>, dasar klaim tagihan di Finance</td>
          </tr>
          <tr>
            <td><span class="badge badge-red">Rejected</span></td>
            <td>Ditolak oleh atasan (alasan biaya/spesifikasi)</td>
            <td>Perbaiki nilai kontrak sesuai catatan atasan</td>
          </tr>
        </tbody>
      </table>

      <div class="callout callout-success">
        <div class="callout-icon">🖨️</div>
        <div>
          <strong>Fitur Cetak PO Jasa (Print PO):</strong> PO Jasa yang telah <em>APPROVED</em> dapat dicetak dalam format resmi DIVES CORP. lengkap dengan logo, nomor kontrak PO, daftar lingkup pekerjaan, total nilai kontrak, pasal kesepakatan, dan kolom tanda tangan kedua belah pihak.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 7</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 8: MODUL 5 - ITEM TRACKING & LOGISTIK ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 5</span>
        Item Tracking &amp; Logistik Lapangan
      </h1>
      <p class="section-subtitle">
        Jembatan antara Purchasing dan Pelaksana Lapangan untuk memantau pengiriman barang, mencatat Surat Jalan, dan pengadaan habis pakai.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.5pt; color: #451a03;">
          <strong>Peran Vital Pelaksana:</strong> Pelaksana lapangan adalah saksi nyata atas kedatangan material. 
          Pencatatan Surat Jalan di halaman ini secara otomatis meng-update stok lapangan dan menjadi syarat mutlak bagi Bagian Finance untuk memproses pencairan pembayaran invoice supplier.
        </div>
      </div>

      <h2 class="block-title">Dashboard Status Logistik Proyek</h2>
      <div class="grid-4" style="margin-bottom: 8px;">
        <div class="card" style="text-align: center; padding: 6px;">
          <small style="color: #64748b;">TOTAL MATERIAL</small>
          <div style="font-size: 13pt; font-weight: 800; color: #0f172a;">All PO Items</div>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <small style="color: #eab308;">PENDING (0%)</small>
          <div style="font-size: 13pt; font-weight: 800; color: #ca8a04;">Belum Dikirim</div>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <small style="color: #3b82f6;">PARTIAL</small>
          <div style="font-size: 13pt; font-weight: 800; color: #2563eb;">Tiba Sebagian</div>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <small style="color: #22c55e;">COMPLETED</small>
          <div style="font-size: 13pt; font-weight: 800; color: #16a34a;">Lengkap 100%</div>
        </div>
      </div>

      <h2 class="block-title">Fitur-Fitur Penerimaan Barang (Surat Jalan)</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">1. Input Surat Jalan Tunggal (Single Item)</h3>
          <ul class="feature-list">
            <li>Klik tombol <strong>Surat Jalan</strong> pada baris material terkait.</li>
            <li>Input <strong>Nomor Surat Jalan</strong> dari pihak ekspedisi/supplier.</li>
            <li>Pilih <strong>Tanggal Terima</strong> barang di lapangan.</li>
            <li>Masukkan <strong>Volume yang Tiba</strong> (sistem otomatis menghitung sisa volume yang belum datang).</li>
            <li>Upload <strong>Foto Dokumen Surat Jalan</strong> dan <strong>Foto Fisik Material</strong> di lapangan.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">2. Input Surat Jalan Massal (Bulk SJ)</h3>
          <ul class="feature-list">
            <li>Gunakan fitur <strong>Checklist</strong> di sisi kiri tabel jika satu armada truk membawa banyak item sekaligus dari supplier.</li>
            <li>Klik tombol <strong>Terima Massal (Bulk Surat Jalan)</strong> di bagian atas.</li>
            <li>Cukup masukkan 1 Nomor Surat Jalan &amp; lampiran foto dokumen, lalu isi volume tiba untuk masing-masing item tercentang. Menghemat waktu pelaksana!</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Fitur Pengajuan Pembelian Habis Pakai Lapangan</h2>
      <p style="font-size: 8.2pt; color: #475569; margin-bottom: 6px;">
        Jika saat bekerja terjadi kekurangan bahan habis pakai mendesak (misal: mata gerinda, paku tembak, semen instan perbaikan kecil, kuas, thinner):
      </p>
      <div class="card" style="background: #fbf8ed; border: 1px solid #e9d5a1; padding: 8px 12px;">
        <div style="display: flex; gap: 10px; align-items: center; margin-bottom: 6px;">
          <span class="badge badge-gold">TOMBOL KHUSUS</span>
          <strong style="color: #714e04; font-size: 9pt;">+ Ajukan Pembelian Habis Pakai</strong>
        </div>
        <ol style="padding-left: 18px; font-size: 8.3pt; color: #573a08; line-height: 1.5;">
          <li>Klik tombol pengajuan di halaman Item Tracking.</li>
          <li>Isi Nama Barang, Satuan, Kebutuhan Qty, Perkiraan Harga Satuan, dan Alasan Urgensi Pekerjaan.</li>
          <li>Pengajuan langsung masuk ke alur approval: <em>Menunggu Purchasing ➔ Menunggu Approve Finance ➔ Menunggu Atasan ➔ Selesai/PO Dibuat</em>.</li>
          <li>Pelaksana dapat memantau status persetujuan langsung dari tabel riwayat habis pakai proyek.</li>
        </ol>
      </div>

      <div class="callout callout-info">
        <div class="callout-icon">💡</div>
        <div>
          <strong>Tips Penerimaan:</strong> Selalu periksa kondisi fisik kemasan dan tanggal kadaluarsa (misal: semen/cat). 
          Jika terdapat barang rusak atau cacat kirim, catat di kolom catatan kondisi dan laporkan ke Purchasing sebelum menandatangani surat jalan supplier.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 8</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 9: MODUL 6 - COMPLAIN, DEFECT LIST & BAST 2 ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 6</span>
        Manajemen Complain, Defect List &amp; BAST 2
      </h1>
      <p class="section-subtitle">
        Mengelola perbaikan cacat fisik (Defect List) selama masa retensi hingga penerbitan Berita Acara Serah Terima II (BAST 2).
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.5pt; color: #451a03;">
          <strong>Kunci Kepuasan Klien &amp; Pencairan Retensi:</strong> Klien menilai profesionalisme kontraktor dari kecepatan menyelesaikan defect list. 
          Selain itu, dana retensi (biasanya 5% dari nilai kontrak) hanya dapat dicairkan oleh Finance setelah dokumen BAST 2 berhasil diterbitkan.
        </div>
      </div>

      <h2 class="block-title">Tab 1: Manajemen Defect List (COMPLAINT)</h2>
      <div class="grid-2" style="margin-bottom: 8px;">
        <div class="card">
          <h3 class="subblock-title">Struktur Header &amp; Area Kerusakan</h3>
          <ul class="feature-list">
            <li>Defect dikelompokkan berdasarkan <strong>Area / Ruangan</strong> (misal: <em>Area Foyer, Living Room, Master Bedroom, Pantry</em>).</li>
            <li>Tombol <strong>+ Tambah Header Complain</strong> untuk membuat area baru.</li>
            <li>Tombol <strong>+ Tambah Defect ke Area</strong> untuk menambahkan temuan cacat di dalam area tersebut.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">Perekaman Data Defect (Before - After)</h3>
          <ul class="feature-list">
            <li><strong>Deskripsi Defect:</strong> Catatan spesifik cacat (contoh: <em>Cat dinding retak rambut, engsel pintu kitchen set seret</em>).</li>
            <li><strong>Foto Before:</strong> Bukti foto awal kerusakan sebelum diperbaiki.</li>
            <li><strong>Update Tindakan:</strong> Mengisi <em>Repair Defect Report</em> dan <em>Tanggal Perbaikan</em>.</li>
            <li><strong>Foto After &amp; Status DONE:</strong> Mengunggah foto hasil akhir yang rapi dan mengubah checklist status menjadi <strong>DONE</strong>.</li>
          </ul>
        </div>
      </div>

      <div class="card" style="display: flex; justify-content: space-between; align-items: center; background: #f8fafc; padding: 8px 12px;">
        <div>
          <strong style="color: #0f172a; font-size: 8.8pt;">Tombol "Download PDF Defect List"</strong>
          <p style="font-size: 8pt; color: #64748b; margin-top: 2px;">
            Mencetak lembar checklist defect list resmi lengkap dengan perbandingan foto Before &amp; After untuk ditandatangani bersama pengawas owner.
          </p>
        </div>
        <span class="badge badge-blue">LAPORAN PDF RESMI</span>
      </div>

      <h2 class="block-title">Tab 2: Penerbitan Dokumen BAST 2 (Serah Terima Kedua)</h2>
      <div class="card" style="background: #f0fdf4; border: 1px solid #bbf7d0; padding: 8px 12px; margin-bottom: 10px;">
        <h3 class="subblock-title" style="color: #14532d; margin-top: 0;">Syarat Mutlak Pembuatan BAST 2:</h3>
        <ol style="padding-left: 18px; font-size: 8.3pt; color: #166534; line-height: 1.5;">
          <li><strong>Proyek Wajib Memiliki SPK Client:</strong> Nomor SPK Client harus sudah terbit resmi di sistem.</li>
          <li><strong>Semua Item Defect Wajib Berstatus "DONE" (100% Selesai):</strong> Jika masih ada 1 item saja yang berstatus pending, tombol BAST 2 tidak dapat dieksekusi.</li>
        </ol>
      </div>

      <div class="flow-steps">
        <div class="flow-step-item">
          <div class="flow-step-num">1</div>
          <div class="flow-step-content">
            Pastikan seluruh checklist defect list di semua area telah berwarna hijau (DONE).
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">2</div>
          <div class="flow-step-content">
            Klik tombol <strong>Buat BAST 2</strong>. Formulir Berita Acara Serah Terima Kedua akan terbuka.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">3</div>
          <div class="flow-step-content">
            Isi nomor BAST, tanggal serah terima akhir, dan nama pihak yang menandatangani (Direktur / Project Manager &amp; Klien).
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">4</div>
          <div class="flow-step-content">
            Simpan data. Dokumen BAST 2 resmi langsung terarsip di sistem dan dapat diunduh dalam format <strong>PDF Siap Cetak</strong>.
          </div>
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 9</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 10: FITUR PENDUKUNG, SOP & FAQ ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Pelaksanaan</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">SOP &amp; Checklist</span>
        Fitur Pendukung &amp; SOP Pelaksana Harian
      </h1>
      <p class="section-subtitle">
        Prosedur standar harian pelaksana di lapangan dan keterkaitan dengan modul pendukung proyek.
      </p>

      <div class="grid-2" style="margin-bottom: 10px;">
        <div class="card">
          <h2 class="block-title" style="margin-top: 0;">Papan Tugas (Task Board Kanban)</h2>
          <p style="font-size: 8.2pt; color: #475569; line-height: 1.5;">
            Menu <code>/task-board</code> adalah pusat komando manajemen tugas harian:
          </p>
          <ul class="feature-list" style="margin-top: 4px;">
            <li><strong>3 Kolom Utama:</strong> To Do (Rencana) ➔ In Progress (Dikerjakan) ➔ Done (Selesai).</li>
            <li><strong>Penugasan Personal:</strong> Tugas dapat di-assign langsung ke mandor atau tim lapangan.</li>
            <li><strong>Prioritas &amp; Deadline:</strong> Mengatur prioritas High, Medium, Low untuk mencegah keterlambatan kritis.</li>
          </ul>
        </div>

        <div class="card">
          <h2 class="block-title" style="margin-top: 0;">Berita Acara Pertama (BAST 1)</h2>
          <p style="font-size: 8.2pt; color: #475569; line-height: 1.5;">
            Menu <code>/bast</code> (di bawah menu Document):
          </p>
          <ul class="feature-list" style="margin-top: 4px;">
            <li>Diterbitkan saat fisik konstruksi di lapangan telah selesai 100%.</li>
            <li>Syarat wajib: Telah memiliki SPK Client resmi yang diterbitkan.</li>
            <li>Menandai serah terima fisik pertama dari kontraktor kepada klien sebelum masa garansi/pemeliharaan berjalan.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Checklist Rutin Harian Pelaksana (Daily Checklist)</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 15%;">Waktu</th>
            <th style="width: 55%;">Tindakan Lapangan</th>
            <th style="width: 30%;">Status Checklist</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>08.00 - 08.30</strong></td>
            <td>Safety briefing, absensi mandor/tukang, cek tugas di Papan Tugas (Kanban)</td>
            <td><span class="badge badge-green">Pagi Hari</span></td>
          </tr>
          <tr>
            <td><strong>09.00 - 12.00</strong></td>
            <td>Pengawasan metode kerja lapangan, cek kedatangan material &amp; input Surat Jalan</td>
            <td><span class="badge badge-blue">Siang Hari</span></td>
          </tr>
          <tr>
            <td><strong>13.00 - 16.30</strong></td>
            <td>Inspeksi mutu hasil kerja mandor, cek kesesuaian dengan gambar kerja / 3D design</td>
            <td><span class="badge badge-blue">Siang Hari</span></td>
          </tr>
          <tr>
            <td><strong>16.30 - 17.30</strong></td>
            <td>Pengambilan foto fisik, input persentase Join Opname &amp; upload foto harian</td>
            <td><span class="badge badge-gold">Sore Hari</span></td>
          </tr>
          <tr>
            <td><strong>17.30 - 18.00</strong></td>
            <td>Pastikan banner "Unfilled Days" bernilai 0, housekeeping area kerja, tutup proyek</td>
            <td><span class="badge badge-purple">Akhir Kerja</span></td>
          </tr>
        </tbody>
      </table>

      <h2 class="block-title">Tanya Jawab Teknis Pelaksana (FAQ)</h2>
      <div class="card" style="margin-bottom: 6px; padding: 6px 10px;">
        <strong style="color: #0f172a; font-size: 8.3pt;">Q1: Mengapa item pekerjaan di Join Opname tidak dapat saya edit namanya?</strong>
        <p style="font-size: 7.8pt; color: #475569; margin-top: 2px;">
          <strong>Jawab:</strong> Deskripsi dan volume pekerjaan dikunci otomatis dari Master RAB/RAP untuk menjaga integritas kontrak. Jika ada pekerjaan tambah/kurang, ajukan addendum via Back Up Volume &amp; RAB.
        </p>
      </div>

      <div class="card" style="margin-bottom: 6px; padding: 6px 10px;">
        <strong style="color: #0f172a; font-size: 8.3pt;">Q2: Mengapa tombol Buat BAST 2 di halaman Complain tidak aktif?</strong>
        <p style="font-size: 7.8pt; color: #475569; margin-top: 2px;">
          <strong>Jawab:</strong> BAST 2 hanya dapat dibuat jika proyek memiliki SPK Client yang telah diterbitkan nomornya dan seluruh item defect list di semua area telah diselesaikan (berstatus DONE 100%).
        </p>
      </div>

      <div class="callout callout-gold" style="margin-top: 6px;">
        <div class="callout-icon">⭐</div>
        <div>
          <strong>Komitmen Mutu DIVES CORP:</strong> Kerapian administrasi digital di aplikasi adalah cermin kerapian fisik di lapangan. 
          Gunakan panduan ini sebagai pegangan harian demi suksesnya setiap proyek yang kita bangun bersama!
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Pelaksanaan</div>
      <div>Halaman 10 • Selesai</div>
    </div>
  </div>

</body>
</html>
`;

  const outputPath = path.resolve('c:/KERJAAN/Project/Panduan_Pelaksanaan_DIVES_CORP.pdf');
  const artifactPath = path.resolve('C:/Users/MSI63/.gemini/antigravity-ide/brain/b6661c35-11a1-4b99-9c69-0866cff58a2e/Panduan_Pelaksanaan_DIVES_CORP.pdf');

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setContent(htmlContent, { waitUntil: 'networkidle0' });

  // Generate PDF with professional settings
  await page.pdf({
    path: outputPath,
    format: 'A4',
    printBackground: true,
    margin: {
      top: '0mm',
      bottom: '0mm',
      left: '0mm',
      right: '0mm'
    }
  });

  console.log('PDF berhasil disimpan di:', outputPath);

  // Copy to artifacts directory
  fs.copyFileSync(outputPath, artifactPath);
  console.log('PDF berhasil disalin ke artifacts:', artifactPath);

  await browser.close();
  console.log('Selesai dengan sukses!');
}

generateManual().catch(err => {
  console.error('Terjadi error:', err);
  process.exit(1);
});
