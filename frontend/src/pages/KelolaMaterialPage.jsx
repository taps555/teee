import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  ClipboardList,
  Package,
  Plus,
  Send,
  Trash2,
  CalendarDays,
  X,
} from 'lucide-react';
import poStyles from '../styles/PurchaseOrderPage.module.css';
import styles from '../styles/KelolaMaterialPage.module.css';
import Header from '../components/Header';
import ProjectSelector from '../components/ProjectSelector';
import { useProjects } from '../hooks/useProjects';
import { useAccess } from '../contexts/AccessContext';
import { materialRequestPelaksanaService } from '../services/materialRequestPelaksanaService';
import { toast, confirmDialog } from '../components/ToastHost';

const fmtVol = (n) => {
  const num = Number(n || 0);
  return Number.isNaN(num) ? '0' : parseFloat(num.toFixed(4)).toString();
};

const fmtRp = (n) =>
  'Rp ' + Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 0 });

const fmtDate = (value) => {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const toDateInput = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
};

const statusLabel = (status) => {
  if (status === 'SELESAI') return 'Selesai';
  if (status === 'SEBAGIAN') return 'Sebagian';
  if (status === 'DIBATALKAN') return 'Dibatalkan';
  return 'Menunggu';
};

const statusClass = (status) => {
  if (status === 'SELESAI') return poStyles.statusApproved;
  if (status === 'DIBATALKAN') return poStyles.statusRejected;
  if (status === 'SEBAGIAN' || status === 'MENUNGGU') return poStyles.statusPending;
  return poStyles.statusNone;
};

const aggregateGroupStatus = (items = []) => {
  const active = items.filter((it) => it.status !== 'DIBATALKAN');
  if (active.length === 0) return 'DIBATALKAN';
  if (active.every((it) => it.status === 'SELESAI')) return 'SELESAI';
  if (active.some((it) => it.status === 'SEBAGIAN' || it.status === 'SELESAI')) return 'SEBAGIAN';
  return 'MENUNGGU';
};

const groupRequestItems = (items = []) => {
  const map = new Map();
  for (const item of items) {
    const key = item.type === 'MANUAL' ? `manual:${item.id}` : `rab:${item.rabItemId || item.id}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        type: item.type,
        label: item.type === 'MANUAL' ? item.itemName : (item.rabItemName || item.itemName),
        items: [],
      });
    }
    map.get(key).items.push(item);
  }
  return [...map.values()].map((group) => ({
    ...group,
    status: aggregateGroupStatus(group.items),
    totalQty: group.items.reduce((sum, it) => sum + Number(it.qty || 0), 0),
    orderedQty: group.items.reduce((sum, it) => sum + Number(it.orderedQty || 0), 0),
    poNumbers: [
      ...new Set(
        group.items
          .flatMap((it) => (it.poItems || []).map((po) => po.poNumber).filter(Boolean)),
      ),
    ],
    canCancel:
      group.items.some((it) => it.status !== 'DIBATALKAN') &&
      group.items.every((it) => Number(it.orderedQty || 0) <= 0),
  }));
};

const emptyManualForm = () => ({
  itemName: '',
  qty: '',
  unit: '',
  tanggalDibutuhkan: '',
  keterangan: '',
  groupName: '',
});

const KelolaMaterialPage = () => {
  const { can } = useAccess();
  const canManage = can('kelola_material', 'MANAGE');
  const { projects: projectList, loading: loadingProjects } = useProjects();

  const [projectId, setProjectId] = useState(null);
  const [activeTab, setActiveTab] = useState('minta');
  const [boardRows, setBoardRows] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [selectedKeys, setSelectedKeys] = useState([]);
  const [tanggalBatch, setTanggalBatch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState({});
  const [expandedRows, setExpandedRows] = useState({});

  const [manualItems, setManualItems] = useState([]);
  const [manualForm, setManualForm] = useState(emptyManualForm());
  const [showManualForm, setShowManualForm] = useState(false);
  const [dateDrafts, setDateDrafts] = useState({});

  const loadData = useCallback(async (pid) => {
    if (!pid) {
      setBoardRows([]);
      setRequests([]);
      return;
    }
    setLoading(true);
    try {
      const [board, reqs] = await Promise.all([
        materialRequestPelaksanaService.getBoard(pid),
        materialRequestPelaksanaService.getRequests(pid),
      ]);
      setBoardRows(board?.rows || []);
      setRequests(Array.isArray(reqs) ? reqs : []);
      const drafts = {};
      (Array.isArray(reqs) ? reqs : []).forEach((r) => {
        drafts[r.id] = toDateInput(r.tanggalDibutuhkan);
      });
      setDateDrafts(drafts);
    } catch (err) {
      toast.error(err.message || 'Gagal memuat data Kelola Material');
      setBoardRows([]);
      setRequests([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(projectId);
    setSelectedKeys([]);
    setTanggalBatch('');
    setManualItems([]);
    setExpandedRows({});
    setShowManualForm(false);
  }, [projectId, loadData]);

  const groupedRows = useMemo(() => {
    const groups = {};
    for (const row of boardRows) {
      const g = row.groupName || 'Tanpa Group';
      if (!groups[g]) groups[g] = [];
      groups[g].push(row);
    }
    return groups;
  }, [boardRows]);

  useEffect(() => {
    const allOpen = {};
    Object.keys(groupedRows).forEach((g) => { allOpen[g] = true; });
    setExpandedGroups(allOpen);
  }, [groupedRows]);

  const selectedRows = useMemo(
    () => boardRows.filter((r) => selectedKeys.includes(r.key)),
    [boardRows, selectedKeys],
  );

  const toggleSelect = (row) => {
    if (!row.canRequest) return;
    setSelectedKeys((prev) =>
      prev.includes(row.key) ? prev.filter((k) => k !== row.key) : [...prev, row.key],
    );
  };

  const toggleGroup = (groupName) => {
    setExpandedGroups((prev) => ({ ...prev, [groupName]: !prev[groupName] }));
  };

  const toggleRow = (rowKey) => {
    setExpandedRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const groupOptions = useMemo(
    () => [...new Set(boardRows.map((r) => r.groupName).filter(Boolean))],
    [boardRows],
  );

  const handleAddManual = () => {
    if (!manualForm.itemName.trim()) {
      toast.error('Nama barang wajib diisi');
      return;
    }
    const qty = Number(manualForm.qty);
    if (!(qty > 0)) {
      toast.error('Qty harus lebih dari 0');
      return;
    }
    if (!manualForm.unit.trim()) {
      toast.error('Satuan wajib diisi');
      return;
    }
    if (!manualForm.tanggalDibutuhkan) {
      toast.error('Tanggal dibutuhkan wajib diisi');
      return;
    }
    setManualItems((prev) => [
      ...prev,
      {
        ...manualForm,
        qty,
        itemName: manualForm.itemName.trim(),
        unit: manualForm.unit.trim(),
        keterangan: manualForm.keterangan.trim(),
        groupName: manualForm.groupName || '',
      },
    ]);
    setManualForm(emptyManualForm());
    setShowManualForm(false);
  };

  const removeManual = (index) => {
    setManualItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSend = async () => {
    if (!projectId) {
      toast.error('Pilih project terlebih dahulu');
      return;
    }
    if (selectedRows.length === 0 && manualItems.length === 0) {
      toast.error('Pilih minimal 1 baris pekerjaan atau tambahkan item manual');
      return;
    }
    if (selectedRows.length > 0 && !tanggalBatch) {
      toast.error('Tanggal barang harus datang wajib diisi untuk baris pekerjaan');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        projectId,
        tanggalDibutuhkan: tanggalBatch || manualItems[0]?.tanggalDibutuhkan || null,
        targets: selectedRows.map((row) =>
          row.rabItemId
            ? { rabItemId: row.rabItemId }
            : { materialRequestItemId: row.materialRequestItemId },
        ),
        manualItems: manualItems.map((m) => ({
          itemName: m.itemName,
          qty: Number(m.qty),
          unit: m.unit,
          tanggalDibutuhkan: m.tanggalDibutuhkan,
          keterangan: m.keterangan || null,
          groupName: m.groupName || null,
        })),
      };
      const res = await materialRequestPelaksanaService.createRequest(payload);
      toast.success(res?.message || 'Permintaan material berhasil dikirim ke purchasing');
      setSelectedKeys([]);
      setTanggalBatch('');
      setManualItems([]);
      await loadData(projectId);
      setActiveTab('terkirim');
    } catch (err) {
      toast.error(err.message || 'Gagal mengirim permintaan material');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveDate = async (headerId) => {
    const value = dateDrafts[headerId];
    if (!value) {
      toast.error('Tanggal wajib diisi');
      return;
    }
    try {
      await materialRequestPelaksanaService.updateDate(headerId, value);
      toast.success('Tanggal berhasil diperbarui');
      await loadData(projectId);
    } catch (err) {
      toast.error(err.message || 'Gagal mengubah tanggal');
    }
  };

  const handleCancelGroup = async (header, group) => {
    const itemIds = group.items
      .filter((it) => it.status !== 'DIBATALKAN' && Number(it.orderedQty || 0) <= 0)
      .map((it) => it.id);
    if (itemIds.length === 0) return;
    const ok = await confirmDialog(
      `Batalkan baris "${group.label}"? Baris akan tersedia lagi untuk diminta.`,
    );
    if (!ok) return;
    try {
      await materialRequestPelaksanaService.cancelItems(header.id, itemIds);
      toast.success('Baris permintaan dibatalkan');
      await loadData(projectId);
    } catch (err) {
      toast.error(err.message || 'Gagal membatalkan baris');
    }
  };

  const handleCancelHeader = async (header) => {
    const ok = await confirmDialog(
      'Batalkan seluruh pengiriman ini? Semua baris akan tersedia lagi untuk diminta.',
    );
    if (!ok) return;
    try {
      await materialRequestPelaksanaService.cancelRequest(header.id);
      toast.success('Pengiriman dibatalkan');
      await loadData(projectId);
    } catch (err) {
      toast.error(err.message || 'Gagal membatalkan pengiriman');
    }
  };

  return (
    <div className={poStyles.poWrapper}>
      <Header />

      <header className={poStyles.financeHeader}>
        <div className={poStyles.headerMain}>
          <p className={poStyles.eyebrow}>Pelaksanaan</p>
          <h2 className={poStyles.title}>Kelola Material</h2>
          <p className={poStyles.subtitle}>
            Pilih baris pekerjaan yang materialnya perlu di-PO, isi tanggal barang harus datang, lalu kirim ke purchasing.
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

      <main className={poStyles.content}>
        <div className={poStyles.tabs}>
          <button
            type="button"
            className={`${poStyles.tabBtn} ${activeTab === 'minta' ? poStyles.activeTab : ''}`}
            onClick={() => setActiveTab('minta')}
          >
            <ClipboardList size={16} /> Minta Material
          </button>
          <button
            type="button"
            className={`${poStyles.tabBtn} ${activeTab === 'terkirim' ? poStyles.activeTab : ''}`}
            onClick={() => setActiveTab('terkirim')}
          >
            <Send size={16} /> Permintaan Terkirim ({requests.length})
          </button>
        </div>

        {activeTab === 'minta' && (
          <div className={poStyles.tabContent}>
            <div className={poStyles.toolbar}>
              <div>
                <h3 className={poStyles.sectionTitle}>Baris Pekerjaan RAB</h3>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#888' }}>
                  Ceklis baris pekerjaan yang ingin di-PO. Semua material di bawah baris tersebut ikut diminta.
                </p>
              </div>
              <div className={styles.toolbarActions}>
                <div className={styles.dateField}>
                  <CalendarDays size={14} style={{ color: '#d4af37' }} />
                  <label htmlFor="tanggal-batch">Barang harus datang</label>
                  <input
                    id="tanggal-batch"
                    type="date"
                    value={tanggalBatch}
                    disabled={!canManage}
                    onChange={(e) => setTanggalBatch(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className={poStyles.createPoBtn}
                  disabled={!canManage || submitting}
                  onClick={handleSend}
                  style={!canManage || submitting ? { opacity: 0.5 } : {}}
                >
                  <Send size={15} /> Kirim ke Purchasing ({selectedRows.length} baris
                  {manualItems.length > 0 ? ` + ${manualItems.length} manual` : ''})
                </button>
              </div>
            </div>

            {!projectId ? (
              <div className={poStyles.emptyState}>
                <Package size={48} className={poStyles.emptyIcon} />
                <h3>Pilih Project Terlebih Dahulu</h3>
                <p>Gunakan dropdown di pojok kanan atas untuk memilih project.</p>
              </div>
            ) : loading ? (
              <div className={poStyles.emptyState}>
                <p>⏳ Memuat baris pekerjaan...</p>
              </div>
            ) : boardRows.length === 0 ? (
              <div className={poStyles.emptyState}>
                <Package size={48} className={poStyles.emptyIcon} />
                <h3>Tidak Ada Kebutuhan Material</h3>
                <p>Belum ada kebutuhan material dari RAB untuk project ini.</p>
              </div>
            ) : (
              <div className={poStyles.mrGroups}>
                <div className={poStyles.tableSection}>
                  <div className={poStyles.tableWrapper}>
                    <table className={poStyles.poTable}>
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
                        {Object.entries(groupedRows).map(([groupName, rows]) => {
                          const isGroupOpen = !!expandedGroups[groupName];
                          const totalItems = rows.reduce((sum, r) => sum + r.totalItems, 0);
                          const fulfilled = rows.reduce((sum, r) => sum + r.fulfilledItems, 0);
                          const pct = totalItems > 0 ? Math.round((fulfilled / totalItems) * 100) : 0;
                          const selectedInGroup = rows.filter((r) => selectedKeys.includes(r.key)).length;
                          const groupDates = [
                            ...new Set(
                              rows
                                .map((r) => r.activeRequest?.tanggalDibutuhkan)
                                .filter(Boolean)
                                .map((d) => new Date(d).toISOString().slice(0, 10)),
                            ),
                          ];
                          const groupDateLabel =
                            groupDates.length === 0
                              ? '-'
                              : groupDates.length === 1
                                ? fmtDate(groupDates[0])
                                : 'Beragam';

                          return (
                            <React.Fragment key={groupName}>
                              <tr className={poStyles.groupRow} onClick={() => toggleGroup(groupName)}>
                                <td style={{ textAlign: 'center', padding: '14px 8px' }}>
                                  <ChevronRight
                                    size={16}
                                    style={{
                                      color: '#d4af37',
                                      transform: isGroupOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                      transition: 'transform 0.2s ease',
                                    }}
                                  />
                                </td>
                                <td><span className={poStyles.groupRowName}>{groupName}</span></td>
                                <td style={{ textAlign: 'center', color: '#888' }}>{totalItems}</td>
                                <td style={{ textAlign: 'center' }}>
                                  <span
                                    className={`${poStyles.statusBadge} ${
                                      fulfilled === totalItems && totalItems > 0
                                        ? poStyles.statusApproved
                                        : fulfilled > 0
                                          ? poStyles.statusPending
                                          : poStyles.statusNone
                                    }`}
                                  >
                                    {fulfilled}/{totalItems}
                                  </span>
                                </td>
                                <td>
                                  <div className={poStyles.progressWrap}>
                                    <div className={poStyles.progressBar}>
                                      <div
                                        className={poStyles.progressFill}
                                        style={{
                                          width: `${pct}%`,
                                          background: pct >= 100 ? '#22c55e' : pct > 0 ? '#eab308' : '#333',
                                        }}
                                      />
                                    </div>
                                    <span className={poStyles.progressPct}>{pct}%</span>
                                  </div>
                                </td>
                                <td style={{ textAlign: 'center', fontSize: '12px', color: '#9ca3af' }}>{groupDateLabel}</td>
                                <td style={{ textAlign: 'center' }}>
                                  {selectedInGroup > 0 && (
                                    <span className={poStyles.selectedCountBadge}>{selectedInGroup} dipilih</span>
                                  )}
                                </td>
                              </tr>

                              {isGroupOpen &&
                                rows.map((row) => {
                                  const isSelected = selectedKeys.includes(row.key);
                                  const isRowOpen = !!expandedRows[row.key];
                                  const req = row.activeRequest;
                                  const disabled = !row.canRequest || !canManage;
                                  return (
                                    <React.Fragment key={row.key}>
                                      <tr
                                        className={`${poStyles.jobRow} ${styles.leafRow} ${
                                          disabled && !isSelected ? styles.leafDisabled : ''
                                        }`}
                                        onClick={() => toggleRow(row.key)}
                                      >
                                        <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                          <input
                                            type="checkbox"
                                            className={poStyles.checkbox}
                                            checked={isSelected}
                                            disabled={disabled}
                                            onChange={() => toggleSelect(row)}
                                            title={
                                              row.hasActiveRequest
                                                ? 'Baris ini sudah punya permintaan aktif'
                                                : !row.canRequest
                                                  ? 'Tidak ada sisa kebutuhan'
                                                  : ''
                                            }
                                          />
                                        </td>
                                        <td>
                                          <span className={styles.leafName}>
                                            <ChevronRight
                                              size={14}
                                              style={{
                                                color: '#60a5fa',
                                                transform: isRowOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                                transition: 'transform 0.2s ease',
                                              }}
                                            />
                                            {row.rabItemName}
                                            {row.hasActiveRequest && (
                                              <span
                                                className={`${poStyles.statusBadge} ${statusClass(req?.requestStatus)}`}
                                                style={{ fontSize: '10px', padding: '2px 6px' }}
                                              >
                                                {statusLabel(req?.requestStatus)}
                                              </span>
                                            )}
                                          </span>
                                        </td>
                                        <td style={{ textAlign: 'center', color: '#666', fontSize: '12px' }}>
                                          {row.totalItems}
                                        </td>
                                        <td style={{ textAlign: 'center' }}>
                                          <span
                                            className={`${poStyles.statusBadge} ${
                                              row.fulfilledItems === row.totalItems && row.totalItems > 0
                                                ? poStyles.statusApproved
                                                : row.fulfilledItems > 0
                                                  ? poStyles.statusPending
                                                  : poStyles.statusNone
                                            }`}
                                            style={{ fontSize: '10px', padding: '3px 8px' }}
                                          >
                                            {row.fulfilledItems}/{row.totalItems}
                                          </span>
                                        </td>
                                        <td>
                                          <div className={poStyles.progressWrap}>
                                            <div className={poStyles.progressBar}>
                                              <div
                                                className={poStyles.progressFill}
                                                style={{
                                                  width: `${row.progressPct}%`,
                                                  background:
                                                    row.progressPct >= 100
                                                      ? '#22c55e'
                                                      : row.progressPct > 0
                                                        ? '#eab308'
                                                        : '#333',
                                                }}
                                              />
                                            </div>
                                            <span className={poStyles.progressPct}>{row.progressPct}%</span>
                                          </div>
                                        </td>
                                        <td style={{ textAlign: 'center', fontSize: '12px', color: '#9ca3af' }}>
                                          {req?.tanggalDibutuhkan ? fmtDate(req.tanggalDibutuhkan) : '-'}
                                        </td>
                                        <td style={{ textAlign: 'center' }}>
                                          {isSelected && (
                                            <span className={poStyles.selectedCountBadge} style={{ fontSize: '10px' }}>
                                              dipilih
                                            </span>
                                          )}
                                        </td>
                                      </tr>

                                      {isRowOpen && (
                                        <tr>
                                          <td colSpan={7} style={{ padding: 0 }}>
                                            <div className={styles.materialSubWrap}>
                                              <table className={styles.materialSubTable}>
                                                <thead>
                                                  <tr>
                                                    <th>NAMA MATERIAL</th>
                                                    <th>SAT.</th>
                                                    <th style={{ textAlign: 'right' }}>EST. VOL</th>
                                                    <th style={{ textAlign: 'right' }}>SUDAH DI-PO</th>
                                                    <th style={{ textAlign: 'right' }}>SISA</th>
                                                    <th style={{ textAlign: 'right' }}>HARGA RAP</th>
                                                    <th style={{ textAlign: 'center' }}>STATUS</th>
                                                  </tr>
                                                </thead>
                                                <tbody>
                                                  {row.materials.map((m) => (
                                                    <tr key={m.mrItemId}>
                                                      <td>{m.itemName}</td>
                                                      <td>{m.unit}</td>
                                                      <td style={{ textAlign: 'right' }}>{fmtVol(m.estimatedVolume)}</td>
                                                      <td style={{ textAlign: 'right' }}>{fmtVol(m.orderedVolume)}</td>
                                                      <td
                                                        style={{
                                                          textAlign: 'right',
                                                          color: m.remainingVolume > 0 ? '#fb923c' : '#22c55e',
                                                        }}
                                                      >
                                                        {m.remainingVolume > 0 ? fmtVol(m.remainingVolume) : 'Terpenuhi'}
                                                      </td>
                                                      <td style={{ textAlign: 'right' }}>{fmtRp(m.pricePerUnit)}</td>
                                                      <td style={{ textAlign: 'center' }}>
                                                        <span
                                                          className={`${poStyles.statusBadge} ${
                                                            m.isFulfilled ? poStyles.statusApproved : poStyles.statusNone
                                                          }`}
                                                        >
                                                          {m.isFulfilled ? 'Terpenuhi' : 'Belum'}
                                                        </span>
                                                      </td>
                                                    </tr>
                                                  ))}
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

            {/* Section Item Manual */}
            {projectId && (
              <div className={styles.manualSection}>
                <div className={styles.manualHead}>
                  <div>
                    <h3>Item Manual (Di Luar RAB)</h3>
                    <p>Barang yang tidak ada di RAB. Harga & supplier diisi purchasing saat membuat PO.</p>
                  </div>
                  <button
                    type="button"
                    className={styles.smallBtn}
                    disabled={!canManage}
                    onClick={() => setShowManualForm((v) => !v)}
                  >
                    {showManualForm ? <X size={14} /> : <Plus size={14} />}
                    {showManualForm ? 'Tutup' : 'Tambah Item Manual'}
                  </button>
                </div>

                {showManualForm && (
                  <div className={styles.manualForm}>
                    <div>
                      <label>Nama Barang</label>
                      <input
                        type="text"
                        value={manualForm.itemName}
                        onChange={(e) => setManualForm((p) => ({ ...p, itemName: e.target.value }))}
                        placeholder="cth: Baut 10mm"
                      />
                    </div>
                    <div>
                      <label>Qty</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={manualForm.qty}
                        onChange={(e) => setManualForm((p) => ({ ...p, qty: e.target.value }))}
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label>Satuan</label>
                      <input
                        type="text"
                        value={manualForm.unit}
                        onChange={(e) => setManualForm((p) => ({ ...p, unit: e.target.value }))}
                        placeholder="pcs / sak / m³"
                      />
                    </div>
                    <div>
                      <label>Tanggal Dibutuhkan</label>
                      <input
                        type="date"
                        value={manualForm.tanggalDibutuhkan}
                        onChange={(e) =>
                          setManualForm((p) => ({ ...p, tanggalDibutuhkan: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <label>Kelompok Pekerjaan (opsional)</label>
                      <select
                        value={manualForm.groupName}
                        onChange={(e) => setManualForm((p) => ({ ...p, groupName: e.target.value }))}
                      >
                        <option value="">-- Pilih Grup --</option>
                        {groupOptions.map((g) => (
                          <option key={g} value={g}>{g}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label>Keterangan / Spesifikasi</label>
                      <input
                        type="text"
                        value={manualForm.keterangan}
                        onChange={(e) => setManualForm((p) => ({ ...p, keterangan: e.target.value }))}
                        placeholder="opsional"
                      />
                    </div>
                    <div className={styles.manualFormActions}>
                      <button type="button" className={poStyles.createPoBtn} onClick={handleAddManual}>
                        <Plus size={14} /> Tambah
                      </button>
                    </div>
                  </div>
                )}

                {manualItems.length > 0 && (
                  <table className={styles.manualTable}>
                    <thead>
                      <tr>
                        <th>NAMA BARANG</th>
                        <th>QTY</th>
                        <th>SATUAN</th>
                        <th>TANGGAL</th>
                        <th>KELOMPOK</th>
                        <th>KETERANGAN</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {manualItems.map((m, idx) => (
                        <tr key={`${m.itemName}-${idx}`}>
                          <td>{m.itemName}</td>
                          <td>{fmtVol(m.qty)}</td>
                          <td>{m.unit}</td>
                          <td>{fmtDate(m.tanggalDibutuhkan)}</td>
                          <td>{m.groupName || '-'}</td>
                          <td>{m.keterangan || '-'}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className={`${styles.smallBtn} ${styles.smallBtnDanger}`}
                              onClick={() => removeManual(idx)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'terkirim' && (
          <div className={poStyles.tabContent}>
            {!projectId ? (
              <div className={poStyles.emptyState}>
                <Package size={48} className={poStyles.emptyIcon} />
                <h3>Pilih Project Terlebih Dahulu</h3>
              </div>
            ) : loading ? (
              <div className={poStyles.emptyState}>
                <p>⏳ Memuat permintaan...</p>
              </div>
            ) : requests.length === 0 ? (
              <div className={poStyles.emptyState}>
                <ClipboardList size={48} className={poStyles.emptyIcon} />
                <h3>Belum Ada Permintaan Terkirim</h3>
                <p>Kirim baris pekerjaan dari tab Minta Material.</p>
              </div>
            ) : (
              requests.map((header) => {
                const groups = groupRequestItems(header.items || []);
                return (
                  <div key={header.id} className={styles.requestCard}>
                    <div className={styles.requestHead}>
                      <div className={styles.requestMeta}>
                        <span>
                          <strong>{fmtDate(header.tanggalDibutuhkan)}</strong>
                        </span>
                        <span>
                          Peminta: <strong>{header.requestedByName}</strong>
                        </span>
                        <span>
                          Dikirim: <strong>{fmtDate(header.createdAt)}</strong>
                        </span>
                        <span className={`${poStyles.statusBadge} ${statusClass(header.status)}`}>
                          {statusLabel(header.status)}
                        </span>
                      </div>
                      <div className={styles.requestActions}>
                        {header.canEditDate && canManage && (
                          <div className={styles.inlineDate}>
                            <input
                              type="date"
                              value={dateDrafts[header.id] || ''}
                              onChange={(e) =>
                                setDateDrafts((p) => ({ ...p, [header.id]: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              className={styles.smallBtn}
                              onClick={() => handleSaveDate(header.id)}
                            >
                              Simpan Tanggal
                            </button>
                          </div>
                        )}
                        {header.canCancel && canManage && (
                          <button
                            type="button"
                            className={`${styles.smallBtn} ${styles.smallBtnDanger}`}
                            onClick={() => handleCancelHeader(header)}
                          >
                            Batalkan Pengiriman
                          </button>
                        )}
                      </div>
                    </div>

                    <table className={styles.requestTable}>
                      <thead>
                        <tr>
                          <th>BARIS / BARANG</th>
                          <th>JENIS</th>
                          <th style={{ textAlign: 'right' }}>DIMINTA</th>
                          <th style={{ textAlign: 'right' }}>SUDAH PO</th>
                          <th>NO. PO</th>
                          <th style={{ textAlign: 'center' }}>STATUS</th>
                          <th style={{ textAlign: 'center' }}>AKSI</th>
                        </tr>
                      </thead>
                      <tbody>
                        {groups.map((group) => (
                          <tr key={group.key}>
                            <td>
                              <div>{group.label}</div>
                              {group.type === 'RAB' && (
                                <div className={styles.smallNote}>
                                  {group.items.map((it) => `${it.itemName} (${fmtVol(it.qty)} ${it.unit})`).join(', ')}
                                </div>
                              )}
                            </td>
                            <td>{group.type === 'MANUAL' ? 'Manual' : 'RAB'}</td>
                            <td style={{ textAlign: 'right' }}>{fmtVol(group.totalQty)}</td>
                            <td style={{ textAlign: 'right' }}>{fmtVol(group.orderedQty)}</td>
                            <td>{group.poNumbers.length > 0 ? group.poNumbers.join(', ') : '-'}</td>
                            <td style={{ textAlign: 'center' }}>
                              <span className={`${poStyles.statusBadge} ${statusClass(group.status)}`}>
                                {statusLabel(group.status)}
                              </span>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {canManage && group.canCancel ? (
                                <button
                                  type="button"
                                  className={`${styles.smallBtn} ${styles.smallBtnDanger}`}
                                  onClick={() => handleCancelGroup(header, group)}
                                >
                                  Batalkan
                                </button>
                              ) : (
                                <span className={styles.smallNote}>-</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>
    </div>
  );
};

export default KelolaMaterialPage;
