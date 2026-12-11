const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const numberValue = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  return Number(String(value ?? '').replace(',', '.').replace(/[^0-9.-]/g, '')) || 0;
};

export const clampPercent = (n) => Math.min(100, Math.max(0, round2(numberValue(n))));

/**
 * Distribusikan ulang persentase daftar termin agar totalnya tepat `targetPercent`.
 * Sisa pembulatan diletakkan pada termin terakhir agar tidak over/under 100%.
 */
export function rebalanceTermsToTarget(currentTerms = [], targetPercent = 100, contractValue = 0) {
  const target = clampPercent(targetPercent);
  const totalVal = numberValue(contractValue);
  if (!Array.isArray(currentTerms) || currentTerms.length === 0) return currentTerms || [];

  const currentPercent = currentTerms.reduce((sum, term) => sum + Math.max(0, numberValue(term.percent)), 0);
  if (currentPercent <= 0) {
    return currentTerms.map((term, index) => {
      const percent = index === 0 ? target : 0;
      return { ...term, percent, amount: Math.round((totalVal * percent) / 100) };
    });
  }

  let allocated = 0;
  return currentTerms.map((term, index) => {
    const rawPct = Math.max(0, numberValue(term.percent));
    const percent =
      index === currentTerms.length - 1
        ? Math.max(0, round2(target - allocated))
        : Math.max(0, round2((rawPct * target) / currentPercent));
    allocated = round2(allocated + percent);
    return {
      ...term,
      percent,
      amount: Math.round((totalVal * percent) / 100),
    };
  });
}

/**
 * Saat persen salah satu termin diubah:
 * - Total DP + semua termin + retensi dijaga agar tidak over 100% dan langsung seimbang ke 100%.
 * - Jika total > 100%, kurangi berurutan: termin setelahnya (dari belakang) -> termin sebelumnya -> DP -> Retensi.
 * - Jika total < 100%, tambahkan selisih ke termin terakhir setelahnya -> termin sebelumnya -> DP (SUBCON) / Retensi (CLIENT).
 */
export function rebalanceOnTermPercentChange({
  terms = [],
  index,
  rawValue,
  dpPercent = 0,
  retentionPercent = 0,
  contractValue = 0,
  allowDp = false,
} = {}) {
  const totalVal = numberValue(contractValue);
  const effectiveDp = allowDp ? clampPercent(dpPercent) : 0;
  const effectiveRetention = clampPercent(retentionPercent);

  if (!Array.isArray(terms) || index < 0 || index >= terms.length) {
    return {
      terms: terms || [],
      dpPercent: effectiveDp,
      dpChanged: false,
      retentionPercent: effectiveRetention,
      retentionChanged: false,
    };
  }

  const isBlank = String(rawValue ?? '').trim() === '';
  const parsedRaw = isBlank ? 0 : numberValue(rawValue);
  const clampedEdited = clampPercent(parsedRaw);
  const storedEditedValue = isBlank
    ? ''
    : parsedRaw > 100 || parsedRaw < 0
      ? clampedEdited
      : rawValue;

  const nextPercents = terms.map((term, idx) =>
    idx === index ? clampedEdited : clampPercent(term.percent),
  );
  let nextDp = effectiveDp;
  let nextRetention = effectiveRetention;

  const sumTerms = nextPercents.reduce((sum, p) => round2(sum + p), 0);
  const currentTotal = round2(nextDp + sumTerms + nextRetention);
  let delta = round2(currentTotal - 100);

  if (delta > 0) {
    // 1. Kurangi termin setelah index (dari belakang)
    for (let i = nextPercents.length - 1; i > index && delta > 0; i -= 1) {
      const take = Math.min(nextPercents[i], delta);
      if (take > 0) {
        nextPercents[i] = round2(nextPercents[i] - take);
        delta = round2(delta - take);
      }
    }
    // 2. Kurangi termin sebelum index (mundur)
    for (let i = index - 1; i >= 0 && delta > 0; i -= 1) {
      const take = Math.min(nextPercents[i], delta);
      if (take > 0) {
        nextPercents[i] = round2(nextPercents[i] - take);
        delta = round2(delta - take);
      }
    }
    // 3. Kurangi DP (bila SPK Subcon)
    if (allowDp && delta > 0 && nextDp > 0) {
      const take = Math.min(nextDp, delta);
      nextDp = round2(nextDp - take);
      delta = round2(delta - take);
    }
    // 4. Kurangi Retensi
    if (delta > 0 && nextRetention > 0) {
      const take = Math.min(nextRetention, delta);
      nextRetention = round2(nextRetention - take);
      delta = round2(delta - take);
    }
  } else if (delta < 0) {
    const slack = round2(-delta);
    if (nextPercents.length - 1 > index) {
      const targetIdx = nextPercents.length - 1;
      nextPercents[targetIdx] = round2(nextPercents[targetIdx] + slack);
    } else if (index > 0) {
      const targetIdx = index - 1;
      nextPercents[targetIdx] = round2(nextPercents[targetIdx] + slack);
    } else if (allowDp) {
      nextDp = clampPercent(nextDp + slack);
    } else {
      nextRetention = clampPercent(nextRetention + slack);
    }
  }

  const nextTerms = terms.map((term, idx) => {
    const pct = nextPercents[idx];
    return {
      ...term,
      percent: idx === index ? storedEditedValue : pct,
      amount: Math.round((totalVal * pct) / 100),
    };
  });

  return {
    terms: nextTerms,
    dpPercent: round2(nextDp),
    dpChanged: Math.abs(nextDp - effectiveDp) > 0.0001,
    retentionPercent: round2(nextRetention),
    retentionChanged: Math.abs(nextRetention - effectiveRetention) > 0.0001,
  };
}

/**
 * Saat DP (%) diubah: retensi dikurangi hanya jika DP + Retensi > 100%,
 * lalu seluruh termin disesuaikan ke sisa target `100 - DP - Retensi`.
 */
export function rebalanceOnDpChange({
  terms = [],
  nextDpPercent = 0,
  retentionPercent = 0,
  contractValue = 0,
} = {}) {
  const dp = clampPercent(nextDpPercent);
  const ret = clampPercent(retentionPercent);
  const nextRetention = dp + ret > 100 ? round2(100 - dp) : ret;
  const termsTarget = Math.max(0, round2(100 - dp - nextRetention));
  const nextTerms = rebalanceTermsToTarget(terms, termsTarget, contractValue);

  return {
    terms: nextTerms,
    dpPercent: dp,
    retentionPercent: nextRetention,
    retentionChanged: Math.abs(nextRetention - ret) > 0.0001,
  };
}

/**
 * Saat Retensi (%) diubah: jika `allowDp` aktif dan Retensi + DP > 100%,
 * DP dikurangi menjadi `100 - Retensi`, lalu termin disesuaikan ke sisa target.
 */
export function rebalanceOnRetentionChange({
  terms = [],
  nextRetentionPercent = 0,
  dpPercent = 0,
  contractValue = 0,
  allowDp = false,
} = {}) {
  const ret = clampPercent(nextRetentionPercent);
  const dp = allowDp ? clampPercent(dpPercent) : 0;
  const nextDp = allowDp && ret + dp > 100 ? round2(100 - ret) : dp;
  const termsTarget = Math.max(0, round2(100 - ret - nextDp));
  const nextTerms = rebalanceTermsToTarget(terms, termsTarget, contractValue);

  return {
    terms: nextTerms,
    dpPercent: nextDp,
    dpChanged: Math.abs(nextDp - dp) > 0.0001,
    retentionPercent: ret,
  };
}

/**
 * Saat sebuah baris termin dihapus, termin tersisa diseimbangkan ke `100 - DP - Retensi`.
 */
export function rebalanceOnRemoveTerm({
  terms = [],
  index,
  dpPercent = 0,
  retentionPercent = 0,
  contractValue = 0,
  allowDp = false,
} = {}) {
  if (!Array.isArray(terms) || terms.length <= 1) return terms || [];
  const remaining = terms.filter((_, termIndex) => termIndex !== index);
  const dp = allowDp ? clampPercent(dpPercent) : 0;
  const ret = clampPercent(retentionPercent);
  const target = Math.max(0, round2(100 - ret - dp));
  return rebalanceTermsToTarget(remaining, target, contractValue);
}
