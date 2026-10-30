const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

async function generateManual() {
  console.log('Memulai pembuatan PDF Panduan Perencanaan & Document DIVES CORP...');

  const htmlContent = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Buku Panduan Operasional - Bagian Perencanaan &amp; Document DIVES CORP</title>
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
      font-size: 9.3pt;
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
      margin-bottom: 12px;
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
      font-size: 15pt;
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
      font-size: 8.8pt;
      color: #475569;
      margin-bottom: 12px;
    }

    h2.block-title {
      font-size: 10.2pt;
      font-weight: 700;
      color: #0f172a;
      border-left: 3.5px solid #b8860b;
      padding-left: 8px;
      margin: 10px 0 6px 0;
    }

    h3.subblock-title {
      font-size: 8.8pt;
      font-weight: 700;
      color: #1e293b;
      margin: 6px 0 3px 0;
    }

    /* COVER PAGE */
    .cover-container {
      background: linear-gradient(135deg, #0c0b09 0%, #1a1814 60%, #201a0e 100%);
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
      margin-top: 36px;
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
      font-size: 24pt;
      font-weight: 800;
      line-height: 1.25;
      color: #ffffff;
      margin-bottom: 14px;
    }

    .cover-title span {
      color: #d4af37;
    }

    .cover-desc {
      font-size: 10pt;
      color: #cbd5e1;
      max-width: 92%;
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
      font-size: 8.8pt;
      color: #f1f5f9;
      font-weight: 600;
    }

    /* CARDS & CONTAINERS */
    .card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 9px 12px;
      margin-bottom: 8px;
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
      gap: 9px;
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
      font-size: 7.3pt;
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
      font-size: 7.8pt;
      margin: 5px 0 8px 0;
    }

    table.custom-table th {
      background: #0f172a;
      color: #ffffff;
      padding: 6px 8px;
      text-align: left;
      font-weight: 600;
      letter-spacing: 0.03em;
    }

    table.custom-table td {
      padding: 4.5px 8px;
      border-bottom: 1px solid #e2e8f0;
      color: #334155;
    }

    table.custom-table tr:nth-child(even) td {
      background: #f8fafc;
    }

    /* CALLOUT BOXES */
    .callout {
      border-radius: 5px;
      padding: 7px 11px;
      margin: 7px 0;
      font-size: 8.3pt;
      display: flex;
      gap: 9px;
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
      margin: 6px 0;
    }

    .flow-step-item {
      display: flex;
      align-items: center;
      gap: 10px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 5px;
      padding: 6.5px 10px;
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
      font-size: 7.8pt;
      font-weight: 800;
      shrink: 0;
    }

    .flow-step-content {
      flex: 1;
      font-size: 8.3pt;
    }

    .flow-step-content strong {
      color: #0f172a;
    }

    /* FEATURE BULLETS */
    ul.feature-list {
      list-style: none;
      padding-left: 0;
      margin: 5px 0;
    }

    ul.feature-list li {
      position: relative;
      padding-left: 13px;
      margin-bottom: 4px;
      font-size: 8.4pt;
      color: #334155;
    }

    ul.feature-list li::before {
      content: '■';
      position: absolute;
      left: 0;
      top: 1px;
      color: #b8860b;
      font-size: 6pt;
    }

    /* MINI UI MOCKUP STYLING */
    .mini-ui {
      background: #11100e;
      color: #f2ead9;
      border-radius: 5px;
      padding: 7px 10px;
      border: 1px solid #2a261e;
      font-family: 'JetBrains Mono', monospace;
      font-size: 7.3pt;
      margin: 6px 0;
    }

    .mini-ui-header {
      display: flex;
      justify-content: space-between;
      color: #d4af37;
      font-weight: 700;
      border-bottom: 1px solid #2a261e;
      padding-bottom: 4px;
      margin-bottom: 5px;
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
        <h1 class="cover-title">PANDUAN OPERASIONAL<br><span>PERENCANAAN &amp; DOKUMEN</span></h1>
        <p class="cover-desc">
          Panduan komprehensif alur kerja, navigasi antarmuka, dan fitur-fitur teknis bagi 
          <strong>Estimator, Quantity Surveyor (QS), Perencana, Arsitek, Legal Kontrak,</strong> dan <strong>Project Manager</strong> 
          dalam menyusun survei lapangan, visualisasi 3D, penawaran desain, kalkulasi Back Up Volume, 
          RAB &amp; RAP Budgeting, kontrak SPK Client &amp; Subcon, hingga penerbitan Berita Acara Serah Terima (BAST I).
        </p>
      </div>

      <div>
        <div class="cover-meta">
          <div class="cover-meta-item">
            <small>Target Pengguna</small>
            <strong>Estimator, QS &amp; Legal Tim</strong>
          </div>
          <div class="cover-meta-item">
            <small>Cakupan Modul</small>
            <strong>Perencanaan &amp; Document</strong>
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
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Overview</span>
        Struktur Modul &amp; Peran Perencana
      </h1>
      <p class="section-subtitle">
        Memahami pilar perencanaan teknik, perhitungan estimasi biaya, dan kekuatan hukum dokumen kontrak DIVES CORP.
      </p>

      <div class="grid-2" style="margin-bottom: 10px;">
        <div class="card card-highlight">
          <h2 class="block-title" style="margin-top: 0;">Posisi Perencana &amp; Legal</h2>
          <p style="font-size: 8.3pt; color: #334155; line-height: 1.5;">
            Bagian Perencanaan adalah perancang pondasi proyek. Akurasi pengukuran di <strong>Data Survey</strong> dan 
            perhitungan volume di <strong>Back Up Volume (BV)</strong> menjadi dasar mutlak pembentukan 
            <strong>RAB &amp; RAP</strong>. Setelah anggaran matang, Bagian Document mengikat seluruh kesepakatan dalam 
            <strong>SPK Client &amp; Subcon</strong> yang memiliki kekuatan hukum mengikat.
          </p>
        </div>

        <div class="card">
          <h2 class="block-title" style="margin-top: 0;">3 Prinsip Utama Perencana</h2>
          <ul class="feature-list" style="margin-top: 2px;">
            <li><strong>Presisi Fisik:</strong> Ukur dimensi riil di lapangan, catat kondisi eksisting tanpa ada yang terlewat.</li>
            <li><strong>Dua Perspektif Biaya:</strong> Bedakan secara tegas antara harga jual (RAB) dan modal kerja (RAP).</li>
            <li><strong>Integritas Dokumen:</strong> SPK dan BAST wajib terkoneksi dengan item pekerjaan yang telah disetujui.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Peta Menu Perencanaan &amp; Document</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 24%;">Nama Menu</th>
            <th style="width: 17%;">Path / Route</th>
            <th style="width: 32%;">Fungsi Utama</th>
            <th style="width: 27%;">Output Dokumen</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Upload HSPK</strong></td>
            <td><code>/upload-hspk</code></td>
            <td>Master data harga satuan pokok kegiatan bahan/upah/alat</td>
            <td>Database AHSP / HSPK Tahunan</td>
          </tr>
          <tr>
            <td><strong>Data Survey</strong></td>
            <td><code>/data-survey</code></td>
            <td>Pencatatan dimensi area, review render 3D, &amp; quotation desain</td>
            <td>Laporan Survey &amp; Penawaran Desain PDF</td>
          </tr>
          <tr>
            <td><strong>Back Up Volume</strong></td>
            <td><code>/bv</code></td>
            <td>Kalkulasi volume pekerjaan berbasis formula dimensi terinci</td>
            <td>Lembar Back Up Volume &amp; Export Excel</td>
          </tr>
          <tr>
            <td><strong>RAB &amp; Budgeting</strong></td>
            <td><code>/rab</code></td>
            <td>Penyusunan RAB (Harga Jual Klien) &amp; RAP (Modal Pelaksanaan)</td>
            <td>File Excel RAB Resmi &amp; RAP Internal</td>
          </tr>
          <tr>
            <td><strong>SPK Client</strong></td>
            <td><code>/spk-client</code></td>
            <td>Surat Perintah Kerja resmi antara Klien dan DIVES CORP.</td>
            <td>Dokumen SPK Client Bermaterai (PDF)</td>
          </tr>
          <tr>
            <td><strong>SPK Subcon</strong></td>
            <td><code>/spk-subcon</code></td>
            <td>Kontrak kerja subkontraktor spesialis berdasarkan pos PO Jasa</td>
            <td>Dokumen SPK Subcon Resmi (PDF)</td>
          </tr>
          <tr>
            <td><strong>Berita Acara (BAST)</strong></td>
            <td><code>/bast</code></td>
            <td>Berita Acara Serah Terima Pertama saat pekerjaan fisik selesai 100%</td>
            <td>Dokumen BAST I Resmi (PDF)</td>
          </tr>
        </tbody>
      </table>

      <h2 class="block-title">Rantai Aliran Data (Data Flow Hierarchy)</h2>
      <div class="card" style="font-size: 8.2pt; background: #fafafa; padding: 8px 10px;">
        <div style="display: flex; justify-content: space-between; align-items: center; text-align: center;">
          <div style="background: #e2e8f0; padding: 5px 8px; border-radius: 4px; width: 15%;">
            <strong style="color: #0f172a; display: block; font-size: 7.8pt;">Data Survey</strong>
            <small style="color: #64748b; font-size: 7pt;">Dimensi Lapangan</small>
          </div>
          <span style="color: #b8860b; font-weight: 800;">➔</span>
          <div style="background: #fef3c7; border: 1px solid #fde047; padding: 5px 8px; border-radius: 4px; width: 17%;">
            <strong style="color: #854d0e; display: block; font-size: 7.8pt;">Back Up Volume</strong>
            <small style="color: #a16207; font-size: 7pt;">Formula PxLxT</small>
          </div>
          <span style="color: #b8860b; font-weight: 800;">➔</span>
          <div style="background: #dbeafe; border: 1px solid #bfdbfe; padding: 5px 8px; border-radius: 4px; width: 18%;">
            <strong style="color: #1e40af; display: block; font-size: 7.8pt;">RAB &amp; RAP</strong>
            <small style="color: #2563eb; font-size: 7pt;">Budget &amp; Margin</small>
          </div>
          <span style="color: #b8860b; font-weight: 800;">➔</span>
          <div style="background: #e0e7ff; border: 1px solid #c7d2fe; padding: 5px 8px; border-radius: 4px; width: 18%;">
            <strong style="color: #3730a3; display: block; font-size: 7.8pt;">SPK Client</strong>
            <small style="color: #4338ca; font-size: 7pt;">Kontrak Hukum</small>
          </div>
          <span style="color: #b8860b; font-weight: 800;">➔</span>
          <div style="background: #dcfce7; border: 1px solid #86efac; padding: 5px 8px; border-radius: 4px; width: 16%;">
            <strong style="color: #166534; display: block; font-size: 7.8pt;">BAST 1</strong>
            <small style="color: #15803d; font-size: 7pt;">Serah Terima Fisik</small>
          </div>
        </div>
      </div>

      <div class="callout callout-info">
        <div class="callout-icon">ℹ️</div>
        <div>
          <strong>Prinsip Imutabilitas:</strong> Setelah SPK Client diterbitkan, volume pekerjaan dan nilai kontrak terkunci otomatis. 
          Setiap penambahan atau pengurangan lingkup pekerjaan hanya dapat dilakukan melalui prosedur <em>Addendum Kontrak</em> resmi di Back Up Volume dan RAB.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 2</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 3: ALUR KERJA TERPADU (WORKFLOW) ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Alur Kerja</span>
        Diagram Alur Kerja Terpadu (End-to-End)
      </h1>
      <p class="section-subtitle">
        Alur sistematis dari inisiasi survei awal, perancangan desain, penawaran harga, legalitas kontrak, hingga serah terima pertama.
      </p>

      <div class="flow-steps">
        <div class="flow-step-item">
          <div class="flow-step-num">1</div>
          <div class="flow-step-content">
            <strong>Tahap 1: Survei Lapangan &amp; Penawaran Desain (Data Survey)</strong><br>
            Tim surveyor mengukur dimensi fisik setiap ruangan (P, L, T, Luasan m²), mencatat analisa kerusakan existing &amp; penanganan, 
            serta mengambil foto dokumentasi (maks 20 foto per area). Jika klien membutuhkan paket desain, buat <em>Design Quotation</em> dan pantau status <em>Hasil Desain 3D</em>.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">2</div>
          <div class="flow-step-content">
            <strong>Tahap 2: Penyusunan Back Up Volume (BV)</strong><br>
            Buka menu <em>Back Up Volume</em> ➔ Buat struktur Group pekerjaan (Persiapan, Sipil, Interior, MEP) ➔ 
            Pilih item pekerjaan dari database HSPK atau Custom ➔ Masukkan rumus dimensi perhitungan volume secara detail ➔ 
            Sistem otomatis menghitung volume total siap tender.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">3</div>
          <div class="flow-step-content">
            <strong>Tahap 3: Penyusunan RAB &amp; RAP Budgeting</strong><br>
            Volume dari BV masuk otomatis ke menu <em>RAB &amp; Budgeting</em> ➔ Atur harga jual, profit margin, overhead &amp; PPN 11% di <strong>Mode RAB</strong> ➔ 
            Pecah rincian bahan, upah, alat, dan subkon di <strong>Mode RAP</strong> ➔ Evaluasi Gross Margin laba kotor ➔ Export Excel resmi.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">4</div>
          <div class="flow-step-content">
            <strong>Tahap 4: Penerbitan Kontrak Utama (SPK Client)</strong><br>
            Setelah RAB disepakati Klien, buka menu <em>SPK Client</em> ➔ Tarik data otomatis dari RAB ➔ 
            Isi identitas hukum Pihak Pertama (Klien) &amp; Kedua (DIVES CORP.) ➔ Atur durasi hari kerja &amp; jadwal ➔ 
            Tetapkan skema termin pembayaran (DP, Termin 1..N, Retensi 5%) ➔ Terbitkan SPK &amp; Cetak PDF resmi bertanda tangan.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">5</div>
          <div class="flow-step-content">
            <strong>Tahap 5: Pengikatan Subkontraktor Spesialis (SPK Subcon)</strong><br>
            Buka menu <em>SPK Subcon</em> untuk mengikat mandor/subkon yang mengerjakan pos spesifik (misal: Baja WF, Plafond Akustik, MEP) ➔ 
            Tarik data dari pos PO Jasa ➔ Tetapkan klausul garansi, penalti keterlambatan, dan termin ➔ Terbitkan SPK Subcon.
          </div>
        </div>

        <div class="flow-step-item">
          <div class="flow-step-num">6</div>
          <div class="flow-step-content">
            <strong>Tahap 6: Berita Acara Serah Terima Pertama (BAST I)</strong><br>
            Setelah pelaksanaan fisik lapangan mencapai 100% (Join Opname selesai penuh), buka menu <em>Berita Acara (BAST)</em> ➔ 
            Tautkan ke SPK Client aktif ➔ Masukkan tanggal serah terima fisik ➔ Terbitkan BAST 1 sebagai penanda pengalihan penguasaan hasil proyek ke Klien &amp; mulainya masa garansi/retensi.
          </div>
        </div>
      </div>

      <h2 class="block-title">Matriks Tanggung Jawab &amp; Output Kerja</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 20%;">Peran Tim</th>
            <th style="width: 30%;">Aktivitas di Aplikasi</th>
            <th style="width: 25%;">Modul Utama</th>
            <th style="width: 25%;">Validasi Sukses</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Surveyor / Drafter</strong></td>
            <td>Input dimensi ruangan, analisa existing &amp; upload foto survey</td>
            <td>Data Survey</td>
            <td>Laporan Survey PDF Terverifikasi</td>
          </tr>
          <tr>
            <td><strong>Quantity Surveyor (QS)</strong></td>
            <td>Membuat breakdown group pekerjaan &amp; input formula volume</td>
            <td>Back Up Volume</td>
            <td>Volume terhitung presisi &amp; sinkron</td>
          </tr>
          <tr>
            <td><strong>Cost Estimator</strong></td>
            <td>Menetapkan AHSP, breakdown bahan/upah/alat, margin laba</td>
            <td>RAB &amp; Budgeting</td>
            <td>Gross Margin &gt; Target Perusahaan</td>
          </tr>
          <tr>
            <td><strong>Legal &amp; Contract</strong></td>
            <td>Verifikasi identitas pihak, jadwal, termin &amp; terbitkan kontrak</td>
            <td>SPK Client &amp; Subcon</td>
            <td>SPK Diterbitkan resmi bertanda tangan</td>
          </tr>
          <tr>
            <td><strong>Project Manager</strong></td>
            <td>Review akhir kelayakan teknis &amp; mengesahkan BAST 1</td>
            <td>BAST Page</td>
            <td>Dokumen BAST 1 siap ditandatangani</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 3</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 4: MASTER DATA HSPK & KATEGORI PEKERJAAN ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Master Data</span>
        Upload HSPK &amp; Kategori Pekerjaan
      </h1>
      <p class="section-subtitle">
        Pondasi standardisasi harga satuan bahan, upah, alat, serta klasifikasi kategori pekerjaan perusahaan.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.3pt; color: #451a03;">
          <strong>Tujuan Modul:</strong> Mengeliminasi selisih harga dan perhitungan manual dengan menyediakan database 
          <strong>HSPK (Harga Satuan Pokok Kegiatan)</strong> dan <strong>AHSP (Analisa Harga Satuan Pekerjaan)</strong> 
          resmi berbasis tahun dan wilayah, sehingga saat harga pasar berubah, sistem tetap terkontrol secara terpusat.
        </div>
      </div>

      <h2 class="block-title">Fitur-Fitur Upload HSPK (<code>/upload-hspk</code>)</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">1. Import Multi-Format (PDF &amp; Excel)</h3>
          <ul class="feature-list">
            <li>Mendukung file buku tarif HSPK resmi dari Dinas PUPR atau standar internal DIVES CORP.</li>
            <li>Parser otomatis membaca kode AHSP, uraian pekerjaan, koefisien bahan, upah tenaga kerja, dan sewa alat.</li>
            <li>Validasi status upload: <em>SUCCESS, PARTIAL,</em> atau <em>FAILED</em> dengan log error baris per baris.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">2. Manajemen Periode &amp; Wilayah</h3>
          <ul class="feature-list">
            <li>Pemisahan periode tarif (misal: <em>HSPK Surabaya 2025, HSPK Jakarta 2026</em>).</li>
            <li>Setiap proyek dapat memilih periode HSPK mana yang dijadikan rujukan perhitungan biaya.</li>
            <li>Mendukung update berkala tanpa merusak data proyek yang telah selesai terdahulu.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Manajemen Kategori Pekerjaan (<code>/work-categories</code>)</h2>
      <p style="font-size: 8.2pt; color: #475569; margin-bottom: 5px;">
        Sistem mengelompokkan seluruh item pekerjaan ke dalam struktur hierarki dua tingkat:
      </p>

      <div class="grid-2" style="margin-bottom: 8px;">
        <div class="card" style="background: #eff6ff; border: 1px solid #bfdbfe;">
          <h3 class="subblock-title" style="color: #1e40af;">Level 1: Label Utama (Kategori)</h3>
          <p style="font-size: 8pt; color: #1e3a8a; line-height: 1.4;">
            Klasifikasi divisi pekerjaan besar:
          </p>
          <ul class="feature-list" style="margin-top: 3px;">
            <li><strong>SIPIL / STRUKTUR:</strong> Pondasi, beton bertulang, pasangan bata, atap.</li>
            <li><strong>INTERIOR:</strong> Partisi gypsum, backdrop, wallpanel, furniture built-in.</li>
            <li><strong>MEP:</strong> Elektrikal, plumbing, tata udara (AC), fire protection.</li>
            <li><strong>GENERAL:</strong> Biaya umum, mobilisasi, pembersihan akhir.</li>
          </ul>
        </div>

        <div class="card" style="background: #fdf4ff; border: 1px solid #f0abfc;">
          <h3 class="subblock-title" style="color: #86198f;">Level 2: Sub Label (Subkategori)</h3>
          <p style="font-size: 8pt; color: #701a75; line-height: 1.4;">
            Rincian spesifik teknis di bawah divisi:
          </p>
          <ul class="feature-list" style="margin-top: 3px;">
            <li><em>Interior ➔ Finishing Lantai (Vinyl, Parquet, Homogeneous Tile).</em></li>
            <li><em>Interior ➔ Plafond (Gypsum Drop Ceiling, Akustik, Kisi-kisi Kayu).</em></li>
            <li><em>Interior ➔ Custom Furniture (Kitchen Set, Wardrobe, Reception Desk).</em></li>
            <li><em>MEP ➔ Titik Lampu &amp; Saklar, Stop Kontak Tenaga.</em></li>
          </ul>
        </div>
      </div>

      <div class="callout callout-gold">
        <div class="callout-icon">💡</div>
        <div>
          <strong>Manfaat Bagi Tim:</strong> Pembagian Label Utama dan Sub Label ini dipakai secara konsisten mulai dari 
          <strong>Back Up Volume ➔ RAB ➔ PO Jasa ➔ Time Schedule ➔ Join Opname</strong>, memudahkan filtering progres harian per mandor atau divisi.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 4</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 5: MODUL DATA SURVEY & DESAIN 3D ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 1</span>
        Data Survey, Desain 3D &amp; Quotation
      </h1>
      <p class="section-subtitle">
        Pencatatan data fisik eksisting lapangan, manajemen visualisasi render 3D, dan penawaran biaya desain ke klien.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.3pt; color: #451a03;">
          <strong>Gerbang Pertama Proyek:</strong> Data Survey adalah titik awal seluruh perhitungan teknis. 
          Kesalahan mencatat dimensi atau tidak mendokumentasikan kondisi fisik eksisting dapat berakibat fatal pada pembengkakan biaya (loss) di tahap pelaksanaan.
        </div>
      </div>

      <h2 class="block-title">Tab 1: Data Survey Lapangan (Area by Area)</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">Perekaman Dimensi Area &amp; Ruangan</h3>
          <ul class="feature-list">
            <li>Pengelompokan per nama area (misal: <em>Foyer, R. Tamu, Toilet Utama, Pantry</em>).</li>
            <li>Tabel dimensi detail: <strong>Keterangan, Panjang (m), Lebar (m), Tinggi (m), Luasan (m²)</strong>.</li>
            <li>Catatan analisa teknis kondisi dinding, elevasi lantai, dan instalasi eksisting.</li>
            <li>Rekomendasi penanganan teknis dan catatan material khusus yang dibutuhkan.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">Dokumentasi Foto Eksisting (Hingga 20 Foto)</h3>
          <ul class="feature-list">
            <li>Fitur multi-upload foto kondisi lapangan sebelum pekerjaan dimulai.</li>
            <li>Kompresi gambar otomatis di browser agar upload cepat dan hemat bandwidth.</li>
            <li>Setiap area dilengkapi <strong>Caption Foto</strong> untuk menjelaskan kondisi visual.</li>
            <li>Tombol <strong>Download Laporan Survey PDF</strong> siap kirim ke klien atau arsip kantor.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Tab 2: Hasil Desain 3D (Arsitektur &amp; Interior)</h2>
      <p style="font-size: 8.2pt; color: #475569; margin-bottom: 5px;">
        Memantau tahapan persetujuan gambar 3D render dari tim arsitek/desainer ke klien:
      </p>
      <div class="grid-4" style="margin-bottom: 8px;">
        <div class="card" style="text-align: center; padding: 6px;">
          <span class="badge badge-gray">NOT_STARTED</span>
          <p style="font-size: 7.5pt; color: #64748b; margin-top: 3px;">Drafting gambar</p>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <span class="badge badge-gold">IN_PROGRESS</span>
          <p style="font-size: 7.5pt; color: #ca8a04; margin-top: 3px;">Proses rendering</p>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <span class="badge badge-purple">REVIEW / REVISION</span>
          <p style="font-size: 7.5pt; color: #7e22ce; margin-top: 3px;">Feedback owner</p>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <span class="badge badge-green">FINAL</span>
          <p style="font-size: 7.5pt; color: #16a34a; margin-top: 3px;">Disetujui untuk RAB</p>
        </div>
      </div>

      <h2 class="block-title">Tab 3: Penawaran Desain (Design Quotation)</h2>
      <div class="card" style="background: #fbf8ed; border: 1px solid #f2e2b0;">
        <h3 class="subblock-title" style="color: #714e04; margin-top: 0;">Penerbitan Surat Penawaran Biaya Jasa Desain:</h3>
        <ul class="feature-list" style="margin-top: 2px;">
          <li>Mengambil total luasan lantai dari seluruh area survey secara otomatis.</li>
          <li>Menetapkan tarif desain per meter persegi (Rp/m²) atau paket lumsum.</li>
          <li>Mengatur termin penagihan jasa desain (misal: DP 30%, Render 3D 50%, Gambar Kerja 20%).</li>
          <li>Generate PDF resmi <strong>Surat Penawaran Biaya Desain DIVES CORP.</strong> lengkap dengan nomor penawaran, klausul revisi, dan rekening bank resmi.</li>
        </ul>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 5</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 6: MODUL BACK UP VOLUME (BV) ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 2</span>
        Back Up Volume (BV) - Pengukuran Presisi
      </h1>
      <p class="section-subtitle">
        Perhitungan kuantitas volume pekerjaan berbasis formula dimensi matematis terinci sebagai data input RAB.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.3pt; color: #451a03;">
          <strong>Fungsi Krusial Quantity Surveyor (QS):</strong> Back Up Volume adalah dokumen pembuktian angka. 
          Setiap angka volume yang muncul di penawaran klien harus memiliki jejak hitungan formula di Back Up Volume untuk dipertanggungjawabkan saat audit maupun opname bersama.
        </div>
      </div>

      <h2 class="block-title">Struktur Hirarki Group Pekerjaan</h2>
      <div class="mini-ui">
        <div class="mini-ui-header">
          <span>📁 STRUKTUR GROUP &amp; SUB-GROUP BV</span>
          <span class="mini-ui-tag">[LABEL: INTERIOR]</span>
        </div>
        <div class="mini-ui-row" style="color: #d4af37; font-weight: bold;">
          <span>GROUP I. PEKERJAAN PERSIAPAN &amp; BONGKARAN</span>
          <span>SUBTOTAL: Rp 12.450.000</span>
        </div>
        <div class="mini-ui-row" style="padding-left: 14px;">
          <span>├── Item 1.1: Bongkaran dinding partisi lama (P: 12.0m x T: 3.2m) = 38.40 m²</span>
        </div>
        <div class="mini-ui-row" style="color: #d4af37; font-weight: bold; border-top: 1px dashed #333; margin-top: 4px; padding-top: 4px;">
          <span>GROUP II. PEKERJAAN PARTISI &amp; WALLPANEL</span>
          <span>SUBTOTAL: Rp 84.200.000</span>
        </div>
        <div class="mini-ui-row" style="padding-left: 14px;">
          <span>├── Item 2.1: Rangka Hollow 40x40 + Gypsum Board 9mm 2 sisi (Formula Terlampir) = 112.50 m²</span>
        </div>
        <div class="mini-ui-row" style="padding-left: 14px;">
          <span>└── Item 2.2: Wallpanel Fin. HPL Woodgrain Natural (P: 8.5m x T: 3.0m) = 25.50 m²</span>
        </div>
      </div>

      <h2 class="block-title">Fitur-Fitur Utama Back Up Volume</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">1. Formula Perhitungan Multidimensi</h3>
          <ul class="feature-list">
            <li>Mendukung baris formula dimensi (Panjang, Lebar, Tinggi, Tebal, Faktor Pengali/Pengurang).</li>
            <li>Dapat menghitung volume bertahap (misal: luas kotor dikurangi bukaan pintu dan jendela).</li>
            <li>Hasil perhitungan otomatis meng-update total volume item pekerjaan.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">2. Pemilihan Item HSPK vs Custom</h3>
          <ul class="feature-list">
            <li><strong>Item HSPK:</strong> Mengambil kode pekerjaan AHSP yang telah terdaftar di database HSPK proyek.</li>
            <li><strong>Item Custom:</strong> Membuat item spesifikasi baru untuk pekerjaan custom interior yang tidak ada di standar HSPK pemerintah.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">3. Panel Riwayat &amp; Undo (History)</h3>
          <ul class="feature-list">
            <li>Setiap penambahan, pengubahan formula, atau penghapusan item tercatat dalam log riwayat.</li>
            <li>Fitur tombol <strong>Undo</strong> untuk mengembalikan perubahan jika terjadi kesalahan perhitungan oleh user.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">4. Ekspor Excel &amp; Navigasi ke RAB</h3>
          <ul class="feature-list">
            <li>Tombol <strong>Export Excel BV</strong> untuk menghasilkan file format Excel lengkap dengan sheet formula perhitungan.</li>
            <li>Tombol <strong>Lanjut ke RAB &amp; Budgeting</strong> untuk langsung mentransfer volume kerja ke modul pembiayaan.</li>
          </ul>
        </div>
      </div>

      <div class="callout callout-warning">
        <div class="callout-icon">⚠️</div>
        <div>
          <strong>Peringatan QS:</strong> Jangan mengubah satuan pengukuran (m¹, m², m³, kg, ls) sembarangan pada item yang terhubung dengan HSPK, 
          karena koefisien analisa harga satuan bahan dan upah di modul RAB akan otomatis menyesuaikan dengan satuan yang dipilih di BV.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 6</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 7: MODUL RAB & BUDGETING ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 3</span>
        RAB &amp; RAP Budgeting (Komersial vs Biaya Riil)
      </h1>
      <p class="section-subtitle">
        Penyusunan Rencana Anggaran Biaya (RAB Penawaran Klien) dan Rencana Anggaran Pelaksanaan (RAP Modal Kerja Internal).
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.3pt; color: #451a03;">
          <strong>Dua Sisi Mata Uang Finansial:</strong> DIVES CORP. menerapkan sistem dual-budgeting ketat. 
          <strong>RAB</strong> adalah apa yang kita tagihkan ke klien; <strong>RAP</strong> adalah pagu biaya riil lapangan. 
          Selisih antara RAB dan RAP menentukan margin keuntungan perusahaan.
        </div>
      </div>

      <h2 class="block-title">Perbandingan Dua Mode Budgeting</h2>
      <div class="grid-2" style="margin-bottom: 8px;">
        <div class="card" style="background: #eff6ff; border: 1px solid #bfdbfe;">
          <h3 class="subblock-title" style="color: #1e40af;">MODE RAB (Perspektif Klien / Penawaran)</h3>
          <ul class="feature-list" style="margin-top: 3px;">
            <li>Menampilkan Harga Satuan Pekerjaan Resmi (AHSP) yang ditawarkan ke Klien.</li>
            <li>Memuat persentase <strong>Overhead Kantor</strong> dan <strong>Profit Margin</strong> yang diizinkan.</li>
            <li>Perhitungan otomatis pajak pertambahan nilai (<strong>PPN 11%</strong>).</li>
            <li>Format tabel siap ditandatangani untuk lampiran kontrak SPK Client.</li>
          </ul>
        </div>

        <div class="card" style="background: #f0fdf4; border: 1px solid #bbf7d0;">
          <h3 class="subblock-title" style="color: #166534;">MODE RAP (Perspektif Pelaksanaan / Internal)</h3>
          <ul class="feature-list" style="margin-top: 3px;">
            <li>Menampilkan modal kerja riil yang dipecah per 4 pos biaya:
              <br>• <strong>Pos Bahan (Material):</strong> Plafon anggaran belanja Purchasing.
              <br>• <strong>Pos Upah (Tenaga):</strong> Plafon kontrak mandor di PO Jasa.
              <br>• <strong>Pos Alat:</strong> Sewa scafolding, genset, alat ukur.
              <br>• <strong>Pos Subkon:</strong> Paket pekerjaan pihak ketiga.
            </li>
            <li>Pagu anggaran RAP mengunci pengeluaran agar proyek tidak rugi.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Pengaturan Overhead &amp; Analisis Profitabilitas</h2>
      <div class="grid-3" style="margin-bottom: 8px;">
        <div class="card" style="text-align: center; padding: 6px;">
          <small style="color: #64748b;">NILAI TOTAL RAB</small>
          <div style="font-size: 11.5pt; font-weight: 800; color: #0f172a;">Harga Jual Klien</div>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <small style="color: #ca8a04;">NILAI TOTAL RAP</small>
          <div style="font-size: 11.5pt; font-weight: 800; color: #ca8a04;">Pagu Modal Kerja</div>
        </div>
        <div class="card" style="text-align: center; padding: 6px;">
          <small style="color: #16a34a;">ESTIMASI GROSS MARGIN</small>
          <div style="font-size: 11.5pt; font-weight: 800; color: #16a34a;">% Selisih Laba Kotor</div>
        </div>
      </div>

      <h2 class="block-title">Fitur Ekspor Laporan Resmi</h2>
      <div class="flow-steps">
        <div class="flow-step-item">
          <div class="flow-step-num">A</div>
          <div class="flow-step-content">
            <strong>Export Excel RAB (Client Format):</strong> Lembar rekapitulasi dan rincian harga satuan tanpa membocorkan komponen modal kerja untuk dikirim ke owner.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">B</div>
          <div class="flow-step-content">
            <strong>Export Excel RAP (Internal Management):</strong> Lembar analisa biaya riil per pos bahan, upah, alat untuk pegangan Project Manager dan Finance.
          </div>
        </div>
      </div>

      <div class="callout callout-info">
        <div class="callout-icon">💡</div>
        <div>
          <strong>Integrasi ke Modul Pelaksanaan:</strong> Angka pos upah di RAP inilah yang menjadi rujukan perbandingan 
          warna <em>Volume Tone</em> (hijau/kuning/merah) saat pelaksana membuat <strong>PO Jasa Mandor</strong> di Bagian Pelaksanaan.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 7</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 8: MODUL DOKUMEN SPK CLIENT ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 4</span>
        SPK Client (Surat Perintah Kerja Kontrak Utama)
      </h1>
      <p class="section-subtitle">
        Penerbitan surat perjanjian kerja sama formal antara Klien/Owner dan Kontraktor Pelaksana DIVES CORP.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.3pt; color: #451a03;">
          <strong>Payung Hukum Utama:</strong> SPK Client adalah induk dari seluruh aktivitas proyek. 
          Tanpa adanya nomor SPK Client yang terbit resmi, Bagian Finance tidak dapat mencairkan penagihan termin dan 
          Bagian Pelaksanaan tidak dapat menerbitkan dokumen <strong>BAST 1</strong> maupun <strong>BAST 2</strong>.
        </div>
      </div>

      <h2 class="block-title">Anatomi &amp; Pengisian Formulir SPK Client</h2>
      <div class="grid-2">
        <div class="card">
          <h3 class="subblock-title">1. Identitas Para Pihak (Legal Parties)</h3>
          <ul class="feature-list">
            <li><strong>PIHAK PERTAMA (Pemberi Tugas / Klien):</strong> Nama direktur/owner, nama perusahaan, NIK/NPWP, alamat korespondensi, dan nomor kontak.</li>
            <li><strong>PIHAK KEDUA (Kontraktor Pelaksana):</strong> Data resmi PT. DIVES CORP., alamat kantor, dan nama perwakilan bertanda tangan.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">2. Nilai Kontrak &amp; Lingkup Pekerjaan</h3>
          <ul class="feature-list">
            <li>Menarik otomatis daftar item pekerjaan dan total nominal dari <strong>RAB yang disetujui</strong>.</li>
            <li>Opsi pemilihan item selektif jika proyek dikerjakan secara bertahap (multi-fase).</li>
            <li>Total nilai kontrak mengunci angka kesepakatan akhir (termasuk pajak).</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">3. Jadwal &amp; Waktu Pelaksanaan</h3>
          <ul class="feature-list">
            <li>Input <strong>Durasi Pelaksanaan (Hari Kalender)</strong>.</li>
            <li>Input <strong>Tanggal Mulai Pekerjaan</strong> dan <strong>Tanggal Selesai Pekerjaan</strong>.</li>
            <li>Jadwal ini menjadi patokan batas keterlambatan dan perhitungan denda penalti keterlambatan per mil/hari.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">4. Skema Termin Pembayaran &amp; Retensi</h3>
          <ul class="feature-list">
            <li>Penyusunan tahapan pembayaran: <em>Down Payment (DP), Termin 1, Termin 2, Termin Pelunasan</em>.</li>
            <li>Pengaturan persentase <strong>Retensi Garansi (biasanya 5%)</strong> yang ditahan selama masa pemeliharaan.</li>
            <li>Total alokasi termin + retensi wajib bernilai tepat <strong>100.00%</strong> agar tombol terbitkan aktif.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Status Siklus SPK Client</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 25%;">Status Kontrak</th>
            <th style="width: 35%;">Arti Kondisi</th>
            <th style="width: 40%;">Aksi &amp; Dampak Sistem</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><span class="badge badge-gray">DRAFT</span></td>
            <td>Dokumen sedang disusun oleh tim legal/QS</td>
            <td>Masih bisa diedit rincian pihak, nilai, dan terminnya</td>
          </tr>
          <tr>
            <td><span class="badge badge-green">DITERBITKAN</span></td>
            <td>SPK resmi terbit dengan nomor kontrak sah</td>
            <td><strong>Cetak PDF Bermaterai</strong>, membuka akses BAST dan penagihan Finance</td>
          </tr>
          <tr>
            <td><span class="badge badge-red">DIBATALKAN</span></td>
            <td>Proyek dibatalkan oleh pihak klien/manajemen</td>
            <td>Seluruh aktivitas pengadaan dan penagihan dibekukan</td>
          </tr>
        </tbody>
      </table>

      <div class="callout callout-success">
        <div class="callout-icon">📄</div>
        <div>
          <strong>Cetak Dokumen PDF Resmi SPK Client:</strong> Sistem men-generate kontrak resmi format elegan 
          lengkap dengan pasal-pasal perjanjian standar jasa konstruksi, ruang lingkup, jadwal, sanksi keterlambatan, 
          dan kolom tanda tangan kedua belah pihak di atas meterai Rp 10.000.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 8</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 9: MODUL SPK SUBCON & BAST I ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Modul 5 &amp; 6</span>
        SPK Subcon &amp; Berita Acara Serah Terima (BAST 1)
      </h1>
      <p class="section-subtitle">
        Pengikatan subkontraktor spesialis dan pengesahan serah terima fisik pertama pekerjaan proyek.
      </p>

      <div class="card card-highlight">
        <div style="font-size: 8.3pt; color: #451a03;">
          <strong>Pengendalian Risiko Mandor &amp; Serah Terima:</strong> SPK Subcon memastikan subkontraktor bertanggung jawab penuh atas kualitas pekerjaannya. 
          Sementara BAST 1 adalah titik tonggak berhentinya masa konstruksi dan dimulainya masa pemeliharaan (retensi).
        </div>
      </div>

      <h2 class="block-title">Modul SPK Subcon (<code>/spk-subcon</code>)</h2>
      <div class="grid-2" style="margin-bottom: 8px;">
        <div class="card">
          <h3 class="subblock-title">Dasar Penerbitan dari PO Jasa</h3>
          <ul class="feature-list">
            <li>Menghubungkan item pekerjaan dari modul <em>Kelola Jasa (PO Jasa)</em> ke dalam kontrak hukum resmi.</li>
            <li>Menetapkan nama mandor/vendor subkon terdaftar sebagai Pihak Kedua.</li>
            <li>Mencantumkan nominal upah borongan dan rincian volume yang wajib diselesaikan.</li>
          </ul>
        </div>

        <div class="card">
          <h3 class="subblock-title">Klausul Perlindungan Kontraktor</h3>
          <ul class="feature-list">
            <li>Klausul denda keterlambatan per hari jika melewati batas durasi SPK.</li>
            <li>Kewajiban perbaikan cacat mutu tanpa biaya tambahan selama masa pelaksanaan.</li>
            <li>Ketentuan pembayaran bertahap berbasis hasil opname riil lapangan.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Modul Berita Acara Serah Terima Pertama (BAST 1 - <code>/bast</code>)</h2>
      <p style="font-size: 8.2pt; color: #475569; margin-bottom: 5px;">
        Diterbitkan ketika seluruh pekerjaan konstruksi fisik di lapangan telah mencapai <strong>100%</strong>:
      </p>

      <div class="flow-steps">
        <div class="flow-step-item">
          <div class="flow-step-num">1</div>
          <div class="flow-step-content">
            <strong>Verifikasi Prasyarat:</strong> Proyek wajib telah memiliki nomor <strong>SPK Client aktif</strong> dan akumulasi bobot fisik di Join Opname telah mencapai 100%.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">2</div>
          <div class="flow-step-content">
            <strong>Pengisian Formulir BAST:</strong> Klik <em>Buat BAST</em> ➔ Pilih nomor SPK rujukan ➔ Masukkan nomor surat BAST, tanggal serah terima, nama penandatangan wakil owner &amp; direksi kontraktor.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">3</div>
          <div class="flow-step-content">
            <strong>Upload Lampiran Bukti:</strong> Lampirkan foto kondisi hasil akhir serah terima dan resume laporan akhir opname.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">4</div>
          <div class="flow-step-content">
            <strong>Generate PDF BAST I:</strong> Unduh dokumen PDF resmi BAST 1 untuk penandatanganan basah bersama Klien. Terbitnya BAST 1 menandai dimulainya <em>Masa Retensi/Pemeliharaan</em>.
          </div>
        </div>
      </div>

      <div class="callout callout-info">
        <div class="callout-icon">🔄</div>
        <div>
          <strong>Keterkaitan BAST 1 ke Modul Complain:</strong> Setelah BAST 1 ditandatangani, jika terdapat komplain atau cacat minor, 
          pelaksana akan mencatatnya di modul <strong>Complain (Defect List)</strong>. Setelah masa pemeliharaan berakhir dan seluruh defect diperbaiki tuntas, barulah diterbitkan <strong>BAST 2</strong> untuk mencairkan dana retensi.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 9</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 10: SOP, INTEGRASI & FAQ ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Panduan Pengguna • Bagian Perencanaan &amp; Document</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">SOP &amp; Checklist</span>
        SOP, Integrasi Finansial &amp; FAQ
      </h1>
      <p class="section-subtitle">
        Prosedur kontrol kualitas data perencanaan, gerbang validasi antar-divisi, dan jawaban atas kendala teknis.
      </p>

      <div class="grid-2" style="margin-bottom: 8px;">
        <div class="card">
          <h2 class="block-title" style="margin-top: 0;">Hubungan ke Bagian Pelaksanaan</h2>
          <ul class="feature-list" style="margin-top: 3px;">
            <li>Item pekerjaan RAP menjadi acuan penyusunan <strong>Time Schedule &amp; Kurva S</strong>.</li>
            <li>Anggaran pos upah RAP menjadi batas plafon pembuatan <strong>PO Jasa Mandor</strong>.</li>
            <li>Anggaran pos bahan RAP menjadi batas pembelian di <strong>PO Material Purchasing</strong>.</li>
          </ul>
        </div>

        <div class="card">
          <h2 class="block-title" style="margin-top: 0;">Hubungan ke Bagian Finance</h2>
          <ul class="feature-list" style="margin-top: 3px;">
            <li>SPK Client yang diterbitkan memicu pembuatan draft <strong>Invoice Penjualan (Termin)</strong>.</li>
            <li>Retensi yang disepakati di SPK dicatat sebagai piutang retensi di neraca Finance.</li>
            <li>Dokumen BAST 1 menjadi lampiran penagihan termin 95% atau serah terima fisik.</li>
          </ul>
        </div>
      </div>

      <h2 class="block-title">Checklist Verifikasi Pra-Terbit Kontrak (Pre-Publish Checklist)</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 25%;">Item Pemeriksaan</th>
            <th style="width: 50%;">Kriteria Validasi yang Wajib Terpenuhi</th>
            <th style="width: 25%;">Status Verifikasi</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Kesesuaian Volume BV</strong></td>
            <td>Seluruh angka volume di BV memiliki rumus perhitungan dan sesuai gambar kerja/survey</td>
            <td><span class="badge badge-green">Wajib Lulus</span></td>
          </tr>
          <tr>
            <td><strong>Evaluasi Margin RAP</strong></td>
            <td>Gross Margin RAB vs RAP memenuhi target minimal profitabilitas perusahaan (&gt; 15-25%)</td>
            <td><span class="badge badge-gold">Approval PM</span></td>
          </tr>
          <tr>
            <td><strong>Total Termin SPK</strong></td>
            <td>Penjumlahan persentase seluruh termin + retensi pemeliharaan tepat bernilai 100.00%</td>
            <td><span class="badge badge-green">Kunci Sistem</span></td>
          </tr>
          <tr>
            <td><strong>Legalitas Pihak</strong></td>
            <td>Nama, NIK/NPWP, dan alamat Klien telah diverifikasi sesuai kartu identitas resmi</td>
            <td><span class="badge badge-blue">Legal Check</span></td>
          </tr>
        </tbody>
      </table>

      <h2 class="block-title">Tanya Jawab Teknis (FAQ)</h2>
      <div class="card" style="margin-bottom: 5px; padding: 5px 9px;">
        <strong style="color: #0f172a; font-size: 8.2pt;">Q1: Mengapa tombol "Terbitkan SPK" tidak bisa diklik?</strong>
        <p style="font-size: 7.8pt; color: #475569; margin-top: 2px;">
          <strong>Jawab:</strong> Periksa kembali identitas Pihak Pertama &amp; Kedua (tidak boleh kosong), durasi hari kerja &amp; tanggal jadwal, 
          serta total persentase termin + retensi. Jika totalnya bukan 100%, tombol tidak akan aktif demi mencegah kesalahan nominal kontrak.
        </p>
      </div>

      <div class="card" style="margin-bottom: 5px; padding: 5px 9px;">
        <strong style="color: #0f172a; font-size: 8.2pt;">Q2: Bagaimana cara melakukan addendum pekerjaan tambah/kurang di tengah jalan?</strong>
        <p style="font-size: 7.8pt; color: #475569; margin-top: 2px;">
          <strong>Jawab:</strong> Buat Group baru di Back Up Volume dengan keterangan <em>"Addendum I"</em>, masukkan item pekerjaan tambah/kurang, 
          perbarui di modul RAB, kemudian terbitkan SPK Addendum resmi di modul SPK Client.
        </p>
      </div>

      <div class="callout callout-gold" style="margin-top: 6px;">
        <div class="callout-icon">⭐</div>
        <div>
          <strong>Kunci Kemenangan Kontraktor:</strong> Perencanaan yang matang adalah separuh dari kemenangan proyek. 
          Dengan data yang presisi dan kontrak yang kuat, kita menjamin profitabilitas dan reputasi prima DIVES CORP.!
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Standar Operasional Prosedur Perencanaan &amp; Document</div>
      <div>Halaman 10 • Selesai</div>
    </div>
  </div>

</body>
</html>
`;

  const outputPath = path.resolve('c:/KERJAAN/Project/Panduan_Perencanaan_dan_Document_DIVES_CORP.pdf');
  const artifactPath = path.resolve('C:/Users/MSI63/.gemini/antigravity-ide/brain/b6661c35-11a1-4b99-9c69-0866cff58a2e/Panduan_Perencanaan_dan_Document_DIVES_CORP.pdf');

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setContent(htmlContent, { waitUntil: 'networkidle0' });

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

  console.log('PDF Perencanaan & Document berhasil disimpan di:', outputPath);

  fs.copyFileSync(outputPath, artifactPath);
  console.log('PDF Perencanaan & Document berhasil disalin ke artifacts:', artifactPath);

  await browser.close();
  console.log('Selesai dengan sukses!');
}

generateManual().catch(err => {
  console.error('Terjadi error:', err);
  process.exit(1);
});
