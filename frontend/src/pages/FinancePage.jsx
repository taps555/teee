import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Wallet,
  ClipboardList,
  Scale,
  Percent,
  Search,
  ChevronRight,
  Save,
  CheckCircle,
  XCircle,
  Package,
  Clock,
} from "lucide-react";
import styles from "../styles/FinancePage.module.css";
import Header from "../components/Header";
import ProjectSelector from "../components/ProjectSelector";
import { useProjects } from "../hooks/useProjects";
import { useRabGroups } from "../hooks/useRabGroups";
import { useMaterialRequests } from "../hooks/useMaterialRequests";
import { usePO } from "../hooks/usePO";
import { poService } from "../services/poService";
import { materialRequestPelaksanaService } from "../services/materialRequestPelaksanaService";
import { toast } from '../components/ToastHost';

const fmtRp = (n) =>
  "Rp " +
  Number(n || 0).toLocaleString("id-ID", {
    maximumFractionDigits: 0,
  });

const fmtPct = (n) => Number(n || 0).toFixed(2) + "%";
const fmtVol = (n) => {
  const num = Number(n || 0);
  return isNaN(num) ? "0" : parseFloat(num.toFixed(2)).toString();
};

const FILTER_TABS = [
  { key: "BELUM_APPROVE", label: "Belum Approve" },
  { key: "MENUNGGU_ATASAN", label: "Menunggu Atasan" },
  { key: "REJECTED", label: "Ditolak" },
  { key: "ALL", label: "Semua PO" },
];

const PO_TYPE_TABS = [
  { key: "ALL", label: "Semua" },
  { key: "MATERIAL", label: "PO Material" },
  { key: "JASA", label: "PO Jasa" },
  { key: "HABIS_PAKAI", label: "PO Habis Pakai" },
];

const FinancePage = ({ initialProjectId = null }) => {
const [projectId, setProjectId] = useState(initialProjectId);
const [search, setSearch] = useState("");
const [expandedRows, setExpandedRows] = useState({});
const [poFilter, setPoFilter] = useState("BELUM_APPROVE");
const [poTypeFilter, setPoTypeFilter] = useState("ALL");
const [expandedPo, setExpandedPo] = useState({});
const [poList, setPoList] = useState([]);
const [loadingPo, setLoadingPo] = useState(false);
const [busyPoId, setBusyPoId] = useState(null);

  const { projects: projectList, loading: loadingProjects } = useProjects();
  const project = useMemo(() => projectList.find((p) => p.id === projectId), [projectList, projectId]);

  const { rabGroups: groups = [], loadingGroups: loadingRab, errorGroups: rabError } = useRabGroups(projectId);

  const allRabItems = useMemo(() => {
    const list = [];
    groups.forEach((g) => {
      list.push(...(g.items || []));
      (g.children || []).forEach((c) => {
        list.push(...(c.items || []));
      });
    });
    return list;
  }, [groups]);

  const getRapForJasa = useCallback((it) => {
    const descNorm = String(it.description || '').trim().toLowerCase();
    return allRabItems.find(r => {
      const rNameNorm = String(r.name || r.itemName || '').trim().toLowerCase();
      if (r.id === it.rabItemId && (!rNameNorm || rNameNorm === descNorm)) return true;
      return Boolean(descNorm && rNameNorm === descNorm);
    }) || null;
  }, [allRabItems]);
  const { mrItems, loadingMr, mrError, updateBulkMaterialRequests, refreshMaterialRequests } = useMaterialRequests(projectId, { requestedOnly: true });
  const { refreshPOs } = usePO();

  const [manualRequests, setManualRequests] = useState([]);
  const [rabRequests, setRabRequests] = useState([]);
  const [approvalTick, setApprovalTick] = useState(0);
  const bumpApproval = () => setApprovalTick((t) => t + 1);

  useEffect(() => {
    let cancelled = false;
    if (!projectId) {
      setManualRequests([]);
      setRabRequests([]);
      return undefined;
    }
    materialRequestPelaksanaService
      .getRequests(projectId)
      .then((rows) => {
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        const manual = [];
        const rab = [];
        list.forEach((header) => {
          (header.items || []).forEach((item) => {
            if (item.status === "DIBATALKAN") return;
            const enriched = {
              ...item,
              requestedByName: header.requestedByName,
              headerDate: header.tanggalDibutuhkan,
            };
            if (item.type === "MANUAL") manual.push(enriched);
            else rab.push(enriched);
          });
        });
        setManualRequests(manual);
        setRabRequests(rab);
      })
      .catch(() => {
        if (!cancelled) {
          setManualRequests([]);
          setRabRequests([]);
        }
      });
    return () => { cancelled = true; };
  }, [projectId, approvalTick]);

  const [editedItems, setEditedItems] = useState({});
  const [isSaving, setIsSaving] = useState(false);

  const fetchPoList = async () => {
    if (!projectId) {
      setPoList([]);
      return;
    }
    setLoadingPo(true);
    try {
      const data = await poService.getPOs({ projectId });
      setPoList(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
      setPoList([]);
    } finally {
      setLoadingPo(false);
    }
  };

  useEffect(() => {
    fetchPoList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, approvalTick]);

  useEffect(() => {
    if (projectId) {
      refreshMaterialRequests();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvalTick]);

  useEffect(() => {
    if (mrItems && mrItems.length > 0) {
      const initialEdits = {};
      mrItems.forEach((item) => {
        initialEdits[item.id] = {
          orderedVolume: item.orderedVolume !== null ? item.orderedVolume : "",
          catatanFinance: item.catatanFinance !== null ? item.catatanFinance : "",
        };
      });
      setEditedItems(initialEdits);
    } else {
      setEditedItems({});
    }
  }, [mrItems]);

  useEffect(() => {
    setExpandedRows({});
    setExpandedPo({});
  }, [projectId]);

  useEffect(() => {
    if (loadingProjects || loadingRab || loadingMr) {
      toast.loading('Memuat data Finance...', { id: 'loading-finance' });
    } else {
      toast.dismiss('loading-finance');
      if (rabError || mrError) {
        toast.error('Gagal memuat data');
      }
    }
  }, [loadingProjects, loadingRab, loadingMr, rabError, mrError]);

  useEffect(() => {
    const onPoChanged = () => {
      refreshPOs();
      if (projectId) refreshMaterialRequests();
      bumpApproval();
    };
    window.addEventListener('po-status-changed', onPoChanged);
    return () => window.removeEventListener('po-status-changed', onPoChanged);
  }, [projectId, refreshPOs, refreshMaterialRequests]);

  const handleEditChange = (id, field, value) => {
    setEditedItems((prev) => ({
      ...prev,
      [id]: {
        ...prev[id],
        [field]: value,
      },
    }));
  };

  const handleSave = async () => {
    setIsSaving(true);
    const payloadItems = mrItems.map((item) => ({
      id: item.id,
      orderedVolume: editedItems[item.id]?.orderedVolume !== "" ? Number(editedItems[item.id].orderedVolume) : 0,
      catatanFinance: editedItems[item.id]?.catatanFinance || "",
    }));

    toast.promise(updateBulkMaterialRequests(payloadItems), {
      loading: 'Menyimpan data...',
      success: 'Data berhasil disimpan!',
      error: 'Gagal menyimpan data.',
    }).then(() => {
    }).catch((err) => {
      console.error(err);
    }).finally(() => {
      setIsSaving(false);
    });
  };

  const flattenedItems = useMemo(() => {
    const list = [];
    const traverseGroup = (g, pathName) => {
      const currentName = pathName ? `${pathName} ▸ ${g.name}` : g.name;
      (g.items || []).forEach((item) => list.push({ ...item, groupName: currentName }));
      (g.children || []).forEach((child) => traverseGroup(child, currentName));
    };
    groups.forEach((g) => traverseGroup(g, ""));
    return list;
  }, [groups]);

  const filteredItems = useMemo(() => {
    if (!search.trim()) return flattenedItems;
    const query = search.toLowerCase();
    return flattenedItems.filter(
      (item) =>
        item.name?.toLowerCase().includes(query) ||
        item.groupName?.toLowerCase().includes(query)
    );
  }, [flattenedItems, search]);

  const toggleRow = (id) => {
    setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const findMrItem = (item, comp) => {
    const vol = Number((Number(comp.coefficient) * Number(item.volume)).toFixed(4));
    return mrItems.find(
      (mr) =>
        mr.itemName === comp.name &&
        mr.estimatedVolume === vol &&
        mr.pricePerUnit === Number(comp.unitPrice)
    );
  };

  const totalRap = flattenedItems.reduce((sum, item) => sum + Number(item.rapTotalPrice || 0), 0);
  const totalBeli = mrItems.reduce((sum, mr) => {
    const volume = Number(mr.orderedVolume || 0);
    const unitPrice = Number(mr.pricePerUnit || 0);
    return sum + volume * unitPrice;
  }, 0);
  const sisaBudget = totalRap - totalBeli;
  const persentasePemakaian = totalRap > 0 ? (totalBeli / totalRap) * 100 : 0;

  const filteredPOs = useMemo(() => {
    let list = poList;
    if (poFilter === "BELUM_APPROVE") list = list.filter((p) => p.status === "BELUM_APPROVE");
    else if (poFilter === "MENUNGGU_ATASAN") list = list.filter((p) => p.status === "MENUNGGU_ATASAN");
    else if (poFilter === "REJECTED") list = list.filter((p) => p.status === "REJECTED");
    if (poTypeFilter !== "ALL") list = list.filter((p) => p.kategoriPO === poTypeFilter);
    return list;
  }, [poList, poFilter, poTypeFilter]);

  const handleVerifyPO = async (po) => {
    setBusyPoId(po.id);
    try {
      await poService.verifyPO(po.id, "");
      toast.success(`${po.poNumber} diverifikasi`);
      bumpApproval();
      window.dispatchEvent(new CustomEvent('po-status-changed', { detail: { poId: po.id } }));
    } catch (err) {
      toast.error(err.message || "Gagal verifikasi PO");
    } finally {
      setBusyPoId(null);
    }
  };

  const handleRejectPO = async (po) => {
    const reason = window.prompt(`Alasan menolak ${po.poNumber}:`);
    if (!reason || !reason.trim()) return;
    setBusyPoId(po.id);
    try {
      await poService.rejectPO(po.id, reason.trim());
      toast.success(`${po.poNumber} ditolak`);
      bumpApproval();
      window.dispatchEvent(new CustomEvent('po-status-changed', { detail: { poId: po.id } }));
    } catch (err) {
      toast.error(err.message || "Gagal menolak PO");
    } finally {
      setBusyPoId(null);
    }
  };

  const loading = loadingProjects || loadingRab || loadingMr;
  const errorMsg = rabError || mrError;

  return (
    <div className={styles.financeWrapper}>
      <Header />
      <header className={styles.financeHeader}>
        <div className={styles.headerMain}>
          <p className={styles.eyebrow}>
            {project?.name ? `Project: ${project.name}` : "Financial Overview"}
          </p>
          <h2 className={styles.title}>Kebutuhan Material & Jasa</h2>
          <p className={styles.subtitle}>
            Kelola pengadaan dan kebutuhan material serta jasa (Purchasing).
          </p>
        </div>
        <div style={{ minWidth: '300px' }}>
          <ProjectSelector
            projectId={projectId}
            projectList={projectList}
            loading={loadingProjects}
            onChange={(e) => setProjectId(e.target.value || null)}
          />
        </div>
      </header>

      <main className={styles.content}>
        {!projectId ? (
          <div className={styles.emptyState}>
            <Wallet size={48} className={styles.emptyIcon} />
            <h3>Belum Ada Proyek Dipilih</h3>
            <p>Pilih proyek dari menu di atas untuk melihat rincian keuangan.</p>
          </div>
        ) : loading ? (
          <div className={styles.emptyState}>
            <p>Memuat data...</p>
          </div>
        ) : errorMsg ? (
          <div className={styles.emptyState}>
            <p style={{ color: "#f87171" }}>{errorMsg}</p>
          </div>
        ) : (
          <>
            {/* DAFTAR PO UNTUK VERIFIKASI FINANCE */}
            <div className={styles.tableSection}>
              <div className={styles.tableHeader}>
                <h3 className={styles.tableTitle}>
                  <Clock size={16} style={{ display: 'inline', marginRight: 8, verticalAlign: 'middle' }} />
                  Daftar PO untuk Verifikasi Finance
                </h3>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {PO_TYPE_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      onClick={() => { setPoTypeFilter(tab.key); setExpandedPo({}); }}
                      className={poTypeFilter === tab.key ? styles.filterActive : styles.filterBtn}
                      style={{ marginRight: 6, fontSize: 12 }}
                    >
                      {tab.label}
                    </button>
                  ))}
                  {FILTER_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      onClick={() => { setPoFilter(tab.key); setExpandedPo({}); }}
                      className={poFilter === tab.key ? styles.filterActive : styles.filterBtn}
                      style={{ marginRight: 6, fontSize: 12 }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className={styles.tableWrapper}>
                <table className={styles.financeTable}>
                  <thead>
                    <tr>
                      <th style={{ width: "30px" }}></th>
                      <th>NO PO</th>
                      <th>JENIS</th>
                      <th>SUPPLIER</th>
                      <th className={styles.cellRight}>TOTAL</th>
                      <th style={{ textAlign: 'center' }}>STATUS</th>
                      <th style={{ textAlign: 'center' }}>AKSI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingPo ? (
                      <tr><td colSpan="7" className="text-center py-4 text-[#888]">Memuat PO...</td></tr>
                    ) : filteredPOs.length === 0 ? (
                      <tr><td colSpan="7" className="text-center py-4 text-[#888]">Tidak ada PO {poFilter.toLowerCase()}.</td></tr>
                    ) : (
                      filteredPOs.map((po) => {
                        const open = !!expandedPo[po.id];
                        const busy = busyPoId === po.id;
                        const statusClass =
                          po.status === "REJECTED" ? styles.statusRejected :
                          po.status === "BELUM_APPROVE" ? styles.statusPending :
                          po.status === "MENUNGGU_ATASAN" ? styles.statusPartial :
                          styles.statusNone;
                        const typeClass =
                          po.kategoriPO === "HABIS_PAKAI" ? styles.statusHabisPakai :
                          po.kategoriPO === "JASA" ? styles.statusJasa || styles.statusMaterial :
                          styles.statusMaterial;
                        return (
                          <React.Fragment key={po.id}>
                            <tr className={styles.itemRow} onClick={() => setExpandedPo((prev) => ({ ...prev, [po.id]: !prev[po.id] }))}>
                              <td>
                                <ChevronRight
                                  size={16}
                                  style={{
                                    transform: open ? "rotate(90deg)" : "rotate(0deg)",
                                    transition: "transform 0.2s ease",
                                  }}
                                />
                              </td>
                              <td className={styles.itemCell}>
                                <div>{po.poNumber}</div>
                                <div style={{ fontSize: 10, color: '#888', marginTop: 2 }}>
                                  Dibuat: <span style={{ color: '#d4af37' }}>{po.createdBy?.name || '-'}</span>
                                </div>
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                <span className={`${styles.statusBadge} ${typeClass}`}>
                                  {po.kategoriPO === "HABIS_PAKAI" ? "HABIS PAKAI" :
                                   po.kategoriPO === "JASA" ? (po.isBorongan ? "JASA • BORONGAN" : "JASA") : "MATERIAL"}
                                </span>
                              </td>
                              <td className={styles.groupCell}>{po.supplier?.name || po.jasa?.nama || "-"}</td>
                              <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtRp(po.grandTotal)}</td>
                              <td style={{ textAlign: 'center' }}>
                                <span className={`${styles.statusBadge} ${statusClass}`}>{po.status || "-"}</span>
                                {po.verifiedBy?.name && (
                                  <div style={{ fontSize: 10, color: '#38bdf8', marginTop: 3 }}>
                                    Finance: {po.verifiedBy.name}
                                  </div>
                                )}
                                {po.approvedBy?.name && (
                                  <div style={{ fontSize: 10, color: '#4ade80', marginTop: 2 }}>
                                    Atasan: {po.approvedBy.name}
                                  </div>
                                )}
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                {po.status === "BELUM_APPROVE" && (
                                  <button
                                    className={styles.primaryBtn}
                                    style={{ padding: '4px 10px', fontSize: 11 }}
                                    disabled={busy}
                                    onClick={(e) => { e.stopPropagation(); handleVerifyPO(po); }}
                                  >
                                    <CheckCircle size={12} /> Approve Finance
                                  </button>
                                )}
                              </td>
                            </tr>
                            {open && (
                              <tr className={styles.expandedRow}>
                                <td colSpan="7" style={{ padding: '16px', background: 'rgba(0,0,0,0.2)' }}>
                                  <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>Detail Item</div>
                                  <table className={styles.componentsTable}>
                                    <thead>
                                      <tr>
                                        <th>DESKRIPSI</th>
                                        <th className={styles.cellRight}>QTY</th>
                                        <th>SATUAN</th>
                                        <th className={styles.cellRight}>HARGA SATUAN</th>
                                        <th className={styles.cellRight}>SUBTOTAL</th>
                                        <th className={styles.cellRight}>KET. VOLUME</th>
                                        <th className={styles.cellRight}>KET. HARGA</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {(po.items || []).map((it) => {
                                        const isBor = Boolean(po.isBorongan || it.isBorongan);
                                        const rapData = getRapForJasa(it);
                                        const rapVol =
                                          (it.rapQty !== undefined && it.rapQty !== null ? Number(it.rapQty) : 0) ||
                                          it.materialRequest?.estimatedVolume ||
                                          it.estimatedVolume ||
                                          rapData?.volume ||
                                          0;
                                        const rapP =
                                          (it.rapPrice !== undefined && it.rapPrice !== null ? Number(it.rapPrice) : 0) ||
                                          it.materialRequest?.pricePerUnit ||
                                          it.pricePerUnit ||
                                          (Number(rapData?.rapUnitPrice || 0) > 0 ? Number(rapData?.rapUnitPrice) : Number(rapData?.rabUnitPrice || 0)) ||
                                          0;
                                        const rapTotalBaris =
                                          (it.rapTotal !== undefined && it.rapTotal !== null ? Number(it.rapTotal) : 0) ||
                                          Number(rapData?.rapTotalPrice || 0) ||
                                          rapVol * rapP;

                                        return (
                                          <tr key={it.id}>
                                            <td>
                                              <div>{it.description}</div>
                                              {isBor && Array.isArray(it.bundledComponents) && it.bundledComponents.length > 0 && (
                                                <div style={{ marginTop: 6, padding: '6px 8px', borderRadius: 6, background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.22)' }}>
                                                  <div style={{ fontSize: 10, fontWeight: 700, color: '#93c5fd', marginBottom: 4 }}>
                                                    Cakupan Paket Borongan (Material &amp; Upah — Tanpa Harga Satuan):
                                                  </div>
                                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                                    {it.bundledComponents.map((comp, cIdx) => (
                                                      <span
                                                        key={cIdx}
                                                        style={{
                                                          fontSize: 10.5,
                                                          padding: '1px 6px',
                                                          borderRadius: 4,
                                                          background: comp.section === 'UPAH' ? 'rgba(212,175,55,0.12)' : 'rgba(255,255,255,0.06)',
                                                          color: comp.section === 'UPAH' ? '#fcd34d' : '#cbd5e1',
                                                        }}
                                                      >
                                                        [{comp.section}] {comp.name} ({fmtVol(comp.volume)} {comp.unit})
                                                      </span>
                                                    ))}
                                                  </div>
                                                </div>
                                              )}
                                            </td>
                                            <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtVol(it.qty)}</td>
                                            <td>
                                              <span>{it.unit || '-'}</span>
                                              {it.isLumpSum && (
                                                <div style={{ fontSize: 10, color: '#fcd34d', marginTop: 2 }}>
                                                  (eks {fmtVol(it.originalQty || rapVol)} {it.originalUnit || ''})
                                                </div>
                                              )}
                                            </td>
                                            <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtRp(it.unitPrice)}</td>
                                            <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtRp(it.total)}</td>
                                            <td className={styles.cellRight} style={{ fontSize: 11, color: '#ef4444' }}>
                                              {po.kategoriPO === 'HABIS_PAKAI'
                                                ? (po.keteranganVolume || it.keteranganVolume || '-')
                                                : isBor && it.isLumpSum
                                                  ? <span style={{ color: '#fcd34d' }}>Lump Sum (eks {fmtVol(it.originalQty || rapVol)} {it.originalUnit || ''})</span>
                                                  : (() => {
                                                      if (!rapVol) return <span style={{ color: '#444' }}>-</span>;
                                                      const diff = Math.round((Number(it.qty || 0) - Number(rapVol)) * 100) / 100;
                                                      if (diff >= 0.01) return <span>Over +{fmtVol(diff)}</span>;
                                                      if (diff <= -0.01) return <span style={{ color: '#f59e0b' }}>Under {fmtVol(Math.abs(diff))}</span>;
                                                      return <span style={{ color: '#22c55e' }}>Sesuai</span>;
                                                    })()}
                                            </td>
                                            <td className={styles.cellRight} style={{ fontSize: 11, color: '#f97316' }}>
                                              {po.kategoriPO === 'HABIS_PAKAI'
                                                ? (po.keteranganHarga || it.keteranganHarga || '-')
                                                : isBor
                                                  ? (() => {
                                                      if (!rapTotalBaris) return <span style={{ color: '#444' }}>-</span>;
                                                      const diffTotal = Math.round(Number(it.total || 0) - Number(rapTotalBaris));
                                                      if (diffTotal > 0) return <span style={{ color: '#ef4444' }}>Over RAP +{fmtRp(diffTotal)}</span>;
                                                      if (diffTotal < 0) return <span style={{ color: '#22c55e' }}>Under RAP {fmtRp(Math.abs(diffTotal))}</span>;
                                                      return <span style={{ color: '#22c55e' }}>Sesuai RAP</span>;
                                                    })()
                                                  : (() => {
                                                      if (!rapP) return <span style={{ color: '#444' }}>-</span>;
                                                      const diff = Math.round(Number(it.unitPrice || 0) - Number(rapP));
                                                      if (diff > 0) return <span>Over +{fmtRp(diff)}</span>;
                                                      if (diff < 0) return <span style={{ color: '#f59e0b' }}>Under {fmtRp(Math.abs(diff))}</span>;
                                                      return <span style={{ color: '#22c55e' }}>Sesuai</span>;
                                                    })()}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                  {po.status === "BELUM_APPROVE" && (
                                    <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
                                      <button
                                        className={styles.primaryBtn}
                                        disabled={busy}
                                        onClick={() => handleVerifyPO(po)}
                                      >
                                        <CheckCircle size={14} /> Approve Finance & Teruskan ke Atasan
                                      </button>
                                      <button
                                        className={styles.dangerBtn}
                                        disabled={busy}
                                        onClick={() => handleRejectPO(po)}
                                      >
                                        <XCircle size={14} /> Tolak
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* PERMINTAAN MATERIAL DARI PELAKSANA (READ-ONLY) */}
            <div className={styles.tableSection} style={{ marginTop: 20 }}>
              <div className={styles.tableHeader}>
                <h3 className={styles.tableTitle}>
                  <ClipboardList size={16} style={{ display: 'inline', marginRight: 8, verticalAlign: 'middle' }} />
                  Permintaan Material (dari Pelaksana)
                </h3>
                <span style={{ fontSize: 12, color: '#888' }}>
                  {rabRequests.length} baris material
                </span>
              </div>
              <div className={styles.tableWrapper}>
                <table className={styles.financeTable}>
                  <thead>
                    <tr>
                      <th>BARIS PEKERJAAN</th>
                      <th>NAMA MATERIAL</th>
                      <th className={styles.cellRight}>DIMINTA</th>
                      <th className={styles.cellRight}>SUDAH PO</th>
                      <th className={styles.cellRight}>SISA</th>
                      <th>TGL DATANG</th>
                      <th>PEMINTA</th>
                      <th style={{ textAlign: 'center' }}>STATUS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rabRequests.length === 0 ? (
                      <tr>
                        <td colSpan="8" style={{ textAlign: 'center', color: '#888', padding: '16px' }}>
                          Belum ada permintaan material dari pelaksana.
                        </td>
                      </tr>
                    ) : (
                      rabRequests.map((item) => (
                        <tr key={item.id} className={styles.itemRow}>
                          <td>{item.rabItemName || item.jobName || '-'}</td>
                          <td>
                            {item.itemName}
                            <span style={{ color: '#666', marginLeft: 6, fontSize: 11 }}>{item.unit || ''}</span>
                          </td>
                          <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtVol(item.qty)}</td>
                          <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtVol(item.orderedQty)}</td>
                          <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtVol(item.remainingQty)}</td>
                          <td>{item.tanggalDibutuhkan ? new Date(item.tanggalDibutuhkan).toLocaleDateString('id-ID') : '-'}</td>
                          <td>{item.requestedByName || '-'}</td>
                          <td style={{ textAlign: 'center' }}>
                            <span
                              className={`${styles.statusBadge} ${
                                item.status === 'SELESAI'
                                  ? styles.statusCompleted
                                  : item.status === 'SEBAGIAN'
                                    ? styles.statusPartial
                                    : styles.statusPending
                              }`}
                            >
                              {item.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* PERMINTAAN MANUAL DARI PELAKSANA (READ-ONLY) */}
            <div className={styles.tableSection} style={{ marginTop: 20 }}>
              <div className={styles.tableHeader}>
                <h3 className={styles.tableTitle}>
                  <Package size={16} style={{ display: 'inline', marginRight: 8, verticalAlign: 'middle' }} />
                  Permintaan Manual (dari Pelaksana)
                </h3>
                <span style={{ fontSize: 12, color: '#888' }}>
                  {manualRequests.length} item manual
                </span>
              </div>
              <div className={styles.tableWrapper}>
                <table className={styles.financeTable}>
                  <thead>
                    <tr>
                      <th>NAMA BARANG</th>
                      <th className={styles.cellRight}>QTY</th>
                      <th>SATUAN</th>
                      <th>TGL DATANG</th>
                      <th>KELOMPOK</th>
                      <th>KETERANGAN</th>
                      <th>PEMINTA</th>
                      <th style={{ textAlign: 'center' }}>STATUS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {manualRequests.length === 0 ? (
                      <tr>
                        <td colSpan="8" style={{ textAlign: 'center', color: '#888', padding: '16px' }}>
                          Belum ada permintaan manual dari pelaksana.
                        </td>
                      </tr>
                    ) : (
                      manualRequests.map((item) => (
                        <tr key={item.id} className={styles.itemRow}>
                          <td>{item.itemName}</td>
                          <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtVol(item.qty)}</td>
                          <td>{item.unit || '-'}</td>
                          <td>{item.tanggalDibutuhkan ? new Date(item.tanggalDibutuhkan).toLocaleDateString('id-ID') : '-'}</td>
                          <td>{item.groupName || '-'}</td>
                          <td>{item.keterangan || '-'}</td>
                          <td>{item.requestedByName || '-'}</td>
                          <td style={{ textAlign: 'center' }}>
                            <span
                              className={`${styles.statusBadge} ${
                                item.status === 'SELESAI'
                                  ? styles.statusCompleted
                                  : item.status === 'SEBAGIAN'
                                    ? styles.statusPartial
                                    : styles.statusPending
                              }`}
                            >
                              {item.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

                      </>
        )}
      </main>
    </div>
  );
};

export default FinancePage;
