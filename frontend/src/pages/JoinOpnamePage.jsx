import React from "react";
import { useJoinOpname } from "../hooks/useJoinOpname";
import { formatPercent, formatDate, formatNumber, toInputDate } from "../services/utils";
import { joinOpnameService } from "../services/joinOpnameService";
import JoinOpnameTable from "../components/JoinOpnameTable";
import ProjectSelector from "../components/ProjectSelector";
import Header from "../components/Header";
import DateInputDDMMYYYY, { formatDateDisplay } from "../components/DateInputDDMMYYYY";
import { Image, Plus, Search, X } from "lucide-react";
import "../styles/JoinOpname.css";
import "../styles/TimeSchedulePage.css";
import toast from "react-hot-toast";

function JoinOpnamePage({ initialProjectId = null, onProjectChange }) {
  const dailyTableWrapperRef = React.useRef(null);

  const {
    projectId, projectList, loadingProjects, projectError,
    data, loading, error, notice,
    selectedDate, progressInputs, busyItems,
    handleProjectChange, handleDateChange, handleProgressChange, handleFileChange, handleRemovePendingFile, handleDeletePhoto, handleSaveProgress,
    items, days, totalDays, startDate, groupedItems, selectedDay, summary,
    discipline, setDiscipline, filterLabel, setFilterLabel,
    activeSubCategoryId, setActiveSubCategoryId,
    filterSubcategories, loadingFilterSubcategories, subCategoryCounts,
    unsavedChanges, savingBatch, handleSaveAllProgress,
    scheduleFilter, setScheduleFilter, scheduleFilterCounts,
    earlyCandidates, handleAddManualEarlyItems, handleRemoveManualEarlyItem
  } = useJoinOpname(initialProjectId, onProjectChange);

  const [showEarlyModal, setShowEarlyModal] = React.useState(false);
  const [earlySearch, setEarlySearch] = React.useState("");
  const [selectedEarlyIds, setSelectedEarlyIds] = React.useState([]);

  const filteredEarlyCandidates = React.useMemo(() => {
    const q = earlySearch.trim().toLowerCase();
    if (!q) return earlyCandidates;
    return earlyCandidates.filter(
      (it) =>
        (it.name || "").toLowerCase().includes(q) ||
        (it.groupName || "").toLowerCase().includes(q)
    );
  }, [earlyCandidates, earlySearch]);

  const toggleEarlyCandidate = (id) => {
    setSelectedEarlyIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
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
    toast.dismiss('loading-jo');
    if (!loadingProjects && !loading && (error || projectError)) {
      toast.error(error || projectError, { id: 'error-jo' });
    }
    return () => {
      toast.dismiss('loading-jo');
      toast.dismiss('error-jo');
    };
  }, [loadingProjects, loading, error, projectError]);

  React.useEffect(() => {
    // Auto-scroll to current day column
    if (dailyTableWrapperRef.current) {
      // Find the first cell of the current day
      const currentDayEl = dailyTableWrapperRef.current.querySelector('.jo-current-day-cell');
      if (currentDayEl) {
        const wrapper = dailyTableWrapperRef.current;
        // Calculate the scroll position to center the cell
        const scrollLeft = currentDayEl.offsetLeft - (wrapper.clientWidth / 2) + (currentDayEl.clientWidth / 2);
        wrapper.scrollTo({ left: scrollLeft, behavior: 'smooth' });
      }
    }
  }, [selectedDate, days]);

  const activeProject = projectList.find((p) => p.id === projectId);
  const activeSubCategory = filterSubcategories.find((s) => s.id === activeSubCategoryId);
  const exportMeta = {
    projectName: activeProject?.name || "",
    filterLabel,
    subCategoryCode: activeSubCategory?.code || activeSubCategory?.name || "",
  };

  return (
    <div className="flex flex-col min-h-screen bg-[#0c0b09] text-white">
      <Header />
      <div className="join-opname-page" style={{ flex: 1, minHeight: 'auto', paddingTop: '8px' }}>
        <div className="join-opname-header">
        <div>
          <h1>Join Opname Client</h1>
          <p>Input progress aktual pekerjaan lapangan beserta foto dokumentasi.</p>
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
          <p>Pilih project untuk melihat data Join Opname Client.</p>
        </div>
      ) : (
        <>
          <div className="jo-card jo-project-info">
            <div><span>Tanggal Mulai Proyek</span><strong>{formatDate(startDate)}</strong></div>
            <div>
              <span>Tanggal Opname</span>
              <DateInputDDMMYYYY
                value={selectedDate}
                onChange={(val) => handleDateChange({ target: { value: val } })}
                disabled={loading}
                style={{ maxWidth: '170px' }}
                inputStyle={{ fontSize: '13px', padding: '6px 28px 6px 10px' }}
              />
            </div>
            <div><span>Hari ke-</span><strong>{selectedDay?.dayNumber || "-"}</strong></div>
            <div><span>Total Hari</span><strong>{totalDays}</strong></div>
          </div>

          <div className="jo-summary-grid">
            <div className="jo-card jo-summary-card" style={{ borderTop: '3px solid #e5e7eb' }}><span>Total Item</span><strong style={{ color: '#e5e7eb' }}>{summary.totalItems}</strong></div>
            <div className="jo-card jo-summary-card" style={{ borderTop: '3px solid #ef4444' }}><span>Belum Mulai</span><strong style={{ color: '#ef4444' }}>{summary.notStarted}</strong></div>
            <div className="jo-card jo-summary-card" style={{ borderTop: '3px solid #eab308' }}><span>On Progress</span><strong style={{ color: '#eab308' }}>{summary.onProgress}</strong></div>
            <div className="jo-card jo-summary-card" style={{ borderTop: '3px solid #d946ef' }}><span>Quality Check</span><strong style={{ color: '#d946ef' }}>{summary.qualityCheck}</strong></div>
            <div className="jo-card jo-summary-card" style={{ borderTop: '3px solid #22c55e' }}><span>Selesai</span><strong style={{ color: '#22c55e' }}>{summary.completed}</strong></div>
            <div className="jo-card jo-summary-card" style={{ borderTop: '3px solid #d4af37' }}><span>Akumulasi Bobot</span><strong style={{ color: '#d4af37' }}>{formatPercent(summary.accumulatedWeight)}%</strong></div>
          </div>
          
          <div className="jo-card" style={{ 
            marginTop: '16px', 
            borderLeft: summary.unfilledDays > 0 ? '4px solid #ef4444' : '4px solid #22c55e', 
            backgroundColor: summary.unfilledDays > 0 ? '#1a1010' : '#0a1a10',
            padding: '12px 16px'
          }}>
            <div style={{ color: summary.unfilledDays > 0 ? '#ef4444' : '#22c55e', fontWeight: 'bold', fontSize: '13px' }}>
              {summary.unfilledDays > 0 
                ? `⚠️ Perhatian: Terdapat ${summary.unfilledDays} hari kerja di mana progress harian tidak diisi secara lengkap.` 
                : '✔️ Semua hari kerja telah diisi dengan lengkap sejauh ini.'}
            </div>
          </div>

          {loading && <div className="jo-card jo-loading"><div className="jo-spinner" /><span>Memuat data Join Opname Client...</span></div>}
          {error && !loading && (
            <div className="jo-card jo-error-card">
              <strong>Gagal memuat data</strong><p>{error}</p>
            </div>
          )}

          {!loading && !error && data && (
            <>
              <div className="jo-card jo-control-card" style={{ marginBottom: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <h2 style={{ fontSize: '13px', fontWeight: 600, color: '#9ca3af', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Label Utama (Kategori)
                  </h2>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      type="button"
                      className={`tsp-btn ${discipline === 'General' ? 'tsp-btn-primary' : ''}`}
                      style={{ minWidth: '90px', cursor: 'pointer' }}
                      onClick={() => { setDiscipline('General'); setFilterLabel('General'); }}
                    >
                      Semua
                    </button>
                    {projectList.find(p => p.id === projectId)?.workCategories?.filter(c => c.isActive && c.workCategory?.isActive && String(c.workCategory?.code).toUpperCase() !== 'GENERAL').map((c) => (
                      <button
                        type="button"
                        key={c.workCategoryId}
                        className={`tsp-btn ${discipline === c.workCategoryId ? 'tsp-btn-primary' : ''}`}
                        style={{ minWidth: '90px', cursor: 'pointer' }}
                        onClick={() => { setDiscipline(c.workCategoryId); setFilterLabel(c.workCategory.code.toUpperCase()); }}
                      >
                        {c.workCategory.code.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>

                {discipline !== 'General' && (
                  <div style={{ borderTop: '1px solid #2a261e', paddingTop: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 600, color: '#d4af37', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Sub Label (Subkategori)
                      </span>
                      {loadingFilterSubcategories && (
                        <span style={{ fontSize: '11px', color: '#888' }}>Memuat...</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        className={`tsp-btn tsp-btn-sm ${!activeSubCategoryId ? 'tsp-btn-primary' : ''}`}
                        onClick={() => setActiveSubCategoryId('')}
                      >
                        Semua
                      </button>
                      {!loadingFilterSubcategories && filterSubcategories.length === 0 ? (
                        <span style={{ fontSize: '12px', color: '#888' }}>Belum ada subkategori aktif</span>
                      ) : (
                        filterSubcategories.map((subcat) => {
                          const count = subCategoryCounts[subcat.id];
                          const countLabel = count !== undefined ? ` (${count})` : '';
                          return (
                            <button
                              type="button"
                              key={subcat.id}
                              className={`tsp-btn tsp-btn-sm ${activeSubCategoryId === subcat.id ? 'tsp-btn-primary' : ''}`}
                              onClick={() => setActiveSubCategoryId(subcat.id)}
                            >
                              {subcat.code || subcat.name}{countLabel}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="jo-card jo-table-card">
                <div className="jo-table-header">
                  <div>
                    <h2>Rekap Progress</h2>
                    <p>Input progress dan upload foto pada tanggal yang dipilih, lalu simpan.</p>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {unsavedChanges?.size > 0 && (
                      <button 
                        className="jo-btn jo-btn-save" 
                        onClick={handleSaveAllProgress}
                        disabled={savingBatch}
                        style={{ backgroundColor: '#10b981', borderColor: '#10b981' }}
                      >
                        {savingBatch ? "Menyimpan..." : `Simpan Semua Perubahan (${unsavedChanges.size})`}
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
                    <div className="jo-selected-date">{formatDate(selectedDate)}</div>
                    <select 
                      className="jo-btn jo-btn-primary"
                      style={{ appearance: 'none', cursor: 'pointer' }}
                      value=""
                      onChange={(e) => {
                        if (e.target.value) {
                          joinOpnameService.exportExcel(projectId, discipline, selectedDate, e.target.value, activeSubCategoryId, null, exportMeta);
                          e.target.value = "";
                        }
                      }}
                    >
                      <option value="" disabled>⬇ Excel</option>
                      <option value="daily">Harian</option>
                      <option value="weekly">Mingguan</option>
                      <option value="monthly">Bulanan</option>
                      <option value="overall">Keseluruhan</option>
                    </select>
                    <select 
                      className="jo-btn jo-btn-primary"
                      style={{ appearance: 'none', cursor: 'pointer' }}
                      value=""
                      onChange={(e) => {
                        if (e.target.value) {
                          joinOpnameService.exportPdf(projectId, discipline, selectedDate, e.target.value, activeSubCategoryId, exportMeta);
                          e.target.value = "";
                        }
                      }}
                    >
                      <option value="" disabled>⬇ PDF</option>
                      <option value="daily">Harian</option>
                      <option value="weekly">Mingguan</option>
                      <option value="monthly">Bulanan</option>
                      <option value="overall">Keseluruhan</option>
                    </select>
                  </div>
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
                />
              </div>
            </>
          )}

          {!loading && !error && data && items.length > 0 && (
            <div className="jo-card jo-breakdown-card">
              <div className="jo-table-header">
                <div><h2>Breakdown Progress Harian</h2><p>Progress, bobot, dan volume terlaksana setiap hari.</p></div>
              </div>
              <div className="jo-table-wrapper" ref={dailyTableWrapperRef}>
                <table className="jo-table jo-daily-table">
                  <thead>
                    <tr>
                      <th className="jo-daily-sticky-name">Pekerjaan</th>
                      <th className="jo-daily-sticky-weight">Bobot</th>
                      {days.map((day) => {
                        const isRealTimeToday = new Date(day.date).setHours(0,0,0,0) === new Date().setHours(0,0,0,0);
                        return (
                          <th 
                            key={day.dayNumber}
                            style={isRealTimeToday ? { background: '#eab308', color: '#000' } : {}}
                          >
                            <div style={isRealTimeToday ? { fontWeight: 'bold', color: '#000' } : {}}>Hari {day.dayNumber}</div>
                            <small style={isRealTimeToday ? { color: '#111', fontWeight: 'bold' } : {}}>{formatDate(day.date)}</small>
                          </th>
                        );
                      })}
                      <th className="jo-daily-sticky-right">Rekap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={item.rabItemId}>
                        <td className="jo-name-cell jo-daily-sticky-name">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            {item.isChild && <span style={{ color: '#9ca3af' }}>↳ </span>}
                            <span>{item.name}</span>
                            {item.hasChildren && <span className="jo-tag jo-tag-parent">Parent</span>}
                            {!item.hasChildren && item.isEarly && (
                              <span className="jo-tag jo-tag-early">Mulai Lebih Awal</span>
                            )}
                            {!item.hasChildren && item.isCompletedLate && (
                              <span className="jo-tag jo-tag-completed-late">Selesai (Telat)</span>
                            )}
                            {!item.hasChildren && item.isActiveLate && (
                              <span className="jo-tag jo-tag-late">Telat</span>
                            )}
                          </div>
                        </td>
                        <td className="jo-daily-sticky-weight">{item.hasChildren ? "" : `${formatPercent(item.weight)}%`}</td>
                        {days.map((day) => {
                          const breakdown = item.dailyBreakdown?.find((r) => r.dayNumber === day.dayNumber);
                          const isEarlyDay = breakdown?.timingTag === "EARLY";
                          const isLateDay = breakdown?.timingTag === "LATE";
                          const isOob = breakdown && !breakdown.inSchedule && !breakdown.hasProgress && !isLateDay;
                          const isMissed =
                            (breakdown?.inSchedule || isLateDay) &&
                            !breakdown?.hasProgress &&
                            new Date(day.date).setHours(0, 0, 0, 0) <= new Date().setHours(0, 0, 0, 0) &&
                            (item.rekapProgress ?? 0) < 100;
                          const cellClasses = [
                            selectedDate === toInputDate(day.date) ? "jo-current-day-cell" : "",
                            isEarlyDay ? "jo-day-cell-early" : "",
                            isLateDay ? "jo-day-cell-late" : "",
                          ]
                            .filter(Boolean)
                            .join(" ");
                          
                          return (
                            <td key={day.dayNumber} className={cellClasses}>
                              {item.hasChildren ? (
                                <div className="jo-day-progress jo-muted" style={{opacity: 0.3}}>-</div>
                              ) : isOob ? (
                                <div className="jo-day-progress jo-muted" style={{opacity: 0.3}}>-</div>
                              ) : (
                                <div className="jo-day-progress">
                                  {(isEarlyDay || isLateDay) && (
                                    <span className={`jo-day-badge ${isEarlyDay ? "is-early" : "is-late"}`}>
                                      {isEarlyDay ? "Awal" : "Telat"}
                                    </span>
                                  )}
                                  <strong style={{ color: isMissed ? '#ef4444' : 'inherit' }}>
                                    {formatPercent(breakdown?.progress || 0)}%
                                  </strong>
                                  <small>Vol: {formatNumber(breakdown?.volume || 0)}</small>
                                
                                {/* Fungsi untuk melihat foto aktual lapangan jika URL tersedia */}
                                {breakdown?.photoUrls && breakdown.photoUrls.length > 0 && (
                                  <button 
                                    type="button"
                                    onClick={() => {
                                      handleDateChange({ target: { value: toInputDate(day.date) } });
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                    className="jo-btn jo-btn-secondary"
                                    style={{ 
                                      display: 'inline-flex', 
                                      alignItems: 'center', 
                                      gap: '4px', 
                                      padding: '2px 6px', 
                                      fontSize: '10px', 
                                      marginTop: '4px',
                                      border: 'none',
                                      cursor: 'pointer'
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
                        <td className={(() => {
                          if (item.hasChildren) return "jo-daily-sticky-right";
                          const rekapVal = Number(item.rekapProgress) || 0;
                          if (rekapVal >= 100) {
                            if (item.isCompletedLate) return "jo-daily-sticky-right jo-rekap-completed-late";
                            if (item.isEarly) return "jo-daily-sticky-right jo-rekap-early";
                            if (item.hasSchedule) return "jo-daily-sticky-right jo-rekap-ontime";
                            return "jo-daily-sticky-right jo-rekap-ontime";
                          }
                          if (item.isActiveLate) return "jo-daily-sticky-right jo-rekap-active-late";
                          if (item.isEarly) return "jo-daily-sticky-right jo-rekap-early";
                          return "jo-daily-sticky-right";
                        })()}>
                          {item.hasChildren ? "" : (() => {
                            const rekapVal = Number(item.rekapProgress) || 0;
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
                                <strong>{formatPercent(item.rekapProgress)}%</strong>
                                {rekapLabel && (
                                  <span className={`jo-rekap-badge ${labelClass}`}>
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
                </table>
              </div>
            </div>
          )}

        </>
      )}

      {showEarlyModal && (
        <div className="jo-modal-backdrop" onClick={() => setShowEarlyModal(false)}>
          <div className="jo-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="jo-modal-header">
              <div>
                <h3>Input Pekerjaan Lebih Awal</h3>
                <p>
                  Pilih item dengan jadwal mulai setelah {formatDateDisplay(selectedDate) || selectedDate} yang ingin dikerjakan lebih awal.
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
                placeholder="Cari nama pekerjaan atau group..."
              />
            </div>

            <div className="jo-modal-list">
              {filteredEarlyCandidates.length === 0 ? (
                <div className="jo-modal-empty">
                  Tidak ada item pekerjaan yang tersedia untuk dikerjakan lebih awal pada tanggal ini.
                </div>
              ) : (
                filteredEarlyCandidates.map((it) => {
                  const checked = selectedEarlyIds.includes(it.rabItemId);
                  return (
                    <label
                      key={it.rabItemId}
                      className={`jo-early-option ${checked ? "is-checked" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleEarlyCandidate(it.rabItemId)}
                      />
                      <div className="jo-early-option-info">
                        <div className="jo-early-option-title">
                          {it.isChild && <span style={{ color: "#9ca3af" }}>↳ </span>}
                          {it.name}
                        </div>
                        <div className="jo-early-option-meta">
                          <span>Group: {it.groupName || "-"}</span>
                          <span>
                            Jadwal TS: {formatDateDisplay(it.startDate)} s/d {formatDateDisplay(it.endDate)}
                          </span>
                          <span>Rekap: {formatPercent(it.rekapProgress)}%</span>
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

export default JoinOpnamePage;