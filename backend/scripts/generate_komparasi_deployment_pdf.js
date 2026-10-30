const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

async function generateComparisonPdf() {
  console.log('Memulai pembuatan PDF Komparasi Deployment DIVES CORP...');

  const htmlContent = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Analisis &amp; Komparasi Infrastruktur Deployment - DIVES CORP</title>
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
      font-size: 9pt;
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
      font-size: 7.8pt;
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
      font-size: 7.8pt;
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
      font-size: 10pt;
      font-weight: 700;
      color: #0f172a;
      border-left: 3.5px solid #b8860b;
      padding-left: 8px;
      margin: 10px 0 6px 0;
    }

    h3.subblock-title {
      font-size: 8.6pt;
      font-weight: 700;
      color: #1e293b;
      margin: 5px 0 3px 0;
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
      font-size: 23pt;
      font-weight: 800;
      line-height: 1.25;
      color: #ffffff;
      margin-bottom: 14px;
    }

    .cover-title span {
      color: #d4af37;
    }

    .cover-desc {
      font-size: 9.8pt;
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
      padding: 8px 11px;
      margin-bottom: 8px;
    }

    .card-highlight {
      background: #fffdf5;
      border: 1px solid #f2e2b0;
    }

    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 9px;
    }

    .grid-3 {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 8px;
    }

    .grid-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 7px;
    }

    /* BADGES */
    .badge {
      display: inline-block;
      padding: 1.5px 6px;
      border-radius: 4px;
      font-size: 7pt;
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
      font-size: 7.6pt;
      margin: 5px 0 8px 0;
    }

    table.custom-table th {
      background: #0f172a;
      color: #ffffff;
      padding: 5.5px 7px;
      text-align: left;
      font-weight: 600;
      letter-spacing: 0.02em;
    }

    table.custom-table td {
      padding: 4.5px 7px;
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
      font-size: 8.2pt;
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

    /* FEATURE BULLETS */
    ul.feature-list {
      list-style: none;
      padding-left: 0;
      margin: 4px 0;
    }

    ul.feature-list li {
      position: relative;
      padding-left: 12px;
      margin-bottom: 3.5px;
      font-size: 8.2pt;
      color: #334155;
    }

    ul.feature-list li::before {
      content: '■';
      position: absolute;
      left: 0;
      top: 1px;
      color: #b8860b;
      font-size: 5.5pt;
    }

    /* STEP FLOW BOXES */
    .flow-steps {
      display: flex;
      flex-direction: column;
      gap: 5px;
      margin: 5px 0;
    }

    .flow-step-item {
      display: flex;
      align-items: center;
      gap: 9px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 5px;
      padding: 5.5px 9px;
    }

    .flow-step-num {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: #0f172a;
      color: #d4af37;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 7.5pt;
      font-weight: 800;
      shrink: 0;
    }

    .flow-step-content {
      flex: 1;
      font-size: 8pt;
    }

    .flow-step-content strong {
      color: #0f172a;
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
        <div class="cover-badge">Analisis &amp; Rekomendasi Infrastruktur • 2026</div>
        <h1 class="cover-title">STUDI KOMPARASI<br><span>METODE DEPLOYMENT SERVER</span></h1>
        <p class="cover-desc">
          Laporan komparatif komprehensif mengenai opsi penempatan server aplikasi DIVES CORP. 
          Membandingkan <strong>Cloud VPS, Cloud PaaS, On-Premise NAS Pabrikan (Synology),</strong> dan 
          <strong>Mini PC Server</strong> ditinjau dari aspek biaya investasi, biaya operasional bulanan, 
          keamanan data rahasia, stabilitas generator PDF Puppeteer, dan kemudahan akses bagi tim di lapangan.
        </p>
      </div>

      <div>
        <div class="cover-meta">
          <div class="cover-meta-item">
            <small>Fokus Penilaian</small>
            <strong>Biaya, Keamanan &amp; Akses Lapangan</strong>
          </div>
          <div class="cover-meta-item">
            <small>Jumlah Opsi</small>
            <strong>4 Opsi Infrastruktur</strong>
          </div>
          <div class="cover-meta-item">
            <small>Status Kajian</small>
            <strong>Rekomendasi Eksekutif</strong>
          </div>
        </div>
        <div style="margin-top: 15px; font-size: 7.5pt; color: #78716c; text-align: right;">
          DIVES CORP. • IT Infrastructure Evaluation • 2026
        </div>
      </div>
    </div>
  </div>

  <!-- ==================== HALAMAN 2: PERSYARATAN TEKNIS & MATRIKS KOMPARASI ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Studi Komparasi Deployment Server</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Analisis Kebutuhan</span>
        Spesifikasi Teknis &amp; Matriks Cepat
      </h1>
      <p class="section-subtitle">
        Memetakan karakteristik unik aplikasi DIVES CORP. terhadap kapabilitas masing-masing infrastruktur.
      </p>

      <div class="card card-highlight">
        <h2 class="block-title" style="margin-top: 0;">3 Karakteristik Kunci Aplikasi yang Membatasi Opsi Deploy</h2>
        <ul class="feature-list" style="margin-top: 3px;">
          <li><strong>Penyimpanan Foto Fisik Lapangan:</strong> Foto survei, surat jalan material, opname harian, &amp; defect disimpan via Multer di folder lokal <code>./public/uploads/...</code>. Wajib memiliki <em>Persistent Storage</em> (Disk Permanen) agar foto tidak hilang saat restart.</li>
          <li><strong>PDF Generator (Puppeteer / Chromium):</strong> Laporan Join Opname, SPK, dan BAST membutuhkan browser Chromium headless. Memerlukan RAM minimal <strong>1.5 GB – 2 GB</strong> dan library Linux native.</li>
          <li><strong>Background Scheduler:</strong> Scheduler arsip harian berjalan in-memory, membutuhkan server yang hidup terus-menerus 24/7 (menolak model serverless sleep).</li>
        </ul>
      </div>

      <h2 class="block-title">Matriks Perbandingan Cepat 4 Opsi Deployment</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 20%;">Kriteria Penilaian</th>
            <th style="width: 20%;">Opsi 1: VPS Cloud</th>
            <th style="width: 20%;">Opsi 2: PaaS (Railway)</th>
            <th style="width: 20%;">Opsi 3: NAS Synology</th>
            <th style="width: 20%;">Opsi 4: Mini PC Server</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Lokasi Server</strong></td>
            <td>Data Center Cloud (SG/ID)</td>
            <td>Data Center Cloud (US/SG)</td>
            <td>Fisik di Kantor DIVES</td>
            <td>Fisik di Kantor DIVES</td>
          </tr>
          <tr>
            <td><strong>Investasi Awal (Capex)</strong></td>
            <td><span class="badge badge-green">Rp 0 (Tanpa Beli Alat)</span></td>
            <td><span class="badge badge-green">Rp 0 (Tanpa Beli Alat)</span></td>
            <td><span class="badge badge-red">Rp 10.000.000 - Rp 13.500.000</span></td>
            <td><span class="badge badge-gold">Rp 5.200.000 - Rp 6.500.000</span></td>
          </tr>
          <tr>
            <td><strong>Biaya Rutin Bulanan</strong></td>
            <td><strong>± Rp 80rb - Rp 150rb / bln</strong></td>
            <td>± Rp 160rb - Rp 320rb / bln</td>
            <td>Hanya listrik (~Rp 25rb/bln)</td>
            <td>Hanya listrik (~Rp 25rb/bln)</td>
          </tr>
          <tr>
            <td><strong>Kapasitas Harddisk Foto</strong></td>
            <td>25 GB - 50 GB SSD</td>
            <td>5 GB - 20 GB Volume</td>
            <td><span class="badge badge-green">2.000 GB - 8.000 GB (Super Besar)</span></td>
            <td><span class="badge badge-green">1.000 GB - 4.000 GB (Sangat Lega)</span></td>
          </tr>
          <tr>
            <td><strong>Tingkat Kemudahan Setup</strong></td>
            <td>Sedang (SSH Linux)</td>
            <td><span class="badge badge-green">Sangat Mudah (Auto Git)</span></td>
            <td>Sedang (Web GUI Synology)</td>
            <td>Sedang - Mahir (Ubuntu Docker)</td>
          </tr>
          <tr>
            <td><strong>Ketergantungan Kantor</strong></td>
            <td><span class="badge badge-green">Bebas Gangguan (99.9% Uptime)</span></td>
            <td><span class="badge badge-green">Bebas Gangguan (99.9% Uptime)</span></td>
            <td>Tergantung listrik &amp; ISP kantor</td>
            <td>Tergantung listrik &amp; ISP kantor</td>
          </tr>
          <tr>
            <td><strong>Akses Tim Lapangan</strong></td>
            <td>Otomatis Publik &amp; Cepat</td>
            <td>Otomatis Publik &amp; Cepat</td>
            <td>Gunakan Cloudflare Tunnel</td>
            <td>Gunakan Cloudflare Tunnel</td>
          </tr>
        </tbody>
      </table>

      <div class="callout callout-info">
        <div class="callout-icon">💡</div>
        <div>
          <strong>Catatan Serverless:</strong> Opsi serverless murni (seperti Vercel Backend) <strong>sangat tidak direkomendasikan</strong> 
          karena file upload foto akan hilang saat container mati dan Puppeteer rentan crash akibat limit memory 50MB.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Kajian Kelayakan Infrastruktur IT</div>
      <div>Halaman 2</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 3: OPSI CLOUD (VPS & PAAS) ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Studi Komparasi Deployment Server</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Opsi 1 &amp; 2</span>
        Solusi Cloud (VPS Mandiri vs PaaS Railway)
      </h1>
      <p class="section-subtitle">
        Analisis mendalam penyewaan server cloud tanpa perlu membeli perangkat keras fisik di kantor.
      </p>

      <!-- OPSI 1 -->
      <div class="card card-highlight" style="margin-bottom: 10px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <h2 class="block-title" style="margin: 0;">OPSI 1: VPS Mandiri (DigitalOcean / IDCloudHost / Hetzner)</h2>
          <span class="badge badge-green" style="font-size: 7.5pt;">REKOMENDASI TERBAIK TAHAP AWAL</span>
        </div>
        <p style="font-size: 8pt; color: #475569; margin-bottom: 6px;">
          Menyewa 1 mesin virtual Ubuntu Linux. Menjalankan Nginx (reverse proxy + SSL gratis), Node.js (PM2), dan PostgreSQL lokal.
        </p>

        <div class="grid-2">
          <div>
            <h3 class="subblock-title" style="color: #166534;">Kelebihan (Plus):</h3>
            <ul class="feature-list">
              <li><strong>Zero Capex:</strong> Tanpa modal beli hardware di awal.</li>
              <li><strong>Uptime 99.99%:</strong> Kantor mati lampu atau internet kantor padam, pelaksana di lapangan tetap lancar input opname.</li>
              <li><strong>Puppeteer Lancar:</strong> Bebas install dependensi Chromium.</li>
              <li><strong>Biaya Sangat Murah:</strong> Hetzner (~Rp 70rb/bln) atau IDCloudHost (~Rp 100rb/bln).</li>
            </ul>
          </div>
          <div>
            <h3 class="subblock-title" style="color: #991b1b;">Kekurangan (Minus):</h3>
            <ul class="feature-list">
              <li>Perlu konfigurasi awal lewat terminal SSH (bisa dibantu tim teknis sekali saja).</li>
              <li>Kapasitas storage dasar 40-50 GB (cukup untuk 1-2 tahun pertama, selanjutnya upgrade paket disk).</li>
            </ul>
          </div>
        </div>
      </div>

      <!-- OPSI 2 -->
      <div class="card" style="margin-bottom: 8px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <h2 class="block-title" style="margin: 0;">OPSI 2: PaaS Modern (Railway.app / Render.com)</h2>
          <span class="badge badge-blue" style="font-size: 7.5pt;">PALING MUDAH TANPA TERMINAL</span>
        </div>
        <p style="font-size: 8pt; color: #475569; margin-bottom: 6px;">
          Cukup hubungkan repository GitHub. Setiap kali klik <em>git push</em>, server otomatis men-deploy versi terbaru.
        </p>

        <div class="grid-2">
          <div>
            <h3 class="subblock-title" style="color: #166534;">Kelebihan (Plus):</h3>
            <ul class="feature-list">
              <li><strong>Zero Maintenance:</strong> Tidak perlu pusing Nginx, sertifikat SSL, atau patching OS Linux.</li>
              <li><strong>Dashboard Intuitif:</strong> Pantau log error dan status database lewat antarmuka web modern.</li>
            </ul>
          </div>
          <div>
            <h3 class="subblock-title" style="color: #991b1b;">Kekurangan (Minus):</h3>
            <ul class="feature-list">
              <li><strong>Biaya 2x-3x Lebih Mahal:</strong> Berkisar Rp 160.000 – Rp 320.000 / bulan.</li>
              <li><strong>Wajib Pasang Persistent Volume Ekstra:</strong> Jika tidak dimount ke <code>/public/uploads</code>, foto proyek akan hilang saat redeploy.</li>
            </ul>
          </div>
        </div>
      </div>

      <h2 class="block-title">Kebutuhan Setup Opsi Cloud</h2>
      <div class="grid-3">
        <div class="card" style="padding: 6px 8px;">
          <strong>1. Spesifikasi Minimum:</strong>
          <p style="font-size: 7.5pt; color: #64748b; margin-top: 2px;">2 vCPU, 2 GB RAM, 40 GB SSD Storage, Ubuntu 22.04 LTS.</p>
        </div>
        <div class="card" style="padding: 6px 8px;">
          <strong>2. Domain &amp; SSL:</strong>
          <p style="font-size: 7.5pt; color: #64748b; margin-top: 2px;">Domain resmi (misal: <code>app.divescorp.com</code>) + SSL Certbot Let's Encrypt.</p>
        </div>
        <div class="card" style="padding: 6px 8px;">
          <strong>3. Backup Rutin:</strong>
          <p style="font-size: 7.5pt; color: #64748b; margin-top: 2px;">Cron job backup database PostgreSQL otomatis setiap tengah malam.</p>
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Kajian Kelayakan Infrastruktur IT</div>
      <div>Halaman 3</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 4: OPSI ON-PREMISE (NAS & MINI PC) ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Studi Komparasi Deployment Server</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Opsi 3 &amp; 4</span>
        Solusi On-Premise (NAS Synology vs Mini PC)
      </h1>
      <p class="section-subtitle">
        Menempatkan server fisik sendiri di kantor DIVES CORP. untuk privasi total dan kapasitas penyimpanan terabyte.
      </p>

      <!-- OPSI 3 -->
      <div class="card card-highlight" style="margin-bottom: 10px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <h2 class="block-title" style="margin: 0;">OPSI 3: NAS Pabrikan (Synology DS224+ / DS423+)</h2>
          <span class="badge badge-purple" style="font-size: 7.5pt;">INVESTASI ASSET KANTOR</span>
        </div>
        <p style="font-size: 8pt; color: #475569; margin-bottom: 6px;">
          Menggunakan perangkat NAS dedicated dengan sistem operasi Synology DSM. Aplikasi dijalankan via Container Manager (Docker).
        </p>

        <div class="grid-2">
          <div>
            <h3 class="subblock-title" style="color: #166534;">Kelebihan (Plus):</h3>
            <ul class="feature-list">
              <li><strong>Kapasitas Storage Raksasa:</strong> Pasang 2x HDD 4TB (RAID 1), bebas simpan ratusan ribu foto opname &amp; survei resolusi tinggi.</li>
              <li><strong>Data 100% Milik Sendiri:</strong> Rahasia harga penawaran dan dokumen klien tidak tersimpan di cloud pihak ketiga.</li>
              <li><strong>Multifungsi:</strong> Sekaligus berfungsi sebagai server file kantor, backup PC, &amp; penyimpanan CCTV kantor.</li>
            </ul>
          </div>
          <div>
            <h3 class="subblock-title" style="color: #991b1b;">Kekurangan (Minus):</h3>
            <ul class="feature-list">
              <li><strong>Investasi Awal Tinggi:</strong> Unit NAS + 2 HDD IronWolf + RAM 8GB + UPS = <strong>± Rp 10 jt - Rp 13.5 jt</strong>.</li>
              <li>Tergantung listrik &amp; internet kantor (wajib pakai UPS &amp; Cloudflare Tunnel).</li>
            </ul>
          </div>
        </div>
      </div>

      <!-- OPSI 4 -->
      <div class="card" style="margin-bottom: 8px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <h2 class="block-title" style="margin: 0;">OPSI 4: Mini PC Server (Intel N100 / AMD Ryzen)</h2>
          <span class="badge badge-gold" style="font-size: 7.5pt;">BEST VALUE FOR PERFORMANCE</span>
        </div>
        <p style="font-size: 8pt; color: #475569; margin-bottom: 6px;">
          Menggunakan Mini PC hemat daya (15 Watt) dengan RAM 16GB dan SSD NVMe 1TB yang diinstall OS Ubuntu Server / TrueNAS.
        </p>

        <div class="grid-2">
          <div>
            <h3 class="subblock-title" style="color: #166534;">Kelebihan (Plus):</h3>
            <ul class="feature-list">
              <li><strong>Performa Jauh Lebih Cepat:</strong> Prosesor Intel N100 / Ryzen + RAM 16GB render PDF Puppeteer dalam hitungan detik.</li>
              <li><strong>Harga Separuh dari NAS:</strong> Total modal awal hanya <strong>± Rp 5.2 jt – Rp 6.5 jt</strong> (termasuk UPS).</li>
              <li>Hemat listrik (hanya ± Rp 25.000 / bulan).</li>
            </ul>
          </div>
          <div>
            <h3 class="subblock-title" style="color: #991b1b;">Kekurangan (Minus):</h3>
            <ul class="feature-list">
              <li>Tidak ada software web GUI semewah Synology DSM (perlu setup Docker manual).</li>
              <li>Tetap membutuhkan perlindungan UPS dari pemadaman listrik PLN.</li>
            </ul>
          </div>
        </div>
      </div>

      <div class="callout callout-warning">
        <div class="callout-icon">⚡</div>
        <div>
          <strong>Wajib Menggunakan UPS:</strong> Database PostgreSQL sangat rentan korup (rusak) jika listrik mati mendadak saat ada transaksi penulisan. 
          Investasi unit UPS (seperti APC atau ICA seharga Rp 1.200.000) adalah syarat mutlak jika memilih deploy di kantor.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Kajian Kelayakan Infrastruktur IT</div>
      <div>Halaman 4</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 5: TCO BIAYA & SOLUSI JARINGAN ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Studi Komparasi Deployment Server</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Kalkulasi Finansial</span>
        Simulasi Biaya (TCO) &amp; Solusi Akses
      </h1>
      <p class="section-subtitle">
        Proyeksi biaya kepemilikan 3 tahun dan solusi jitu mengatasi koneksi internet kantor untuk akses lapangan.
      </p>

      <h2 class="block-title">Tabel Simulasi Biaya Kumulatif 3 Tahun (TCO)</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th>Komponen Biaya</th>
            <th>Opsi 1: VPS Cloud</th>
            <th>Opsi 2: PaaS Railway</th>
            <th>Opsi 3: NAS Synology</th>
            <th>Opsi 4: Mini PC Server</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Investasi Alat (Hari ke-1)</strong></td>
            <td>Rp 0</td>
            <td>Rp 0</td>
            <td>Rp 11.500.000</td>
            <td>Rp 5.800.000</td>
          </tr>
          <tr>
            <td><strong>Biaya Rutin Tahun ke-1</strong></td>
            <td>Rp 1.400.000</td>
            <td>Rp 3.000.000</td>
            <td>Rp 300.000 (listrik)</td>
            <td>Rp 300.000 (listrik)</td>
          </tr>
          <tr>
            <td><strong>Total Pengeluaran Tahun 1</strong></td>
            <td><span class="badge badge-green">Rp 1.400.000</span></td>
            <td>Rp 3.000.000</td>
            <td>Rp 11.800.000</td>
            <td>Rp 6.100.000</td>
          </tr>
          <tr>
            <td><strong>Total Pengeluaran Tahun 2</strong></td>
            <td><span class="badge badge-green">Rp 2.800.000</span></td>
            <td>Rp 6.000.000</td>
            <td>Rp 12.100.000</td>
            <td>Rp 6.400.000</td>
          </tr>
          <tr>
            <td><strong>Total Pengeluaran Tahun 3</strong></td>
            <td><span class="badge badge-green">Rp 4.200.000</span></td>
            <td>Rp 9.000.000</td>
            <td>Rp 12.400.000</td>
            <td>Rp 6.700.000</td>
          </tr>
        </tbody>
      </table>

      <h2 class="block-title">Solusi Akses Lapangan: Cloudflare Tunnel (Wajib untuk NAS / Mini PC)</h2>
      <p style="font-size: 8.2pt; color: #475569; margin-bottom: 5px;">
        Koneksi internet kantor (Indihome/Biznet) tidak memiliki IP Publik Statis. Solusi terbaik adalah menggunakan <strong>Cloudflare Tunnel</strong>:
      </p>

      <div class="flow-steps">
        <div class="flow-step-item">
          <div class="flow-step-num">1</div>
          <div class="flow-step-content">
            <strong>Tanpa Port Forwarding:</strong> Router kantor tidak perlu membuka port 80/443, aman dari serangan hacker atau ransomware.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">2</div>
          <div class="flow-step-content">
            <strong>Koneksi Outbound Aman:</strong> Container <code>cloudflared</code> di NAS membuat jalur terenkripsi keluar ke server Cloudflare.
          </div>
        </div>
        <div class="flow-step-item">
          <div class="flow-step-num">3</div>
          <div class="flow-step-content">
            <strong>Domain Sendiri &amp; SSL Gratis:</strong> Pelaksana di proyek cukup mengakses <code>https://app.divescorp.com</code> dari HP mereka.
          </div>
        </div>
      </div>

      <div class="card" style="background: #f8fafc; border: 1px dashed #cbd5e1; margin-top: 8px;">
        <strong style="color: #0f172a; font-size: 8.5pt;">Blueprint Container Terpadu (Docker Compose):</strong>
        <p style="font-size: 7.8pt; color: #64748b; margin-top: 2px;">
          Satu file <code>docker-compose.yml</code> menjalankan 3 container sekaligus: <strong>PostgreSQL 16</strong> (Database), <strong>Aplikasi DIVES</strong> (Node.js + Puppeteer), dan <strong>Cloudflared</strong> (Tunnel Akses Publik).
        </p>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Kajian Kelayakan Infrastruktur IT</div>
      <div>Halaman 5</div>
    </div>
  </div>

  <!-- ==================== HALAMAN 6: REKOMENDASI KEPUTUSAN ==================== -->
  <div class="page">
    <div class="page-header">
      <div class="header-logo">DIVES <span>CORP.</span></div>
      <div class="header-title">Studi Komparasi Deployment Server</div>
    </div>

    <div class="page-content">
      <h1 class="section-title">
        <span class="section-title-badge">Keputusan Akhir</span>
        Panduan Mengambil Keputusan
      </h1>
      <p class="section-subtitle">
        Pedoman memilih opsi terbaik sesuai dengan kondisi kas perusahaan, volume proyek, dan kesiapan fasilitas kantor.
      </p>

      <div class="card card-highlight" style="margin-bottom: 10px;">
        <div style="display: flex; gap: 10px; align-items: center; margin-bottom: 4px;">
          <span class="badge badge-green" style="font-size: 8pt;">SKENARIO REKOMENDASI UTAMA</span>
          <strong style="color: #14532d; font-size: 9.5pt;">MULAI DENGAN VPS CLOUD (OPSI 1)</strong>
        </div>
        <p style="font-size: 8.2pt; color: #334155; line-height: 1.5;">
          <strong>Mengapa?</strong> Karena pengeluaran awal <strong>Rp 0</strong>, biaya bulanan sangat ringan <strong>(± Rp 80.000 – Rp 150.000/bln)</strong>, 
          dan server dijamin hidup 24 jam nonstop tanpa terpengaruh kondisi listrik atau internet kantor. 
          Sistem dapat langsung dipakai oleh seluruh tim kantor dan pelaksana proyek besok pagi tanpa harus menunggu pengadaan hardware.
        </p>
      </div>

      <div class="card" style="margin-bottom: 10px; border-left: 3.5px solid #b8860b;">
        <div style="display: flex; gap: 10px; align-items: center; margin-bottom: 4px;">
          <span class="badge badge-gold" style="font-size: 8pt;">SKENARIO JANGKA PANJANG</span>
          <strong style="color: #714e04; font-size: 9.5pt;">UPGRADE KE MINI PC SERVER / NAS (OPSI 4 / 3)</strong>
        </div>
        <p style="font-size: 8.2pt; color: #334155; line-height: 1.5;">
          <strong>Kapan Beralih?</strong> Ketika proyek DIVES CORP. sudah berjalan banyak dan folder foto dokumentasi (survei, surat jalan, defect) 
          telah mencapai <strong>&gt; 30 Gigabyte</strong> sehingga biaya upgrade disk di cloud mulai mahal. 
          Saat itu, membeli Mini PC Server / Synology NAS menjadi investasi aset yang sangat menguntungkan.
        </p>
      </div>

      <h2 class="block-title">Checklist Tindakan Selanjutnya (Action Plan)</h2>
      <table class="custom-table">
        <thead>
          <tr>
            <th style="width: 10%;">No</th>
            <th style="width: 35%;">Langkah Implementasi</th>
            <th style="width: 35%;">Detail Tindakan Teknis</th>
            <th style="width: 20%;">Penanggung Jawab</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td>Penyediaan Domain</td>
            <td>Beli domain/subdomain kantor (misal: <code>app.divescorp.com</code>)</td>
            <td>Manajemen / IT</td>
          </tr>
          <tr>
            <td>2</td>
            <td>Setup Akun Cloudflare</td>
            <td>Daftar akun Cloudflare gratis untuk pengelolaan DNS &amp; SSL</td>
            <td>Tim Teknis</td>
          </tr>
          <tr>
            <td>3</td>
            <td>Penyediaan Server</td>
            <td>Sewa VPS Linux (Opsi 1) atau Siapkan Mini PC + UPS (Opsi 4)</td>
            <td>Manajemen / IT</td>
          </tr>
          <tr>
            <td>4</td>
            <td>Deploy Container Docker</td>
            <td>Eksekusi file <code>Dockerfile</code> &amp; <code>docker-compose.yml</code></td>
            <td>Tim Teknis</td>
          </tr>
          <tr>
            <td>5</td>
            <td>Sosialisasi &amp; Uji Coba</td>
            <td>Uji coba login dari HP tim pelaksana di lapangan</td>
            <td>Project Manager &amp; Tim</td>
          </tr>
        </tbody>
      </table>

      <div class="callout callout-gold" style="margin-top: 8px;">
        <div class="callout-icon">🏆</div>
        <div>
          <strong>Kesimpulan:</strong> Seluruh kode program DIVES CORP. telah siap di-deploy baik di Cloud maupun On-Premise NAS kantor. 
          Pilihan berada di tangan manajemen sesuai prioritas anggaran dan rencana ekspansi proyek perusahaan.
        </div>
      </div>
    </div>

    <div class="page-footer">
      <div>DIVES CORP. • Kajian Kelayakan Infrastruktur IT</div>
      <div>Halaman 6 • Selesai</div>
    </div>
  </div>

</body>
</html>
`;

  const outputPath = path.resolve('c:/KERJAAN/Project/Komparasi_Deployment_DIVES_CORP.pdf');
  const artifactPath = path.resolve('C:/Users/MSI63/.gemini/antigravity-ide/brain/b6661c35-11a1-4b99-9c69-0866cff58a2e/Komparasi_Deployment_DIVES_CORP.pdf');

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

  console.log('PDF Komparasi Deployment berhasil disimpan di:', outputPath);

  fs.copyFileSync(outputPath, artifactPath);
  console.log('PDF Komparasi Deployment berhasil disalin ke artifacts:', artifactPath);

  await browser.close();
  console.log('Selesai dengan sukses!');
}

generateComparisonPdf().catch(err => {
  console.error('Terjadi error:', err);
  process.exit(1);
});
