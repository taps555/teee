"use strict";

/**
 * Normalisasi tanggal ke kunci kalender UTC `YYYY-MM-DD`.
 * @param {Date|string|null|undefined} value
 * @returns {string|null}
 */
function toUtcDateKey(value) {
  if (!value) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    return value.trim().slice(0, 10);
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Mengembalikan tanggal hari ini `YYYY-MM-DD` pada zona waktu WIB (Asia/Jakarta).
 * @param {Date} [now]
 * @returns {string}
 */
function getJakartaTodayKey(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Konversi `YYYY-MM-DD` menjadi objek Date UTC 00:00:00.000Z.
 * @param {string} dateKey
 * @returns {Date}
 */
function utcDateFromKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/**
 * Menghitung status pelaksanaan jadwal (Lebih Awal & Telat) untuk satu item RAB
 * dengan membandingkan DailyProgress terhadap TimeSchedule.
 *
 * Aturan:
 * - isEarly: ada realisasi progress sebelum `timeSchedule.startDate`.
 * - isActiveLate: `referenceDateKey > timeSchedule.endDate` dan total progress < 100%.
 * - isCompletedLate: total progress >= 100%, namun diselesaikan melewati `timeSchedule.endDate`
 *   (ada realisasi > endDate atau akumulasi hingga endDate belum mencapai 100%).
 * - isLate: `isActiveLate || isCompletedLate`.
 *
 * @param {Object} params
 * @param {Object|null} params.timeSchedule
 * @param {Array} params.dailyProgress
 * @param {boolean} [params.hasChildren=false]
 * @param {string} [params.referenceDateKey]
 */
function computeItemScheduleTiming({
  timeSchedule,
  dailyProgress = [],
  hasChildren = false,
  referenceDateKey = getJakartaTodayKey(),
}) {
  if (hasChildren) {
    return {
      hasSchedule: false,
      tsStartKey: null,
      tsEndKey: null,
      rekapProgress: null,
      isEarly: false,
      isLate: false,
      isActiveLate: false,
      isCompletedLate: false,
      earlyDates: [],
      lateDates: [],
      firstProgressDate: null,
      lastProgressDate: null,
    };
  }

  const tsStartKey = toUtcDateKey(timeSchedule?.startDate);
  const tsEndKey = toUtcDateKey(timeSchedule?.endDate);
  const hasSchedule = !!(tsStartKey && tsEndKey);

  const sortedProgress = [...(dailyProgress || [])]
    .map((p) => ({
      dateKey: toUtcDateKey(p.date),
      percent: Number(p.progressPercent || 0),
      hasPhotos: Array.isArray(p.photoUrls) && p.photoUrls.length > 0,
    }))
    .filter((p) => p.dateKey)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  let rawSumProgress = 0;
  let progressThroughEnd = 0;
  const earlyDateSet = new Set();
  const lateDateSet = new Set();
  let firstProgressDate = null;
  let lastProgressDate = null;

  for (const p of sortedProgress) {
    rawSumProgress += p.percent;
    const hasActualWork = p.percent > 0 || p.hasPhotos;
    if (hasActualWork) {
      if (!firstProgressDate) firstProgressDate = p.dateKey;
      lastProgressDate = p.dateKey;
    }

    if (hasSchedule) {
      if (p.dateKey <= tsEndKey) {
        progressThroughEnd += p.percent;
      }
      if (hasActualWork && p.dateKey < tsStartKey) {
        earlyDateSet.add(p.dateKey);
      }
      if (hasActualWork && p.dateKey > tsEndKey) {
        lateDateSet.add(p.dateKey);
      }
    }
  }

  const rekapProgress = Math.min(100, Math.max(0, rawSumProgress));
  const isCompleted = rekapProgress >= 100;
  const earlyDates = Array.from(earlyDateSet).sort();
  const lateDates = Array.from(lateDateSet).sort();

  const isEarly = hasSchedule && earlyDates.length > 0;
  const isCompletedLate =
    hasSchedule &&
    isCompleted &&
    (lateDates.length > 0 || progressThroughEnd < 100);
  const isActiveLate =
    hasSchedule &&
    !isCompleted &&
    !!referenceDateKey &&
    referenceDateKey > tsEndKey;
  const isLate = isActiveLate || isCompletedLate;

  return {
    hasSchedule,
    tsStartKey,
    tsEndKey,
    rekapProgress,
    isEarly,
    isLate,
    isActiveLate,
    isCompletedLate,
    earlyDates,
    lateDates,
    firstProgressDate,
    lastProgressDate,
  };
}

/**
 * Menghitung status progres dasar berdasarkan persentase rekap:
 * - 0%        -> BELUM MULAI
 * - 1 - 94%   -> ON PROGRESS (> 0 dan < 95)
 * - 95 - 99%  -> QUALITY CHECK (>= 95 dan < 100)
 * - 100%      -> SELESAI
 *
 * @param {number} rekapPercent
 * @returns {string}
 */
function statusForProgress(rekapPercent) {
  const pct = Number(rekapPercent) || 0;
  if (pct >= 100) return "SELESAI";
  if (pct >= 95) return "QUALITY CHECK";
  if (pct > 0) return "ON PROGRESS";
  return "BELUM MULAI";
}

/**
 * Format label status gabungan untuk tampilan export Excel/PDF.
 * @param {string} baseStatus
 * @param {Object} timing
 * @returns {string}
 */
function formatStatusWithTiming(baseStatus, timing) {
  if (!baseStatus) return "";
  if (!timing) return baseStatus;

  const markers = [];
  if (timing.isEarly) markers.push("LEBIH AWAL");

  if (baseStatus === "SELESAI" && timing.isCompletedLate) {
    markers.push("TELAT");
  } else if (timing.isActiveLate) {
    markers.push("TELAT");
  }

  if (markers.length === 0) return baseStatus;
  if (baseStatus === "SELESAI" && markers.length === 1 && markers[0] === "TELAT") {
    return "SELESAI (TELAT)";
  }
  return `${baseStatus} (${markers.join(", ")})`;
}

/**
 * Format label penanda jadwal singkat untuk Time Schedule export.
 * @param {Object} timing
 * @returns {string}
 */
function formatScheduleTimingBadge(timing) {
  if (!timing || !timing.hasSchedule) return "";
  const tags = [];
  if (timing.isEarly) tags.push("Lebih Awal");
  if (timing.isCompletedLate) tags.push("Selesai (Telat)");
  else if (timing.isActiveLate) tags.push("Telat");
  return tags.join(" | ");
}

module.exports = {
  toUtcDateKey,
  getJakartaTodayKey,
  utcDateFromKey,
  computeItemScheduleTiming,
  statusForProgress,
  formatStatusWithTiming,
  formatScheduleTimingBadge,
};
