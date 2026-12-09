import React from "react";
import { Calendar, Image, TrendingUp } from "lucide-react";
import {
  formatDate,
  formatPercent,
  getLocalTodayInputDate,
  toInputDate,
} from "../services/utils";

function buildFallbackDailySummary(days = [], items = []) {
  if (!Array.isArray(days) || days.length === 0) return [];
  const leafBreakdowns = [];
  for (const item of items || []) {
    if (item?.hasChildren) continue;
    const map = new Map();
    for (const bd of item.dailyBreakdown || []) {
      map.set(bd.dayNumber, bd);
    }
    leafBreakdowns.push(map);
  }

  let runningWeight = 0;
  return days.map((day) => {
    let dailyRaw = 0;
    let itemCount = 0;
    let photoCount = 0;

    for (const map of leafBreakdowns) {
      const bd = map.get(day.dayNumber);
      if (!bd) continue;
      dailyRaw += Number(bd.bobot || 0);
      const photosLen = Array.isArray(bd.photoUrls) ? bd.photoUrls.length : 0;
      const hasActivity = Boolean(
        bd.hasProgress || Number(bd.progress || 0) > 0 || photosLen > 0,
      );
      if (hasActivity) itemCount += 1;
      photoCount += photosLen;
    }

    runningWeight += dailyRaw;
    return {
      dayNumber: day.dayNumber,
      date: day.date,
      dateKey: toInputDate(day.date),
      dailyWeight: Math.round(dailyRaw * 100) / 100,
      cumulativeWeight: Math.min(
        100,
        Math.max(0, Math.round(runningWeight * 100) / 100),
      ),
      itemCount,
      photoCount,
    };
  });
}

export default function JoinOpnameDailyAccumulation({
  dailySummary = [],
  days = [],
  items = [],
  selectedDate = "",
  onSelectDate,
  title = "Akumulasi Progress Harian",
}) {
  const stripRef = React.useRef(null);
  const [userFilterMode, setUserFilterMode] = React.useState(null);

  const resolvedSummary = React.useMemo(() => {
    if (Array.isArray(dailySummary) && dailySummary.length > 0) {
      return dailySummary.map((entry) => ({
        ...entry,
        dateKey: entry.dateKey || toInputDate(entry.date),
        dailyWeight: Number(entry.dailyWeight || 0),
        cumulativeWeight: Number(entry.cumulativeWeight || 0),
        itemCount: Number(entry.itemCount || 0),
        photoCount: Number(entry.photoCount || 0),
      }));
    }
    return buildFallbackDailySummary(days, items);
  }, [dailySummary, days, items]);

  const activeCount = React.useMemo(
    () =>
      resolvedSummary.filter(
        (s) => s.dailyWeight > 0 || s.itemCount > 0 || s.photoCount > 0,
      ).length,
    [resolvedSummary],
  );

  const effectiveFilter = userFilterMode || (activeCount > 0 ? "ACTIVE" : "ALL");

  const visibleEntries = React.useMemo(() => {
    if (effectiveFilter === "ALL") return resolvedSummary;
    return resolvedSummary.filter(
      (s) =>
        s.dailyWeight > 0 ||
        s.itemCount > 0 ||
        s.photoCount > 0 ||
        (selectedDate && s.dateKey === selectedDate),
    );
  }, [resolvedSummary, effectiveFilter, selectedDate]);

  const selectedMetrics = React.useMemo(() => {
    if (resolvedSummary.length === 0) {
      return {
        dailyWeight: 0,
        cumulativeWeight: 0,
        itemCount: 0,
        photoCount: 0,
      };
    }
    if (!selectedDate) {
      return resolvedSummary[resolvedSummary.length - 1];
    }
    const exact = resolvedSummary.find((s) => s.dateKey === selectedDate);
    if (exact) return exact;

    let latestBefore = null;
    for (const s of resolvedSummary) {
      if (s.dateKey && s.dateKey <= selectedDate) {
        latestBefore = s;
      }
    }
    return {
      dailyWeight: 0,
      cumulativeWeight: latestBefore ? latestBefore.cumulativeWeight : 0,
      itemCount: 0,
      photoCount: 0,
    };
  }, [resolvedSummary, selectedDate]);

  const todayKey = getLocalTodayInputDate();

  React.useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const selectedEl = strip.querySelector(".jo-accum-day.is-selected");
    if (!selectedEl) return;
    const targetLeft =
      selectedEl.offsetLeft - strip.clientWidth / 2 + selectedEl.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
  }, [selectedDate, effectiveFilter, visibleEntries.length]);

  if (resolvedSummary.length === 0) return null;

  return (
    <div className="jo-card jo-accum-panel">
      <div className="jo-accum-header">
        <div>
          <div className="jo-accum-title-row">
            <TrendingUp size={16} color="#d4af37" />
            <h2>{title}</h2>
          </div>
          <p>
            Pantau tambahan bobot harian dan akumulasi kumulatif tanpa perlu
            menggeser tabel panjang. Klik kartu hari untuk memilih tanggal opname.
          </p>
        </div>

        <div className="jo-accum-filter-group">
          <button
            type="button"
            className={`jo-filter-pill ${effectiveFilter === "ACTIVE" ? "is-active" : ""}`}
            onClick={() => setUserFilterMode("ACTIVE")}
            disabled={activeCount === 0}
            title={
              activeCount === 0
                ? "Belum ada hari dengan input progress"
                : "Tampilkan hanya hari yang memiliki progress/foto"
            }
          >
            Hari Berprogres ({activeCount})
          </button>
          <button
            type="button"
            className={`jo-filter-pill ${effectiveFilter === "ALL" ? "is-active" : ""}`}
            onClick={() => setUserFilterMode("ALL")}
          >
            Semua Hari ({resolvedSummary.length})
          </button>
        </div>
      </div>

      <div className="jo-accum-kpis">
        <div className="jo-accum-kpi">
          <span className="jo-accum-kpi-label">
            <Calendar size={12} />
            Progress {selectedDate ? formatDate(selectedDate) : "Tanggal Dipilih"}
          </span>
          <strong className="jo-accum-kpi-value is-daily">
            +{formatPercent(selectedMetrics.dailyWeight)}%
          </strong>
          <small className="jo-accum-kpi-sub">
            {selectedMetrics.itemCount} item dikerjakan · {selectedMetrics.photoCount} foto
          </small>
        </div>

        <div className="jo-accum-kpi is-cumulative">
          <span className="jo-accum-kpi-label">
            <TrendingUp size={12} />
            Akumulasi s/d {selectedDate ? formatDate(selectedDate) : "Saat Ini"}
          </span>
          <strong className="jo-accum-kpi-value">
            {formatPercent(selectedMetrics.cumulativeWeight)}%
          </strong>
          <div className="jo-accum-progress-track">
            <div
              className="jo-accum-progress-bar"
              style={{
                width: `${Math.min(100, Math.max(0, selectedMetrics.cumulativeWeight))}%`,
              }}
            />
          </div>
        </div>
      </div>

      <div className="jo-accum-strip" ref={stripRef}>
        {visibleEntries.map((entry) => {
          const isSelected = Boolean(selectedDate && entry.dateKey === selectedDate);
          const isToday = entry.dateKey === todayKey;
          const hasActivity =
            entry.dailyWeight > 0 || entry.itemCount > 0 || entry.photoCount > 0;
          const cardClasses = [
            "jo-accum-day",
            isSelected ? "is-selected" : "",
            isToday ? "is-today" : "",
            hasActivity ? "has-activity" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              key={`${entry.dayNumber}-${entry.dateKey}`}
              type="button"
              className={cardClasses}
              onClick={() => entry.dateKey && onSelectDate?.(entry.dateKey)}
              title={`Pilih Hari ${entry.dayNumber} (${formatDate(entry.date)})`}
            >
              <div className="jo-accum-day-top">
                <span className="jo-accum-day-num">Hari {entry.dayNumber}</span>
                {isToday && <span className="jo-accum-today-badge">Hari Ini</span>}
              </div>
              <div className="jo-accum-day-date">{formatDate(entry.date)}</div>
              <div className="jo-accum-day-cum">
                {formatPercent(entry.cumulativeWeight)}%
              </div>
              <div className="jo-accum-progress-track is-mini">
                <div
                  className="jo-accum-progress-bar"
                  style={{
                    width: `${Math.min(100, Math.max(0, entry.cumulativeWeight))}%`,
                  }}
                />
              </div>
              <div className="jo-accum-day-meta">
                <span className={entry.dailyWeight > 0 ? "is-positive" : ""}>
                  +{formatPercent(entry.dailyWeight)}%
                </span>
                {entry.photoCount > 0 && (
                  <span className="jo-accum-photo-badge">
                    <Image size={11} />
                    {entry.photoCount}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
