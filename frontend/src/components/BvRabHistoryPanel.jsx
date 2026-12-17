import { useEffect, useMemo, useRef } from 'react';
import { X, History, Undo2, RefreshCw, AlertCircle } from 'lucide-react';
import { toast, confirmDialog } from './ToastHost';
import { useBvRabHistory } from '../hooks/useBvRabHistory';
import styles from '../styles/BackUpVolume.module.css';

const FIELD_LABELS = {
  totalVolume: 'Total volume', breakdowns: 'Rincian volume',
  rapUnitPrice: 'RAP satuan', rapTotalPrice: 'Total RAP',
  rabUnitPrice: 'RAB satuan', rabTotalPrice: 'Total RAB',
  overheadPercent: 'Overhead', components: 'Rincian AHSP',
  isByOwner: 'Dikerjakan owner', isStip: 'STIP', sourceJobTypeId: 'Master AHSP',
  keterangan: 'Keterangan', name: 'Nama item', paymentUnit: 'Satuan',
};

const formatValue = (field, value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (field.toLowerCase().includes('price') && Number.isFinite(Number(value))) {
    return `Rp ${Number(value).toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;
  }
  if (field === 'totalVolume' && Number.isFinite(Number(value))) {
    return Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 });
  }
  if (field === 'overheadPercent') return `${value}%`;
  if (Array.isArray(value)) return `${value.length} baris`;
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  return String(value);
};

const formatDate = (value) => new Date(value).toLocaleString('id-ID', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export default function BvRabHistoryPanel({ projectId, module, open, onClose, onUndone }) {
  const { entries, loading, error, refresh, undo } = useBvRabHistory(projectId, module);
  const closeButtonRef = useRef(null);
  const user = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; }
  }, []);
  const userId = useMemo(() => {
    const savedUserId = user?.id || user?.userId || user?._id;
    if (savedUserId) return savedUserId;

    try {
      const tokenPayload = localStorage.getItem('token')?.split('.')[1];
      if (!tokenPayload) return null;
      const base64 = tokenPayload.replace(/-/g, '+').replace(/_/g, '/');
      const claims = JSON.parse(window.atob(base64));
      return claims.userId || claims.id || null;
    } catch {
      return null;
    }
  }, [user]);
  const latestAppliedByItem = useMemo(() => {
    const latest = new Map();
    for (const entry of entries) {
      // Selaras dengan backend: baris UNDO tidak dianggap perubahan yang bisa dibatalkan.
      if (entry.status === 'APPLIED' && entry.action !== 'UNDO' && !latest.has(`${entry.entityType}:${entry.entityId}`)) {
        latest.set(`${entry.entityType}:${entry.entityId}`, entry.id);
      }
    }
    return latest;
  }, [entries]);

  useEffect(() => {
    if (!open) return undefined;
    refresh().catch(() => {});
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    const handleKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, refresh, onClose]);

  const handleUndo = async (entry) => {
    const isDelete = entry.action === 'DELETE' || entry.action === 'BULK_DELETE';
    const isGroup = entry.entityType === 'RAB_GROUP';
    const isBulk = entry.action === 'BULK_DELETE' || (Array.isArray(entry.beforeData?.items) && entry.beforeData.items.length > 1);
    const count = entry.beforeData?.items?.length || 1;
    const confirmMsg = isDelete
      ? isGroup
        ? `Pulihkan kembali group “${entry.itemName || 'pekerjaan'}” beserta seluruh isinya ke proyek?`
        : isBulk
          ? `Pulihkan kembali ${count} item pekerjaan (“${entry.itemName || 'pekerjaan'}”) ke proyek?`
          : `Pulihkan kembali item “${entry.itemName || 'pekerjaan'}” ke proyek?`
      : `Batalkan perubahan terakhir pada “${entry.itemName || 'item'}”?`;
    if (!(await confirmDialog(confirmMsg))) return;
    try {
      await undo(entry.id);
      await onUndone?.();
      toast.success(
        isDelete
          ? isGroup
            ? `Group “${entry.itemName || 'pekerjaan'}” beserta isinya berhasil dipulihkan.`
            : isBulk
              ? `Berhasil memulihkan ${count} item pekerjaan.`
              : `Item “${entry.itemName || 'pekerjaan'}” berhasil dipulihkan.`
          : 'Perubahan berhasil dibatalkan.'
      );
    } catch (undoError) {
      toast.error(undoError.message || (isDelete ? 'Gagal memulihkan item/group.' : 'Gagal membatalkan perubahan.'));
    }
  };

  if (!open) return null;

  return (
    <div className={styles.historyOverlay} onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <aside className={styles.historyDrawer} role="dialog" aria-modal="true" aria-labelledby="bv-rab-history-title">
        <header className={styles.historyHeader}>
          <div>
            <span className={styles.historyEyebrow}>{module === 'BV' ? 'BACK UP VOLUME' : 'RAB & BUDGETING'}</span>
            <h2 id="bv-rab-history-title"><History size={20} /> Riwayat Perubahan</h2>
            <p>Perubahan terbaru untuk proyek ini</p>
          </div>
          <button type="button" className={styles.historyClose} onClick={onClose} aria-label="Tutup riwayat" ref={closeButtonRef}><X size={19} /></button>
        </header>

        <div className={styles.historyToolbar}>
          <span>{entries.length} aktivitas</span>
          <button type="button" onClick={() => refresh().catch(() => {})} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'button-spinner' : ''} /> Muat ulang
          </button>
        </div>

        <div className={styles.historyBody} aria-live="polite">
          {loading && entries.length === 0 ? (
            <div className={styles.historyState}><RefreshCw size={17} className="button-spinner" /> Memuat riwayat...</div>
          ) : error ? (
            <div className={styles.historyState}><AlertCircle size={17} /> {error}</div>
          ) : entries.length === 0 ? (
            <div className={styles.historyState}>Belum ada perubahan yang tercatat.</div>
          ) : entries.map((entry) => {
            const isDelete = entry.action === 'DELETE' || entry.action === 'BULK_DELETE';
            const isGroup = entry.entityType === 'RAB_GROUP';
            const isBulk = entry.action === 'BULK_DELETE' || (Array.isArray(entry.beforeData?.items) && entry.beforeData.items.length > 1);
            const count = entry.beforeData?.items?.length || 1;
            const isOwnerOrAdmin = user?.role === 'OWNER' || user?.role === 'ADMIN';
            const isActor = entry.actorId && entry.actorId === userId;
            const canUndo = entry.status === 'APPLIED'
              && entry.action !== 'UNDO'
              && entry.action !== 'RESTORE'
              && (
                isDelete
                  ? (isActor || isOwnerOrAdmin)
                  : (latestAppliedByItem.get(`${entry.entityType}:${entry.entityId}`) === entry.id && (isActor || isOwnerOrAdmin))
              );

            return (
              <article key={entry.id} className={styles.historyEntry}>
                <div className={styles.historyEntryTop}>
                  <div className={styles.historyEntryTitle}>
                    <span className={`${styles.historyDot} ${isDelete ? styles.historyDotDelete : entry.status === 'UNDONE' ? styles.historyDotUndone : ''}`} />
                    <strong style={isDelete ? { color: '#f87171' } : {}}>{entry.itemName || 'Item tanpa nama'}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                    <span className={styles.historyModuleTag}>
                      {entry.entityType === 'BV_ITEM' ? 'BV' : entry.entityType === 'RAB_ITEM' ? 'RAB' : 'GRUP'}
                    </span>
                    {isDelete && (
                      <span style={{ fontSize: '9px', padding: '1px 5px', borderRadius: '4px', background: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', border: '1px solid rgba(239, 68, 68, 0.35)', fontWeight: 700, letterSpacing: '0.04em' }}>
                        DIHAPUS
                      </span>
                    )}
                    {entry.action === 'RESTORE' && (
                      <span style={{ fontSize: '9px', padding: '1px 5px', borderRadius: '4px', background: 'rgba(34, 197, 94, 0.15)', color: '#22c55e', border: '1px solid rgba(34, 197, 94, 0.35)', fontWeight: 700, letterSpacing: '0.04em' }}>
                        DIPULIHKAN
                      </span>
                    )}
                  </div>
                </div>
                <div className={styles.historyMeta}>
                  <span>{entry.actorName || 'Pengguna'}</span><span>·</span><span>{formatDate(entry.createdAt)}</span>
                </div>
                {isDelete ? (
                  <div className={styles.historyChanges}>
                    <div className={styles.historyChange}>
                      <span>Rincian Item</span>
                      <div style={{ fontSize: '11.5px', color: '#cbd5e1' }}>
                        {isGroup ? (
                          <>
                            <strong>{entry.beforeData?.groups?.length || 1} group pekerjaan</strong>
                            {entry.beforeData?.bvItems?.length > 0 && ` · ${entry.beforeData.bvItems.length} item BV`}
                            {entry.beforeData?.rabItems?.length > 0 && ` · ${entry.beforeData.rabItems.length} item RAB`}
                            {' '}(seluruh grup dan item di dalamnya dipulihkan serentak)
                          </>
                        ) : isBulk ? (
                          <>
                            <strong>{count} item pekerjaan</strong> (struktur induk & sub-pekerjaan dipulihkan serentak)
                          </>
                        ) : entry.entityType === 'BV_ITEM' ? (
                          <>
                            Volume: <strong>{entry.beforeData?.items?.[0]?.totalVolume || entry.beforeData?.totalVolume || '0'} {entry.beforeData?.items?.[0]?.paymentUnit || entry.beforeData?.paymentUnit || ''}</strong>
                            {((entry.beforeData?.items?.[0]?.breakdowns || entry.beforeData?.breakdowns)?.length > 0) && ` · ${(entry.beforeData?.items?.[0]?.breakdowns || entry.beforeData?.breakdowns).length} rincian breakdown`}
                          </>
                        ) : (
                          <>
                            Volume: <strong>{entry.beforeData?.items?.[0]?.volume || entry.beforeData?.volume || '0'}</strong>
                            {(entry.beforeData?.items?.[0]?.rapTotalPrice || entry.beforeData?.rapTotalPrice) && ` · Rp ${Number(entry.beforeData?.items?.[0]?.rapTotalPrice || entry.beforeData?.rapTotalPrice).toLocaleString('id-ID')}`}
                            {((entry.beforeData?.items?.[0]?.components || entry.beforeData?.components)?.length > 0) && ` · ${(entry.beforeData?.items?.[0]?.components || entry.beforeData?.components).length} komponen`}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className={styles.historyChanges}>
                    {(entry.changes || []).map((change) => (
                      <div className={styles.historyChange} key={change.field}>
                        <span>{FIELD_LABELS[change.field] || change.field}</span>
                        <div><del>{formatValue(change.field, change.before)}</del><b>→</b><strong>{formatValue(change.field, change.after)}</strong></div>
                      </div>
                    ))}
                  </div>
                )}
                {entry.status === 'UNDONE' ? (
                  <span className={styles.historyUndoneLabel}>
                    {isDelete ? 'Telah dipulihkan kembali' : 'Dibatalkan'}{entry.undoneByName ? ` oleh ${entry.undoneByName}` : ''}
                  </span>
                ) : canUndo ? (
                  <button
                    type="button"
                    className={styles.historyUndo}
                    style={isDelete ? { borderColor: '#22c55e', color: '#22c55e', background: 'rgba(34, 197, 94, 0.12)' } : {}}
                    onClick={() => handleUndo(entry)}
                  >
                    <Undo2 size={14} /> {isDelete ? (isGroup ? 'Pulihkan group ini (Restore)' : isBulk ? `Pulihkan ${count} item ini (Restore)` : 'Pulihkan item ini (Restore)') : 'Batalkan perubahan ini'}
                  </button>
                ) : entry.action === 'UNDO' || entry.action === 'RESTORE' ? (
                  <span className={styles.historyUndoneLabel}>Catatan riwayat pemulihan</span>
                ) : entry.status === 'APPLIED' ? (
                  <span className={styles.historyUndoneLabel}>Undo tersedia untuk pembuat atau Admin</span>
                ) : null}
              </article>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
