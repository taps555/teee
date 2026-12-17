import React from "react";
import { useJoinOpnameSubcon } from "../hooks/useJoinOpnameSubcon";
import { joinOpnameSubconService } from "../services/joinOpnameSubconService";
import {
  formatCurrency,
  formatPercent,
  formatDate,
  formatNumber,
  toInputDate,
} from "../services/utils";
import JoinOpnameTable from "../components/JoinOpnameTable";
import JoinOpnameDailyAccumulation from "../components/JoinOpnameDailyAccumulation";
import ProjectSelector from "../components/ProjectSelector";
import Header from "../components/Header";
import DateInputDDMMYYYY, { formatDateDisplay } from "../components/DateInputDDMMYYYY";
import { Image, Lock, Plus, Search, X } from "lucide-react";
import "../styles/JoinOpname.css";
import "../styles/TimeSchedulePage.css";
import { toast } from '../components/ToastHost';

function JoinOpnameSubconPage({ initialProjectId = null, onProjectChange }) {
  const dailyTableWrapperRef = React.useRef(null);
  const rekapCardRef = React.useRef(null);

  const {
    projectId,
    projectList,
    loadingProjects,
    projectError,
    data,
    loading,
    error,
    selectedDate,
    progressInputs,
    busyItems,
    workCategoryId,
    activeSubCategoryId,
    categories,
    subcategories,
    subCategoryCounts,
    unlockedSpks,
    handleProjectChange,
    handleSelectCategory,
    handleSelectSubCategory,
    handleDateChange,
    handleProgressChange,
    handleFileChange,
    handleRemovePendingFile,
    handleDeletePhoto,
    handleSaveProgress,
    handleSaveAllProgress,
    items,
    days,
    dailySummary,
    isNonSubconView,
    totalDays,
    startDate,
    groupedItems,
    filteredBreakdownItems,
    selectedDay,
    summary,
    unsavedChanges,
    savingBatch,
    scheduleFilter,
    setScheduleFilter,
    scheduleFilterCounts,
    searchQuery,
    setSearchQuery,
    earlyCandidates,
    handleAddManualEarlyItems,
    handleRemoveManualEarlyItem,
  } = useJoinOpnameSubcon(initialProjectId, onProjectChange);

  const [showEarlyModal, setShowEarlyModal] = React.useState(false);
  const [earlySearch, setEarlySearch] = React.useState("");
  const [selectedEarlyIds, setSelectedEarlyIds] = React.useState([]);

  const filteredEarlyCandidates = React.useMemo(() => {
    const q = earlySearch.trim().toLowerCase();
    if (!q) return earlyCandidates;
    return earlyCandidates.filter(
      (it) =>
        (it.name || "").toLowerCase().includes(q) ||
        (it.groupName || "").toLowerCase().includes(q) ||
        (it.contractorName || "").toLowerCase().includes(q) ||
        (it.spkNumber || "").toLowerCase().includes(q),
    );
  }, [earlyCandidates, earlySearch]);

  const toggleEarlyCandidate = (itemKey) => {
    setSelectedEarlyIds((prev) =>
      prev.includes(itemKey) ? prev.filter((x) => x !== itemKey) : [...prev, itemKey],
    );
  };

  const confirmAddEarlyItems = () => {
    if (selectedEarlyIds.length === 0) return;
    handleAddManualEarlyItems(selectedEarlyIds);
    if (scheduleFilter !== "ALL" && scheduleFilter !== "EARLY") {
      setScheduleFilter("ALL");
    }
    setSelectedEarlyIds([]);
    setEarlySearch("");
    setShowEarlyModal(false);
  };

  React.useEffect(() => {
    toast.dismiss("loading-jo-subcon");
    if (!loadingProjects && !loading && (error || projectError)) {
      toast.error(error || projectError, { id: "error-jo-subcon" });
    }
    return () => {
      toast.dismiss("loading-jo-subcon");
      toast.dismiss("error-jo-subcon");
    };
  }, [loadingProjects, loading, error, projectError]);

  React.useEffect(() => {
    if (dailyTableWrapperRef.current) {
      const currentDayEl = dailyTableWrapperRef.current.querySelector(
        ".jo-current-day-cell",
      );
      if (currentDayEl) {
        const wrapper = dailyTableWrapperRef.current;
        const scrollLeft =
          currentDayEl.offsetLeft -
          wrapper.clientWidth / 2 +
          currentDayEl.clientWidth / 2;
        wrapper.scrollTo({ left: scrollLeft, behavior: "smooth" });
      }
    }
  }, [selectedDate, days]);

  const dailySummaryMap = React.useMemo(() => {
    const map = new Map();
    (dailySummary || []).forEach((s) => map.set(s.dayNumber, s));
    return map;
  }, [dailySummary]);

  const isLockedView = Boolean(data?.locked);
  const activeProject = projectList.find((p) => p.id === projectId);
  const activeCategory = categories.find((c) => c.workCategoryId === workCategoryId);
  const activeSubCategory = subcategories.find((s) => s.id === activeSubCategoryId);
  const exportMeta = {
    projectName: activeProject?.name || data?.projectName || "",
    categoryCode: activeCategory?.code || data?.activeWorkCategoryCode || "",
    subCategoryCode: activeSubCategory?.code || activeSubCategory?.name || "",
  };

  return (
    <div className="flex flex-col min-h-screen bg-[#0c0b09] text-white">
      <Header />
      <div
        className="join-opname-page"
        style={{ flex: 1, minHeight: "auto", paddingTop: "8px" }}
      >
        <div className="join-opname-header">
          <div>
            <h1>Join Opname Subcon</h1>
            <p>
              Input progress aktual pekerjaan subcon per kategori yang SPK
              Subcon-nya sudah ditandatangani.
            </p>
          </div>
          <div className="join-opname-header-badge">
            {loading ? "Memuat..." : `${totalDays} Hari`}
          </div>
        </div>

        <div className="jo-card jo-project-card">
          <ProjectSelector
            projectId={projectId}
            projectList={projectList}
            loading={loadingProjects}
            onChange={handleProjectChange}
          />
          {projectError && <div className="jo-error-text">{projectError}</div>}
        </div>

        {!projectId ? (
          <div className="jo-card jo-empty">
            <h2>Pilih Project Terlebih Dahulu</h2>
            <p>Pilih project untuk melihat data Join Opname Subcon.</p>
          </div>
        ) : (
          <>
            <div className="jo-card jo-project-info">
              <div>
                <span>Tanggal Mulai Proyek</span>
                <strong>{formatDate(startDate)}</strong>
              </div>
              <div>
                <span>Tanggal Opname</span>
                <DateInputDDMMYYYY
                  value={selectedDate}
                  onChange={(val) =>
                    handleDateChange({ target: { value: val } })
                  }
                  disabled={loading}
                  style={{ maxWidth: "170px" }}
                  inputStyle={{ fontSize: "13px", padding: "6px 28px 6px 10px" }}
                />
              </div>
              <div>
                <span>Hari ke-</span>
                <strong>{selectedDay?.dayNumber || "-"}</strong>
              </div>
              <div>
                <span>Total Hari</span>
                <strong>{totalDays}</strong>
              </div>
            </div>

            <div className="jo-summary-grid">
              <div
                className="jo-card jo-summary-card"
                style={{ borderTop: "3px solid #e5e7eb" }}
              >
                <span>Total Item</span>
                <strong style={{ color: "#e5e7eb" }}>{summary.totalItems}</strong>
              </div>
              <div
                className="jo-card jo-summary-card"
                style={{ borderTop: "3px solid #ef4444" }}
              >
                <span>Belum Mulai</span>
                <strong style={{ color: "#ef4444" }}>{summary.notStarted}</strong>
              </div>
              <div
                className="jo-card jo-summary-card"
                style={{ borderTop: "3px solid #eab308" }}
              >
                <span>On Progress</span>
                <strong style={{ color: "#eab308" }}>{summary.onProgress}</strong>
              </div>
              <div
                className="jo-card jo-summary-card"
                style={{ borderTop: "3px solid #d946ef" }}
              >
                <span>Quality Check</span>
                <strong style={{ color: "#d946ef" }}>
                  {summary.qualityCheck}
                </strong>
              </div>
              <div
                className="jo-card jo-summary-card"
                style={{ borderTop: "3px solid #22c55e" }}
              >
                <span>Selesai</span>
                <strong style={{ color: "#22c55e" }}>{summary.completed}</strong>
              </div>
              <div
                className="jo-card jo-summary-card"
                style={{ borderTop: "3px solid #d4af37" }}
              >
                <span>Akumulasi Bobot</span>
                <strong style={{ color: "#d4af37" }}>
                  {formatPercent(summary.accumulatedWeight)}%
                </strong>
              </div>
            </div>

            {!isLockedView && items.length > 0 && (
              <div
                className="jo-card"
                style={{
                  marginTop: "16px",
                  borderLeft:
                    summary.unfilledDays > 0
                      ? "4px solid #ef4444"
                      : "4px solid #22c55e",
                  backgroundColor:
                    summary.unfilledDays > 0 ? "#1a1010" : "#0a1a10",
                  padding: "12px 16px",
                }}
              >
                <div
                  style={{
                    color: summary.unfilledDays > 0 ? "#ef4444" : "#22c55e",
                    fontWeight: "bold",
                    fontSize: "13px",
                  }}
                >
                  {summary.unfilledDays > 0
                    ? `⚠️ Perhatian: Terdapat ${summary.unfilledDays} hari kerja di mana progress harian tidak diisi secara lengkap.`
                    : "✔️ Semua hari kerja telah diisi dengan lengkap sejauh ini."}
                </div>
              </div>
            )}

            {loading && (
              <div className="jo-card jo-loading">
                <div className="jo-spinner" />
                <span>Memuat data Join Opname Subcon...</span>
              </div>
            )}
            {error && !loading && (
              <div className="jo-card jo-error-card">
                <strong>Gagal memuat data</strong>
                <p>{error}</p>
              </div>
            )}

            {!loading && !error && data && (
              <>
                <div
                  className="jo-card jo-control-card"
                  style={{
                    marginBottom: "16px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "14px",
                  }}
                >
                  <div>
                    <h2
                      style={{
                        fontSize: "13px",
                        fontWeight: 600,
                        color: "#9ca3af",
                        marginBottom: "8px",
                        textTransform: "uppercase",
                        letterSpacing: "0.04em",
                      }}
                    >
                      Kategori Pekerjaan (Berdasarkan SPK Subcon Ditandatangani)
                    </h2>
                    <div
                      className="jo-chip-scroll-row"
                      style={{
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      {categories.length === 0 ? (
                        <span style={{ fontSize: "12px", color: "#888" }}>
                          Project ini belum memiliki kategori pekerjaan aktif.
                        </span>
                      ) : (
                        categories.map((cat) => {
                          const isActive =
                            cat.unlocked && workCategoryId === cat.workCategoryId;
                          const isNonSubcon = Boolean(cat.isNonSubcon);
                          return (
                            <button
                              type="button"
                              key={cat.workCategoryId}
                              aria-disabled={!cat.unlocked}
                              className={`tsp-btn ${isActive ? "tsp-btn-primary" : ""} ${!cat.unlocked ? "jo-cat-locked" : ""} ${isNonSubcon ? "jo-cat-non-subcon" : ""}`}
                              style={{ minWidth: "100px", cursor: cat.unlocked ? "pointer" : "not-allowed" }}
                              title={
                                isNonSubcon
                                  ? `Item RAB di luar SPK Subcon aktif (${cat.itemCount} item)`
                                  : cat.unlocked
                                    ? `${cat.name} (${cat.spkCount} SPK Subcon · ${cat.itemCount} item)`
                                    : "SPK Subcon kategori ini belum di tandatangani"
                              }
                              onClick={() => handleSelectCategory(cat)}
                            >
                              {!cat.unlocked && <Lock size={13} />}
                              <span>
                                {isNonSubcon
                                  ? `NON-SUBCON (${cat.itemCount})`
                                  : String(cat.code || cat.name).toUpperCase()}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {!isLockedView && (
                    <>
                      <div
                        style={{
                          borderTop: "1px solid #2a261e",
                          paddingTop: "10px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            marginBottom: "8px",
                          }}
                        >
                          <span
                            style={{
                              fontSize: "12px",
                              fontWeight: 600,
                              color: "#d4af37",
                              textTransform: "uppercase",
                              letterSpacing: "0.04em",
                            }}
                          >
                            Sub Label (Subkategori)
                          </span>
                        </div>
                        <div
                          className="jo-chip-scroll-row"
                          style={{
                            display: "flex",
                            gap: "8px",
                            flexWrap: "wrap",
                            alignItems: "center",
                          }}
                        >
                          <button
                            type="button"
                            className={`tsp-btn tsp-btn-sm ${!activeSubCategoryId ? "tsp-btn-primary" : ""}`}
                            onClick={() => handleSelectSubCategory("")}
                          >
                            Semua
                          </button>
                          {subcategories.length === 0 ? (
                            <span style={{ fontSize: "12px", color: "#888" }}>
                              Belum ada subkategori pada SPK kategori ini
                            </span>
                          ) : (
                            subcategories.map((subcat) => {
                              const count = subCategoryCounts[subcat.id];
                              const countLabel =
                                count !== undefined ? ` (${count})` : "";
                              return (
                                <button
                                  type="button"
                                  key={subcat.id}
                                  className={`tsp-btn tsp-btn-sm ${activeSubCategoryId === subcat.id ? "tsp-btn-primary" : ""}`}
                                  onClick={() =>
                                    handleSelectSubCategory(subcat.id)
                                  }
                                >
                                  {subcat.code || subcat.name}
                                  {countLabel}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>

                      {isNonSubconView ? (
                        <div className="jo-spk-summary-bar">
                          <span style={{ fontWeight: 600, color: "#38bdf8" }}>
                            Mode Non-Subcon / Internal:
                          </span>
                          <span>
                            Menampilkan item pekerjaan RAB yang belum/tidak masuk SPK Subcon aktif. Progress tersimpan dan langsung terefleksi di Join Opname Client &amp; Dashboard.
                          </span>
                          <span
                            style={{
                              marginLeft: "auto",
                              color: "#e5e7eb",
                              fontWeight: 600,
                            }}
                          >
                            Total Nilai RAP:{" "}
                            <span style={{ color: "#d4af37" }}>
                              {formatCurrency(data.totalContract || 0)}
                            </span>
                          </span>
                        </div>
                      ) : unlockedSpks.length > 0 && (
                        <div className="jo-spk-summary-bar">
                          <span style={{ fontWeight: 600, color: "#d4af37" }}>
                            SPK Subcon Aktif:
                          </span>
                          {unlockedSpks.map((spk) => (
                            <span key={spk.id} className="jo-spk-summary-chip">
                              <strong style={{ color: "#e5c158" }}>
                                {spk.spkNumber}
                              </strong>
                              <span>·</span>
                              <span>{spk.contractorName}</span>
                            </span>
                          ))}
                          <span
                            style={{
                              marginLeft: "auto",
                              color: "#e5e7eb",
                              fontWeight: 600,
                            }}
                          >
                            Total Nilai Deal:{" "}
                            <span style={{ color: "#d4af37" }}>
                              {formatCurrency(data.totalContract || 0)}
                            </span>
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {isLockedView ? (
                  <div className="jo-card jo-locked-panel">
                    <Lock size={28} color="#d4af37" />
                    <h3>
                      {data.lockMessage ||
                        "SPK Subcon kategori ini belum di tandatangani"}
                    </h3>
                    <p>
                      Join Opname Subcon untuk suatu kategori baru terbuka
                      setelah SPK Subcon kategori tersebut dibuat dan berstatus{" "}
                      <strong>DITANDATANGANI</strong> di menu{" "}
                      <strong>Document → SPK Subcon</strong>.
                    </p>
                  </div>
                ) : (
                  <>
                    {days.length > 0 && (
                      <JoinOpnameDailyAccumulation
                        dailySummary={dailySummary}
                        days={days}
                        items={items}
                        selectedDate={selectedDate}
                        onSelectDate={(dateKey) =>
                          handleDateChange({ target: { value: dateKey } })
                        }
                        title={
                          isNonSubconView
                            ? "Akumulasi Progress Harian (Non-Subcon)"
                            : "Akumulasi Progress Harian Subcon"
                        }
                      />
                    )}
                    <div className="jo-card jo-table-card" ref={rekapCardRef}>
                      <div className="jo-table-header">
                        <div>
                          <h2>
                            {isNonSubconView
                              ? "Rekap Progress Non-Subcon"
                              : "Rekap Progress Subcon"}
                          </h2>
                          <p>
                            {isNonSubconView
                              ? "Input progress dan upload foto item non-SPK pada tanggal yang dipilih, lalu simpan."
                              : "Input progress dan upload foto subcon pada tanggal yang dipilih, lalu simpan."}
                          </p>
                        </div>
                        <div
                          className="jo-table-actions"
                          style={{
                            display: "flex",
                            gap: "10px",
                            alignItems: "center",
                            flexWrap: "wrap",
                          }}
                        >
                          {unsavedChanges?.size > 0 && (
                            <button
                              type="button"
                              className="jo-btn jo-btn-save"
                              onClick={handleSaveAllProgress}
                              disabled={savingBatch}
                              style={{
                                backgroundColor: "#10b981",
                                borderColor: "#10b981",
                              }}
                            >
                              {savingBatch
                                ? "Menyimpan..."
                                : `Simpan Semua Perubahan (${unsavedChanges.size})`}
                            </button>
                          )}
                          <button
                            type="button"
                            className="jo-btn jo-btn-early"
                            onClick={() => {
                              setSelectedEarlyIds([]);
                              setEarlySearch("");
                              setShowEarlyModal(true);
                            }}
                            disabled={earlyCandidates.length === 0}
                            title={
                              earlyCandidates.length > 0
                                ? "Tambah pekerjaan yang dikerjakan lebih awal sebelum jadwal TS"
                                : "Tidak ada item yang dijadwalkan setelah tanggal opname ini"
                            }
                          >
                            <Plus size={14} />
                            Input Lebih Awal ({earlyCandidates.length})
                          </button>
                          <div className="jo-selected-date">
                            {formatDate(selectedDate)}
                          </div>
                          <select
                            className="jo-btn jo-btn-primary"
                            style={{ appearance: "none", cursor: "pointer" }}
                            value=""
                            onChange={(e) => {
                              if (e.target.value) {
                                joinOpnameSubconService.exportExcel(
                                  projectId,
                                  selectedDate,
                                  e.target.value,
                                  null,
                                  exportMeta,
                                  isNonSubconView ? workCategoryId : null,
                                );
                                e.target.value = "";
                              }
                            }}
                          >
                            <option value="" disabled>
                              ⬇ Excel
                            </option>
                            <option value="daily">Harian</option>
                            <option value="weekly">Mingguan</option>
                            <option value="monthly">Bulanan</option>
                            <option value="overall">Keseluruhan</option>
                          </select>
                          <select
                            className="jo-btn jo-btn-primary"
                            style={{ appearance: "none", cursor: "pointer" }}
                            value=""
                            onChange={(e) => {
                              if (e.target.value) {
                                joinOpnameSubconService
                                  .exportPdf(
                                    projectId,
                                    workCategoryId,
                                    selectedDate,
                                    e.target.value,
                                    activeSubCategoryId,
                                    exportMeta,
                                  )
                                  .catch((err) => toast.error(err?.message || "Gagal membuka preview PDF."));
                                e.target.value = "";
                              }
                            }}
                          >
                            <option value="" disabled>
                              ⬇ PDF
                            </option>
                            <option value="daily">Harian</option>
                            <option value="weekly">Mingguan</option>
                            <option value="monthly">Bulanan</option>
                            <option value="overall">Keseluruhan</option>
                          </select>
                        </div>
                      </div>

                      <div className="jo-search-row">
                        <div className="jo-search-bar">
                          <Search size={15} />
                          <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder={
                              isNonSubconView
                                ? "Cari nama pekerjaan, group, atau sub label..."
                                : "Cari nama pekerjaan, group, subcon, atau no. SPK..."
                            }
                            aria-label="Cari item pekerjaan"
                          />
                          {searchQuery && (
                            <button
                              type="button"
                              className="jo-search-clear"
                              onClick={() => setSearchQuery("")}
                              aria-label="Hapus pencarian"
                              title="Hapus pencarian"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                        {searchQuery.trim() && (
                          <span className="jo-search-meta">
                            Menampilkan {scheduleFilterCounts.ALL} pekerjaan
                          </span>
                        )}
                      </div>

                      <div className="jo-schedule-filter-bar">
                        <button
                          type="button"
                          className={`jo-filter-pill ${scheduleFilter === "ALL" ? "is-active" : ""}`}
                          onClick={() => setScheduleFilter("ALL")}
                        >
                          Semua ({scheduleFilterCounts.ALL})
                        </button>
                        <button
                          type="button"
                          className={`jo-filter-pill ${scheduleFilter === "IN_SCHEDULE" ? "is-active" : ""}`}
                          onClick={() => setScheduleFilter("IN_SCHEDULE")}
                        >
                          Sesuai Jadwal ({scheduleFilterCounts.IN_SCHEDULE})
                        </button>
                        <button
                          type="button"
                          className={`jo-filter-pill is-early ${scheduleFilter === "EARLY" ? "is-active" : ""}`}
                          onClick={() => setScheduleFilter("EARLY")}
                        >
                          Lebih Awal ({scheduleFilterCounts.EARLY})
                        </button>
                        <button
                          type="button"
                          className={`jo-filter-pill is-late ${scheduleFilter === "LATE" ? "is-active" : ""}`}
                          onClick={() => setScheduleFilter("LATE")}
                        >
                          Telat ({scheduleFilterCounts.LATE})
                        </button>
                      </div>

                      <JoinOpnameTable
                        groupedItems={groupedItems}
                        progressInputs={progressInputs}
                        busyItems={busyItems}
                        selectedDate={selectedDate}
                        handleProgressChange={handleProgressChange}
                        handleFileChange={handleFileChange}
                        handleRemovePendingFile={handleRemovePendingFile}
                        handleDeletePhoto={handleDeletePhoto}
                        handleRemoveManualEarlyItem={handleRemoveManualEarlyItem}
                        handleSaveProgress={handleSaveProgress}
                        priceLabel={isNonSubconView ? "Nilai RAP" : "Nilai Deal SPK"}
                        getRowId={(item) => item.itemKey}
                        getRowPrice={(item) => item.dealTotalPrice}
                        showSubconMeta={!isNonSubconView}
                        searchQuery={searchQuery}
                      />
                    </div>

                    {items.length > 0 && (
                      <div className="jo-card jo-breakdown-card">
                        <div className="jo-table-header">
                          <div>
                            <h2>Breakdown Progress Harian Subcon</h2>
                            <p>
                              Progress, bobot, dan volume terlaksana setiap
                              hari berdasarkan nilai deal SPK Subcon.
                            </p>
                          </div>
                        </div>
                        <div className="jo-mobile-scroll-hint">
                          ← Geser tabel ke samping untuk melihat detail per tanggal →
                        </div>
                        <div
                          className="jo-table-wrapper"
                          ref={dailyTableWrapperRef}
                        >
                          <table className="jo-table jo-daily-table">
                            <thead>
                              <tr>
                                <th className="jo-daily-sticky-name">
                                  Pekerjaan
                                </th>
                                <th className="jo-daily-sticky-weight">
                                  Bobot
                                </th>
                                {days.map((day) => {
                                  const isRealTimeToday =
                                    new Date(day.date).setHours(0, 0, 0, 0) ===
                                    new Date().setHours(0, 0, 0, 0);
                                  return (
                                    <th
                                      key={day.dayNumber}
                                      style={
                                        isRealTimeToday
                                          ? {
                                              background: "#eab308",
                                              color: "#000",
                                            }
                                          : {}
                                      }
                                    >
                                      <div
                                        style={
                                          isRealTimeToday
                                            ? {
                                                fontWeight: "bold",
                                                color: "#000",
                                              }
                                            : {}
                                        }
                                      >
                                        Hari {day.dayNumber}
                                      </div>
                                      <small
                                        style={
                                          isRealTimeToday
                                            ? {
                                                color: "#111",
                                                fontWeight: "bold",
                                              }
                                            : {}
                                        }
                                      >
                                        {formatDate(day.date)}
                                      </small>
                                    </th>
                                  );
                                })}
                                <th className="jo-daily-sticky-right">Rekap</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filteredBreakdownItems.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={days.length + 3}
                                    style={{
                                      textAlign: "center",
                                      padding: "20px",
                                      color: "#9ca3af",
                                    }}
                                  >
                                    Tidak ada item pekerjaan yang cocok dengan pencarian.
                                  </td>
                                </tr>
                              ) : filteredBreakdownItems.map((item) => (
                                <tr key={item.itemKey}>
                                  <td className="jo-name-cell jo-daily-sticky-name">
                                    <div
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: "6px",
                                        flexWrap: "wrap",
                                      }}
                                    >
                                      {item.isChild && (
                                        <span style={{ color: "#9ca3af" }}>
                                          ↳{" "}
                                        </span>
                                      )}
                                      <span>{item.name}</span>
                                      {item.isEarly && (
                                        <span className="jo-tag jo-tag-early">
                                          Mulai Lebih Awal
                                        </span>
                                      )}
                                      {item.isCompletedLate && (
                                        <span className="jo-tag jo-tag-completed-late">
                                          Selesai (Telat)
                                        </span>
                                      )}
                                      {item.isActiveLate && (
                                        <span className="jo-tag jo-tag-late">
                                          Telat
                                        </span>
                                      )}
                                    </div>
                                    <div className="jo-subcon-meta-row">
                                      {item.isNonSubcon ? (
                                        <>
                                          <span className="jo-tag jo-tag-source-nonsubcon">
                                            Non-Subcon
                                          </span>
                                          {item.originalWorkCategoryCode && (
                                            <span className="jo-spk-badge">
                                              {item.originalWorkCategoryCode}
                                            </span>
                                          )}
                                        </>
                                      ) : (
                                        <>
                                          <span className="jo-subcon-badge">
                                            {item.contractorName || "-"}
                                          </span>
                                          {item.spkNumber && (
                                            <span className="jo-spk-badge">
                                              {item.spkNumber}
                                            </span>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  </td>
                                  <td className="jo-daily-sticky-weight">
                                    {`${formatPercent(item.weight)}%`}
                                  </td>
                                  {days.map((day) => {
                                    const breakdown = item.dailyBreakdown?.find(
                                      (r) => r.dayNumber === day.dayNumber,
                                    );
                                    const isEarlyDay =
                                      breakdown?.timingTag === "EARLY";
                                    const isLateDay =
                                      breakdown?.timingTag === "LATE";
                                    const isOob =
                                      breakdown &&
                                      !breakdown.inSchedule &&
                                      !breakdown.hasProgress &&
                                      !isLateDay;
                                    const isMissed =
                                      (breakdown?.inSchedule || isLateDay) &&
                                      !breakdown?.hasProgress &&
                                      new Date(day.date).setHours(
                                        0,
                                        0,
                                        0,
                                        0,
                                      ) <= new Date().setHours(0, 0, 0, 0) &&
                                      (item.rekapProgress ?? 0) < 100;
                                    const cellClasses = [
                                      selectedDate === toInputDate(day.date)
                                        ? "jo-current-day-cell"
                                        : "",
                                      isEarlyDay ? "jo-day-cell-early" : "",
                                      isLateDay ? "jo-day-cell-late" : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" ");

                                    return (
                                      <td
                                        key={day.dayNumber}
                                        className={cellClasses}
                                      >
                                        {isOob ? (
                                          <div
                                            className="jo-day-progress jo-muted"
                                            style={{ opacity: 0.3 }}
                                          >
                                            -
                                          </div>
                                        ) : (
                                          <div className="jo-day-progress">
                                            {(isEarlyDay || isLateDay) && (
                                              <span
                                                className={`jo-day-badge ${isEarlyDay ? "is-early" : "is-late"}`}
                                              >
                                                {isEarlyDay ? "Awal" : "Telat"}
                                              </span>
                                            )}
                                            <strong
                                              style={{
                                                color: isMissed
                                                  ? "#ef4444"
                                                  : "inherit",
                                              }}
                                            >
                                              {formatPercent(
                                                breakdown?.progress || 0,
                                              )}
                                              %
                                            </strong>
                                            <small>
                                              Vol:{" "}
                                              {formatNumber(
                                                breakdown?.volume || 0,
                                              )}
                                            </small>
                                            {(breakdown?.hasProgress ||
                                              (breakdown?.progress || 0) > 0) && (
                                              <small className="jo-day-cum">
                                                Akum:{" "}
                                                {formatPercent(
                                                  breakdown?.cumulativeProgress || 0,
                                                )}
                                                %
                                              </small>
                                            )}
                                            {breakdown?.photoUrls &&
                                              breakdown.photoUrls.length > 0 && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    handleDateChange({
                                                      target: {
                                                        value: toInputDate(
                                                          day.date,
                                                        ),
                                                      },
                                                    });
                                                    if (rekapCardRef.current) {
                                                      rekapCardRef.current.scrollIntoView({
                                                        behavior: "smooth",
                                                        block: "start",
                                                      });
                                                    } else {
                                                      window.scrollTo({
                                                        top: 0,
                                                        behavior: "smooth",
                                                      });
                                                    }
                                                  }}
                                                  className="jo-btn jo-btn-secondary"
                                                  style={{
                                                    display: "inline-flex",
                                                    alignItems: "center",
                                                    gap: "4px",
                                                    padding: "2px 6px",
                                                    fontSize: "10px",
                                                    marginTop: "4px",
                                                    border: "none",
                                                    cursor: "pointer",
                                                  }}
                                                >
                                                  <Image size={12} />
                                                  Lihat Foto
                                                </button>
                                              )}
                                          </div>
                                        )}
                                      </td>
                                    );
                                  })}
                                  <td
                                    className={(() => {
                                      const rekapVal =
                                        Number(item.rekapProgress) || 0;
                                      if (rekapVal >= 100) {
                                        if (item.isCompletedLate) {
                                          return "jo-daily-sticky-right jo-rekap-completed-late";
                                        }
                                        if (item.isEarly) {
                                          return "jo-daily-sticky-right jo-rekap-early";
                                        }
                                        return "jo-daily-sticky-right jo-rekap-ontime";
                                      }
                                      if (item.isActiveLate) {
                                        return "jo-daily-sticky-right jo-rekap-active-late";
                                      }
                                      if (item.isEarly) {
                                        return "jo-daily-sticky-right jo-rekap-early";
                                      }
                                      return "jo-daily-sticky-right";
                                    })()}
                                  >
                                    {(() => {
                                      const rekapVal =
                                        Number(item.rekapProgress) || 0;
                                      let rekapLabel = null;
                                      let labelClass = "";
                                      if (rekapVal >= 100) {
                                        if (item.isCompletedLate) {
                                          rekapLabel = "Telat";
                                          labelClass = "is-completed-late";
                                        } else if (item.isEarly) {
                                          rekapLabel = "Awal";
                                          labelClass = "is-early";
                                        } else if (item.hasSchedule) {
                                          rekapLabel = "On Time";
                                          labelClass = "is-ontime";
                                        }
                                      } else if (item.isActiveLate) {
                                        rekapLabel = "Telat";
                                        labelClass = "is-active-late";
                                      } else if (item.isEarly) {
                                        rekapLabel = "Awal";
                                        labelClass = "is-early";
                                      }
                                      return (
                                        <div className="jo-rekap-cell-content">
                                          <strong>
                                            {formatPercent(item.rekapProgress)}%
                                          </strong>
                                          {rekapLabel && (
                                            <span
                                              className={`jo-rekap-badge ${labelClass}`}
                                            >
                                              {rekapLabel}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr className="jo-daily-footer-row">
                                <td className="jo-daily-sticky-name">
                                  Total Progress Harian
                                </td>
                                <td className="jo-daily-sticky-weight">-</td>
                                {days.map((day) => {
                                  const daySum = dailySummaryMap.get(day.dayNumber);
                                  const w = Number(daySum?.dailyWeight || 0);
                                  return (
                                    <td
                                      key={`subcon-daily-sum-${day.dayNumber}`}
                                      className={
                                        selectedDate === toInputDate(day.date)
                                          ? "jo-current-day-cell"
                                          : ""
                                      }
                                    >
                                      <span
                                        className={
                                          w > 0
                                            ? "jo-footer-val is-positive"
                                            : "jo-footer-val"
                                        }
                                      >
                                        {w > 0 ? `+${formatPercent(w)}%` : "0.00%"}
                                      </span>
                                    </td>
                                  );
                                })}
                                <td className="jo-daily-sticky-right">-</td>
                              </tr>
                              <tr className="jo-daily-footer-row jo-daily-footer-accum">
                                <td className="jo-daily-sticky-name">
                                  Akumulasi Progress s/d Hari
                                </td>
                                <td className="jo-daily-sticky-weight">
                                  100.00%
                                </td>
                                {days.map((day) => {
                                  const daySum = dailySummaryMap.get(day.dayNumber);
                                  const cum = Number(daySum?.cumulativeWeight || 0);
                                  return (
                                    <td
                                      key={`subcon-cum-sum-${day.dayNumber}`}
                                      className={
                                        selectedDate === toInputDate(day.date)
                                          ? "jo-current-day-cell"
                                          : ""
                                      }
                                    >
                                      <strong className="jo-footer-cum">
                                        {formatPercent(cum)}%
                                      </strong>
                                    </td>
                                  );
                                })}
                                <td className="jo-daily-sticky-right">
                                  <strong>
                                    {formatPercent(summary.accumulatedWeight)}%
                                  </strong>
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>
                    )}

                    {!isLockedView && unsavedChanges?.size > 0 && (
                      <div className="jo-mobile-sticky-save-bar">
                        <div className="jo-mobile-sticky-save-info">
                          <strong>{unsavedChanges.size} pekerjaan</strong> belum disimpan
                        </div>
                        <button
                          type="button"
                          className="jo-btn jo-btn-save"
                          onClick={handleSaveAllProgress}
                          disabled={savingBatch}
                          style={{
                            backgroundColor: "#10b981",
                            borderColor: "#10b981",
                          }}
                        >
                          {savingBatch
                            ? "Menyimpan..."
                            : `Simpan Semua (${unsavedChanges.size})`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}

        {showEarlyModal && (
          <div
            className="jo-modal-backdrop"
            onClick={() => setShowEarlyModal(false)}
          >
            <div
              className="jo-modal-card"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="jo-modal-header">
                <div>
                  <h3>Input Pekerjaan Lebih Awal</h3>
                  <p>
                    Pilih item dengan jadwal mulai setelah{" "}
                    {formatDateDisplay(selectedDate) || selectedDate} yang ingin
                    dikerjakan lebih awal.
                  </p>
                </div>
                <button
                  type="button"
                  className="jo-modal-close"
                  onClick={() => setShowEarlyModal(false)}
                  aria-label="Tutup"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="jo-modal-search">
                <Search size={14} />
                <input
                  type="text"
                  value={earlySearch}
                  onChange={(e) => setEarlySearch(e.target.value)}
                  placeholder="Cari nama pekerjaan, subcon, atau no. SPK..."
                />
              </div>

              <div className="jo-modal-list">
                {filteredEarlyCandidates.length === 0 ? (
                  <div className="jo-modal-empty">
                    Tidak ada item pekerjaan yang tersedia untuk dikerjakan
                    lebih awal pada tanggal ini.
                  </div>
                ) : (
                  filteredEarlyCandidates.map((it) => {
                    const checked = selectedEarlyIds.includes(it.itemKey);
                    return (
                      <label
                        key={it.itemKey}
                        className={`jo-early-option ${checked ? "is-checked" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEarlyCandidate(it.itemKey)}
                        />
                        <div className="jo-early-option-info">
                          <div className="jo-early-option-title">
                            {it.isChild && (
                              <span style={{ color: "#9ca3af" }}>↳ </span>
                            )}
                            {it.name}
                          </div>
                          <div className="jo-early-option-meta">
                            <span>Subcon: {it.contractorName || "-"}</span>
                            <span>SPK: {it.spkNumber || "-"}</span>
                            <span>Group: {it.groupName || "-"}</span>
                            <span>
                              Jadwal TS: {formatDateDisplay(it.startDate)} s/d{" "}
                              {formatDateDisplay(it.endDate)}
                            </span>
                            <span>
                              Rekap: {formatPercent(it.rekapProgress)}%
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="jo-modal-footer">
                <button
                  type="button"
                  className="jo-btn jo-btn-secondary"
                  onClick={() => setShowEarlyModal(false)}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className="jo-btn jo-btn-primary"
                  disabled={selectedEarlyIds.length === 0}
                  onClick={confirmAddEarlyItems}
                >
                  Tambahkan ke Input ({selectedEarlyIds.length})
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default JoinOpnameSubconPage;
