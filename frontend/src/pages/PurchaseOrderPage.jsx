import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Search, CheckCircle, Printer, ShoppingCart, Plus, Package, Edit, AlertCircle, Info, ChevronRight, Building, Truck, History, X } from 'lucide-react';
import styles from '../styles/PurchaseOrderPage.module.css';
import modalStyles from '../styles/PurchaseOrderModal.module.css';
import Header from '../components/Header';
import { usePO } from '../hooks/usePO';
import { useMaterialRequests, useFinanceMaterialRequests } from '../hooks/useMaterialRequests';
import { useProjects } from '../hooks/useProjects';
import { useAccess } from '../contexts/AccessContext';
import ProjectSelector from '../components/ProjectSelector';
import { poService } from '../services/poService';
import { materialRequestPelaksanaService } from '../services/materialRequestPelaksanaService';
import PurchaseOrderModal from '../components/PurchaseOrderModal';
import SupplierModal from '../components/SupplierModal';
import POFromRabPanel from '../components/POFromRabPanel';
import { toast, confirmDialog } from '../components/ToastHost';

const fmtRp = (n) =>
  "Rp " + Number(n || 0).toLocaleString("id-ID", { maximumFractionDigits: 0 });

const fmtVol = (n) => {
  const num = Number(n || 0);
  return isNaN(num) ? '0' : parseFloat(num.toFixed(2)).toString();
};

const getSelectionKey = (item) => String(item?.mrItemId || item?.id || '');

const fmtDateShort = (value) => {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const getTanggalDatangLabel = (matItemsList = []) => {
  const dates = [
    ...new Set(
      matItemsList
        .map((matItems) => matItems?.[0]?.tanggalDibutuhkan)
        .filter(Boolean)
        .map((d) => new Date(d).toISOString().slice(0, 10)),
    ),
  ];
  if (dates.length === 0) return '-';
  if (dates.length === 1) return fmtDateShort(dates[0]);
  return 'Beragam';
};

const PurchaseOrderPage = () => {
  const { can } = useAccess();
  const canManagePurchasing = can('purchasing', 'MANAGE');
  const [activeTab, setActiveTab] = useState('buat-po');
  const [search, setSearch] = useState('');
  const [mrSearch, setMrSearch] = useState('');
  const [projectId, setProjectId] = useState(null);
  const [selectedItems, setSelectedItems] = useState([]);
  const [isPoModalOpen, setIsPoModalOpen] = useState(false);
  const [isManualPoMode, setIsManualPoMode] = useState(false);
  const [editingPo, setEditingPo] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({});
  const [expandedJobs, setExpandedJobs] = useState({});
  const [expandedPOs, setExpandedPOs] = useState({});
  const [expandedMaterials, setExpandedMaterials] = useState({});

  // State untuk Goods Receipt
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [selectedReceiptItem, setSelectedReceiptItem] = useState(null);
  const [initialSupplierId, setInitialSupplierId] = useState(null);
  const [hpRefresh, setHpRefresh] = useState(0);
  const [hpContext, setHpContext] = useState(null);

  const { projects: projectList, loading: loadingProjects } = useProjects();
  const { mrItems, loadingMr, refreshMaterialRequests, updateBulkMaterialRequests } = useMaterialRequests(projectId, { requestedOnly: true });
  const { requests: financeMRs, loading: loadingFinanceMR, refreshFinanceMR } = useFinanceMaterialRequests({ requestedOnly: true });
  const { pos, loading, error, approve, reject, cancelReject, refreshPOs } = usePO();

  const [pelaksanaRequests, setPelaksanaRequests] = useState([]);

  const loadPelaksanaRequests = useCallback(async (pid) => {
    if (!pid) {
      setPelaksanaRequests([]);
      return;
    }
    try {
      const rows = await materialRequestPelaksanaService.getRequests(pid);
      setPelaksanaRequests(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setPelaksanaRequests([]);
    }
  }, []);

  useEffect(() => {
    loadPelaksanaRequests(projectId);
  }, [projectId, loadPelaksanaRequests]);

  // Item manual dari pelaksana (termasuk yang sudah selesai agar tetap terlihat statusnya).
  const manualRequestItems = useMemo(() => {
    const out = [];
    (pelaksanaRequests || []).forEach((header) => {
      (header.items || []).forEach((item) => {
        if (item.type !== 'MANUAL') return;
        if (item.status === 'DIBATALKAN') return;
        out.push({
          ...item,
          requestedByName: header.requestedByName,
          headerDate: header.tanggalDibutuhkan,
        });
      });
    });
    return out;
  }, [pelaksanaRequests]);

  const activeManualRequestItems = useMemo(
    () =>
      manualRequestItems.filter(
        (item) =>
          (item.status === 'MENUNGGU' || item.status === 'SEBAGIAN') &&
          Number(item.remainingQty || 0) > 0,
      ),
    [manualRequestItems],
  );

  const filteredManualRequestItems = useMemo(() => {
    const q = mrSearch.trim().toLowerCase();
    if (!q) return manualRequestItems;
    return manualRequestItems.filter((item) => {
      const poMatch = (item.poItems || []).some(
        (pi) =>
          (pi.poNumber || '').toLowerCase().includes(q) ||
          (pi.supplierName || '').toLowerCase().includes(q),
      );
      return (
        poMatch ||
        [item.itemName, item.unit, item.groupName, item.keterangan, item.requestedByName].some(
          (val) => String(val || '').toLowerCase().includes(q),
        )
      );
    });
  }, [manualRequestItems, mrSearch]);

  const standaloneManualPOs = useMemo(() => {
    if (!projectId || !Array.isArray(pos)) return [];
    const linkedPoIds = new Set();
    manualRequestItems.forEach((item) => {
      (item.poItems || []).forEach((pi) => {
        if (pi.poId) linkedPoIds.add(pi.poId);
      });
    });
    const q = mrSearch.trim().toLowerCase();
    return pos.filter((po) => {
      if (po.projectId !== projectId) return false;
      if (po.kategoriPO === 'JASA' || po.isBorongan) return false;
      if (po.sumberPo !== 'MANUAL_NON_RAP') return false;
      if (linkedPoIds.has(po.id)) return false;
      if (!q) return true;
      return (
        (po.poNumber || '').toLowerCase().includes(q) ||
        (po.supplier?.name || '').toLowerCase().includes(q) ||
        (po.items || []).some((it) => (it.description || '').toLowerCase().includes(q))
      );
    });
  }, [pos, projectId, manualRequestItems, mrSearch]);

  // Riwayat PO material + manual (PO Jasa tidak di sini).
  const riwayatPOs = useMemo(() => {
    if (!projectId || !Array.isArray(pos)) return [];
    const q = mrSearch.trim().toLowerCase();
    return pos.filter((po) => {
      if (po.projectId !== projectId) return false;
      if (po.kategoriPO === 'JASA' || po.isBorongan) return false;
      if (!q) return true;
      const itemMatch = (po.items || []).some((it) =>
        (it.description || '').toLowerCase().includes(q)
      );
      return (
        (po.poNumber || '').toLowerCase().includes(q) ||
        (po.supplier?.name || '').toLowerCase().includes(q) ||
        (po.keterangan || '').toLowerCase().includes(q) ||
        itemMatch
      );
    });
  }, [pos, projectId, mrSearch]);

  // Gabungkan data dari finance endpoint (lebih kaya, split per toko)
  // Filter berdasarkan project yang dipilih
  const financeMrItems = useMemo(() => {
    if (!projectId || !financeMRs.length) return [];
    const matched = financeMRs.find(mr => mr.projectId === projectId);
    return matched ? matched.items || [] : [];
  }, [projectId, financeMRs]);

  const handleApprove = async (id) => {
    toast.promise(approve(id), {
      loading: 'Meng-approve PO...',
      success: 'PO berhasil di-approve!',
      error: 'Gagal menyetujui PO'
    });
  };

  const handleReject = async (id) => {
    const reason = window.prompt('Masukkan alasan penolakan PO:');
    if (reason === null) return;
    if (!reason.trim()) {
      toast.error('Alasan penolakan tidak boleh kosong');
      return;
    }
    toast.promise(reject(id, reason), {
      loading: 'Menolak PO...',
      success: 'PO berhasil ditolak!',
      error: 'Gagal menolak PO'
    });
  };

  const handleCancelReject = async (id) => {
    if (!(await confirmDialog('Yakin ingin membatalkan penolakan PO ini? Status akan kembali menjadi Belum Approve.'))) return;
    toast.promise(cancelReject(id), {
      loading: 'Membatalkan penolakan...',
      success: 'Penolakan berhasil dibatalkan!',
      error: 'Gagal membatalkan penolakan'
    });
  };

  const handleConfirmReceipt = async (payload) => {
    await updateBulkMaterialRequests(payload);
    refreshFinanceMR();
  };

  // Refresh saat PO berubah status (approve/reject) agar riwayat PO & kebutuhan material sinkron
  useEffect(() => {
    const onPoChanged = () => {
      refreshPOs();
      refreshMaterialRequests();
      refreshFinanceMR();
      loadPelaksanaRequests(projectId);
    };
    window.addEventListener('po-status-changed', onPoChanged);
    return () => window.removeEventListener('po-status-changed', onPoChanged);
  }, [refreshPOs, refreshMaterialRequests, refreshFinanceMR, loadPelaksanaRequests, projectId]);

  const handlePrint = (id) => {
    poService.printPO(id);
  };

  const handleEditPo = (fullPo) => {
    setIsManualPoMode(false);
    setEditingPo(fullPo);
    setIsPoModalOpen(true);
    // Jika PO yang diedit adalah HABIS_PAKAI, set hpContext agar kategoriPO benar
    if (fullPo.kategoriPO === 'HABIS_PAKAI') {
      setHpContext({
        permintaanHabisPakaiId: fullPo.permintaanHabisPakaiId || null,
        sumberPo: fullPo.sumberPo || null,
        alasanHabisPakai: fullPo.alasanHabisPakai || null,
      });
    } else {
      setHpContext(null);
    }
    setSelectedItems(
      (fullPo.items || []).map((it) => ({
        id: it.id,
        mrItemId: it.mrItemId || it.materialRequestId || null,
        requestItemId: it.requestItemId || it.requestItem?.id || null,
        itemName: it.description,
        description: it.description,
        unit: it.unit,
        estimatedVolume: Number(it.qty || 0),
        orderedQty: Number(it.qty || 0),
        pricePerUnit: Number(it.unitPrice || 0),
        requestQty: it.requestItem?.qty ?? null,
        tanggalDibutuhkan: it.requestItem?.tanggalDibutuhkan || it.requestItem?.header?.tanggalDibutuhkan || null,
        isManualRow: !it.materialRequestId && fullPo.kategoriPO !== 'HABIS_PAKAI',
        isManualRequest: it.requestItem?.type === 'MANUAL',
      }))
    );
  };

  const filteredPOs = useMemo(() => {
    // Filter only non-JASA supplier POs (Bahan & Alat)
    let result = pos.filter(po => {
      const supplierType = po.supplier?.type;
      // Kalau supplier type ada dan JASA, exclude. Kalau tidak ada type, include semua (default)
      return supplierType !== 'JASA';
    });
    if (!search.trim()) return result;
    const query = search.toLowerCase();
    return result.filter(
      (po) =>
        po.poNumber?.toLowerCase().includes(query) ||
        po.supplier?.name?.toLowerCase().includes(query) ||
        po.items?.some(i => i.description?.toLowerCase().includes(query))
    );
  }, [pos, search]);

  // Gunakan data finance MR jika tersedia (lebih kaya, split per toko), fallback ke mrItems
  const displayItemsRaw = financeMrItems.length > 0 ? financeMrItems : mrItems;
  const bundledBoronganCount = useMemo(() => {
    const ids = new Set();
    displayItemsRaw.forEach((item) => {
      if (item.category !== 'UPAH' && item.isBundledInBorongan) {
        ids.add(item.mrItemId || item.id);
      }
    });
    return ids.size;
  }, [displayItemsRaw]);
  const displayItems = displayItemsRaw.filter(
    (item) =>
      item.category !== 'UPAH' &&
      !item.isBundledInBorongan &&
      (item.requestItemId || item.hasPoHistory),
  );
  const hasFinanceData = financeMrItems.length > 0;

  const isMrSearching = mrSearch.trim().length > 0;
  const filteredDisplayItems = useMemo(() => {
    const q = mrSearch.trim().toLowerCase();
    if (!q) return displayItems;
    return displayItems.filter((item) =>
      [
        item.itemName,
        item.groupName,
        item.jobName,
        item.rabItemName,
        item.unit,
        item.supplierName,
        item.poNumber,
        item.requestedByName,
      ].some((val) => String(val || '').toLowerCase().includes(q))
    );
  }, [displayItems, mrSearch]);

  // Grouping: Grup Pekerjaan → Baris RAB (leaf) → Nama Material → Split Items (Riwayat PO)
  const groupedMrItems = useMemo(() => {
    const groups = {};
    filteredDisplayItems.forEach(item => {
      const gName = item.groupName || 'Tanpa Group';
      const jName = item.rabItemName || item.jobName || 'Tanpa Uraian';

      if (!groups[gName]) groups[gName] = {};
      if (!groups[gName][jName]) groups[gName][jName] = {};

      const matKey = item.mrItemId || item.id;
      if (!groups[gName][jName][matKey]) groups[gName][jName][matKey] = [];
      groups[gName][jName][matKey].push(item);
    });
    return groups;
  }, [filteredDisplayItems]);

  // Helper: cek apakah item sudah terpenuhi (tidak bisa di-PO lagi)
  const isItemFulfilled = (item) => item.status === 'COMPLETED' || item.isForceClosed;

  const isMaterialFulfilled = (matItems) => {
    const first = matItems[0];
    if (first.requestRemainingQty != null) {
      return Number(first.requestRemainingQty) <= 0 || first.requestStatus === 'SELESAI';
    }
    if (isItemFulfilled(first) || first.procurementStatus === 'COMPLETED') return true;

    const rapTargetVol = Number(first.rapVolume ?? first.estimatedVolume ?? 0);
    const tEst = rapTargetVol > 0 ? rapTargetVol : matItems.reduce((sum, curr) => sum + (curr.estimatedVolume || 0), 0);
    const tOrd = matItems.reduce((sum, curr) => sum + (curr.poStatus === 'REJECTED' ? 0 : (curr.orderedVolume || 0)), 0);
    return tEst > 0 && tOrd >= tEst;
  };

  // Reset expanded state saat project berubah
  const handleProjectChange = (e) => {
    setProjectId(e.target.value || null);
    setSelectedItems([]);
    setExpandedGroups({});
    setExpandedJobs({});
    setExpandedPOs({});
    setExpandedMaterials({});
  };

  const toggleGroup = (groupName) => {
    setExpandedGroups(prev => ({ ...prev, [groupName]: !prev[groupName] }));
  };

  const toggleJob = (jobKey) => {
    setExpandedJobs(prev => ({ ...prev, [jobKey]: !prev[jobKey] }));
  };

  const togglePO = (poId) => {
    setExpandedPOs(prev => ({ ...prev, [poId]: !prev[poId] }));
  };

  const toggleMaterial = (matKey) => {
    setExpandedMaterials(prev => ({ ...prev, [matKey]: !prev[matKey] }));
  };

  const toggleSelectItem = (item) => {
    if (!canManagePurchasing) return;
    const effectiveRemaining =
      item.requestRemainingQty != null
        ? Number(item.requestRemainingQty)
        : Number(item.estimatedVolume || 0);
    if (item.requestStatus === 'SELESAI' || effectiveRemaining <= 0 || isItemFulfilled(item)) {
      toast.error(`"${item.itemName}" sudah selesai di-PO!`, {
        icon: '🚫',
        duration: 3000,
      });
      return;
    }
    setSelectedItems(prev => {
      const key = getSelectionKey(item);
      const isSelected = prev.some(i => getSelectionKey(i) === key);
      if (isSelected) {
        return prev.filter(i => getSelectionKey(i) !== key);
      } else {
        return [...prev, { ...item, orderedQty: 0 }];
      }
    });
  };

  const buildManualSelectedItem = (item) => ({
    id: `req:${item.id}`,
    mrItemId: null,
    requestItemId: item.id,
    itemName: item.itemName,
    description: item.itemName,
    unit: item.unit,
    estimatedVolume: Number(item.qty || 0),
    orderedQty: 0,
    pricePerUnit: 0,
    requestQty: Number(item.qty || 0),
    requestRemainingQty: Number(item.remainingQty || 0),
    tanggalDibutuhkan: item.tanggalDibutuhkan || null,
    isManualRow: true,
    isManualRequest: true,
    requestedByName: item.requestedByName,
    keterangan: item.keterangan || null,
  });

  const handleCreatePoClick = () => {
    if (!canManagePurchasing) {
      toast.error('Akses membuat PO Material butuh izin Kelola Purchasing.');
      return;
    }
    if (selectedItems.length === 0) {
      toast.error('Pilih minimal 1 item untuk dibuat PO!');
      return;
    }
    const manualCount = selectedItems.filter((it) => it.isManualRequest).length;
    if (manualCount > 0 && manualCount !== selectedItems.length) {
      toast.error('Item manual dan item RAB tidak boleh dicampur dalam satu PO. Buat PO terpisah.');
      return;
    }
    setEditingPo(null);
    setHpContext(null);
    setInitialSupplierId(null);
    setIsManualPoMode(manualCount > 0);
    setIsPoModalOpen(true);
  };

  const handlePoSuccess = (res) => {
    setIsPoModalOpen(false);
    setIsManualPoMode(false);
    setEditingPo(null);
    setSelectedItems([]);
    setInitialSupplierId(null);
    refreshMaterialRequests();
    refreshFinanceMR();
    loadPelaksanaRequests(projectId);
    if (refreshPOs) refreshPOs();
    if (res?.warnings?.length) {
      toast((t) => (
        <div style={{ fontSize: '13px' }}>
          <strong style={{ color: '#fb923c' }}>⚠️ Perhatian</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: '16px' }}>
            {res.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      ), { duration: 6000, icon: null });
    }
  };

  // Buat PO langsung dari tab "Dari RAB per Supplier"
  const handleCreateFromPlan = ({ supplierId, items }) => {
    setSelectedItems(items);
    setInitialSupplierId(supplierId);
    setEditingPo(null);
    setIsPoModalOpen(true);
  };

  // Purchasing buat PO HABIS_PAKAI dari permintaan lapangan
  const handleCreateFromHabisPakai = (row) => {
    setHpContext({
      permintaanHabisPakaiId: row.id,
      sumberPo: row.poId || null, // ID PO induk (bukan string 'HABIS_PAKAI')
      alasanHabisPakai: row.alasan || null,
    });
    setSelectedItems([
      {
        id: `php_${row.id}`,
        // Habis pakai bukan bagian sisa MR — jangan kena validasi sisa kebutuhan
        mrItemId: null,
        itemName: row.itemName,
        description: row.itemName,
        unit: row.unit,
        estimatedVolume: Number(row.qty || 0),
        orderedQty: 0,
        pricePerUnit: 0,
      },
    ]);
    setInitialSupplierId(null);
    setEditingPo(null);
    setIsPoModalOpen(true);
  };

  const resetPoModal = () => {
    setIsPoModalOpen(false);
    setIsManualPoMode(false);
    setEditingPo(null);
    setInitialSupplierId(null);
    setHpContext(null);
  };

  return (
    <div className={styles.poWrapper}>
      <Header />

      <header className={styles.financeHeader}>
        <div className={styles.headerMain}>
          <p className={styles.eyebrow}>Purchase Orders</p>
          <h2 className={styles.title}>Manajemen PO</h2>
          <p className={styles.subtitle}>Kelola pembuatan PO dari material request dan riwayat PO.</p>
        </div>
        <div style={{ minWidth: '300px' }}>
          {(activeTab === 'buat-po' || activeTab === 'riwayat-po') && (
            <ProjectSelector
              projectId={projectId}
              projectList={projectList}
              loading={loadingProjects}
              onChange={handleProjectChange}
            />
          )}
        </div>
      </header>

      <main className={styles.content}>
        <div className={styles.tabs}>
          <button
            className={`${styles.tabBtn} ${activeTab === 'buat-po' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('buat-po')}
          >
            <Package size={16} /> Buat PO Material
          </button>

          <button
            className={`${styles.tabBtn} ${activeTab === 'riwayat-po' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('riwayat-po')}
          >
            <History size={16} /> Riwayat PO
          </button>

          {canManagePurchasing && (
            <button
              className={`${styles.tabBtn} ${activeTab === 'manage-supplier' ? styles.activeTab : ''}`}
              onClick={() => setActiveTab('manage-supplier')}
            >
              <Building size={16} /> Supplier
            </button>
          )}
        </div>

        {activeTab === 'buat-po' && (
          <div className={styles.tabContent}>
            <div className={styles.toolbar}>
              <div>
                <h3 className={styles.sectionTitle}>Permintaan Material dari Pelaksana</h3>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#888' }}>
                  Hanya baris pekerjaan yang sudah dikirim pelaksana. Pilih material lalu buat PO.
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ position: 'relative', minWidth: '260px' }}>
                  <Search size={15} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#888' }} />
                  <input
                    type="text"
                    value={mrSearch}
                    onChange={(e) => setMrSearch(e.target.value)}
                    placeholder="Cari nama item, grup, pekerjaan, supplier, no PO..."
                    style={{
                      width: '100%',
                      padding: '8px 28px 8px 32px',
                      backgroundColor: '#14120e',
                      border: '1px solid #2a2a2a',
                      borderRadius: '8px',
                      color: '#f2ead9',
                      fontSize: '13px',
                      outline: 'none',
                    }}
                  />
                  {isMrSearching && (
                    <button
                      type="button"
                      onClick={() => setMrSearch('')}
                      title="Hapus pencarian"
                      style={{
                        position: 'absolute',
                        right: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'transparent',
                        border: 'none',
                        color: '#888',
                        cursor: 'pointer',
                        fontSize: '14px',
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
                <button
                  className={styles.createPoBtn}
                  onClick={handleCreatePoClick}
                  disabled={!canManagePurchasing}
                  style={selectedItems.length === 0 || !canManagePurchasing ? { opacity: 0.5 } : {}}
                >
                  <Plus size={16} /> Buat PO ({selectedItems.length} item dipilih)
                </button>
              </div>
            </div>

            {projectId && bundledBoronganCount > 0 && (
              <div
                style={{
                  marginBottom: '12px',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  background: 'rgba(168, 85, 247, 0.1)',
                  border: '1px solid rgba(168, 85, 247, 0.35)',
                  color: '#e9d5ff',
                  fontSize: '12.5px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <Info size={15} style={{ color: '#c084fc', shrink: 0 }} />
                <span>
                  <strong>{bundledBoronganCount} item material</strong> tidak ditampilkan di sini karena sudah masuk paket{' '}
                  <strong>PO Borongan (Kelola Jasa)</strong>. Bila PO Borongan ditolak, item akan muncul kembali otomatis.
                </span>
              </div>
            )}

            {!projectId ? (
              <div className={styles.emptyState}>
                <Package size={48} className={styles.emptyIcon} />
                <h3>Pilih Project Terlebih Dahulu</h3>
                <p>Gunakan dropdown di pojok kanan atas untuk memilih project dan melihat kebutuhan materialnya.</p>
              </div>
            ) : (loadingMr || loadingFinanceMR) ? (
              <div className={styles.emptyState}>
                <p>⏳ Memuat kebutuhan material...</p>
              </div>
            ) : displayItems.length === 0 && filteredManualRequestItems.length === 0 && standaloneManualPOs.length === 0 ? (
              <div className={styles.emptyState}>
                <Package size={48} className={styles.emptyIcon} />
                <h3>Belum Ada Permintaan Material</h3>
                <p>Pelaksana belum mengirim permintaan material untuk project ini.</p>
              </div>
            ) : filteredDisplayItems.length === 0 && filteredManualRequestItems.length === 0 && standaloneManualPOs.length === 0 ? (
              <div className={styles.emptyState}>
                <Search size={48} className={styles.emptyIcon} />
                <h3>Item Tidak Ditemukan</h3>
                <p>Tidak ada item material yang cocok dengan kata kunci &ldquo;{mrSearch}&rdquo;.</p>
                <button
                  type="button"
                  onClick={() => setMrSearch('')}
                  className={styles.createPoBtn}
                  style={{ marginTop: '12px' }}
                >
                  Reset Pencarian
                </button>
              </div>
            ) : (
              <>
            {filteredDisplayItems.length > 0 && (
              <div className={styles.mrGroups}>
                {/* ===== TABEL UTAMA ===== */}
                <div className={styles.tableSection}>
                  <div className={styles.tableWrapper}>
                    <table className={styles.poTable}>
                      <thead>
                        <tr>
                          <th style={{ width: '36px' }} />
                          <th>NAMA GRUP / PEKERJAAN</th>
                          <th style={{ textAlign: 'center' }}>TOTAL ITEM</th>
                          <th style={{ textAlign: 'center' }}>TERPENUHI</th>
                          <th style={{ minWidth: '160px' }}>PROGRES GRUP</th>
                          <th style={{ textAlign: 'center' }}>TGL DATANG</th>
                          <th style={{ textAlign: 'center' }}>DIPILIH</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(groupedMrItems).map(([groupName, jobsObj]) => {
                          const isGroupOpen = isMrSearching || !!expandedGroups[groupName];

                          // Flatten material unik untuk stats
                          const allGroupMaterials = Object.values(jobsObj).flatMap(matObj => Object.values(matObj));
                          const gCompleted = allGroupMaterials.filter(matItems => isMaterialFulfilled(matItems)).length;
                          const gTotal = allGroupMaterials.length;
                          // Hitung selected berdasarkan 'sisa' item
                          const gSelected = allGroupMaterials.filter(matItems => {
                            const sisaItem = matItems.find(i => i.poItemId === null || i.supplierName === '⏳ Belum di-PO') || matItems[0];
                            const key = getSelectionKey(sisaItem);
                            return selectedItems.some(s => getSelectionKey(s) === key);
                          }).length;
                          const gPct = gTotal > 0 ? (gCompleted / gTotal) * 100 : 0;

                          return (
                            <React.Fragment key={groupName}>
                              {/* ══ LEVEL 1: GRUP PEKERJAAN ══ */}
                              <tr className={styles.groupRow} onClick={() => toggleGroup(groupName)}>
                                <td style={{ textAlign: 'center', padding: '14px 8px' }}>
                                  <ChevronRight size={16} style={{
                                    color: '#d4af37',
                                    transform: isGroupOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                    transition: 'transform 0.2s ease',
                                  }} />
                                </td>
                                <td><span className={styles.groupRowName}>{groupName}</span></td>
                                <td style={{ textAlign: 'center', color: '#888' }}>{gTotal}</td>
                                <td style={{ textAlign: 'center' }}>
                                  <span className={`${styles.statusBadge} ${gCompleted === gTotal && gTotal > 0 ? styles.statusApproved
                                    : gCompleted > 0 ? styles.statusPending
                                      : styles.statusNone
                                    }`}>{gCompleted}/{gTotal}</span>
                                </td>
                                <td>
                                  <div className={styles.progressWrap}>
                                    <div className={styles.progressBar}>
                                      <div className={styles.progressFill} style={{
                                        width: `${gPct}%`,
                                        background: gPct >= 100 ? '#22c55e' : gPct > 0 ? '#eab308' : '#333',
                                      }} />
                                    </div>
                                    <span className={styles.progressPct}>{Math.round(gPct)}%</span>
                                  </div>
                                </td>
                                <td style={{ textAlign: 'center', fontSize: '12px', color: '#9ca3af' }}>
                                  {getTanggalDatangLabel(allGroupMaterials)}
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  {gSelected > 0 && <span className={styles.selectedCountBadge}>{gSelected} dipilih</span>}
                                </td>
                              </tr>

                              {/* ══ LEVEL 2: URAIAN PEKERJAAN ══ */}
                              {isGroupOpen && Object.entries(jobsObj).map(([jobName, matObj]) => {
                                const jobKey = `${groupName}::${jobName}`;
                                const isJobOpen = isMrSearching || !!expandedJobs[jobKey];

                                const allJobMaterials = Object.values(matObj);
                                const jCompleted = allJobMaterials.filter(matItems => isMaterialFulfilled(matItems)).length;
                                const jTotal = allJobMaterials.length;
                                const jSelected = allJobMaterials.filter(matItems => {
                                  const sisaItem = matItems.find(i => i.poItemId === null || i.supplierName === '⏳ Belum di-PO') || matItems[0];
                                  const key = getSelectionKey(sisaItem);
                                  return selectedItems.some(s => getSelectionKey(s) === key);
                                }).length;
                                const jPct = jTotal > 0 ? (jCompleted / jTotal) * 100 : 0;

                                return (
                                  <React.Fragment key={jobKey}>
                                    <tr className={styles.jobRow} onClick={() => toggleJob(jobKey)}>
                                      <td style={{ textAlign: 'center', padding: '11px 8px' }}>
                                        <ChevronRight size={14} style={{
                                          color: '#60a5fa',
                                          transform: isJobOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                          transition: 'transform 0.2s ease',
                                          marginLeft: '18px',
                                        }} />
                                      </td>
                                      <td>
                                        <span className={styles.jobRowName}>
                                          <span style={{ color: '#444', marginRight: '8px' }}>└</span>
                                          {jobName}
                                        </span>
                                      </td>
                                      <td style={{ textAlign: 'center', color: '#666', fontSize: '12px' }}>{jTotal}</td>
                                      <td style={{ textAlign: 'center' }}>
                                        <span className={`${styles.statusBadge} ${jCompleted === jTotal && jTotal > 0 ? styles.statusApproved
                                          : jCompleted > 0 ? styles.statusPending
                                            : styles.statusNone
                                          }`} style={{ fontSize: '10px', padding: '3px 8px' }}>
                                          {jCompleted}/{jTotal}
                                        </span>
                                      </td>
                                      <td>
                                        <div className={styles.progressWrap}>
                                          <div className={styles.progressBar}>
                                            <div className={styles.progressFill} style={{
                                              width: `${jPct}%`,
                                              background: jPct >= 100 ? '#22c55e' : jPct > 0 ? '#eab308' : '#333',
                                            }} />
                                          </div>
                                          <span className={styles.progressPct}>{Math.round(jPct)}%</span>
                                        </div>
                                      </td>
                                      <td style={{ textAlign: 'center', fontSize: '12px', color: '#9ca3af' }}>
                                        {getTanggalDatangLabel(allJobMaterials)}
                                      </td>
                                      <td style={{ textAlign: 'center' }}>
                                        {jSelected > 0 && <span className={styles.selectedCountBadge} style={{ fontSize: '10px' }}>{jSelected} dipilih</span>}
                                      </td>
                                    </tr>

                                    {/* ══ LEVEL 3: NAMA MATERIAL (sub-table) ══ */}
                                    {isJobOpen && (
                                      <tr>
                                        <td colSpan={7} style={{ padding: 0, background: 'rgba(0,0,0,0.2)' }}>
                                          <div className={styles.materialTableWrapper}>
                                            <table className={styles.subTable}>
                                              <thead>
                                                <tr>
                                                  <th style={{ width: '40px', textAlign: 'center' }}>PILIH</th>
                                                  <th>NAMA MATERIAL</th>
                                                  <th>SAT.</th>
                                                  <th className={styles.cellRight}>EST. VOL (RAB)</th>
                                                  <th className={styles.cellRight}>DIMINTA</th>
                                                  <th className={styles.cellRight}>SUDAH PO</th>
                                                  <th className={styles.cellRight}>DITERIMA</th>
                                                  <th style={{ minWidth: '110px' }}>SISA REQUEST</th>
                                                  <th className={styles.cellRight}>HARGA/SAT</th>
                                                  <th style={{ textAlign: 'center' }}>TGL DATANG</th>
                                                  <th style={{ textAlign: 'center' }}>STATUS</th>
                                                </tr>
                                              </thead>
                                              <tbody>
                                                {Object.entries(matObj).map(([matKey, matItems]) => {
                                                  const isMatOpen = !!expandedMaterials[matKey];
                                                  const firstItem = matItems[0];

                                                  // Hitung total dari seluruh split item
                                                  const rapTargetVol = Number(firstItem.rapVolume ?? firstItem.estimatedVolume ?? 0);
                                                  const totalEstVol = rapTargetVol > 0 ? rapTargetVol : matItems.reduce((sum, curr) => sum + (curr.estimatedVolume || 0), 0);
                                                  const totalOrdered = matItems.reduce((sum, curr) => sum + (curr.poStatus === 'REJECTED' ? 0 : (curr.orderedVolume || 0)), 0);
                                                  const totalReceivedVol = matItems.reduce((sum, curr) => sum + (curr.poStatus === 'REJECTED' ? 0 : (curr.receivedVolume || 0)), 0);

                                                  const requestQty = Number(firstItem.requestQty ?? totalEstVol);
                                                  const requestOrdered = Number(firstItem.requestOrderedQty ?? totalOrdered);
                                                  const requestRemaining = firstItem.requestRemainingQty != null
                                                    ? Number(firstItem.requestRemainingQty)
                                                    : Math.max(0, requestQty - requestOrdered);
                                                  const requestReceived = firstItem.requestItemId
                                                    ? matItems
                                                        .filter((i) => i.poRequestItemId && i.poRequestItemId === firstItem.requestItemId)
                                                        .reduce((sum, i) => sum + Number(i.receivedVolume || 0), 0)
                                                    : totalReceivedVol;
                                                  const pct = requestQty > 0 ? Math.min((requestOrdered / requestQty) * 100, 100) : 0;
                                                  const fulfilled = isMaterialFulfilled(matItems);

                                                  // Ambil item sisa (belum di-PO) untuk menjadi target checkbox
                                                  const sisaItem = matItems.find(i => i.poItemId === null || i.supplierName === '⏳ Belum di-PO') || firstItem;
                                                  const selectedKey = getSelectionKey(sisaItem);
                                                  const isSelected = selectedItems.some(i => getSelectionKey(i) === selectedKey);

                                                  const poItemsOnly = matItems.filter(i => i.poNumber && i.poNumber !== '-');
                                                  const hasPOs = poItemsOnly.length > 0;
                                                  const fullPOs = [...new Map(
                                                    poItemsOnly
                                                      .map((poI) => pos.find((p) => p.poNumber === poI.poNumber))
                                                      .filter(Boolean)
                                                      .map((po) => [po.id, po]),
                                                  ).values()];
                                                  const activePOs = fullPOs.filter((po) => po.status !== 'REJECTED');
                                                  const rejectedPOs = fullPOs.filter((po) => po.status === 'REJECTED');
                                                  const hasUnapprovedActivePO = activePOs.some(
                                                    (po) => po.status === 'BELUM_APPROVE' || po.status === 'MENUNGGU_ATASAN',
                                                  );
                                                  const latestRejected = rejectedPOs
                                                    .slice()
                                                    .sort(
                                                      (a, b) =>
                                                        new Date(b.rejectedAt || b.tanggal || 0) -
                                                        new Date(a.rejectedAt || a.tanggal || 0),
                                                    )[0];
                                                  const rejectReason = latestRejected?.rejectReason || null;

                                                  let statusLabel = 'Menunggu PO';
                                                  let showUpdateBtn = false;
                                                  let statusClass = styles.statusNone;

                                                  if (fulfilled) {
                                                    if (hasUnapprovedActivePO) {
                                                      statusLabel = 'Menunggu Approval PO';
                                                      statusClass = styles.statusPending;
                                                    } else {
                                                      statusLabel = 'Selesai';
                                                      statusClass = styles.statusApproved;
                                                    }
                                                  } else if (requestOrdered > 0) {
                                                    statusLabel = hasUnapprovedActivePO
                                                      ? 'Sebagian (Belum Approve)'
                                                      : 'Sebagian';
                                                    statusClass = styles.statusPending;
                                                  } else if (rejectedPOs.length > 0) {
                                                    statusLabel = 'Ditolak';
                                                    statusClass = styles.statusRejected;
                                                  }

                                                  return (
                                                    <React.Fragment key={matKey}>
                                                      <tr
                                                        className={fulfilled ? styles.rowCompleted : isSelected ? styles.selectedRow : styles.subItemRow}
                                                        title={fulfilled ? 'Material ini sudah terpenuhi' : ''}
                                                      >
                                                        <td style={{ textAlign: 'center' }}>
                                                          {fulfilled ? (
                                                            <span className={styles.fulfilledIcon}>
                                                              <CheckCircle size={15} style={{ color: '#22c55e' }} />
                                                            </span>
                                                          ) : (
                                                            <input
                                                              type="checkbox"
                                                              checked={isSelected}
                                                              disabled={!canManagePurchasing}
                                                              onChange={() => toggleSelectItem(sisaItem)}
                                                              className={styles.checkbox}
                                                              onClick={e => e.stopPropagation()}
                                                            />
                                                          )}
                                                        </td>
                                                        <td
                                                          onClick={() => hasPOs && toggleMaterial(matKey)}
                                                          style={{ cursor: hasPOs ? 'pointer' : 'default' }}
                                                        >
                                                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                            {hasPOs ? (
                                                              <ChevronRight size={14} style={{
                                                                color: '#a78bfa',
                                                                transform: isMatOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                                                transition: 'transform 0.2s ease',
                                                              }} />
                                                            ) : (
                                                              <div style={{ width: '14px' }}></div>
                                                            )}
                                                            <span style={{ color: fulfilled ? '#555' : '#ddd', fontSize: '13px' }}>
                                                              {firstItem.itemName}
                                                            </span>
                                                          </div>
                                                        </td>
                                                        <td style={{ color: '#666', fontSize: '12px' }}>{firstItem.unit}</td>
                                                        <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtVol(totalEstVol)}</td>
                                                        <td className={`${styles.cellMono} ${styles.cellRight}`} style={{ color: '#93c5fd' }}>
                                                          {fmtVol(requestQty)}
                                                        </td>
                                                        <td className={`${styles.cellMono} ${styles.cellRight}`}
                                                          style={{ color: requestOrdered > 0 ? '#eab308' : '#555' }}
                                                        >
                                                          {fmtVol(requestOrdered)}
                                                        </td>
                                                        <td className={`${styles.cellMono} ${styles.cellRight}`}
                                                          style={{ color: requestReceived > 0 ? (requestReceived >= requestOrdered && requestOrdered > 0 ? '#22c55e' : '#38bdf8') : '#555' }}
                                                          title={`Diterima ${fmtVol(requestReceived)} dari ${fmtVol(requestOrdered)} dipesan`}
                                                        >
                                                          {fmtVol(requestReceived)}
                                                        </td>
                                                        <td>
                                                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                              <span style={{ fontSize: '13px', color: requestRemaining > 0 ? '#fb923c' : '#22c55e', fontWeight: '600' }}>
                                                                {requestRemaining > 0 ? `${fmtVol(requestRemaining)} ${firstItem.unit}` : 'Terpenuhi'}
                                                              </span>
                                                              <span style={{ fontSize: '11px', color: '#888' }}>{Math.round(pct)}%</span>
                                                            </div>
                                                            <div className={styles.progressBar} style={{ height: '4px', minWidth: '100px', margin: 0 }}>
                                                              <div className={styles.progressFill} style={{
                                                                width: `${pct}%`,
                                                                background: pct >= 100 ? '#22c55e' : pct > 0 ? '#eab308' : '#333',
                                                              }} />
                                                            </div>
                                                          </div>
                                                        </td>
                                                        <td className={`${styles.cellMono} ${styles.cellRight}`}>{fmtRp(firstItem.pricePerUnit)}</td>
                                                        <td style={{ textAlign: 'center', fontSize: '12px', color: '#9ca3af' }}>
                                                          {fmtDateShort(firstItem.tanggalDibutuhkan)}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                                            <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                                                          </div>
                                                          {rejectReason && (
                                                            <div
                                                              style={{
                                                                fontSize: '10px',
                                                                color: '#f87171',
                                                                marginTop: '4px',
                                                                maxWidth: '180px',
                                                                marginLeft: 'auto',
                                                                marginRight: 'auto',
                                                              }}
                                                            >
                                                              Alasan: {rejectReason}
                                                            </div>
                                                          )}
                                                        </td>
                                                      </tr>

                                                      {/* ══ LEVEL 4: RIWAYAT PO MATERIAL ══ */}
                                                      {isMatOpen && hasPOs && (
                                                        <tr>
                                                          <td colSpan={11} style={{ padding: 0, background: 'rgba(0,0,0,0.4)', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                                                            <div style={{ padding: '12px 16px 16px 72px' }}>
                                                              <h4 style={{ margin: '0 0 8px 0', fontSize: '12px', color: '#a78bfa', fontWeight: '500' }}>Riwayat Pemesanan (PO)</h4>
                                                              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                                                <thead>
                                                                  <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                                                                    <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>NO. PO</th>
                                                                    <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>TGL PO</th>
                                                                    <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>SUPPLIER</th>
                                                                    <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>CARA BAYAR</th>
                                                                    <th style={{ textAlign: 'right', padding: '6px', fontSize: '11px', color: '#888' }}>QTY DIPESAN</th>
                                                                    <th style={{ textAlign: 'right', padding: '6px', fontSize: '11px', color: '#888' }}>QTY DITERIMA</th>
                                                                    <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#ef4444' }}>KET. VOLUME</th>
                                                                    <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#f97316' }}>KET. HARGA</th>
                                                                    <th style={{ textAlign: 'center', padding: '6px', fontSize: '11px', color: '#888' }}>AKSI</th>
                                                                  </tr>
                                                                </thead>
                                                                <tbody>
                                                                  {poItemsOnly.map(poI => {
                                                                    const fullPo = pos.find(p => p.poNumber === poI.poNumber);
                                                                    const statusClass =
                                                                      fullPo?.status === 'APPROVED' ? styles.statusApproved :
                                                                      fullPo?.status === 'REJECTED' ? styles.statusRejected :
                                                                      fullPo?.status === 'MENUNGGU_ATASAN' ? styles.statusPending :
                                                                      styles.statusNone;
                                                                    const statusLabel =
                                                                      fullPo?.status === 'APPROVED' ? 'Approved' :
                                                                      fullPo?.status === 'REJECTED' ? 'Rejected' :
                                                                      fullPo?.status === 'MENUNGGU_ATASAN' ? 'Menunggu Atasan' :
                                                                      'Belum Approve';

                                                                    const fullPoItem = fullPo?.items?.find(i => i.id === poI.poItemId);

                                                                    return (
                                                                      <React.Fragment key={poI.id}>
                                                                        <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                                                                          <td className={styles.cellMono} style={{ padding: '6px', fontSize: '12px', color: '#60a5fa' }}>
                                                                            <div>{poI.poNumber}</div>
                                                                            {fullPo?.createdBy?.name && (
                                                                              <div style={{ fontSize: '10px', color: '#888' }}>
                                                                                Oleh: <span style={{ color: '#d4af37' }}>{fullPo.createdBy.name}</span>
                                                                              </div>
                                                                            )}
                                                                          </td>
                                                                          <td style={{ padding: '6px', fontSize: '12px', color: '#ccc' }}>{fullPo?.tanggal ? new Date(fullPo.tanggal).toLocaleDateString('id-ID') : '-'}</td>
                                                                          <td style={{ padding: '6px', fontSize: '12px', color: '#ccc' }}>{poI.supplierName}</td>
                                                                          <td style={{ padding: '6px', fontSize: '12px' }}>
                                                                            {fullPo?.caraPembayaran ? (
                                                                              <span style={{ background: 'rgba(59,130,246,0.15)', color: '#93c5fd', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 600, border: '1px solid rgba(59,130,246,0.3)' }}>
                                                                                {fullPo.caraPembayaran}
                                                                              </span>
                                                                            ) : '-'}
                                                                          </td>
                                                                          <td
                                                                            className={styles.cellMono}
                                                                            style={{
                                                                              padding: '6px',
                                                                              fontSize: '12px',
                                                                              textAlign: 'right',
                                                                              color: fullPo?.status === 'REJECTED' ? '#ef4444' : '#eab308',
                                                                              textDecoration: fullPo?.status === 'REJECTED' ? 'line-through' : 'none',
                                                                            }}
                                                                            title={fullPo?.status === 'REJECTED' ? 'PO ditolak (tidak dihitung ke progres)' : ''}
                                                                          >
                                                                            {fmtVol(poI.poQty ?? poI.orderedVolume)} {poI.unit}
                                                                          </td>
                                                                          <td className={styles.cellMono} style={{ padding: '6px', fontSize: '12px', textAlign: 'right', color: (poI.receivedVolume || 0) > 0 ? ((poI.receivedVolume || 0) >= (poI.orderedVolume || 0) ? '#22c55e' : '#38bdf8') : '#555' }}>{fmtVol(poI.receivedVolume || 0)} {poI.unit}</td>
                                                                          <td style={{ padding: '6px', fontSize: '11px', color: '#ef4444', maxWidth: '120px' }}>
                                                                            {(() => {
                                                                              if (totalEstVol <= 0) return <span style={{ color: '#444' }}>-</span>;
                                                                              const diffVol = Math.round((totalOrdered - totalEstVol) * 100) / 100;
                                                                              if (diffVol >= 0.01) return <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><AlertCircle size={10} style={{ shrink: 0 }} />Over-volume +{fmtVol(diffVol)}</span>;
                                                                              if (diffVol <= -0.01) return <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#f59e0b' }}><AlertCircle size={10} style={{ shrink: 0 }} />Under-volume {fmtVol(Math.abs(diffVol))}</span>;
                                                                              return <span style={{ color: '#22c55e' }}>Sesuai RAP</span>;
                                                                            })()}
                                                                          </td>
                                                                          <td style={{ padding: '6px', fontSize: '11px', color: '#f97316', maxWidth: '120px' }}>
                                                                            {(() => {
                                                                              if (!firstItem.pricePerUnit || fullPoItem?.unitPrice == null) return <span style={{ color: '#444' }}>-</span>;
                                                                              const estP = Number(firstItem.pricePerUnit);
                                                                              const curP = Number(fullPoItem.unitPrice);
                                                                              const diffP = Math.round(curP - estP);
                                                                              if (diffP > 0) return <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><AlertCircle size={10} style={{ shrink: 0 }} />Lebih Harga +{fmtRp(diffP)}</span>;
                                                                              if (diffP < 0) return <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#f59e0b' }}><AlertCircle size={10} style={{ shrink: 0 }} />Kurang Harga {fmtRp(Math.abs(diffP))}</span>;
                                                                              return <span style={{ color: '#22c55e' }}>Sesuai RAP</span>;
                                                                            })()}
                                                                          </td>
                                                                          <td style={{ padding: '6px', textAlign: 'center' }}>
                                                                            {fullPo ? (
                                                                              <div className={styles.actionCell} style={{ justifyContent: 'center' }}>
                                                                                <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                                                                                <button
                                                                                  className={styles.printBtn}
                                                                                  onClick={(e) => { e.stopPropagation(); handlePrint(fullPo.id); }}
                                                                                  title="Cetak PDF"
                                                                                >
                                                                                  <Printer size={14} />
                                                                                </button>
                                                                                {(fullPo?.status === 'REJECTED' || fullPo?.status === 'BELUM_APPROVE') && (
                                                                                  <button
                                                                                    className={styles.printBtn}
                                                                                    onClick={(e) => { e.stopPropagation(); handleEditPo(fullPo); }}
                                                                                    title="Ubah PO"
                                                                                  >
                                                                                    <Edit size={14} />
                                                                                  </button>
                                                                                )}
                                                                              </div>
                                                                            ) : (
                                                                              <span style={{ fontSize: '11px', color: '#666' }}>-</span>
                                                                            )}
                                                                          </td>
                                                                        </tr>
                                                                        {fullPo?.status === 'REJECTED' && fullPo.rejectReason && (
                                                                          <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                                                                            <td colSpan={9} style={{ padding: '4px 6px', fontSize: '11px', color: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.1)' }}>
                                                                              <AlertCircle size={12} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} />
                                                                              <strong>Alasan Penolakan:</strong> {fullPo.rejectReason}
                                                                            </td>
                                                                          </tr>
                                                                        )}
                                                                      </React.Fragment>
                                                                    )
                                                                  })}
                                                                </tbody>
                                                              </table>
                                                            </div>
                                                          </td>
                                                        </tr>
                                                      )}
                                                    </React.Fragment>
                                                  );
                                                })}
                                              </tbody>
                                            </table>
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ===== GRUP KHUSUS: PERMINTAAN & PO MANUAL (DI LUAR RAB) — TAMPILAN SEPERTI GAMBAR 1 ===== */}
            {projectId && !(loadingMr || loadingFinanceMR) && (filteredManualRequestItems.length > 0 || standaloneManualPOs.length > 0) && (
              <div className={styles.mrGroups} style={{ marginTop: filteredDisplayItems.length > 0 ? '20px' : 0 }}>
                <div className={styles.tableSection}>
                  <div className={styles.tableWrapper}>
                    <table className={styles.poTable}>
                      <thead>
                        <tr>
                          <th style={{ width: '36px' }} />
                          <th>NAMA GRUP / PEKERJAAN</th>
                          <th style={{ textAlign: 'center' }}>TOTAL ITEM</th>
                          <th style={{ textAlign: 'center' }}>TERPENUHI</th>
                          <th style={{ minWidth: '160px' }}>PROGRES GRUP</th>
                          <th style={{ textAlign: 'center' }}>TGL DATANG</th>
                          <th style={{ textAlign: 'center' }}>DIPILIH</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const isManualGroupOpen = isMrSearching || expandedGroups['__MANUAL_NON_RAB__'] !== false;
                          const totalManualCount = filteredManualRequestItems.length + standaloneManualPOs.length;
                          const completedManualCount =
                            filteredManualRequestItems.filter((it) => it.status === 'SELESAI' || Number(it.remainingQty || 0) <= 0).length +
                            standaloneManualPOs.filter((po) => po.status === 'APPROVED').length;
                          const manualPct = totalManualCount > 0 ? (completedManualCount / totalManualCount) * 100 : 0;
                          const manualSelectedCount = filteredManualRequestItems.filter((it) =>
                            selectedItems.some((s) => getSelectionKey(s) === `req:${it.id}`),
                          ).length;

                          return (
                            <>
                              <tr className={styles.groupRow} onClick={() => toggleGroup('__MANUAL_NON_RAB__')}>
                                <td style={{ textAlign: 'center', padding: '14px 8px' }}>
                                  <ChevronRight
                                    size={16}
                                    style={{
                                      color: '#38bdf8',
                                      transform: isManualGroupOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                      transition: 'transform 0.2s ease',
                                    }}
                                  />
                                </td>
                                <td>
                                  <span style={{ color: '#38bdf8', fontWeight: 700, fontSize: '14px' }}>
                                    Permintaan &amp; PO Manual (Di Luar RAB)
                                  </span>
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  <span className={styles.countBadge}>{totalManualCount}</span>
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  <span
                                    className={styles.countBadge}
                                    style={{
                                      background: completedManualCount === totalManualCount && totalManualCount > 0 ? 'rgba(34,197,94,0.15)' : undefined,
                                      color: completedManualCount === totalManualCount && totalManualCount > 0 ? '#4ade80' : undefined,
                                    }}
                                  >
                                    {completedManualCount}/{totalManualCount}
                                  </span>
                                </td>
                                <td>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <div style={{ flex: 1, height: '6px', background: 'rgba(255,255,255,0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                                      <div
                                        style={{
                                          width: `${manualPct}%`,
                                          height: '100%',
                                          background: manualPct >= 100 ? '#22c55e' : '#38bdf8',
                                          borderRadius: '3px',
                                          transition: 'width 0.3s ease',
                                        }}
                                      />
                                    </div>
                                    <span style={{ fontSize: '11px', color: '#888', minWidth: '32px' }}>{Math.round(manualPct)}%</span>
                                  </div>
                                </td>
                                <td style={{ textAlign: 'center', fontSize: '12px', color: '#ccc', whiteSpace: 'nowrap' }}>
                                  {getTanggalDatangLabel(filteredManualRequestItems.map((it) => [it]))}
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  {manualSelectedCount > 0 ? (
                                    <span className={styles.selectedCountBadge}>{manualSelectedCount}</span>
                                  ) : (
                                    <span style={{ color: '#444' }}>-</span>
                                  )}
                                </td>
                              </tr>

                              {isManualGroupOpen && (
                                <tr>
                                  <td colSpan={7} style={{ padding: 0, background: 'rgba(0,0,0,0.22)' }}>
                                    <div className={styles.subTableWrapper}>
                                      <table className={styles.subTable}>
                                        <thead>
                                          <tr>
                                            <th style={{ width: '40px', textAlign: 'center' }}>PILIH</th>
                                            <th>NAMA MATERIAL</th>
                                            <th>SAT.</th>
                                            <th className={styles.cellRight}>EST. VOL (RAB)</th>
                                            <th className={styles.cellRight}>DIMINTA</th>
                                            <th className={styles.cellRight}>SUDAH PO</th>
                                            <th className={styles.cellRight}>DITERIMA</th>
                                            <th style={{ minWidth: '110px' }}>SISA REQUEST</th>
                                            <th style={{ textAlign: 'center' }}>TGL DATANG</th>
                                            <th style={{ textAlign: 'center' }}>STATUS</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {filteredManualRequestItems.map((item) => {
                                            const matKey = `manual_${item.id}`;
                                            const isMatOpen = isMrSearching || !!expandedMaterials[matKey];
                                            const poItems = item.poItems || [];
                                            const hasPOs = poItems.length > 0;
                                            const isDone = item.status === 'SELESAI' || Number(item.remainingQty || 0) <= 0;
                                            const selectedItemObj = buildManualSelectedItem(item);
                                            const isSelected = selectedItems.some((s) => getSelectionKey(s) === getSelectionKey(selectedItemObj));

                                            const enrichedPoItems = poItems.map((pi) => {
                                              const fullPo = pos.find((p) => p.id === pi.poId || p.poNumber === pi.poNumber) || null;
                                              const fullPoItem = fullPo?.items?.find((fi) => fi.id === pi.id) || null;
                                              return {
                                                ...pi,
                                                fullPo,
                                                receivedVolume: Number(fullPoItem?.receivedVolume || 0),
                                                effectiveStatus: fullPo?.status || pi.poStatus || 'BELUM_APPROVE',
                                              };
                                            });
                                            const totalReceivedManual = enrichedPoItems
                                              .filter((pi) => pi.effectiveStatus !== 'REJECTED')
                                              .reduce((sum, pi) => sum + pi.receivedVolume, 0);
                                            const activeManualPOs = enrichedPoItems.filter((pi) => pi.effectiveStatus !== 'REJECTED');
                                            const rejectedManualPOs = enrichedPoItems.filter((pi) => pi.effectiveStatus === 'REJECTED');
                                            const hasUnapprovedActive = activeManualPOs.some(
                                              (pi) => pi.effectiveStatus === 'BELUM_APPROVE' || pi.effectiveStatus === 'MENUNGGU_ATASAN',
                                            );
                                            const pct = Number(item.qty || 0) > 0 ? Math.min((Number(item.orderedQty || 0) / Number(item.qty || 0)) * 100, 100) : 0;

                                            let statusLabel = 'Menunggu PO';
                                            let statusClass = styles.statusNone;
                                            if (isDone) {
                                              if (hasUnapprovedActive) {
                                                statusLabel = 'Menunggu Approval PO';
                                                statusClass = styles.statusPending;
                                              } else {
                                                statusLabel = 'Selesai';
                                                statusClass = styles.statusApproved;
                                              }
                                            } else if (Number(item.orderedQty || 0) > 0) {
                                              statusLabel = hasUnapprovedActive ? 'Sebagian (Belum Approve)' : 'Sebagian';
                                              statusClass = styles.statusPending;
                                            } else if (rejectedManualPOs.length > 0) {
                                              statusLabel = 'Ditolak';
                                              statusClass = styles.statusRejected;
                                            }

                                            return (
                                              <React.Fragment key={matKey}>
                                                <tr className={isDone ? styles.rowCompleted : isSelected ? styles.selectedRow : styles.subItemRow}>
                                                  <td style={{ textAlign: 'center' }}>
                                                    {isDone ? (
                                                      <span className={styles.fulfilledIcon}>
                                                        <CheckCircle size={15} style={{ color: '#22c55e' }} />
                                                      </span>
                                                    ) : (
                                                      <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        disabled={!canManagePurchasing}
                                                        onChange={() => toggleSelectItem(selectedItemObj)}
                                                        className={styles.checkbox}
                                                        onClick={(e) => e.stopPropagation()}
                                                      />
                                                    )}
                                                  </td>
                                                  <td
                                                    onClick={() => hasPOs && toggleMaterial(matKey)}
                                                    style={{ cursor: hasPOs ? 'pointer' : 'default' }}
                                                  >
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                      {hasPOs ? (
                                                        <ChevronRight
                                                          size={14}
                                                          style={{
                                                            color: '#38bdf8',
                                                            transform: isMatOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                                            transition: 'transform 0.2s ease',
                                                          }}
                                                        />
                                                      ) : (
                                                        <div style={{ width: '14px' }} />
                                                      )}
                                                      <div>
                                                        <span style={{ color: isDone ? '#555' : '#ddd', fontSize: '13px' }}>{item.itemName}</span>
                                                        <div style={{ fontSize: '10px', color: '#888' }}>
                                                          {item.groupName || 'Manual'} {item.requestedByName ? `• ${item.requestedByName}` : ''}
                                                        </div>
                                                      </div>
                                                    </div>
                                                  </td>
                                                  <td style={{ color: '#666', fontSize: '12px' }}>{item.unit}</td>
                                                  <td className={`${styles.cellMono} ${styles.cellRight}`} style={{ color: '#666' }}>-</td>
                                                  <td className={`${styles.cellMono} ${styles.cellRight}`} style={{ color: '#38bdf8' }}>
                                                    {fmtVol(item.qty)}
                                                  </td>
                                                  <td
                                                    className={`${styles.cellMono} ${styles.cellRight}`}
                                                    style={{ color: isDone ? '#22c55e' : Number(item.orderedQty || 0) > 0 ? '#eab308' : '#555' }}
                                                  >
                                                    {fmtVol(item.orderedQty)}
                                                  </td>
                                                  <td
                                                    className={`${styles.cellMono} ${styles.cellRight}`}
                                                    style={{ color: totalReceivedManual > 0 ? '#22c55e' : '#555' }}
                                                  >
                                                    {fmtVol(totalReceivedManual)}
                                                  </td>
                                                  <td>
                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                                                        <span style={{ color: isDone ? '#22c55e' : '#f97316', fontWeight: 600 }}>
                                                          {isDone ? 'Selesai' : `${fmtVol(item.remainingQty)} ${item.unit}`}
                                                        </span>
                                                        <span style={{ color: '#666' }}>{Math.round(pct)}%</span>
                                                      </div>
                                                      <div style={{ height: '4px', background: 'rgba(255,255,255,0.06)', borderRadius: '2px', overflow: 'hidden' }}>
                                                        <div
                                                          style={{
                                                            width: `${pct}%`,
                                                            height: '100%',
                                                            background: isDone ? '#22c55e' : '#f59e0b',
                                                            borderRadius: '2px',
                                                          }}
                                                        />
                                                      </div>
                                                    </div>
                                                  </td>
                                                  <td style={{ textAlign: 'center', fontSize: '12px', color: '#ccc', whiteSpace: 'nowrap' }}>
                                                    {fmtDateShort(item.tanggalDibutuhkan)}
                                                  </td>
                                                  <td style={{ textAlign: 'center' }}>
                                                    <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                                                  </td>
                                                </tr>

                                                {isMatOpen && hasPOs && (
                                                  <tr>
                                                    <td colSpan={10} style={{ padding: '0 16px 12px 48px', background: 'rgba(0,0,0,0.35)' }}>
                                                      <div style={{ padding: '10px', borderRadius: '6px', background: '#14120e', border: '1px solid #2a2a2a' }}>
                                                        <h5 style={{ margin: '0 0 8px 0', fontSize: '11px', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                                          Riwayat Pemesanan (PO)
                                                        </h5>
                                                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                                          <thead>
                                                            <tr style={{ borderBottom: '1px solid #222' }}>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>NO. PO</th>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>TGL PO</th>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>SUPPLIER</th>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>CARA BAYAR</th>
                                                              <th style={{ textAlign: 'right', padding: '6px', fontSize: '11px', color: '#888' }}>QTY DIPESAN</th>
                                                              <th style={{ textAlign: 'right', padding: '6px', fontSize: '11px', color: '#888' }}>QTY DITERIMA</th>
                                                              <th style={{ textAlign: 'center', padding: '6px', fontSize: '11px', color: '#888' }}>AKSI / PROGRES APPROVAL</th>
                                                            </tr>
                                                          </thead>
                                                          <tbody>
                                                            {enrichedPoItems.map((poI) => {
                                                              const fullPo = poI.fullPo;
                                                              const st = poI.effectiveStatus;
                                                              const poStatusClass =
                                                                st === 'APPROVED' ? styles.statusApproved :
                                                                st === 'REJECTED' ? styles.statusRejected :
                                                                st === 'MENUNGGU_ATASAN' ? styles.statusPending :
                                                                styles.statusNone;
                                                              const poStatusLabel =
                                                                st === 'APPROVED' ? 'Approved' :
                                                                st === 'REJECTED' ? 'Rejected' :
                                                                st === 'MENUNGGU_ATASAN' ? 'Menunggu Atasan' :
                                                                'Belum Approve';

                                                              return (
                                                                <React.Fragment key={poI.id}>
                                                                  <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                                                                    <td className={styles.cellMono} style={{ padding: '6px', fontSize: '12px', color: '#60a5fa' }}>
                                                                      <div>{poI.poNumber || '-'}</div>
                                                                      {fullPo?.createdBy?.name && (
                                                                        <div style={{ fontSize: '10px', color: '#888' }}>
                                                                          Oleh: <span style={{ color: '#d4af37' }}>{fullPo.createdBy.name}</span>
                                                                        </div>
                                                                      )}
                                                                    </td>
                                                                    <td style={{ padding: '6px', fontSize: '12px', color: '#ccc' }}>
                                                                      {poI.poTanggal ? new Date(poI.poTanggal).toLocaleDateString('id-ID') : '-'}
                                                                    </td>
                                                                    <td style={{ padding: '6px', fontSize: '12px', color: '#ccc' }}>{poI.supplierName || '-'}</td>
                                                                    <td style={{ padding: '6px', fontSize: '12px' }}>
                                                                      {fullPo?.caraPembayaran ? (
                                                                        <span style={{ background: 'rgba(59,130,246,0.15)', color: '#93c5fd', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 600, border: '1px solid rgba(59,130,246,0.3)' }}>
                                                                          {fullPo.caraPembayaran}
                                                                        </span>
                                                                      ) : '-'}
                                                                    </td>
                                                                    <td
                                                                      className={styles.cellMono}
                                                                      style={{
                                                                        padding: '6px',
                                                                        fontSize: '12px',
                                                                        textAlign: 'right',
                                                                        color: st === 'REJECTED' ? '#ef4444' : '#eab308',
                                                                        textDecoration: st === 'REJECTED' ? 'line-through' : 'none',
                                                                      }}
                                                                    >
                                                                      {fmtVol(poI.qty)} {poI.unit}
                                                                    </td>
                                                                    <td className={styles.cellMono} style={{ padding: '6px', fontSize: '12px', textAlign: 'right', color: poI.receivedVolume > 0 ? '#22c55e' : '#555' }}>
                                                                      {fmtVol(poI.receivedVolume)} {poI.unit}
                                                                    </td>
                                                                    <td style={{ padding: '6px', textAlign: 'center' }}>
                                                                      <div className={styles.actionCell} style={{ justifyContent: 'center' }}>
                                                                        <span className={`${styles.statusBadge} ${poStatusClass}`}>{poStatusLabel}</span>
                                                                        {fullPo && (
                                                                          <>
                                                                            <button
                                                                              className={styles.printBtn}
                                                                              onClick={(e) => { e.stopPropagation(); handlePrint(fullPo.id); }}
                                                                              title="Cetak PDF"
                                                                            >
                                                                              <Printer size={14} />
                                                                            </button>
                                                                            {canManagePurchasing && (st === 'REJECTED' || st === 'BELUM_APPROVE') && (
                                                                              <button
                                                                                className={styles.printBtn}
                                                                                onClick={(e) => { e.stopPropagation(); handleEditPo(fullPo); }}
                                                                                title="Ubah PO"
                                                                              >
                                                                                <Edit size={14} />
                                                                              </button>
                                                                            )}
                                                                          </>
                                                                        )}
                                                                      </div>
                                                                    </td>
                                                                  </tr>
                                                                  {st === 'REJECTED' && (poI.rejectReason || fullPo?.rejectReason) && (
                                                                    <tr>
                                                                      <td colSpan={7} style={{ padding: '4px 6px', fontSize: '11px', color: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.1)' }}>
                                                                        <AlertCircle size={12} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} />
                                                                        <strong>Alasan Penolakan:</strong> {poI.rejectReason || fullPo?.rejectReason}
                                                                      </td>
                                                                    </tr>
                                                                  )}
                                                                </React.Fragment>
                                                              );
                                                            })}
                                                          </tbody>
                                                        </table>
                                                      </div>
                                                    </td>
                                                  </tr>
                                                )}
                                              </React.Fragment>
                                            );
                                          })}

                                          {standaloneManualPOs.map((po) => {
                                            const matKey = `manual_po_${po.id}`;
                                            const isMatOpen = isMrSearching || !!expandedMaterials[matKey];
                                            const poStatusClass =
                                              po.status === 'APPROVED' ? styles.statusApproved :
                                              po.status === 'REJECTED' ? styles.statusRejected :
                                              po.status === 'MENUNGGU_ATASAN' ? styles.statusPending :
                                              styles.statusNone;
                                            const poStatusLabel =
                                              po.status === 'APPROVED' ? 'Approved' :
                                              po.status === 'REJECTED' ? 'Rejected' :
                                              po.status === 'MENUNGGU_ATASAN' ? 'Menunggu Atasan' :
                                              'Belum Approve';
                                            const totalQty = (po.items || []).reduce((s, it) => s + Number(it.qty || 0), 0);
                                            const totalRec = (po.items || []).reduce((s, it) => s + Number(it.receivedVolume || 0), 0);
                                            const firstUnit = po.items?.[0]?.unit || '-';

                                            return (
                                              <React.Fragment key={matKey}>
                                                <tr className={po.status === 'APPROVED' ? styles.rowCompleted : styles.subItemRow}>
                                                  <td style={{ textAlign: 'center' }}>
                                                    <span className={styles.fulfilledIcon}>
                                                      <CheckCircle size={15} style={{ color: po.status === 'APPROVED' ? '#22c55e' : '#38bdf8' }} />
                                                    </span>
                                                  </td>
                                                  <td onClick={() => toggleMaterial(matKey)} style={{ cursor: 'pointer' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                      <ChevronRight
                                                        size={14}
                                                        style={{
                                                          color: '#38bdf8',
                                                          transform: isMatOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                                          transition: 'transform 0.2s ease',
                                                        }}
                                                      />
                                                      <div>
                                                        <span style={{ color: '#ddd', fontSize: '13px' }}>
                                                          {(po.items || []).map((it) => it.description).join(', ') || po.poNumber}
                                                        </span>
                                                        <div style={{ fontSize: '10px', color: '#38bdf8' }}>
                                                          PO Manual Langsung • {po.poNumber}
                                                        </div>
                                                      </div>
                                                    </div>
                                                  </td>
                                                  <td style={{ color: '#666', fontSize: '12px' }}>{firstUnit}</td>
                                                  <td className={`${styles.cellMono} ${styles.cellRight}`} style={{ color: '#666' }}>-</td>
                                                  <td className={`${styles.cellMono} ${styles.cellRight}`} style={{ color: '#38bdf8' }}>{fmtVol(totalQty)}</td>
                                                  <td className={`${styles.cellMono} ${styles.cellRight}`} style={{ color: po.status === 'REJECTED' ? '#ef4444' : '#eab308' }}>
                                                    {po.status === 'REJECTED' ? 0 : fmtVol(totalQty)}
                                                  </td>
                                                  <td className={`${styles.cellMono} ${styles.cellRight}`} style={{ color: totalRec > 0 ? '#22c55e' : '#555' }}>
                                                    {fmtVol(totalRec)}
                                                  </td>
                                                  <td style={{ fontSize: '11px', color: '#888' }}>{po.supplier?.name || '-'}</td>
                                                  <td style={{ textAlign: 'center', fontSize: '12px', color: '#ccc' }}>
                                                    {po.tanggal ? new Date(po.tanggal).toLocaleDateString('id-ID') : '-'}
                                                  </td>
                                                  <td style={{ textAlign: 'center' }}>
                                                    <span className={`${styles.statusBadge} ${poStatusClass}`}>{poStatusLabel}</span>
                                                  </td>
                                                </tr>

                                                {isMatOpen && (
                                                  <tr>
                                                    <td colSpan={10} style={{ padding: '0 16px 12px 48px', background: 'rgba(0,0,0,0.35)' }}>
                                                      <div style={{ padding: '10px', borderRadius: '6px', background: '#14120e', border: '1px solid #2a2a2a' }}>
                                                        <h5 style={{ margin: '0 0 8px 0', fontSize: '11px', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                                          Riwayat Pemesanan (PO)
                                                        </h5>
                                                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                                          <thead>
                                                            <tr style={{ borderBottom: '1px solid #222' }}>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>NO. PO</th>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>TGL PO</th>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>SUPPLIER</th>
                                                              <th style={{ textAlign: 'left', padding: '6px', fontSize: '11px', color: '#888' }}>CARA BAYAR</th>
                                                              <th style={{ textAlign: 'right', padding: '6px', fontSize: '11px', color: '#888' }}>QTY DIPESAN</th>
                                                              <th style={{ textAlign: 'right', padding: '6px', fontSize: '11px', color: '#888' }}>QTY DITERIMA</th>
                                                              <th style={{ textAlign: 'center', padding: '6px', fontSize: '11px', color: '#888' }}>AKSI / PROGRES APPROVAL</th>
                                                            </tr>
                                                          </thead>
                                                          <tbody>
                                                            <tr>
                                                              <td className={styles.cellMono} style={{ padding: '6px', fontSize: '12px', color: '#60a5fa' }}>
                                                                <div>{po.poNumber || '-'}</div>
                                                                {po.createdBy?.name && (
                                                                  <div style={{ fontSize: '10px', color: '#888' }}>
                                                                    Oleh: <span style={{ color: '#d4af37' }}>{po.createdBy.name}</span>
                                                                  </div>
                                                                )}
                                                              </td>
                                                              <td style={{ padding: '6px', fontSize: '12px', color: '#ccc' }}>
                                                                {po.tanggal ? new Date(po.tanggal).toLocaleDateString('id-ID') : '-'}
                                                              </td>
                                                              <td style={{ padding: '6px', fontSize: '12px', color: '#ccc' }}>{po.supplier?.name || '-'}</td>
                                                              <td style={{ padding: '6px', fontSize: '12px' }}>
                                                                {po.caraPembayaran ? (
                                                                  <span style={{ background: 'rgba(59,130,246,0.15)', color: '#93c5fd', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 600, border: '1px solid rgba(59,130,246,0.3)' }}>
                                                                    {po.caraPembayaran}
                                                                  </span>
                                                                ) : '-'}
                                                              </td>
                                                              <td className={styles.cellMono} style={{ padding: '6px', fontSize: '12px', textAlign: 'right', color: po.status === 'REJECTED' ? '#ef4444' : '#eab308', textDecoration: po.status === 'REJECTED' ? 'line-through' : 'none' }}>
                                                                {fmtVol(totalQty)} {firstUnit}
                                                              </td>
                                                              <td className={styles.cellMono} style={{ padding: '6px', fontSize: '12px', textAlign: 'right', color: totalRec > 0 ? '#22c55e' : '#555' }}>
                                                                {fmtVol(totalRec)} {firstUnit}
                                                              </td>
                                                              <td style={{ padding: '6px', textAlign: 'center' }}>
                                                                <div className={styles.actionCell} style={{ justifyContent: 'center' }}>
                                                                  <span className={`${styles.statusBadge} ${poStatusClass}`}>{poStatusLabel}</span>
                                                                  <button className={styles.printBtn} onClick={(e) => { e.stopPropagation(); handlePrint(po.id); }} title="Cetak PDF">
                                                                    <Printer size={14} />
                                                                  </button>
                                                                  {canManagePurchasing && (po.status === 'REJECTED' || po.status === 'BELUM_APPROVE') && (
                                                                    <button className={styles.printBtn} onClick={(e) => { e.stopPropagation(); handleEditPo(po); }} title="Ubah PO">
                                                                      <Edit size={14} />
                                                                    </button>
                                                                  )}
                                                                </div>
                                                              </td>
                                                            </tr>
                                                            {po.status === 'REJECTED' && po.rejectReason && (
                                                              <tr>
                                                                <td colSpan={7} style={{ padding: '4px 6px', fontSize: '11px', color: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.1)' }}>
                                                                  <AlertCircle size={12} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} />
                                                                  <strong>Alasan Penolakan:</strong> {po.rejectReason}
                                                                </td>
                                                              </tr>
                                                            )}
                                                          </tbody>
                                                        </table>
                                                      </div>
                                                    </td>
                                                  </tr>
                                                )}
                                              </React.Fragment>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </>
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
              </>
            )}

          </div>
        )}



        {activeTab === 'riwayat-po' && (
          <div className={styles.tabContent}>
            <div className={styles.toolbar}>
              <div>
                <h3 className={styles.sectionTitle}>Riwayat PO Material &amp; Manual</h3>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#888' }}>
                  Semua PO material dan PO manual project ini. PO Jasa ada di halaman Kelola Jasa.
                </p>
              </div>
              <div style={{ position: 'relative', minWidth: '260px' }}>
                <Search size={15} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#888' }} />
                <input
                  type="text"
                  value={mrSearch}
                  onChange={(e) => setMrSearch(e.target.value)}
                  placeholder="Cari no PO, supplier, item..."
                  style={{
                    width: '100%',
                    padding: '8px 28px 8px 32px',
                    backgroundColor: '#14120e',
                    border: '1px solid #2a2a2a',
                    borderRadius: '8px',
                    color: '#f2ead9',
                    fontSize: '13px',
                    outline: 'none',
                  }}
                />
              </div>
            </div>

            {!projectId ? (
              <div className={styles.emptyState}>
                <Package size={48} className={styles.emptyIcon} />
                <h3>Pilih Project Terlebih Dahulu</h3>
              </div>
            ) : loading ? (
              <div className={styles.emptyState}>
                <p>⏳ Memuat riwayat PO...</p>
              </div>
            ) : riwayatPOs.length === 0 ? (
              <div className={styles.emptyState}>
                <History size={48} className={styles.emptyIcon} />
                <h3>Belum Ada PO</h3>
                <p>Belum ada PO material atau PO manual untuk project ini.</p>
              </div>
            ) : (
              <div className={styles.tableWrapper}>
                <table className={styles.poTable}>
                  <thead>
                    <tr>
                      <th>NO. PO</th>
                      <th>TANGGAL</th>
                      <th>SUPPLIER</th>
                      <th>ITEM</th>
                      <th style={{ textAlign: 'right' }}>TOTAL</th>
                      <th style={{ textAlign: 'center' }}>STATUS</th>
                      <th style={{ textAlign: 'center' }}>TGL DATANG</th>
                      <th style={{ textAlign: 'center' }}>AKSI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {riwayatPOs.map((po) => {
                      const statusClass =
                        po.status === 'APPROVED' ? styles.statusApproved :
                        po.status === 'REJECTED' ? styles.statusRejected :
                        po.status === 'MENUNGGU_ATASAN' ? styles.statusPending :
                        styles.statusNone;
                      const statusLabel =
                        po.status === 'APPROVED' ? 'Approved' :
                        po.status === 'REJECTED' ? 'Rejected' :
                        po.status === 'MENUNGGU_ATASAN' ? 'Menunggu Atasan' :
                        'Belum Approve';
                      const tanggalDatang = getTanggalDatangLabel(
                        (po.items || []).map((it) => [{
                          tanggalDibutuhkan: it.requestItem?.tanggalDibutuhkan || it.requestItem?.header?.tanggalDibutuhkan || null,
                        }]),
                      );
                      return (
                        <React.Fragment key={po.id}>
                          <tr>
                            <td className={styles.cellMono} style={{ color: '#38bdf8' }}>
                              <div>{po.poNumber || '-'}</div>
                              {po.sumberPo === 'MANUAL_NON_RAP' && (
                                <div style={{ fontSize: '10px', color: '#38bdf8' }}>Manual (Di Luar RAP)</div>
                              )}
                              {po.createdBy?.name && (
                                <div style={{ fontSize: '10px', color: '#888' }}>
                                  Oleh: <span style={{ color: '#d4af37' }}>{po.createdBy.name}</span>
                                </div>
                              )}
                            </td>
                            <td style={{ fontSize: '12px', color: '#ccc', whiteSpace: 'nowrap' }}>
                              {po.tanggal ? new Date(po.tanggal).toLocaleDateString('id-ID') : '-'}
                            </td>
                            <td style={{ fontSize: '12px', color: '#f2ead9', fontWeight: 500 }}>
                              {po.supplier?.name || '-'}
                            </td>
                            <td style={{ fontSize: '12px', color: '#ccc' }}>
                              {(po.items || []).map((it, idx) => (
                                <div key={it.id || idx} style={{ marginBottom: idx < (po.items?.length || 0) - 1 ? '4px' : 0 }}>
                                  <span style={{ color: '#f2ead9' }}>{it.description}</span>
                                  <span style={{ color: '#888', fontSize: '11px', marginLeft: '6px' }}>
                                    ({fmtVol(it.qty)} {it.unit} × {fmtRp(it.unitPrice)})
                                  </span>
                                </div>
                              ))}
                            </td>
                            <td className={styles.cellMono} style={{ textAlign: 'right', color: '#d4af37', fontWeight: 600, whiteSpace: 'nowrap' }}>
                              {fmtRp(po.grandTotal || 0)}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                            </td>
                            <td style={{ textAlign: 'center', fontSize: '12px', color: '#9ca3af' }}>
                              {tanggalDatang}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <div className={styles.actionCell} style={{ justifyContent: 'center' }}>
                                <button
                                  className={styles.printBtn}
                                  onClick={() => handlePrint(po.id)}
                                  title="Cetak PDF"
                                >
                                  <Printer size={14} />
                                </button>
                                {canManagePurchasing && (po.status === 'REJECTED' || po.status === 'BELUM_APPROVE') && (
                                  <button
                                    className={styles.printBtn}
                                    onClick={() => handleEditPo(po)}
                                    title="Ubah PO"
                                  >
                                    <Edit size={14} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {po.status === 'REJECTED' && po.rejectReason && (
                            <tr>
                              <td colSpan={8} style={{ padding: '6px 12px', fontSize: '11px', color: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.1)' }}>
                                <AlertCircle size={12} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} />
                                <strong>Alasan Penolakan:</strong> {po.rejectReason}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'manage-supplier' && canManagePurchasing && (
          <div className={styles.tabContent}>
            <SupplierModal isInline={true} />
          </div>
        )}
      </main>

      {(isPoModalOpen || editingPo) && (
        <PurchaseOrderModal
          selectedItems={selectedItems}
          projectId={projectId}
          editingPo={editingPo}
          initialSupplierId={initialSupplierId}
          isManualPo={isManualPoMode}
          kategoriPO={hpContext ? 'HABIS_PAKAI' : 'MATERIAL'}
          masterMode="supplier"
          sumberPo={isManualPoMode ? 'MANUAL_NON_RAP' : (hpContext?.sumberPo || null)}
          alasanHabisPakai={hpContext?.alasanHabisPakai || null}
          permintaanHabisPakaiId={hpContext?.permintaanHabisPakaiId || null}
          onRemoveSelectedItem={(removedItem) => {
            if (!removedItem) return;
            const targetKey = String(removedItem.materialRequestId || removedItem.mrItemId || removedItem.id || '');
            if (!targetKey) return;
            setSelectedItems((prev) => prev.filter((it) => getSelectionKey(it) !== targetKey));
          }}
          onClose={resetPoModal}
          onSuccess={(res) => {
            handlePoSuccess(res);
            setHpRefresh((v) => v + 1);
          }}
        />
      )}

      {receiptModalOpen && (
        <PurchaseOrderModal
          receiptItems={selectedReceiptItem}
          onConfirmReceipt={handleConfirmReceipt}
          onClose={() => {
            setReceiptModalOpen(false);
            setSelectedReceiptItem(null);
          }}
          onSuccess={() => { }}
        />
      )}
    </div>
  );
};

export default PurchaseOrderPage;
