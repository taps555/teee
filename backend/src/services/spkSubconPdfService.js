"use strict";

const fs = require("node:fs");
const path = require("node:path");
const PDFDocument = require("pdfkit");
const { normalizeStoredSpkParties } = require("./spkService");
const { terbilangRupiah } = require("../lib/terbilang");

const LOGO_PATH = path.join(__dirname, "../assets/spk-client-logo.png");

const SERIF = {
  normal: "Times-Roman",
  bold: "Times-Bold",
  italic: "Times-Italic",
  boldItalic: "Times-BoldItalic",
};
const SANS = { normal: "Helvetica", bold: "Helvetica-Bold" };

const INK = "#111111";
const BODY_SIZE = 12;
const LIST_INDENT = 22;

const COMPANY = {
  name: "PT. DIVES JAYA PERKASA",
  address: "Jl. Bulak Rukem Timur I No. 160 Surabaya",
  phone: "0818-813-134",
  email: "djp.incon@gmail.com",
};

const ROLE = {
  client: {
    label: "PIHAK PERTAMA",
    term: "PEMBERI TUGAS",
    signAs: "PEMBERI TUGAS",
  },
  vendor: {
    label: "PIHAK KEDUA",
    term: "PENYEDIA JASA / PENERIMA TUGAS",
    signAs: "PENERIMA TUGAS",
  },
};

const SCOPE_DOCUMENTS = [
  "Surat Perjanjian Kontrak Kerja",
  "Dokumen Teknis (Gambar Kerja 2D dan 3D)",
  "Data Spesifikasi Teknis Pengerjaan dan Material",
  "RAB (Rincian Anggaran Biaya)/Rincian persetujuan tergantung harga/jasa dari tiap pekerja.",
  "Checklist",
  "Time Schedule.",
];

const WORK_HOURS = [
  ["Hari Kerja", "Senin - Minggu (Lembur sertakan harinya). Apabila waktu yang diberikan sedikit."],
  ["Jam Istirahat", "12.00 - 13.00 (Durasi 1 jam)"],
  ["Jam Lembur", "18.00 - 00.00 & 00.01 - 07.00 (Waktu Indonesia Setempat)"],
];

// Blok teks yang bisa diedit per SPK (hanya saat status DRAFT). Placeholder
// {nama} diisi otomatis dari data form saat PDF dibuat, jadi teks tetap sinkron.
const SUBCON_TEXT_BLOCKS = [
  { key: "title", label: "Judul dokumen", default: "SURAT PERJANJIAN KONTRAK KERJA" },
  { key: "intro", label: "Pembuka", default: "Pada hari ini {tanggal_surat}, bertempat di {perusahaan} yang beralamat di {alamat_perusahaan} telah diadakan penandatanganan Surat Perjanjian Kerja, antara :" },
  { key: "closing_both", label: "Penutup identitas", default: "Dengan ini kedua belah pihak menyatakan untuk saling mengikatkan diri mengadakan perjanjian kerja." },
  { key: "closing_rules", label: "Pengantar pasal", default: "Pelaksanaan pekerjaan untuk selanjutnya diatur dengan syarat dan ketentuan sebagai berikut :" },
  { key: "p1_intro", label: "Pasal 1 - Lingkup pekerjaan", default: "**PIHAK PERTAMA** memberikan tugas kepada **PIHAK KEDUA** untuk melaksanakan {nama_proyek} yang berlokasi di {lokasi_proyek} dengan sebaik-baiknya sesuai dokumen kontrak berikut yang menjadi satu kesatuan tidak terpisahkan :" },
  { key: "p1_scope", label: "Pasal 1 - Daftar lampiran (satu baris satu item)", multiline: true, default: SCOPE_DOCUMENTS.join("\n") },
  { key: "p1_note", label: "Pasal 1 - Catatan lampiran", default: "**PIHAK KEDUA** wajib memparaf dan menandatangani semua lampiran sebagai tanda setuju. Pekerjaan di luar lampiran dianggap change order dan wajib ada SPK tertulis dari DIREKTUR {perusahaan}." },
  { key: "p2_intro", label: "Pasal 2 - Waktu pelaksanaan", default: "Waktu untuk pelaksanaan **{durasi_hari} hari kalender**, terhitung mulai **{tanggal_mulai}** sampai dengan **{tanggal_selesai}**. Ketentuan waktu operasional yang harus dipatuhi adalah sebagai berikut (Optional Sesuai Jam Kerja Lokasi Proyek) :" },
  { key: "p2_hours", label: "Pasal 2 - Jam kerja (satu baris satu item)", multiline: true, default: WORK_HOURS.map(([label, value]) => `**${label}** : ${value}`).join("\n") },
  { key: "p3_1", label: "Pasal 3 - RFI", default: "**PIHAK KEDUA** wajib mengajukan Request for Information / RFI secara tertulis via WA atau Email jika ada gambar/spek yang ambigu, konflik atau tidak jelas. Pekerjaan yang dikerjakan tanpa approval RFI dari **PIHAK PERTAMA** dianggap risiko **PIHAK KEDUA** dan wajib dibongkar + ganti bahan tanpa biaya tambahan ke {perusahaan}." },
  { key: "p3_2", label: "Pasal 3 - Foto harian", default: "**PIHAK KEDUA** wajib menyertakan pagi jam 08.00 foto kehadiran dan progress kerja dan sore jam 17.00 foto hasil kerja dan keadaan lapangan via grub WA project sebagai bukti harian." },
  { key: "p3_3", label: "Pasal 3 - Larangan putus kontrak", default: "**PIHAK KEDUA** tidak diperkenankan untuk memutus kontrak kerja secara sepihak jika tidak ingin mendapatkan sanksi. SANKSI YANG DIKENAKAN BERUPA SANKSI RINGAN, SEDANG, HINGGA SANKSI BERAT." },
  { key: "p3_4", label: "Pasal 3 - Kebersihan area kerja", default: "Setiap pekerja WAJIB menjaga kebersihan area kerja masing-masing setiap hari selesai bekerja, puing-puing sampah dikumpulkan menjadi satu di setiap tempat yang ditunjuk dan harus dibuang keluar dari lokasi pekerjaan setiap tiga hari sekali agar tidak menciptakan lingkungan yang kotor. Apabila tidak menaati peraturan tersebut pekerja tidak diperbolehkan melanjutkan pekerjaan dan **PIHAK PERTAMA** berhak memutuskan kontrak tersebut secara sepihak. Pekerja diwajibkan untuk mematuhi protokol keselamatan dan keamanan yang berlaku di lingkungan perusahaan." },
  { key: "p3_5", label: "Pasal 3 - Foto awal dan akhir", default: "Foto Awal Kerja dan Akhir Kerja." },
  { key: "p4_body", label: "Pasal 4 - Biaya pelaksanaan", default: "Biaya pelaksanaan pekerjaan untuk proyek tersebut sebesar **{nilai_lengkap}**. Nilai kontrak disetujui oleh **KEDUA BELAH PIHAK** dan mengikat, dapat berubah apabila terdapat adendum yang sudah disetujui dan ADENDUM KONTRAK KERJA tersebut akan diproses." },
  { key: "p5_intro", label: "Pasal 5 - Pengantar pembayaran", default: "Prosedur pembayaran **PIHAK PERTAMA** pada **PIHAK KEDUA** akan dilakukan secara bertahap sesuai dengan termin progress yang disepakati bersama sebagai berikut :" },
  { key: "p5_termin2", label: "Pasal 5 - Termin I dan seterusnya (satu baris satu item)", multiline: true, default: [
    "Termin progress dihitung berdasarkan hasil JOIN OPNAME di lapangan yang telah dicek dan disepakati bersama pada saat opname di lapangan, progress akan dinilai setiap 1 minggu pada hari Sabtu. Dihitung sampai dengan batas masa pelaksanaan kontrak kerja.",
    "Pembayaran dilakukan setiap hari Sabtu.",
    "Setiap item pekerjaan yang telah dikerjakan oleh **PIHAK KEDUA** wajib dinyatakan selesai dan ditandatangani oleh **PIHAK PERTAMA** melalui Berita Acara Join Opname harian atau mingguan sebelum dapat dihitung sebagai progress pekerjaan. Tanpa tanda tangan + stempel **PIHAK PERTAMA** maka item pekerjaan tersebut tidak dapat diakui progressnya dan tidak dapat ditagihkan.",
  ].join("\n") },
  { key: "p5_retensi", label: "Pasal 5 - Retensi", default: "Pembayaran retensi {retensi_persen}% ({retensi_nominal}) dari nilai kontrak ditahan oleh **PIHAK PERTAMA** sebagai jaminan pemeliharaan. Pembayaran retensi dapat diajukan 1 bulan dari tanggal serah terima proyek." },
  { key: "p5_pembayaran", label: "Pasal 5 - Pembayaran", default: "Setiap pembayaran akan dilakukan setiap hari Sabtu dan sesuai progres yang masuk. Terhitung 7 hari setelah laporan joint opname masuk." },
  { key: "p6_intro", label: "Pasal 6 - Pengantar force majeure", default: "Yang dimaksud dengan FORCE MAJEURE adalah berbagai keadaan yang mengganggu kelancaran pelaksanaan proyek seperti:" },
  { key: "p6_items", label: "Pasal 6 - Daftar force majeure (satu baris satu item)", multiline: true, default: [
    "Bencana alam (gempa bumi, tanah longsor, angin topan, banjir, kebakaran, wabah/keadaan darurat (covid, dll) yang bisa menyebabkan terganggunya jalannya proses konstruksi.",
    "**PIHAK KEDUA** diharuskan memberitahu pada **PIHAK PERTAMA** tentang gangguan yang dimaksud beserta kendala dan akibat yang ditimbulkan paling lambat 2x24 jam terhitung sejak peristiwa tersebut terjadi, jika tidak maka akan dianggap tidak terjadi force majeure.",
    "Dalam keadaan yang disebutkan dalam pasal 6 poin 1, maka **KEDUA BELAH PIHAK** bisa bermusyawarah untuk kesepakatan dalam memutuskan keberlanjutan proyek.",
  ].join("\n") },
  { key: "p7_a", label: "Pasal 7 - Jalur komunikasi resmi (satu baris satu item)", multiline: true, default: [
    "Semua instruksi, revisi pekerjaan, perubahan lingkup dan koordinasi teknis hanya sah apabila disampaikan melalui Project Manager / Kontraktor Utama.",
    "**PIHAK KEDUA** dilarang menerima instruksi langsung dari pemilik / pengguna / owner / klien tanpa sepengetahuan dan persetujuan tertulis dari **PIHAK PERTAMA**.",
  ].join("\n") },
  { key: "p7_b", label: "Pasal 7 - Larangan transaksi belakang (satu baris satu item)", multiline: true, default: [
    "Mandor / tukang yang bersangkutan akan di BLACKLIST permanen dari seluruh proyek **PIHAK PERTAMA**.",
    "**PIHAK PERTAMA** berhak tidak membayar sisa pekerjaan yang ada.",
    "Sisa Retensi akan dipotong / ditahan oleh **PIHAK PERTAMA**.",
  ].join("\n") },
  { key: "p7_c", label: "Pasal 7 - Lingkup jasa kontraktor (satu baris satu item)", multiline: true, default: [
    "Yang dibayarkan klien kepada Kontraktor bukan hanya jasa eksekusi fisik, tetapi meliputi : Manajemen Proyek, Quality Control, Jaminan Mutu, Kepastian Hukum, Perencanaan Waktu dan Tanggung Jawab Risiko.",
    "Dengan adanya pasal ini, kedua belah pihak sepakat untuk mematuhi etika profesional demi kelancaran dan keamanan proyek.",
  ].join("\n") },
  { key: "p8_1", label: "Pasal 8 - Denda keterlambatan", default: "Apabila **PIHAK KEDUA** tidak sanggup memenuhi kesepakatan yang tercantum pada pasal 2 yaitu waktu pelaksanaan melebihi waktu yang disepakati bersama, maka **PIHAK PERTAMA** akan memberi sanksi berupa DENDA KETERLAMBATAN sebesar 1% (Satu Persen) dari nilai kontrak untuk setiap hari keterlambatan. Keterlambatan pelaksanaan proyek dapat ditolerir apabila terjadi force majeure sesuai pasal 6." },
  { key: "p8_2a", label: "Pasal 8 - Mangkir (A)", default: "A. Apabila **PIHAK KEDUA** tidak melakukan kegiatan pekerjaan lebih dari 2 hari kerja berturut-turut tanpa pemberitahuan tertulis dan persetujuan dari **PIHAK PERTAMA**, maka dianggap mangkir." },
  { key: "p8_2b", label: "Pasal 8 - Mangkir (B)", default: "B. Apabila **PIHAK KEDUA** meninggalkan lokasi pekerjaan sebelum mencapai 100% dan BAST ditandatangani, maka dianggap wanprestasi." },
  { key: "p8_2c", label: "Pasal 8 - Mangkir (C)", default: "C. Atas kejadian pada ayat I dan II, **PIHAK PERTAMA** berhak :" },
  { key: "p8_2_items", label: "Pasal 8 - Hak PIHAK PERTAMA (satu baris satu item)", multiline: true, default: [
    "Memutuskan SPK ini secara sepihak tanpa perlu surat peringatan terlebih dahulu.",
    "Menunjuk **PIHAK KETIGA** / Subcon Pengganti untuk menyelesaikan sisa pekerjaan.",
    "Menyita material, peralatan dan perlengkapan **PIHAK KEDUA** yang ada di lokasi sebagai jaminan penyelesaian.",
  ].join("\n") },
  { key: "p8_3a", label: "Pasal 8 - Konsekuensi keuangan (A)", default: "A. Akibat pemutusan pada ayat 2, **PIHAK KEDUA** dengan ini melepaskan seluruh haknya untuk menuntut pembayaran termin, sisa pekerjaan, retensi, maupun klaim lainnya." },
  { key: "p8_3b", label: "Pasal 8 - Konsekuensi keuangan (B)", default: "B. **PIHAK PERTAMA** hanya akan melakukan perhitungan akhir terhadap pekerjaan yang sudah terbukti selesai 100% dan disetujui." },
  { key: "p8_3c", label: "Pasal 8 - Konsekuensi keuangan (C)", default: "C. Dari hasil perhitungan **PIHAK PERTAMA** menunjukkan **PIHAK KEDUA** masih memiliki kekurangan / kerugian, maka **PIHAK KEDUA** wajib membayar kekurangan tersebut dalam waktu 3 hari kalender." },
  { key: "p8_4", label: "Pasal 8 - Sanksi tambahan dan blacklist (satu baris satu item)", multiline: true, default: [
    "**PIHAK KEDUA** yang melakukan pelanggaran pada ayat 2 dan 3 dikenakan sanksi BLACKLIST permanen dan tidak akan diikutsertakan dalam tender / proyek **PIHAK PERTAMA**.",
    "Nama **PIHAK KEDUA** dan penanggung jawabnya dapat disebarluaskan ke asosiasi / rekanan **PIHAK PERTAMA** sebagai subcon tidak bonafid.",
  ].join("\n") },
  { key: "p9_penutup", label: "Pasal 9 - Penutup", default: "Surat Perjanjian ini mulai berlaku terhitung sejak ditandatangani oleh kedua belah pihak di Surabaya pada hari, tanggal, bulan, dan tahun seperti tersebut di atas, yang dibuat rangkap 2 (Dua) dan Penawaran terlampir yang berkekuatan hukum yang sama, dimana lembar pertama (asli) dan lembar kedua dibubuhi materai secukupnya." },
  { key: "spk_title", label: "Halaman SPK - Judul", default: "SURAT PERINTAH KERJA (SPK)" },
  { key: "spk_intro", label: "Halaman SPK - Pengantar", default: "Yang bertanda tangan di bawah ini :" },
  { key: "spk_assign_client", label: "Halaman SPK - Penunjukan oleh PIHAK PERTAMA", default: "Bertindak untuk dan atas nama **{perusahaan}** selanjutnya disebut **PIHAK PERTAMA** (PEMBERI TUGAS) dengan ini telah menunjuk/memberikan pekerjaan kepada :" },
  { key: "spk_assign_vendor", label: "Halaman SPK - Pernyataan PIHAK KEDUA", default: "Bertindak sebagai **PENYEDIA JASA** selanjutnya disebut **PIHAK KEDUA** (PENYEDIA JASA / PENERIMA TUGAS)." },
  { key: "spk_lead", label: "Halaman SPK - Pengantar ketentuan", default: "Untuk melaksanakan pekerjaan dengan memperhatikan beberapa ketentuan sebagai berikut :" },
  { key: "spk_closing", label: "Halaman SPK - Penutup", default: "Demikian Surat Perintah Kerja ini dibuat dengan sebenar-benarnya untuk dapat dipergunakan sebagaimana mestinya." },
];

const SUBCON_TEXT_PLACEHOLDERS = [
  ["{tanggal_surat}", "hari dan tanggal surat"],
  ["{perusahaan}", "nama perusahaan"],
  ["{alamat_perusahaan}", "alamat perusahaan"],
  ["{nama_proyek}", "nama proyek"],
  ["{lokasi_proyek}", "lokasi proyek"],
  ["{durasi_hari}", "jumlah hari kerja"],
  ["{tanggal_mulai}", "tanggal mulai"],
  ["{tanggal_selesai}", "tanggal selesai"],
  ["{nilai_kontrak}", "nilai kontrak (Rp)"],
  ["{nilai_terbilang}", "nilai kontrak tertulis"],
  ["{nilai_lengkap}", "nilai kontrak + tertulis"],
  ["{retensi_persen}", "persen retensi"],
  ["{retensi_nominal}", "nominal retensi"],
];

function subconTextOverrides(contract) {
  const raw = contract && contract.documentText;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

function fillText(text, vars) {
  return String(text ?? "").replace(/\{([a-z_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match,
  );
}

function splitTextLines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

// Teks efektif (override SPK atau default) dengan placeholder sudah diisi.
function resolveSubconTexts(contract, vars) {
  const overrides = subconTextOverrides(contract);
  const out = {};
  for (const block of SUBCON_TEXT_BLOCKS) {
    const custom = typeof overrides[block.key] === "string" ? overrides[block.key] : "";
    const raw = custom.trim() ? custom : block.default;
    out[block.key] = fillText(raw, vars);
  }
  return out;
}

// Daftar blok untuk editor di aplikasi (teks apa adanya, placeholder belum diisi).
function listSubconTextBlocks(contract) {
  const overrides = subconTextOverrides(contract);
  return SUBCON_TEXT_BLOCKS.map((block) => {
    const custom = typeof overrides[block.key] === "string" ? overrides[block.key] : "";
    return {
      key: block.key,
      label: block.label,
      multiline: Boolean(block.multiline),
      defaultText: block.default,
      text: custom.trim() ? custom : block.default,
    };
  });
}

// Aturan pengeditan teks supaya tidak asal ubah:
// 1. maksimal 4000 karakter per blok;
// 2. placeholder (mis. {nilai_lengkap}) yang ada di template wajib dipertahankan;
// 3. penanda tebal ** dan miring __ harus berpasangan;
// 4. teks kosong = kembali ke template (dianggap reset, bukan disimpan kosong).
function normalizeSubconTextInput(input) {
  const blocks = new Map(SUBCON_TEXT_BLOCKS.map((block) => [block.key, block]));
  const result = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return result;
  for (const [key, value] of Object.entries(input)) {
    const block = blocks.get(key);
    if (!block || typeof value !== "string") continue;
    const text = value.replace(/\r\n/g, "\n");
    if (text.length > 4000) {
      throw new Error(`Teks "${block.label}" terlalu panjang (maksimal 4000 karakter).`);
    }
    if (!text.trim()) continue;
    const required = [...new Set(block.default.match(/\{[a-z_]+\}/g) || [])];
    const missing = required.filter((code) => !text.includes(code));
    if (missing.length) {
      throw new Error(`Teks "${block.label}" wajib memuat placeholder: ${missing.join(", ")}.`);
    }
    if ((text.match(/\*\*/g) || []).length % 2 !== 0) {
      throw new Error(`Penanda tebal ** pada "${block.label}" tidak berpasangan.`);
    }
    if ((text.match(/__/g) || []).length % 2 !== 0) {
      throw new Error(`Penanda miring __ pada "${block.label}" tidak berpasangan.`);
    }
    result[key] = text;
  }
  return result;
}

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function rupiah(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(asNumber(value));
}

function rp(value) {
  const digits = new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: 0,
  }).format(asNumber(value));
  return `Rp.\u00A0${digits}`;
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateId(value) {
  const date = toDate(value);
  if (!date) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

function dateWithDayId(value) {
  const date = toDate(value);
  if (!date) return "-";
  const day = new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    timeZone: "Asia/Jakarta",
  }).format(date);
  return `${day} Tanggal ${dateId(date)}`;
}

function clean(value) {
  return String(value ?? "").replace(/\\/g, "");
}

function safePart(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function safeSpkSubconPdfFilename(contract) {
  const number = safePart(contract.spkNumber || "DRAFT");
  const source = getDocumentSource(contract);
  const project = safePart(source.projectName || "SPK-Subcon");
  return `SPK-Subcon-${number || "DRAFT"}-${project || "Subcon"}.pdf`;
}

function getDocumentSource(contract) {
  const immutable =
    contract.snapshot?.documentSnapshot || contract.documentSnapshot;
  if (immutable && contract.status !== "DRAFT") return immutable;
  const base = contract.snapshot || {};
  const parties = normalizeStoredSpkParties(
    "SUBCON",
    contract.partyData,
    base,
  );
  return {
    ...base,
    contractValue: contract.contractValue,
    contractValueWords: contract.contractValueWords,
    parties,
    terms: contract.terms,
    dpMode: contract.dpMode,
    dpPercent: contract.dpPercent,
    dpAmount: contract.dpAmount,
    retentionPercent: contract.retentionPercent,
    retentionAmount: contract.retentionAmount,
    workDurationDays: contract.workDurationDays,
    startDate: contract.startDate,
    endDate: contract.endDate,
    notes: contract.notes,
    bankData: contract.bankData,
  };
}

function getDocumentParties(contract, source) {
  if (source.parties && (source.parties.firstParty || source.parties.secondParty)) {
    return source.parties;
  }
  return normalizeStoredSpkParties("SUBCON", contract.partyData, source);
}

function getBankLine(bankData) {
  const data = bankData || {};
  const bank = data.bankName || data.namaBank || data.bank;
  const accountNumber =
    data.accountNumber || data.nomorRekening || data.accountNo;
  const accountName =
    data.accountName || data.namaRekening || data.accountHolder;
  if (!bank && !accountNumber && !accountName) return null;
  const main = [bank, accountNumber].filter(Boolean).join(" ");
  return `${main}${accountName ? ` ( ${accountName} )` : ""}`.trim();
}

function serifFont({ bold = false, italic = false } = {}) {
  if (bold && italic) return SERIF.boldItalic;
  if (bold) return SERIF.bold;
  if (italic) return SERIF.italic;
  return SERIF.normal;
}

function contentBox(doc) {
  const left = doc.page.margins.left;
  return { left, width: doc.page.width - left - doc.page.margins.right };
}

function ensureSpace(doc, height = 70) {
  if (doc.y + height > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
  }
}

function tokenize(text, { bold, italic }) {
  const words = [];
  let pendingSpace = false;
  String(text)
    .split(/(\*\*[^*]+\*\*|__[^_]+__)/)
    .filter(Boolean)
    .forEach((part) => {
      const isBold = part.startsWith("**") && part.endsWith("**");
      const isItalic = !isBold && part.startsWith("__") && part.endsWith("__");
      const content = isBold || isItalic ? part.slice(2, -2) : part;
      const font = serifFont({ bold: bold || isBold, italic: italic || isItalic });
      for (const chunk of content.match(/[ \t\r\n]+|[^ \t\r\n]+/g) || []) {
        if (/^[ \t\r\n]+$/.test(chunk)) {
          pendingSpace = true;
        } else {
          words.push({ text: chunk, font, spaceBefore: pendingSpace });
          pendingSpace = false;
        }
      }
    });
  if (words.length) words[0].spaceBefore = false;
  return words;
}

function writeRich(doc, text, x, y, options = {}) {
  const {
    width,
    align = "justify",
    size = BODY_SIZE,
    bold = false,
    italic = false,
    lineGap = 2,
  } = options;
  const words = tokenize(text, { bold, italic });
  if (!words.length) return;

  doc.fontSize(size).fillColor(INK);
  doc.font(SERIF.normal);
  const spaceWidth = doc.widthOfString(" ");
  for (const word of words) {
    doc.font(word.font);
    word.width = doc.widthOfString(word.text);
  }
  doc.font(SERIF.normal);
  const lineHeight = doc.currentLineHeight() + lineGap;

  const lines = [];
  let line = [];
  let natural = 0;
  for (const word of words) {
    const add = word.width + (line.length && word.spaceBefore ? spaceWidth : 0);
    if (line.length && natural + add > width) {
      lines.push({ words: line, natural });
      line = [word];
      natural = word.width;
    } else {
      line.push(word);
      natural += add;
    }
  }
  if (line.length) lines.push({ words: line, natural });

  let cursorY = y;
  lines.forEach((row, rowIndex) => {
    if (cursorY + lineHeight > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      cursorY = doc.y;
    }
    const gaps = row.words.filter((w, i) => i > 0 && w.spaceBefore).length;
    const isLast = rowIndex === lines.length - 1;
    const stretch =
      align === "justify" && !isLast && gaps > 0
        ? (width - row.natural) / gaps
        : 0;
    let cursorX = x;
    if (align === "center") cursorX = x + (width - row.natural) / 2;
    if (align === "right") cursorX = x + width - row.natural;
    row.words.forEach((word, i) => {
      if (i > 0 && word.spaceBefore) cursorX += spaceWidth + stretch;
      doc
        .font(word.font)
        .fontSize(size)
        .fillColor(INK)
        .text(word.text, cursorX, cursorY, { lineBreak: false });
      cursorX += word.width;
    });
    cursorY += lineHeight;
  });
  doc.x = x;
  doc.y = cursorY;
}

function paragraph(doc, text, options = {}) {
  const { gap = 6, indent = 0, minHeight = 40, ...style } = options;
  ensureSpace(doc, minHeight);
  const { left, width } = contentBox(doc);
  writeRich(doc, text, left + indent, doc.y, {
    ...style,
    width: width - indent,
  });
  doc.x = left;
  doc.y += gap;
}

function listItem(doc, marker, text, options = {}) {
  const { indent = 0, hang = LIST_INDENT, gap = 4, ...style } = options;
  ensureSpace(doc, 30);
  const { left, width } = contentBox(doc);
  const x = left + indent;
  const y = doc.y;
  doc
    .font(SERIF.normal)
    .fontSize(style.size || BODY_SIZE)
    .fillColor(INK)
    .text(marker, x, y, { width: hang, lineBreak: false });
  writeRich(doc, text, x + hang, y, {
    ...style,
    width: width - indent - hang,
  });
  doc.x = left;
  doc.y += gap;
}

function numbered(doc, items) {
  items.forEach((item, index) => {
    const { text, note, after } =
      typeof item === "string" ? { text: item } : item;
    listItem(doc, `${index + 1}.`, text);
    if (note) {
      paragraph(doc, note, { indent: LIST_INDENT, gap: 4, minHeight: 24 });
    }
    if (after) after();
  });
}

function clauseHeading(doc, number, title) {
  ensureSpace(doc, 80);
  doc.y += 6;
  const { left, width } = contentBox(doc);
  doc.font(SANS.bold).fontSize(BODY_SIZE).fillColor(INK);
  doc.text(`PASAL ${number}`, left, doc.y, { width, align: "center" });
  doc.text(title, left, doc.y, { width, align: "center" });
  doc.x = left;
  doc.y += 5;
}

function drawHeader(doc) {
  const { left, width } = contentBox(doc);
  doc.save();
  doc.fillColor(INK);
  let y = 16;

  if (fs.existsSync(LOGO_PATH)) {
    const img = doc.openImage(LOGO_PATH);
    const logoHeight = 46;
    const logoWidth = (img.width / img.height) * logoHeight;
    doc.image(LOGO_PATH, left + (width - logoWidth) / 2, y, {
      width: logoWidth,
      height: logoHeight,
    });
    y += logoHeight + 8;
  }

  const centered = (text, font, size, gap) => {
    doc
      .font(font)
      .fontSize(size)
      .fillColor(INK)
      .text(text, left, y, { width, align: "center", lineBreak: false });
    y += gap;
  };

  centered(COMPANY.name, SERIF.bold, 16, 20);
  const addressLine = `${COMPANY.address.replace(/,?\s*Surabaya\s*$/i, "")}, Telp.${COMPANY.phone.replace(/\D/g, "")}`;
  centered(addressLine, SERIF.normal, 11, 14);
  centered("Surabaya", SERIF.normal, 11, 12);

  doc
    .strokeColor(INK)
    .lineWidth(2)
    .moveTo(left, y)
    .lineTo(left + width, y)
    .stroke();
  doc.restore();
  doc.x = left;
  doc.y = doc.page.margins.top;
}

/**
 * Kotak paraf dua pihak di pojok kanan bawah: SATU kotak luar berbanding
 * 3:1 dengan satu garis pemisah vertikal di tengah (dua kolom sama lebar),
 * tanpa label — mengikuti contoh dari pemilik sistem (sama seperti SPK Client).
 * Dipakai di semua halaman kecuali halaman terakhir (tanda tangan penuh).
 */
const PARAF_WIDTH = 96;
const PARAF_HEIGHT = 32;

function parafBoxGeometry(pageWidth, pageHeight, margins) {
  const width = PARAF_WIDTH;
  const height = PARAF_HEIGHT;
  const x = pageWidth - margins.right - width;
  const y = pageHeight - 34 - height;
  return { x, y, width, height, dividerX: x + width / 2 };
}

function drawParafBoxes(doc) {
  const { x, y, width, height, dividerX } = parafBoxGeometry(
    doc.page.width,
    doc.page.height,
    doc.page.margins,
  );

  doc.save();
  doc.lineWidth(0.8).strokeColor(INK);
  doc.rect(x, y, width, height).stroke();
  doc
    .moveTo(dividerX, y)
    .lineTo(dividerX, y + height)
    .stroke();
  doc.restore();
  doc.x = doc.page.margins.left;
  doc.y = doc.page.margins.top;
}

function drawDraftWatermark(doc) {
  doc.save();
  doc.opacity(0.11).fillColor("#b91c1c").font("Helvetica-Bold").fontSize(52);
  doc.rotate(-34, { origin: [doc.page.width / 2, doc.page.height / 2] });
  doc.text("DRAFT / BELUM BERNOMOR", 20, doc.page.height / 2 - 35, {
    width: doc.page.width - 40,
    align: "center",
    lineBreak: false,
  });
  doc.restore();
}

function fieldRow(doc, label, value, options = {}) {
  const { labelWidth = 110, gap = 2 } = options;
  ensureSpace(doc, 20);
  const { left, width } = contentBox(doc);
  const y = doc.y;
  doc.font(SERIF.normal).fontSize(BODY_SIZE).fillColor(INK);
  doc.text(label, left, y, { width: labelWidth, lineBreak: false });
  doc.text(`: ${value}`, left + labelWidth, y, {
    width: width - labelWidth,
    lineGap: 2,
  });
  doc.x = left;
  doc.y += gap;
}

function identity(doc, party, role) {
  const entries = [
    ["Nama", party.name || "-"],
    ["No. KTP", party.nik || party.idNumber || "-"],
    ["Alamat", party.address || "-"],
  ];
  entries.forEach(([key, value]) => fieldRow(doc, key, value));
  doc.y += 2;
  paragraph(doc, `**${role.label}** (Selanjutnya disebut ${role.term}).`, {
    align: "left",
    gap: 10,
    minHeight: 24,
  });
}

// Baris termin rata kiri dengan kolom ":" sejajar (label di-pad selebar
// label terpanjang). Format:
// - DP 20%          : Rp. 5.891.800
// - Termin 1 70%    : Rp. 20.621.300, -teks "teks2 miring"
function drawTermLine(doc, labelText, valueText, labelColWidth) {
  ensureSpace(doc, 26);
  const { left, width } = contentBox(doc);
  const y = doc.y;
  const colonX = left + labelColWidth;
  writeRich(doc, labelText, left, y, { align: "left", width: labelColWidth });
  writeRich(doc, `: ${valueText}`, colonX, y, {
    align: "left",
    width: width - (colonX - left),
  });
  doc.x = left;
  doc.y += 3;
}

function drawTerms(doc, terms, retentionPercent, retentionAmount, dpPercent = 0, dpAmount = 0) {
  const rows = [];
  const addRow = (label, percent, amount, due, milestone) => {
    const labelText = `- ${clean(label)} ${asNumber(percent)}%`;
    const valueText = `${rp(amount)}${due ? `, -${clean(due)}` : ""}${milestone ? ` __"${clean(milestone)}__` : ""}`;
    rows.push({ labelText, valueText });
  };
  if (asNumber(dpAmount) > 0 || asNumber(dpPercent) > 0) {
    addRow("DP", dpPercent, dpAmount);
  }
  const sorted = [...(terms || [])].sort(
    (a, b) => asNumber(a.order) - asNumber(b.order),
  );
  sorted.forEach((term) => {
    addRow(term.label, term.percent, term.amount, term.dueDescription, term.milestone);
  });
  if (asNumber(retentionPercent) > 0) {
    addRow("Retensi", retentionPercent, retentionAmount);
  }

  doc.font(SERIF.normal).fontSize(BODY_SIZE);
  const labelColWidth = rows.reduce(
    (max, row) => Math.max(max, doc.widthOfString(row.labelText)),
    0,
  ) + 14;

  rows.forEach((row) => drawTermLine(doc, row.labelText, row.valueText, labelColWidth));
  doc.y += 3;
}

function signatureBlocks(doc, { client, vendor }, issueDate) {
  ensureSpace(doc, 170);
  const { left, width } = contentBox(doc);
  const gap = 30;
  const colWidth = (width - gap) / 2;

  doc
    .font(SERIF.normal)
    .fontSize(BODY_SIZE)
    .fillColor(INK)
    .text(`Surabaya, ${dateId(issueDate)}`, left, doc.y, {
      width,
      align: "center",
    });
  doc.y += 16;

  const y = doc.y;
  const blocks = [
    { x: left, role: ROLE.client, party: client },
    { x: left + colWidth + gap, role: ROLE.vendor, party: vendor },
  ];
  for (const block of blocks) {
    doc.font(SANS.bold).fontSize(BODY_SIZE).fillColor(INK);
    doc.text(block.role.label, block.x, y, {
      width: colWidth,
      align: "center",
    });
    doc.text(block.role.signAs, block.x, doc.y, {
      width: colWidth,
      align: "center",
    });
    doc.text(String(block.party.name || "-").toUpperCase(), block.x, y + 95, {
      width: colWidth,
      align: "center",
      underline: true,
    });
  }
  doc.x = left;
  doc.y = y + 140;
}

function renderSuratPerintahKerja(doc, context) {
  const {
    client,
    vendor,
    number,
    issueDate,
    value,
    projectName,
    projectLocation,
    durationDays,
    startDate,
    bankData,
    T,
  } = context;

  doc.addPage();
  const { left, width } = contentBox(doc);

  doc
    .font(SANS.bold)
    .fontSize(14)
    .fillColor(INK)
    .text(T.spk_title, left, doc.y, {
      width,
      align: "center",
      underline: true,
    });
  doc.y += 14;

  fieldRow(doc, "Nomor", number, { labelWidth: 110 });
  fieldRow(doc, "Tanggal", dateId(issueDate), { labelWidth: 110 });
  fieldRow(doc, "Proyek", projectName, { labelWidth: 110 });
  fieldRow(doc, "Lokasi", projectLocation, { labelWidth: 110 });
  doc.y += 8;

  paragraph(doc, T.spk_intro, {
    align: "left",
    gap: 6,
  });
  fieldRow(doc, "Nama", client.name || "-", { labelWidth: 110 });
  fieldRow(doc, "Jabatan", client.position || "-", { labelWidth: 110 });
  fieldRow(doc, "Alamat", client.address || "-", { labelWidth: 110 });
  doc.y += 4;
  paragraph(doc, T.spk_assign_client);
  doc.y += 2;
  fieldRow(
    doc,
    "Nama",
    `${vendor.name || "-"}${vendor.phone ? ` - ( ${vendor.phone} )` : ""}`,
    { labelWidth: 110 },
  );
  fieldRow(doc, "Alamat", vendor.address || "-", { labelWidth: 110 });
  doc.y += 4;
  paragraph(doc, T.spk_assign_vendor);
  paragraph(doc, T.spk_lead, { align: "left" });

  fieldRow(doc, "1) Jenis Pekerjaan", projectName, { labelWidth: 140 });
  fieldRow(doc, "2) Harga Kesepakatan", rp(value), { labelWidth: 140 });
  fieldRow(
    doc,
    "3) Cara Pembayaran",
    `By Progress Termin${getBankLine(bankData) ? ` ( ${getBankLine(bankData)} )` : ""}`,
    { labelWidth: 140 },
  );
  fieldRow(doc, "4) Waktu Pelaksanaan", `${durationDays} hari Kalender`, {
    labelWidth: 140,
  });
  fieldRow(doc, "5) Awal Pekerjaan", dateId(startDate), { labelWidth: 140 });
  doc.y += 8;

  paragraph(doc, T.spk_closing);

  doc.y += 12;
  signatureBlocks(doc, { client, vendor }, issueDate);
}

function renderSpkSubconPdf(contract) {
  if (!contract || contract.type !== "SUBCON") {
    return Promise.reject(new Error("PDF ini hanya tersedia untuk SPK SUBCON."));
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 128, right: 71, bottom: 62, left: 71 },
      bufferPages: true,
      compress: false,
      info: { Title: "SPK Subcon" },
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    const snapshot = getDocumentSource(contract);
    const parties = getDocumentParties(contract, snapshot);
    const client = parties.firstParty;
    const vendor = parties.secondParty;

    const value = asNumber(snapshot.contractValue ?? contract.contractValue);
    const words = clean(
      snapshot.contractValueWords ||
        contract.contractValueWords ||
        terbilangRupiah(value),
    );
    const number =
      contract.status === "DRAFT"
        ? "DRAFT / BELUM BERNOMOR"
        : String(contract.spkNumber || "BELUM BERNOMOR");
    const issueDate = contract.issuedAt || contract.createdAt || new Date();
    const terms = snapshot.terms ?? contract.terms;
    const dpPercent = snapshot.dpPercent ?? contract.dpPercent ?? 0;
    const dpAmount = snapshot.dpAmount ?? contract.dpAmount ?? 0;
    const retentionPercent =
      snapshot.retentionPercent ?? contract.retentionPercent;
    const retentionAmount =
      snapshot.retentionAmount ?? contract.retentionAmount;
    const durationDays = snapshot.workDurationDays ?? contract.workDurationDays;
    const startDate = snapshot.startDate ?? contract.startDate;
    const endDate = snapshot.endDate ?? contract.endDate;
    if (!durationDays || !startDate || !endDate) {
      throw new Error(
        "Jadwal SPK SUBCON belum lengkap dan PDF tidak dapat dibuat.",
      );
    }
    const bankData = snapshot.bankData ?? contract.bankData;
    const notes = snapshot.notes ?? contract.notes;

    const projectName = clean(snapshot.projectName || "Pekerjaan Proyek");
    const projectLocation = clean(
      snapshot.projectLocation || vendor.address || "-",
    );
    const valueText = `${rp(value)} (${words})`;
    const T = resolveSubconTexts(contract, {
      tanggal_surat: dateWithDayId(issueDate),
      perusahaan: COMPANY.name,
      alamat_perusahaan: COMPANY.address,
      nama_proyek: projectName,
      lokasi_proyek: projectLocation,
      durasi_hari: durationDays,
      tanggal_mulai: dateId(startDate),
      tanggal_selesai: dateId(endDate),
      nilai_kontrak: rp(value),
      nilai_terbilang: words,
      nilai_lengkap: valueText,
      retensi_persen: asNumber(retentionPercent),
      retensi_nominal: rp(retentionAmount),
    });

    doc.on("pageAdded", () => drawHeader(doc));
    drawHeader(doc);
    const { left, width } = contentBox(doc);

    doc
      .font(SANS.bold)
      .fontSize(14)
      .fillColor(INK)
      .text(T.title, left, doc.y, {
        width,
        align: "center",
        underline: true,
      });
    doc
      .font(SANS.bold)
      .fontSize(12)
      .text(String(projectName).toUpperCase(), left, doc.y, {
        width,
        align: "center",
      });
    doc.y += 2;
    doc
      .font(SERIF.normal)
      .fontSize(11)
      .text(number, left, doc.y, { width, align: "center" });
    doc.y += 12;

    paragraph(doc, T.intro, { align: "left" });
    identity(doc, client, ROLE.client);
    identity(doc, vendor, ROLE.vendor);
    paragraph(doc, T.closing_both);
    paragraph(doc, T.closing_rules, { align: "left" });

    clauseHeading(doc, 1, "LINGKUP PEKERJAAN");
    paragraph(doc, T.p1_intro);
    splitTextLines(T.p1_scope).forEach((item, index) => {
      listItem(doc, `${index + 1}.`, clean(item), { gap: 2 });
    });
    doc.y += 4;
    paragraph(doc, T.p1_note);

    clauseHeading(doc, 2, "WAKTU PELAKSANAAN PEKERJAAN");
    paragraph(doc, T.p2_intro);
    splitTextLines(T.p2_hours).forEach((line, index) => {
      listItem(doc, `${index + 1}.`, clean(line), { gap: 3 });
    });
    doc.y += 4;

    clauseHeading(doc, 3, "PELAKSANAAN PEKERJAAN");
    paragraph(doc, T.p3_1);
    paragraph(doc, T.p3_2);
    paragraph(doc, T.p3_3);
    paragraph(doc, T.p3_4);
    paragraph(doc, T.p3_5, { align: "left" });

    clauseHeading(doc, 4, "BIAYA PELAKSANAAN");
    paragraph(doc, T.p4_body);

    clauseHeading(doc, 5, "PROSEDUR PENAGIHAN DAN PEMBAYARAN");
    paragraph(doc, T.p5_intro);
    paragraph(doc, "**1. TERMIN BY PROGRESS**", { align: "left", gap: 4 });
    drawTerms(doc, terms, retentionPercent, retentionAmount, dpPercent, dpAmount);
    paragraph(doc, "**2. TERMIN I DAN SETERUSNYA**", {
      align: "left",
      gap: 4,
    });
    numbered(doc, splitTextLines(T.p5_termin2));
    paragraph(doc, "**3. RETENSI**", { align: "left", gap: 4 });
    paragraph(doc, T.p5_retensi);
    paragraph(doc, "**4. PEMBAYARAN**", { align: "left", gap: 4 });
    paragraph(doc, T.p5_pembayaran);
    if (notes) paragraph(doc, `Catatan: ${clean(notes)}`);

    clauseHeading(doc, 6, "FORCE MAJEURE");
    paragraph(doc, T.p6_intro, { align: "left" });
    numbered(doc, splitTextLines(T.p6_items));

    clauseHeading(
      doc,
      7,
      "SISTEM KOMUNIKASI SATU PINTU & LARANGAN TRANSAKSI LANGSUNG",
    );
    paragraph(doc, "**I. JALUR KOMUNIKASI RESMI**", { align: "left", gap: 4 });
    numbered(doc, splitTextLines(T.p7_a));
    paragraph(doc, "**II. LARANGAN TRANSAKSI BELAKANG & SANKSI**", {
      align: "left",
      gap: 4,
    });
    numbered(doc, splitTextLines(T.p7_b));
    paragraph(doc, "**III. PENJELASAN LINGKUP JASA KONTRAKTOR**", {
      align: "left",
      gap: 4,
    });
    numbered(doc, splitTextLines(T.p7_c));

    clauseHeading(doc, 8, "SANKSI - SANKSI");
    paragraph(doc, "**I. DENDA KETERLAMBATAN**", { align: "left", gap: 4 });
    paragraph(doc, T.p8_1);
    paragraph(
      doc,
      "**II. MANGKIR KERJA / TIDAK KOOPERATIF / MENINGGALKAN PEKERJAAN**",
      { align: "left", gap: 4 },
    );
    paragraph(doc, T.p8_2a, { indent: LIST_INDENT, align: "left", gap: 3 });
    paragraph(doc, T.p8_2b, { indent: LIST_INDENT, align: "left", gap: 3 });
    paragraph(doc, T.p8_2c, { indent: LIST_INDENT, align: "left", gap: 3 });
    splitTextLines(T.p8_2_items).forEach((text, index) => {
      listItem(doc, `${String.fromCharCode(97 + index)}.`, text, {
        indent: LIST_INDENT + 14,
        gap: 2,
      });
    });
    paragraph(doc, "**III. KONSEKUENSI KEUANGAN & GUGURNYA HAK TAGIH**", {
      align: "left",
      gap: 4,
    });
    paragraph(doc, T.p8_3a, { indent: LIST_INDENT, align: "left", gap: 3 });
    paragraph(doc, T.p8_3b, { indent: LIST_INDENT, align: "left", gap: 3 });
    paragraph(doc, T.p8_3c, { indent: LIST_INDENT, align: "left", gap: 3 });
    paragraph(doc, "**IV. SANKSI TAMBAHAN & BLACKLIST**", {
      align: "left",
      gap: 4,
    });
    numbered(doc, splitTextLines(T.p8_4));

    ensureSpace(doc, 270);
    clauseHeading(doc, 9, "PENUTUP");
    paragraph(doc, T.p9_penutup);

    doc.y += 12;
    signatureBlocks(doc, { client, vendor }, issueDate);

    renderSuratPerintahKerja(doc, {
      client,
      vendor,
      number,
      issueDate,
      value,
      projectName,
      projectLocation,
      durationDays,
      startDate,
      bankData,
      T,
    });

    /* Watermark + kotak paraf di semua halaman (footer teks dihapus) */
    const range = doc.bufferedPageRange();
    const lastIndex = range.start + range.count - 1;
    for (
      let index = range.start;
      index < range.start + range.count;
      index += 1
    ) {
      doc.switchToPage(index);
      if (contract.status === "DRAFT") drawDraftWatermark(doc);
      // Halaman terakhir memakai blok tanda tangan penuh, jadi tanpa paraf.
      if (index !== lastIndex) {
        drawParafBoxes(doc);
      }
    }

    doc.end();
  });
}

module.exports = {
  renderSpkSubconPdf,
  safeSpkSubconPdfFilename,
  listSubconTextBlocks,
  normalizeSubconTextInput,
  SUBCON_TEXT_PLACEHOLDERS,
  rupiah,
  dateId,
  parafBoxGeometry,
};