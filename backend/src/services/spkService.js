'use strict';

const SPK_TIME_ZONE = 'Asia/Jakarta';
const SPK_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: SPK_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Tanggal kalender WIB (Asia/Jakarta) dari sebuah Date.
 * Container/produksi berjalan di UTC, sedangkan nomor SPK mengikuti tanggal
 * surat di Indonesia — tanpa konversi ini, SPK yang terbit antara 00:00–06:59 WIB
 * memakai tanggal (dan kadang bulan) kemarin, sehingga tanggal/bulan terlihat tertukar.
 */
function jakartaDateParts(date = new Date()) {
  const parts = SPK_DATE_FORMATTER.formatToParts(date);
  const pick = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  return { day: pick('day'), month: pick('month'), year: pick('year') };
}

function createSpkNumber(type, sequence, date = new Date()) {
  if (!['CLIENT', 'SUBCON'].includes(type)) {
    throw new TypeError('Tipe SPK harus CLIENT atau SUBCON.');
  }
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 999) {
    throw new RangeError('Urutan SPK harus bilangan bulat antara 1 dan 999.');
  }
  // Format register "No. SPK Klien.pdf": 021/SPK/006/011/DJP/2026
  // = urut / SPK / TANGGAL(3) / BULAN(3) / DJP / TAHUN (tanggal & bulan versi WIB)
  const pad = String(sequence).padStart(3, '0');
  const { day, month, year } = jakartaDateParts(date);
  return `${pad}/SPK/${String(day).padStart(3, '0')}/${String(month).padStart(3, '0')}/DJP/${year}`;
}

/**
 * Rapikan nomor SPK yang diisi manual agar seragam dengan register:
 * 2/SPK/26/11/DJP/2026 -> 002/SPK/026/011/DJP/2026
 */
function normalizeSpkNumberInput(raw) {
  const value = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!value) throw new Error('Nomor SPK wajib diisi.');
  const match = value.match(/^(\d{1,3})\/SPK\/(\d{1,3})\/(\d{1,3})\/DJP\/(\d{4})$/);
  if (!match) {
    throw new Error('Format nomor SPK harus NNN/SPK/TTT/BBB/DJP/TTTT, contoh 002/SPK/026/011/DJP/2026.');
  }
  const [, seq, day, month, year] = match;
  const pad3 = (part) => String(Number(part)).padStart(3, '0');
  const sequence = Number(seq);
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 999) {
    throw new Error('Nomor urut SPK harus antara 001 dan 999.');
  }
  const dayNumber = Number(day);
  const monthNumber = Number(month);
  if (dayNumber < 1 || dayNumber > 31) throw new Error('Tanggal pada nomor SPK harus 1–31.');
  if (monthNumber < 1 || monthNumber > 12) throw new Error('Bulan pada nomor SPK harus 1–12.');
  return `${pad3(seq)}/SPK/${pad3(day)}/${pad3(month)}/DJP/${year}`;
}

/**
 * Nomor urut SPK berikutnya = angka terkecil (1..999) yang belum dipakai.
 * SPK berstatus DIBATALKAN tidak dihitung, sehingga nomornya kembali bebas
 * dan bisa dipakai proyek lain tanpa menabrak nomor yang sudah terbit.
 */
function spkSequenceOf(raw) {
  const match = String(raw || '').match(/^\s*(\d{1,3})\s*\//);
  return match ? Number(match[1]) : null;
}

function nextFreeSpkSequence(usedNumbers = []) {
  const used = new Set();
  for (const raw of usedNumbers) {
    const sequence = spkSequenceOf(raw);
    if (sequence) used.add(sequence);
  }
  for (let candidate = 1; candidate <= 999; candidate += 1) {
    if (!used.has(candidate)) return candidate;
  }
  throw new RangeError('Nomor SPK tahun ini sudah habis (maksimal 999).');
}

function normalizeParty(party = {}, defaults = {}) {
  return {
    name: String(party.name ?? defaults.name ?? '').trim(),
    position: String(party.position ?? defaults.position ?? '').trim(),
    companyName: String(party.companyName ?? defaults.companyName ?? '').trim(),
    address: String(party.address ?? defaults.address ?? '').trim(),
    nik: String(party.nik ?? party.idNumber ?? defaults.nik ?? '').trim(),
    phone: String(party.phone ?? defaults.phone ?? '').trim(),
    signatureUrl: party.signatureUrl || defaults.signatureUrl || null,
  };
}

function buildSpkParties(type, data = {}) {
  if (!['CLIENT', 'SUBCON'].includes(type)) throw new Error('Tipe SPK tidak valid.');
  const project = data.project;
  if (!project?.id) throw new Error('Project SPK tidak ditemukan.');

  if (type === 'CLIENT') {
    const firstParty = normalizeParty(data.firstParty);
    // Nama & alamat client boleh diedit di form; project hanya jadi nilai
    // default saat field dikosongkan.
    const secondParty = normalizeParty({
      ...data.secondParty,
      name: String(data.secondParty?.name || '').trim() || project.client?.name || '',
      address: String(data.secondParty?.address || '').trim() || project.location || '',
    }, {
      position: 'Client / Pemberi Tugas',
    });
    if (!firstParty.name || !firstParty.position) {
      throw new Error('Nama dan jabatan Pihak Pertama wajib diisi.');
    }
    if (!secondParty.name || !secondParty.position) {
      throw new Error('Nama dan jabatan Pihak Kedua wajib diisi.');
    }
    return { firstParty, secondParty };
  }

  const partyInput = data.partyData || {};
  const hasStructuredParties = Boolean(
    data.firstParty || data.secondParty || partyInput.firstParty || partyInput.secondParty,
  );
  const legacyName = String(data.partyName || data.legacyPartyName || partyInput.contractorName || partyInput.name || '').trim();
  if (!hasStructuredParties) {
    if (!legacyName) throw new Error('Nama pihak/kontraktor wajib diisi.');
    return {
      sourceType: type,
      sourceId: project.id,
      name: legacyName,
      address: String(partyInput.address ?? project.location ?? '').trim(),
    };
  }

  const firstParty = normalizeParty(data.firstParty || partyInput.firstParty, {
    position: 'Direktur',
    companyName: 'PT. Dives Jaya Perkasa',
    address: 'Jl. Bulak Rukem Timur I No. 160, Surabaya',
  });
  const secondParty = normalizeParty(data.secondParty || partyInput.secondParty || {
    name: legacyName,
    position: 'Penyedia Jasa',
    address: partyInput.address || project.location || '',
    nik: partyInput.nik || partyInput.contractorNik,
    phone: partyInput.phone || partyInput.contractorPhone,
  });
  if (!firstParty.name || !firstParty.position) {
    throw new Error('Nama dan jabatan Pihak Pertama wajib diisi.');
  }
  if (!secondParty.name || !secondParty.position) {
    throw new Error('Nama dan jabatan Pihak Kedua wajib diisi.');
  }
  return { firstParty, secondParty };
}

function normalizeStoredSpkParties(type, partyData = {}, snapshot = {}) {
  const stored = snapshot.partyData || snapshot.parties || partyData || snapshot.party || {};
  if (type !== 'CLIENT') {
    // Subcon menyimpan firstParty (PT Dives) dan secondParty (subcon).
    if (stored.firstParty || stored.secondParty) {
      const defaults = {
        firstParty: { position: 'Direktur', companyName: 'PT. Dives Jaya Perkasa', address: 'Jl. Bulak Rukem Timur I No. 160, Surabaya' },
        secondParty: { position: 'Penyedia Jasa', address: snapshot.projectLocation || '' },
      };
      return {
        firstParty: normalizeParty(stored.firstParty, defaults.firstParty),
        secondParty: normalizeParty(stored.secondParty, defaults.secondParty),
      };
    }
    // Kontrak subcon lama hanya menyimpan satu objek pihak.
    return {
      firstParty: normalizeParty({}, {
        position: 'Direktur',
        companyName: 'PT. Dives Jaya Perkasa',
        address: 'Jl. Bulak Rukem Timur I No. 160, Surabaya',
      }),
      secondParty: normalizeParty({
        name: stored.contractorName || stored.name,
        position: 'Penyedia Jasa',
        address: stored.address || snapshot.projectLocation,
        nik: stored.nik || stored.contractorNik,
        phone: stored.phone || stored.contractorPhone,
      }, { position: 'Penyedia Jasa' }),
    };
  }
  if (stored.firstParty || stored.secondParty) {
    return {
      firstParty: normalizeParty(stored.firstParty),
      secondParty: normalizeParty(stored.secondParty),
    };
  }
  const legacy = normalizeParty(stored, {
    name: snapshot.clientName || '',
    position: 'Client / Pemberi Tugas',
    address: snapshot.projectLocation || '',
  });
  return {
    firstParty: normalizeParty({}, { companyName: 'PT. Dives Jaya Perkasa' }),
    secondParty: legacy,
  };
}

function buildSpkPartySnapshot(type, data = {}) {
  return buildSpkParties(type, data);
}

function parseRequiredDate(value, label) {
  if (value === null || value === undefined || value === '') {
    throw new Error(`${label} wajib diisi.`);
  }
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} tidak valid.`);
  return date;
}

function validateClientSchedule({ workDurationDays, startDate, endDate } = {}) {
  const duration = Number(workDurationDays);
  if (!Number.isSafeInteger(duration) || duration <= 0) {
    throw new Error('Durasi pekerjaan wajib lebih dari 0 hari.');
  }
  const parsedStart = parseRequiredDate(startDate, 'Tanggal mulai pekerjaan');
  const parsedEnd = parseRequiredDate(endDate, 'Tanggal selesai pekerjaan');
  if (parsedEnd.getTime() < parsedStart.getTime()) {
    throw new Error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
  }
  return { workDurationDays: duration, startDate: parsedStart, endDate: parsedEnd };
}

function cloneJson(value, fallback) {
  if (value === undefined || value === null) return fallback;
  return JSON.parse(JSON.stringify(value));
}

function normalizeDocumentTerms(terms = []) {
  return [...terms]
    .sort((left, right) => Number(left.order || 0) - Number(right.order || 0))
    .map((term, index) => ({
      label: String(term.label || `Termin ${index + 1}`).trim(),
      percent: Number(term.percent),
      amount: Number(term.amount),
      dueDescription: term.dueDescription ? String(term.dueDescription).trim() : null,
      milestone: term.milestone ? String(term.milestone).trim() : null,
      order: Number.isFinite(Number(term.order)) ? Number(term.order) : index,
    }));
}

function buildSpkDocumentSnapshot(contract = {}) {
  const source = contract.snapshot || {};
  const parties = normalizeStoredSpkParties(contract.type, contract.partyData, source);
  return {
    version: 1,
    projectName: String(source.projectName || ''),
    projectLocation: String(source.projectLocation || ''),
    clientName: String(source.clientName || ''),
    workScope: cloneJson(source.workScope, []),
    contractValue: Number(source.contractValue ?? contract.contractValue),
    contractValueWords: String(contract.contractValueWords || ''),
    parties: cloneJson(parties, {}),
    terms: normalizeDocumentTerms(contract.terms || []),
    dpMode: contract.dpMode || source.dpMode || null,
    dpPercent: Number(contract.dpPercent ?? source.dpPercent ?? 0),
    dpAmount: Number(contract.dpAmount ?? source.dpAmount ?? 0),
    retentionPercent: Number(contract.retentionPercent || 0),
    retentionAmount: Number(contract.retentionAmount || 0),
    workDurationDays: Number(contract.workDurationDays),
    startDate: contract.startDate instanceof Date ? contract.startDate.toISOString() : String(contract.startDate || ''),
    endDate: contract.endDate instanceof Date ? contract.endDate.toISOString() : String(contract.endDate || ''),
    notes: contract.notes ? String(contract.notes) : null,
    bankData: cloneJson(contract.bankData, {}),
  };
}

function resolveSpkDp(contractValue, options = {}) {
  const total = Number(contractValue || 0);
  const rawPercent = options.dpPercent;
  const rawAmount = options.dpAmount;
  const hasMode = options.dpMode === 'PERCENT' || options.dpMode === 'NOMINAL';
  const dpMode = hasMode
    ? options.dpMode
    : rawPercent !== undefined && rawPercent !== null && rawPercent !== '' && Number(rawPercent) > 0
      ? 'PERCENT'
      : 'NOMINAL';

  if (dpMode === 'PERCENT') {
    const dpPercent = Math.round(Number(rawPercent || 0) * 100) / 100;
    if (!Number.isFinite(dpPercent) || dpPercent < 0 || dpPercent > 100) {
      throw new Error('DP persen harus antara 0 sampai 100.');
    }
    const dpAmount = Math.round((total * dpPercent) / 100);
    return { dpMode: 'PERCENT', dpPercent, dpAmount };
  }

  const dpAmount = Math.round(Number(rawAmount || 0));
  if (!Number.isFinite(dpAmount) || dpAmount < 0) {
    throw new Error('Nominal DP tidak valid.');
  }
  if (total > 0 && dpAmount > total) {
    throw new Error('Nominal DP tidak boleh melebihi nilai kontrak.');
  }
  const dpPercent = total > 0 ? Math.round((dpAmount / total) * 10000) / 100 : 0;
  return { dpMode: 'NOMINAL', dpPercent, dpAmount };
}

function normalizeSpkTerms(terms, totalContractValue, retentionPercent = 0, requireComplete = true, dpOptions = {}) {
  const total = Number(totalContractValue);
  const retention = Number(retentionPercent);
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error('Nilai kontrak harus lebih besar dari nol.');
  }
  if (!Number.isFinite(retention) || retention < 0 || retention > 100) {
    throw new Error('Retensi harus berupa persentase dari 0 sampai 100.');
  }

  const dp = resolveSpkDp(total, dpOptions);
  const safeTerms = Array.isArray(terms) ? terms : [];
  if (safeTerms.length === 0 && dp.dpAmount <= 0) {
    throw new Error('Minimal harus ada satu termin pembayaran.');
  }

  let allocated = 0;
  let allocatedAmount = 0;
  const normalized = safeTerms.map((term, index) => {
    const percent = Number(term.percent);
    const amount = Number(term.amount);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw new Error(`Persentase termin ${index + 1} tidak valid.`);
    }
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error(`Nominal termin ${index + 1} tidak valid.`);
    }
    const expectedAmount = Math.round((total * percent) / 100);
    if (Math.abs(expectedAmount - amount) > 1) {
      throw new Error(`Nominal termin ${index + 1} tidak sesuai persentasenya.`);
    }
    allocated += percent;
    allocatedAmount += expectedAmount;
    return {
      label: String(term.label || `Termin ${index + 1}`).trim(),
      percent,
      amount: expectedAmount,
      dueDescription: String(term.dueDescription || '').trim() || null,
      milestone: String(term.milestone || '').trim() || null,
      order: index,
    };
  });

  const retentionAmount = Math.round((total * retention) / 100);
  const totalPercent = Math.round((dp.dpPercent + allocated + retention) * 100) / 100;
  const totalNominal = dp.dpAmount + allocatedAmount + retentionAmount;
  const percentBalanced = Math.abs(totalPercent - 100) <= 0.05;
  const nominalBalanced = Math.abs(totalNominal - total) <= 10;

  if (requireComplete && !percentBalanced && !nominalBalanced) {
    if (dp.dpAmount > 0 || dp.dpPercent > 0) {
      throw new Error(
        `Total DP, termin, dan retensi harus tepat 100% (DP ${dp.dpPercent}% + termin ${allocated}% + retensi ${retention}% = ${totalPercent}%).`,
      );
    }
    throw new Error(`Total persentase termin dan retensi harus tepat 100% (termin ${allocated}% + retensi ${retention}% = ${totalPercent}%).`);
  }

  return {
    terms: normalized,
    retentionPercent: retention,
    retentionAmount,
    dpMode: dp.dpMode,
    dpPercent: dp.dpPercent,
    dpAmount: dp.dpAmount,
  };
}

function getSpkItemTotal(item = {}) {
  // Nilai kontrak memakai harga jual RAB. Prisma Decimal datang sebagai objek,
  // jadi selalu lewat Number() dan jangan mengandalkan perbandingan objek.
  const rabTotal = Number(item.rabTotalPrice);
  if (Number.isFinite(rabTotal) && rabTotal > 0) return rabTotal;
  const rapTotal = Number(item.rapTotalPrice);
  return Number.isFinite(rapTotal) ? rapTotal : 0;
}

// Pembulatan nilai kontrak ke ribuan terdekat (185.000.093 -> 185.000.000).
function roundToThousand(value) {
  return Math.round(Number(value || 0) / 1000) * 1000;
}

/**
 * Hitung nilai kontrak dari sumber RAB:
 *   harga penawaran (gross) -> diskon -> pembulatan ribuan -> nilai kontrak.
 * Nilai kontrak boleh direvisi manual (contractValueOverride) selama wajar.
 */
function resolveContractPricing(grossRaw, options = {}) {
  const grossTotal = Math.round(Number(grossRaw) || 0);
  const discountMode = options.discountMode === 'PERCENT' ? 'PERCENT' : 'NOMINAL';
  let discountPercent = null;
  let discountAmount = 0;
  if (discountMode === 'PERCENT') {
    const percent = Number(options.discountPercent ?? options.discountAmount ?? 0);
    if (!Number.isFinite(percent) || percent < 0) throw new TypeError('Diskon persen tidak valid.');
    if (percent > 100) throw new TypeError('Diskon persen tidak boleh melebihi 100%.');
    discountPercent = Math.round(percent * 100) / 100;
    discountAmount = Math.round((grossTotal * discountPercent) / 100);
  } else {
    discountAmount = Math.round(Number(options.discountAmount) || 0);
    if (discountAmount < 0) throw new TypeError('Diskon tidak boleh negatif.');
  }
  if (discountAmount > grossTotal) throw new TypeError('Diskon tidak boleh melebihi nilai penawaran.');
  const netTotal = grossTotal - discountAmount;
  const roundedTotal = roundToThousand(netTotal);

  const hasOverride = options.contractValueOverride !== undefined
    && options.contractValueOverride !== null
    && options.contractValueOverride !== '';
  let contractValue = roundedTotal;
  let manualOverride = false;
  if (hasOverride) {
    const override = Math.round(Number(options.contractValueOverride));
    if (!Number.isFinite(override) || override <= 0) {
      throw new TypeError('Nilai kontrak harus angka lebih dari 0.');
    }
    // Jika nilai yang dikirim sama dengan hasil pembulatan ribuan otomatis,
    // jangan tolak meskipun roundToThousand membulatkan ke atas (mis. ...600 -> ...1000).
    if (override !== roundedTotal) {
      if (override > grossTotal) {
        throw new TypeError('Nilai kontrak tidak boleh melebihi nilai penawaran.');
      }
      contractValue = override;
      manualOverride = true;
    }
  }

  return {
    grossTotal,
    discountMode,
    discountPercent,
    discountAmount,
    netTotal,
    roundedTotal,
    contractValue,
    manualOverride,
  };
}

function buildSpkSnapshot(project, source, items, type, options = {}) {
  const total = items.reduce((sum, item) => sum + getSpkItemTotal(item), 0);
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error('Total sumber RAB tidak valid atau bernilai nol.');
  }
  const pricing = resolveContractPricing(total, {
    discountMode: options.discountMode,
    discountPercent: options.discountPercent,
    discountAmount: options.discountAmount,
    contractValueOverride: options.contractValueOverride,
  });
  return {
    projectId: project.id,
    projectName: project.name,
    projectLocation: project.location,
    clientName: project.client?.name || '',
    sourceId: source.id,
    sourceType: 'RAB',
    contractValue: pricing.contractValue,
    pricing,
    workScope: items.map((item) => ({
      // Item PO Jasa membawa id barisnya di poJasaItemId; id RAB tetap di rabItemId.
      // Keduanya disimpan agar penguncian item subcon dan Join Opname Subcon bisa dilacak utuh.
      ...(item.poJasaItemId ? { poJasaItemId: item.poJasaItemId } : {}),
      rabItemId: item.rabItemId !== undefined ? item.rabItemId : item.id,
      ...(item.workCategoryId ? { workCategoryId: item.workCategoryId } : {}),
      ...(item.workCategoryCode ? { workCategoryCode: item.workCategoryCode } : {}),
      ...(item.workCategoryName ? { workCategoryName: item.workCategoryName } : {}),
      ...(item.workSubCategoryId ? { workSubCategoryId: item.workSubCategoryId } : {}),
      ...(item.workSubCategoryCode ? { workSubCategoryCode: item.workSubCategoryCode } : {}),
      ...(item.workSubCategoryName ? { workSubCategoryName: item.workSubCategoryName } : {}),
      ...(item.poId ? { poId: item.poId } : {}),
      ...(item.poNumber ? { poNumber: item.poNumber } : {}),
      ...(item.jasaId ? { jasaId: item.jasaId } : {}),
      ...(item.contractorName ? { contractorName: item.contractorName } : {}),
      ...(item.isBorongan ? { isBorongan: true } : {}),
      ...(item.isLumpSum ? { isLumpSum: true } : {}),
      ...(item.originalQty !== undefined && item.originalQty !== null ? { originalQty: Number(item.originalQty) } : {}),
      ...(item.originalUnit ? { originalUnit: item.originalUnit } : {}),
      name: item.name,
      unit: item.paymentUnit,
      volume: Number(item.volume),
      unitPrice: Number(item.rabUnitPrice || item.rapUnitPrice || 0),
      totalPrice: getSpkItemTotal(item),
    })),
    type,
  };
}

function buildSpkDraftUpdate({ existing, project, items, type, partyName, parties, firstParty, secondParty, terms, retentionPercent, dpMode, dpPercent, dpAmount, discountAmount, discountPercent, discountMode, contractValueOverride }) {
  if (!existing || existing.status !== 'DRAFT') {
    throw new Error('Hanya SPK DRAFT yang dapat diubah.');
  }
  const existingParties = normalizeStoredSpkParties(type, existing.partyData, existing.snapshot || {});
  const resolvedParties = buildSpkParties(type, {
    project,
    firstParty: firstParty ?? parties?.firstParty ?? existingParties.firstParty,
    secondParty: secondParty ?? parties?.secondParty ?? existingParties.secondParty,
    partyName,
    partyData: existing.partyData,
  });
  const snapshot = buildSpkSnapshot(project, { id: project.id }, items, type, {
    discountAmount,
    discountPercent,
    discountMode,
    contractValueOverride,
  });
  const termData = normalizeSpkTerms(terms, snapshot.contractValue, retentionPercent || 0, false, {
    dpMode,
    dpPercent,
    dpAmount,
  });
  return {
    type,
    contractValue: snapshot.contractValue,
    contractValueWords: null,
    snapshot: {
      ...snapshot,
      dpMode: termData.dpMode,
      dpPercent: termData.dpPercent,
      dpAmount: termData.dpAmount,
      party: resolvedParties,
      parties: resolvedParties,
      partyData: resolvedParties,
    },
    party: resolvedParties,
    partyData: resolvedParties,
    terms: termData.terms,
    retentionPercent: termData.retentionPercent,
    retentionAmount: termData.retentionAmount,
    dpMode: termData.dpMode,
    dpPercent: termData.dpPercent,
    dpAmount: termData.dpAmount,
  };
}

module.exports = {
  createSpkNumber,
  jakartaDateParts,
  normalizeSpkNumberInput,
  nextFreeSpkSequence,
  spkSequenceOf,
  roundToThousand,
  resolveContractPricing,
  normalizeParty,
  buildSpkParties,
  normalizeStoredSpkParties,
  buildSpkPartySnapshot,
  validateClientSchedule,
  buildSpkDocumentSnapshot,
  getSpkItemTotal,
  resolveSpkDp,
  normalizeSpkTerms,
  buildSpkSnapshot,
  buildSpkDraftUpdate,
};
