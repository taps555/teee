import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw, Undo2, AlertTriangle, Check } from "lucide-react";
import toast from "react-hot-toast";
import { rabService } from "../services/rabService";
import styles from "../styles/RabBudgeting.module.css";

const STATUS_LABEL = {
  change: "Harga berubah",
  link: "Baru ter-link",
  linkChange: "Link + harga",
  same: "Sama",
  ambiguous: "Ambigu",
  unmatched: "Tidak ketemu",
  zeroMaster: "Master 0",
  manual: "Harga manual",
};

const STATUS_CLASS = {
  change: "sync-badge-change",
  link: "sync-badge-link",
  linkChange: "sync-badge-link",
  same: "sync-badge-same",
  ambiguous: "sync-badge-warn",
  unmatched: "sync-badge-warn",
  zeroMaster: "sync-badge-warn",
  manual: "sync-badge-muted",
};

const rupiah = (value) => `Rp ${Number(value || 0).toLocaleString("id-ID")}`;

// Modal 2 tingkat: baris RAB di atas, komponen di bawah (bisa dibuka).
// Ceklis per komponen, default semua tercentang, bisa dibatalkan semua.
export default function RabSyncMasterModal({ projectId, onClose, onApplied }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [message, setMessage] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [expanded, setExpanded] = useState(() => new Set());
  const [tab, setTab] = useState("change");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("order");
  const deferredSearch = useDeferredValue(search);
  const [renderLimit, setRenderLimit] = useState(60);
  const [history, setHistory] = useState([]);
  const [historyBusy, setHistoryBusy] = useState(null);
  const [applied, setApplied] = useState(null);

  const selectedRef = useRef(selectedIds);
  selectedRef.current = selectedIds;
  const timerRef = useRef(null);

  const loadPreview = useCallback(async (ids, { initial = false } = {}) => {
    if (initial) setLoading(true); else setRefreshing(true);
    try {
      const res = await rabService.syncMasterPrices(projectId, true, ids || null);
      const nextRows = res?.rows || [];
      setRows(nextRows);
      setSummary(res?.summary || null);
      setMessage(res?.message || "");

      if (initial) {
        const all = [];
        nextRows.forEach((row) => {
          (row.components || []).forEach((component) => {
            if (component.actionable) all.push(component.id);
          });
        });
        setSelectedIds(new Set(all));
        const open = new Set();
        nextRows.filter((row) => row.selected > 0 || row.status === "change").slice(0, 5).forEach((row) => open.add(row.rabItemId));
        setExpanded(open);
      }
    } catch (err) {
      toast.error(err.message || "Gagal memeriksa harga master.");
      if (initial) onClose?.();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [projectId, onClose]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await rabService.syncMasterHistory(projectId, 5);
      setHistory(res?.entries || []);
    } catch {
      setHistory([]);
    }
  }, [projectId]);

  useEffect(() => {
    loadPreview(null, { initial: true });
    loadHistory();
  }, [loadPreview, loadHistory]);

  // Perubahan ceklis → hitung ulang total di server (debounce).
  const scheduleRefresh = (ids) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => loadPreview(Array.from(ids)), 400);
  };

  const toggleComponent = (component) => {
    if (!component.actionable) return;
    const next = new Set(selectedRef.current);
    if (next.has(component.id)) next.delete(component.id); else next.add(component.id);
    setSelectedIds(next);
    scheduleRefresh(next);
  };

  const toggleRow = (row) => {
    const actionable = (row.components || []).filter((component) => component.actionable);
    if (actionable.length === 0) return;
    const allPicked = actionable.every((component) => selectedRef.current.has(component.id));
    const next = new Set(selectedRef.current);
    actionable.forEach((component) => {
      if (allPicked) next.delete(component.id); else next.add(component.id);
    });
    setSelectedIds(next);
    scheduleRefresh(next);
  };

  const toggleExpand = (id) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id); else next.add(id);
    setExpanded(next);
  };

  // Ceklis / unceklis semua komponen yang bisa disinkron sekaligus.
  const selectAllActionable = () => {
    const next = new Set();
    rows.forEach((row) => {
      (row.components || []).forEach((component) => {
        if (component.actionable) next.add(component.id);
      });
    });
    setSelectedIds(next);
    scheduleRefresh(next);
  };

  const clearAllSelected = () => {
    const next = new Set();
    setSelectedIds(next);
    scheduleRefresh(next);
  };

  // Komponen actionable yang sedang tampil pada hasil pencarian.
  const searchTargetIds = () => {
    const ids = [];
    visibleRows.forEach((row) => {
      visibleComponents(row).forEach((component) => {
        if (component.actionable) ids.push(component.id);
      });
    });
    return ids;
  };

  const checkSearchResults = () => {
    const next = new Set(selectedRef.current);
    searchTargetIds().forEach((id) => next.add(id));
    setSelectedIds(next);
    scheduleRefresh(next);
  };

  const uncheckSearchResults = () => {
    const next = new Set(selectedRef.current);
    searchTargetIds().forEach((id) => next.delete(id));
    setSelectedIds(next);
    scheduleRefresh(next);
  };

  const applySync = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return toast.error("Pilih minimal satu komponen.");
    setApplying(true);
    try {
      const res = await rabService.syncMasterPrices(projectId, false, ids);
      setApplied({ message: res?.message || "Sinkron selesai.", historyId: res?.historyId || null });
      toast.success(res?.message || "Harga RAB disinkronkan dari master.");
      await onApplied?.();
      await loadPreview(null, { initial: true });
      await loadHistory();
    } catch (err) {
      toast.error(err.message || "Gagal menyinkronkan harga.");
    } finally {
      setApplying(false);
    }
  };

  const undoHistory = async (historyId) => {
    if (!historyId) return;
    setHistoryBusy(historyId);
    try {
      const res = await rabService.undoSyncMaster(projectId, historyId);
      toast.success(res?.message || "Sinkron dibatalkan.");
      setApplied(null);
      await onApplied?.();
      await loadPreview(null, { initial: true });
      await loadHistory();
    } catch (err) {
      toast.error(err.message || "Gagal membatalkan sinkron.");
    } finally {
      setHistoryBusy(null);
    }
  };

  const changeRows = useMemo(() => rows.filter((row) => row.actionable > 0), [rows]);
  const selectedRowCount = useMemo(() => rows.filter((row) => row.selected > 0).length, [rows]);
  const issueRows = useMemo(() => rows.filter((row) => (row.components || []).some(
    (component) => component.status === "ambiguous" || component.status === "unmatched" || component.status === "zeroMaster",
  ) || row.status === "manual"), [rows]);

  const term = deferredSearch.trim().toLowerCase();

  // Cocokkan baris lewat nama item, grup, kategori, atau nama komponennya.
  const matchesSearch = useCallback((row) => {
    if (!term) return true;
    const haystack = [row.name, row.groupName, row.category, row.unit].filter(Boolean).join(" ").toLowerCase();
    if (haystack.includes(term)) return true;
    return (row.components || []).some((component) => String(component.name || "").toLowerCase().includes(term));
  }, [term]);

  const baseRows = tab === "change" ? changeRows : tab === "issue" ? issueRows : rows;

  // Urutan tampilan: nomor baris, nama A-Z, atau selisih terbesar.
  const sortList = useCallback((list) => {
    const copy = [...list];
    if (sortBy === "name") {
      copy.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "id", { sensitivity: "base" }));
    } else if (sortBy === "delta") {
      copy.sort((a, b) => Math.abs(Number(b.deltaRabTotal || 0)) - Math.abs(Number(a.deltaRabTotal || 0)));
    } else {
      copy.sort((a, b) => Number(a.order || 0) - Number(b.order || 0));
    }
    return copy;
  }, [sortBy]);

  const sortedRows = useMemo(() => sortList(baseRows), [baseRows, sortList]);

  // Saat mencari, cari di SEMUA baris (bukan hanya tab aktif) supaya hasil tidak kosong.
  const visibleRows = useMemo(() => {
    if (!term) return sortedRows;
    return sortList(rows.filter(matchesSearch));
  }, [term, rows, matchesSearch, sortList, sortedRows]);

  // Saat mencari, tampilkan hanya komponen yang cocok (kalau item-nya sendiri tidak cocok).
  const rowMatchesItemOnly = (row) => {
    if (!term) return false;
    return [row.name, row.groupName, row.category, row.unit]
      .filter(Boolean).join(" ").toLowerCase().includes(term);
  };

  const visibleComponents = (row) => {
    const list = row.components || [];
    if (!term || rowMatchesItemOnly(row)) return list;
    return list.filter((component) => String(component.name || "").toLowerCase().includes(term));
  };

  const selectedCount = selectedIds.size;
  const actionableTotal = useMemo(() => rows.reduce((sum, row) => sum + (row.actionable || 0), 0), [rows]);

  // Render bertahap supaya project besar tidak menggambar ratusan baris sekaligus.
  useEffect(() => {
    setRenderLimit(60);
  }, [tab, term, sortBy]);

  const shownRows = useMemo(() => visibleRows.slice(0, renderLimit), [visibleRows, renderLimit]);
  const hiddenCount = Math.max(0, visibleRows.length - shownRows.length);

  return (
    <div className={styles["rab-modal-overlay"]}>
      <div className={[styles["rab-modal"], styles["sync-modal"]].join(" ")}>
        <div className={styles["sync-head"]}>
          <div>
            <h3 style={{ margin: 0 }}>Sinkron Harga Master → RAB</h3>
            <div className={styles["sync-sub"]}>
              Hanya komponen yang dicentang yang berubah. Harga master = bahan/alat/jasa.
            </div>
          </div>
          {refreshing && <span className={styles["sync-sub"]}><RefreshCw size={12} /> menghitung…</span>}
        </div>

        {loading ? (
          <p className={styles["rab-form-hint"]}>Memeriksa harga master bahan/alat/jasa…</p>
        ) : (
          <>
            <div className={styles["sync-cards"]}>
              <div className={styles["sync-card"]}>
                <span>Baris berubah</span>
                <strong>{selectedRowCount}</strong>
              </div>
              <div className={styles["sync-card"]}>
                <span>Komponen dipilih</span>
                <strong>{selectedCount} / {actionableTotal}</strong>
              </div>
              <div className={styles["sync-card"]}>
                <span>Total RAB</span>
                <strong>{rupiah(summary?.before?.rabTotal)}</strong>
              </div>
              <div className={styles["sync-card"]}>
                <span>Setelah sinkron</span>
                <strong>{rupiah(summary?.after?.rabTotal)}</strong>
              </div>
              <div className={styles["sync-card"]}>
                <span>Selisih</span>
                <strong className={Number(summary?.delta?.rabTotal || 0) < 0 ? styles["sync-neg"] : styles["sync-pos"]}>
                  {rupiah(summary?.delta?.rabTotal)}
                </strong>
              </div>
            </div>

            <div className={styles["sync-toolbar"]}>
              <input
                type="search"
                className={styles["sync-search"]}
                placeholder="Cari baris atau komponen…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <div className={styles["sync-bulk"]}>
                <select
                  className={styles["sync-sort"]}
                  value={sortBy}
                  onChange={(event) => setSortBy(event.target.value)}
                  title="Urutan baris"
                >
                  <option value="order">Urut: nomor baris</option>
                  <option value="name">Urut: nama A-Z</option>
                  <option value="delta">Urut: selisih terbesar</option>
                </select>
                <button type="button" className={styles["sync-linkbtn"]} onClick={selectAllActionable} disabled={actionableTotal === 0}>
                  Ceklis semua ({actionableTotal})
                </button>
                <button type="button" className={styles["sync-linkbtn"]} onClick={clearAllSelected} disabled={selectedCount === 0}>
                  Unceklis semua
                </button>
                {term && (
                  <>
                    <span className={styles["sync-sub"]}>{visibleRows.length} baris cocok</span>
                    <button
                      type="button"
                      className={styles["sync-linkbtn"]}
                      onClick={checkSearchResults}
                      disabled={searchTargetIds().length === 0}
                      title="Ceklis semua komponen yang cocok dengan pencarian"
                    >
                      Ceklis hasil cari ({searchTargetIds().length})
                    </button>
                    <button
                      type="button"
                      className={styles["sync-linkbtn"]}
                      onClick={uncheckSearchResults}
                      disabled={searchTargetIds().length === 0}
                      title="Batalkan centang komponen yang cocok dengan pencarian"
                    >
                      Unceklis hasil cari
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className={styles["sync-tabs"]}>
              <button type="button" className={tab === "change" ? styles["sync-tab-active"] : styles["sync-tab"]} onClick={() => setTab("change")}>
                Akan berubah ({selectedRowCount})
              </button>
              <button type="button" className={tab === "all" ? styles["sync-tab-active"] : styles["sync-tab"]} onClick={() => setTab("all")}>
                Semua baris ({rows.length})
              </button>
              <button type="button" className={tab === "issue" ? styles["sync-tab-active"] : styles["sync-tab"]} onClick={() => setTab("issue")}>
                Perlu dicek ({issueRows.length})
              </button>
              <button type="button" className={tab === "history" ? styles["sync-tab-active"] : styles["sync-tab"]} onClick={() => setTab("history")}>
                Riwayat ({history.length})
              </button>
            </div>

            {tab === "history" ? (
              <div className={styles["sync-list"]}>
                {history.length === 0 && <p className={styles["rab-form-hint"]}>Belum ada riwayat sinkron di project ini.</p>}
                {history.map((entry) => (
                  <div key={entry.id} className={styles["sync-history-row"]}>
                    <div>
                      <div className={styles["sync-history-title"]}>{entry.label || "Sinkron harga master"}</div>
                      <div className={styles["sync-sub"]}>
                        {new Date(entry.createdAt).toLocaleString("id-ID")}
                        {entry.actorName ? ` · ${entry.actorName}` : ""}
                        {` · ${rupiah(entry.beforeRabTotal)} → ${rupiah(entry.afterRabTotal)}`}
                      </div>
                    </div>
                    {entry.status === "UNDONE" ? (
                      <span className={styles["sync-badge-same"]}>Dibatalkan</span>
                    ) : (
                      <button
                        type="button"
                        className={[styles["rab-btn"], styles["sync-undo-btn"]].join(" ")}
                        onClick={() => undoHistory(entry.id)}
                        disabled={historyBusy === entry.id}
                      >
                        <Undo2 size={12} /> {historyBusy === entry.id ? "Membatalkan…" : "Batalkan"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles["sync-list"]}>
                {visibleRows.length === 0 && (
                  <p className={styles["rab-form-hint"]}>
                    {tab === "change" ? "Tidak ada harga yang perlu diubah. Semua sudah sesuai master." : "Tidak ada data di tab ini."}
                  </p>
                )}
                {shownRows.map((row) => {
                  const actionable = (row.components || []).filter((component) => component.actionable);
                  const picked = actionable.filter((component) => selectedIds.has(component.id)).length;
                  const isOpen = expanded.has(row.rabItemId) || Boolean(term);
                  const delta = Number(row.deltaRabTotal || 0);
                  return (
                    <div key={row.rabItemId} className={styles["sync-item"]}>
                      <div className={styles["sync-item-head"]}>
                        <input
                          type="checkbox"
                          checked={actionable.length > 0 && picked === actionable.length}
                          ref={(node) => {
                            if (node) node.indeterminate = picked > 0 && picked < actionable.length;
                          }}
                          onChange={() => toggleRow(row)}
                          disabled={actionable.length === 0}
                          title={actionable.length === 0 ? "Tidak ada komponen yang bisa disinkron" : "Pilih semua komponen baris ini"}
                        />
                        <button type="button" className={styles["sync-expand"]} onClick={() => toggleExpand(row.rabItemId)}>
                          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>
                        <div className={styles["sync-item-title"]}>
                          <div className={styles["sync-item-name"]}>
                            <span className={styles["sync-order"]}>{row.order ?? "-"}</span>
                            {row.name}
                          </div>
                          <div className={styles["sync-sub"]}>
                            {row.groupName ? `${row.groupName} · ` : ""}
                            {row.category ? `${row.category} · ` : ""}
                            {Number(row.volume || 0).toLocaleString("id-ID")} {row.unit || ""}
                            {actionable.length > 0 && picked === 0 && (
                              <span className={styles["sync-unpicked"]}> · tidak dipilih</span>
                            )}
                          </div>
                        </div>
                        <div className={styles["sync-item-nums"]}>
                          <span className={styles["sync-sub"]}>{rupiah(row.before?.rabTotalPrice)}</span>
                          <strong>{rupiah(row.after?.rabTotalPrice)}</strong>
                          {delta !== 0 && (
                            <span className={delta < 0 ? styles["sync-neg"] : styles["sync-pos"]}>
                              {delta < 0 ? "" : "+"}{rupiah(delta)}
                            </span>
                          )}
                        </div>
                      </div>

                      {isOpen && (
                        (row.components || []).length === 0 ? (
                          <div className={styles["sync-manual"]}>
                            <AlertTriangle size={12} /> Item ini tidak punya komponen (harga diketik manual), jadi tidak bisa disinkron.
                          </div>
                        ) : (
                          <table className={styles["sync-comp-table"]}>
                            <thead>
                              <tr>
                                <th style={{ width: 26 }} />
                                <th>Komponen</th>
                                <th style={{ width: 44 }}>Grup</th>
                                <th style={{ width: 70, textAlign: "right" }}>Koef.</th>
                                <th style={{ width: 110, textAlign: "right" }}>Harga lama</th>
                                <th style={{ width: 110, textAlign: "right" }}>Harga master</th>
                                <th style={{ width: 110 }}>Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {visibleComponents(row).map((component) => (
                                <tr key={component.id} className={selectedIds.has(component.id) ? styles["sync-comp-picked"] : ""}>
                                  <td>
                                    <input
                                      type="checkbox"
                                      checked={selectedIds.has(component.id)}
                                      onChange={() => toggleComponent(component)}
                                      disabled={!component.actionable}
                                    />
                                  </td>
                                  <td>
                                    <div>{component.name}</div>
                                    <div className={styles["sync-sub"]}>
                                      {component.unit}
                                      {component.status === "ambiguous" && component.candidates?.length > 0 && (
                                        <span> · master beda: {component.candidates.map((c) => Number(c.price || 0).toLocaleString("id-ID")).join(" / ")}</span>
                                      )}
                                    </div>
                                  </td>
                                  <td>{component.section}</td>
                                  <td style={{ textAlign: "right" }}>{Number(component.coefficient || 0).toLocaleString("id-ID")}</td>
                                  <td style={{ textAlign: "right" }}>{rupiah(component.beforePrice)}</td>
                                  <td style={{ textAlign: "right" }}>
                                    {component.afterPrice === null || component.afterPrice === undefined ? "—" : rupiah(component.afterPrice)}
                                  </td>
                                  <td>
                                    <span className={styles[STATUS_CLASS[component.status] || "sync-badge-muted"]}>
                                      {STATUS_LABEL[component.status] || component.status}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )
                      )}
                    </div>
                  );
                })}
                {hiddenCount > 0 && (
                  <div className={styles["sync-more"]}>
                    <button
                      type="button"
                      className={styles["sync-linkbtn"]}
                      onClick={() => setRenderLimit((prev) => prev + 60)}
                    >
                      Tampilkan {Math.min(60, hiddenCount)} baris lagi ({hiddenCount} tersisa)
                    </button>
                  </div>
                )}
              </div>
            )}

            {message && <p className={styles["sync-foot-note"]}>{message}</p>}

            {applied && (
              <div className={styles["sync-applied"]}>
                <span><Check size={14} /> {applied.message}</span>
                {applied.historyId && (
                  <button
                    type="button"
                    className={[styles["rab-btn"], styles["sync-undo-btn"]].join(" ")}
                    onClick={() => undoHistory(applied.historyId)}
                    disabled={historyBusy === applied.historyId}
                  >
                    <Undo2 size={12} /> {historyBusy === applied.historyId ? "Membatalkan…" : "Batalkan sinkron ini"}
                  </button>
                )}
              </div>
            )}
          </>
        )}

        <div className={styles["rab-modal-actions"]} style={{ marginTop: "16px" }}>
          <button type="button" className={styles["rab-btn"]} onClick={onClose} disabled={applying}>
            Tutup
          </button>
          <button
            type="button"
            className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")}
            onClick={applySync}
            disabled={applying || loading || selectedCount === 0}
            title={selectedCount === 0 ? "Belum ada komponen yang dipilih" : "Terapkan harga master ke komponen terpilih"}
          >
            {applying ? "Menerapkan…" : `Terapkan ${selectedCount} komponen`}
          </button>
        </div>
      </div>
    </div>
  );
}
