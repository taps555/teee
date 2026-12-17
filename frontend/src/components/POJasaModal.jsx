import React, { useState, useEffect } from 'react';
import { X, Save, AlertCircle, Layers, RefreshCw } from 'lucide-react';
import styles from '../styles/PurchaseOrderModal.module.css';
import { poService } from '../services/poService';
import { toast } from './ToastHost';

const fmtNum = (n) => {
  const num = Number(n || 0);
  return Number.isNaN(num) ? '0' : parseFloat(num.toFixed(4)).toString();
};

const fmtRp = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 0 });

const labelUtamaSmStyle = {
  fontSize: '9.5px',
  fontWeight: 700,
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
  padding: '1px 6px',
  borderRadius: '3px',
  background: 'rgba(59, 130, 246, 0.15)',
  color: '#93c5fd',
  border: '1px solid rgba(59, 130, 246, 0.4)',
  display: 'inline-flex',
  alignItems: 'center',
};

const subLabelSmStyle = {
  fontSize: '9.5px',
  fontWeight: 600,
  padding: '1px 6px',
  borderRadius: '3px',
  background: '#23201b',
  color: '#d4af37',
  border: '1px solid #4a4231',
  display: 'inline-flex',
  alignItems: 'center',
};

const POJasaModal = ({ selectedItems, projectId, editingPo = null, isBoronganMode = false, onClose, onSuccess }) => {
  const [jasaList, setJasaList] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const effectiveBorongan = Boolean(
    isBoronganMode ||
      editingPo?.isBorongan ||
      selectedItems?.some((it) => it?.isBoronganRow || it?.isBorongan),
  );

  useEffect(() => {
    const fetchJasa = async () => {
      try {
        const data = await poService.getJasa();
        setJasaList(Array.isArray(data) ? data : []);
      } catch (e) {
        console.error('Gagal mengambil data jasa:', e);
      }
    };
    fetchJasa();

    setItems(
      (selectedItems || []).map((it) => {
        const isLumpSum = Boolean(it.isLumpSum);
        const origQty = Number(it.originalQty ?? it.rapQty ?? it.qtyBeli ?? 0);
        const origUnit = it.originalUnit || it.unit || '-';
        const defaultQty = it.qtyBeli !== undefined ? Number(it.qtyBeli) : isLumpSum ? 1 : Number(it.rapQty || 0);
        const defaultUnit = isLumpSum ? 'LS' : (it.unit || origUnit || '-');
        const rapTotal = Number(
          it.rapTotal !== undefined
            ? it.rapTotal
            : Number(it.rapQty || 0) * Number(it.rapPrice || 0),
        );
        const defaultHarga =
          it.harga !== undefined
            ? Number(it.harga)
            : isLumpSum
              ? rapTotal
              : Number(it.rapPrice || 0);
        const defaultTotalDeal =
          it.totalDeal !== undefined
            ? Number(it.totalDeal)
            : Number(defaultQty || 0) * Number(defaultHarga || 0);

        return {
          ...it,
          jasaId: editingPo?.jasaId || '',
          isBorongan: Boolean(effectiveBorongan || it.isBorongan || it.isBoronganRow),
          isLumpSum,
          originalQty: origQty,
          originalUnit: origUnit,
          qtyBeli: defaultQty,
          unit: defaultUnit,
          rapTotal,
          harga: defaultHarga,
          totalDeal: defaultTotalDeal,
          bundledComponents: Array.isArray(it.bundledComponents) ? it.bundledComponents : [],
          notes: '',
        };
      }),
    );
  }, [selectedItems, editingPo, effectiveBorongan]);

  const isBulkSingleJasa = items.length > 1;

  const handleChange = (index, field, value) => {
    setItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const next = { ...item, [field]: value };
        if (effectiveBorongan && (field === 'qtyBeli' || field === 'harga')) {
          const qty = Number(field === 'qtyBeli' ? value : next.qtyBeli || 0);
          const harga = Number(field === 'harga' ? value : next.harga || 0);
          next.totalDeal = qty * harga;
        }
        return next;
      }),
    );
  };

  const handleTotalDealChange = (index, value) => {
    setItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const totalNum = Number(value || 0);
        const qty = Number(item.qtyBeli || 0);
        return {
          ...item,
          totalDeal: value,
          harga: qty > 0 ? Math.round((totalNum / qty) * 100) / 100 : 0,
        };
      }),
    );
  };

  const handleToggleLumpSum = (index) => {
    setItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const nextLs = !item.isLumpSum;
        const currentTotal = Number(
          item.totalDeal !== undefined
            ? item.totalDeal
            : Number(item.qtyBeli || 0) * Number(item.harga || 0),
        );
        if (nextLs) {
          return {
            ...item,
            isLumpSum: true,
            originalQty: item.originalQty || Number(item.rapQty || item.qtyBeli || 1),
            originalUnit: item.originalUnit || item.unit || '-',
            qtyBeli: 1,
            unit: 'LS',
            harga: currentTotal,
            totalDeal: currentTotal,
          };
        }
        const restoredQty = Number(item.originalQty || item.rapQty || 1);
        const restoredUnit = item.originalUnit || '-';
        return {
          ...item,
          isLumpSum: false,
          qtyBeli: restoredQty,
          unit: restoredUnit,
          harga: restoredQty > 0 ? Math.round((currentTotal / restoredQty) * 100) / 100 : 0,
          totalDeal: currentTotal,
        };
      }),
    );
  };

  const handleBulkJasaChange = (jasaId) => {
    setItems((prev) => prev.map((item) => ({ ...item, jasaId })));
  };

  const calculateTotal = () => {
    return items.reduce((sum, item) => {
      const rowTotal = effectiveBorongan && item.totalDeal !== undefined
        ? Number(item.totalDeal || 0)
        : Number(item.qtyBeli || 0) * Number(item.harga || 0);
      return sum + rowTotal;
    }, 0);
  };

  const buildPayloadItems = (sourceItems) =>
    sourceItems.map((it) => {
      const noteParts = [];
      const rapQty = Number(it.rapQty || 0);
      const rapPrice = Number(it.rapPrice || 0);
      const rapTotal = Number(it.rapTotal || rapQty * rapPrice);
      const qtyBeli = Number(it.qtyBeli || 0);
      const harga = Number(it.harga || 0);
      const rowTotal = effectiveBorongan && it.totalDeal !== undefined
        ? Number(it.totalDeal || 0)
        : qtyBeli * harga;

      if (effectiveBorongan) {
        if (it.isLumpSum) {
          noteParts.push(`LS (eks ${fmtNum(it.originalQty || rapQty)} ${it.originalUnit || ''})`.trim());
        }
        if (rapTotal > 0) {
          const diffTotal = Math.round(rowTotal - rapTotal);
          if (diffTotal > 0) noteParts.push(`Over RAP +${fmtRp(diffTotal)}`);
          else if (diffTotal < 0) noteParts.push(`Under RAP ${fmtRp(Math.abs(diffTotal))}`);
          else noteParts.push('Sesuai RAP');
        }
      } else {
        if (rapQty > 0) {
          const diffQty = Math.round((qtyBeli - rapQty) * 100) / 100;
          if (diffQty >= 0.01) noteParts.push(`Over Qty +${fmtNum(diffQty)}`);
          else if (diffQty <= -0.01) noteParts.push(`Under Qty ${fmtNum(Math.abs(diffQty))}`);
        }
        if (rapPrice > 0) {
          const diffPrice = Math.round(harga - rapPrice);
          if (diffPrice > 0) noteParts.push(`Over Harga +${fmtRp(diffPrice)}`);
          else if (diffPrice < 0) noteParts.push(`Under Harga ${fmtRp(Math.abs(diffPrice))}`);
        }
      }

      return {
        rabItemId: it.rabItemId,
        description: it.itemName,
        qty: qtyBeli,
        unit: it.unit,
        unitPrice: qtyBeli > 0 ? rowTotal / qtyBeli : harga,
        total: rowTotal,
        isBorongan: Boolean(effectiveBorongan),
        isLumpSum: Boolean(effectiveBorongan && it.isLumpSum),
        originalQty: effectiveBorongan ? Number(it.originalQty || rapQty || 0) : null,
        originalUnit: effectiveBorongan ? String(it.originalUnit || it.unit || '-') : null,
        description2: noteParts.length > 0 ? noteParts.join(' | ') : null,
      };
    });

  const handleSimpan = async () => {
    if (isBulkSingleJasa && !items[0]?.jasaId) {
      toast.error('Pilih Jasa/Subcon terlebih dahulu untuk semua item');
      return;
    }
    const invalidItem = items.find((it) => !it.jasaId);
    if (invalidItem) {
      toast.error(`Pilih Jasa/Subcon untuk item: ${invalidItem.itemName}`);
      return;
    }
    const zeroQtyItem = items.find((it) => Number(it.qtyBeli || 0) <= 0);
    if (zeroQtyItem) {
      toast.error(`Qty Beli untuk "${zeroQtyItem.itemName}" harus lebih dari 0`);
      return;
    }

    setLoading(true);
    try {
      if (editingPo?.id) {
        const payloadItems = buildPayloadItems(items);
        const totalAll = payloadItems.reduce((sum, it) => sum + Number(it.total || 0), 0);
        const payload = {
          projectId: editingPo.projectId || projectId,
          jasaId: items[0]?.jasaId,
          isJasa: true,
          isBorongan: effectiveBorongan,
          kategoriPO: 'JASA',
          tanggal: editingPo.tanggal || new Date().toISOString(),
          caraPembayaran: editingPo.caraPembayaran || undefined,
          subTotal: totalAll,
          grandTotal: totalAll,
          keterangan:
            editingPo.keterangan ||
            (effectiveBorongan ? 'PO Borongan Per Baris dari RAP' : 'Dibuat otomatis dari RAP'),
          items: payloadItems,
        };
        await poService.updatePO(editingPo.id, payload);
        toast.success(effectiveBorongan ? 'PO Borongan berhasil diperbarui' : 'PO Jasa berhasil diperbarui');
        onSuccess();
        return;
      }

      const grouped = items.reduce((acc, item) => {
        if (!acc[item.jasaId]) acc[item.jasaId] = [];
        acc[item.jasaId].push(item);
        return acc;
      }, {});

      const promises = Object.keys(grouped).map((jasaId) => {
        const groupItems = grouped[jasaId];
        const payloadItems = buildPayloadItems(groupItems);
        const totalGroup = payloadItems.reduce((sum, it) => sum + Number(it.total || 0), 0);
        const payload = {
          projectId,
          jasaId,
          isJasa: true,
          isBorongan: effectiveBorongan,
          kategoriPO: 'JASA',
          tanggal: new Date().toISOString(),
          subTotal: totalGroup,
          grandTotal: totalGroup,
          keterangan: effectiveBorongan ? 'PO Borongan Per Baris dari RAP' : 'Dibuat otomatis dari RAP',
          items: payloadItems,
        };
        return poService.createPO(payload);
      });

      await Promise.all(promises);
      toast.success(effectiveBorongan ? 'PO Borongan Per Baris berhasil dibuat' : 'PO Jasa berhasil dibuat');
      onSuccess();
    } catch (e) {
      toast.error(e?.message || 'Terjadi kesalahan saat menyimpan PO');
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} style={{ maxWidth: '1120px' }}>
        <div className={styles.modalHeader}>
          <div className="flex items-center gap-2">
            <h2 className={styles.modalTitle}>
              {editingPo
                ? `EDIT ${effectiveBorongan ? 'PO BORONGAN' : 'PO JASA'} (${editingPo.poNumber || ''})`
                : effectiveBorongan
                  ? 'BUAT PO PER BARIS (BORONGAN JASA + MATERIAL)'
                  : 'BUAT PO JASA'}
            </h2>
          </div>
          <button onClick={onClose} className={styles.closeBtn} disabled={loading}>
            <X size={24} />
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className="bg-yellow-500/10 border border-yellow-500/20 text-yellow-400 p-3 rounded text-sm mb-4 flex items-start gap-2">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <div>
              <strong>{effectiveBorongan ? 'Informasi PO Borongan (Jasa + Material)' : 'Informasi PO Jasa'}</strong>
              <p style={{ marginTop: 2 }}>
                {effectiveBorongan
                  ? 'Semua komponen Material & Upah pada baris terpilih otomatis terkunci di PO Material (tidak bisa dibeli terpisah). Input harga deal per baris; selisih Over/Under dibandingkan langsung ke Total RAP baris. Gunakan tombol "Ganti ke LS" bila kontrak disepakati Lump Sum.'
                  : isBulkSingleJasa
                    ? `Pilih satu "Nama Jasa" untuk seluruh item terpilih (${items.length} item). Semua baris pekerjaan akan menggunakan jasa yang sama dalam satu dokumen PO.`
                    : 'Pilih "Nama Jasa" untuk baris pekerjaan yang dipilih sebelum menekan tombol Simpan.'}
              </p>
            </div>
          </div>

          <div className={styles.itemsSection}>
            <div className={styles.itemsHeader}>
              {effectiveBorongan ? 'Daftar Baris Pekerjaan (Borongan):' : 'Daftar Item Jasa:'}
            </div>
            <div className={styles.itemsTableWrapper}>
              <table className={styles.itemsTable}>
                <thead>
                  <tr>
                    <th>{effectiveBorongan ? 'Pilih Subcon' : 'Pilih Jasa'}</th>
                    <th>Uraian Pekerjaan</th>
                    <th>{effectiveBorongan ? 'Vol & Satuan' : 'Qty Beli'}</th>
                    {!effectiveBorongan && <th>Satuan</th>}
                    <th>Harga Satuan (Rp)</th>
                    <th>{effectiveBorongan ? 'Harga Deal Baris (Rp)' : 'Subtotal (Rp)'}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, idx) => {
                    const rowTotal = effectiveBorongan && item.totalDeal !== undefined
                      ? Number(item.totalDeal || 0)
                      : Number(item.qtyBeli || 0) * Number(item.harga || 0);
                    const rapTotal = Number(item.rapTotal || Number(item.rapQty || 0) * Number(item.rapPrice || 0));
                    const diffTotal = Math.round(rowTotal - rapTotal);

                    return (
                      <tr key={idx}>
                        {isBulkSingleJasa ? (
                          idx === 0 && (
                            <td
                              rowSpan={items.length}
                              style={{
                                verticalAlign: 'top',
                                backgroundColor: 'rgba(212, 175, 55, 0.03)',
                                minWidth: '180px',
                              }}
                            >
                              <div style={{ position: 'sticky', top: '8px' }}>
                                <select
                                  className={styles.smallInput}
                                  style={{ width: '100%', minWidth: '160px' }}
                                  value={items[0]?.jasaId || ''}
                                  onChange={(e) => handleBulkJasaChange(e.target.value)}
                                >
                                  <option value="">- Pilih Subcon / Jasa -</option>
                                  {jasaList.map((j) => (
                                    <option key={j.id} value={j.id}>{j.nama || j.name}</option>
                                  ))}
                                </select>
                                <div style={{ marginTop: 6, fontSize: '11px', color: '#a89c85' }}>
                                  Diterapkan ke semua {items.length} baris
                                </div>
                              </div>
                            </td>
                          )
                        ) : (
                          <td>
                            <select
                              className={styles.smallInput}
                              style={{ width: '100%', minWidth: '150px' }}
                              value={item.jasaId}
                              onChange={(e) => handleChange(idx, 'jasaId', e.target.value)}
                            >
                              <option value="">- Pilih Subcon / Jasa -</option>
                              {jasaList.map((j) => (
                                <option key={j.id} value={j.id}>{j.nama || j.name}</option>
                              ))}
                            </select>
                          </td>
                        )}
                        <td>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '4px' }}>
                            {item.jobName && (
                              <span style={{ fontSize: '11px', color: '#888', fontWeight: 500 }}>
                                {item.jobName}
                              </span>
                            )}
                            {(item.workCategoryCode || item.parentWorkCategoryCode) && (
                              <span
                                style={labelUtamaSmStyle}
                                title={item.workCategoryName || item.parentWorkCategoryName}
                              >
                                {item.workCategoryCode || item.parentWorkCategoryCode}
                              </span>
                            )}
                            {(item.workSubCategoryCode || item.parentWorkSubCategoryCode) && (
                              <span
                                style={subLabelSmStyle}
                                title={item.workSubCategoryName || item.parentWorkSubCategoryName}
                              >
                                {item.workSubCategoryCode || item.parentWorkSubCategoryCode}
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 600, color: '#f1f5f9' }}>{item.itemName}</span>
                            {effectiveBorongan && (
                              <span
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  padding: '1px 6px',
                                  borderRadius: '4px',
                                  background: 'rgba(168, 85, 247, 0.18)',
                                  color: '#d8b4fe',
                                  border: '1px solid rgba(168, 85, 247, 0.4)',
                                }}
                              >
                                BORONGAN
                              </span>
                            )}
                          </div>
                          {effectiveBorongan ? (
                            <div style={{ marginTop: 4, fontSize: 11, color: '#9ca3af' }}>
                              RAP Baris: {fmtNum(item.originalQty || item.rapQty)} {item.originalUnit || item.unit} · Total RAP: <strong style={{ color: '#d4af37' }}>{fmtRp(rapTotal)}</strong>
                              {item.bundledComponents?.length > 0 && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 8, color: '#93c5fd' }}>
                                  <Layers size={11} />
                                  {item.bundledComponents.filter((c) => c.section !== 'UPAH').length} material &amp; {item.bundledComponents.filter((c) => c.section === 'UPAH').length} upah
                                </span>
                              )}
                            </div>
                          ) : (
                            <div style={{ marginTop: 4, fontSize: 11, color: '#888' }}>
                              RAP Qty: {fmtNum(item.rapQty)} | Harga: Rp {Number(item.rapPrice).toLocaleString('id-ID')}
                            </div>
                          )}
                        </td>
                        <td>
                          {effectiveBorongan ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 135 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <input
                                  type="number"
                                  className={styles.smallInput}
                                  style={{ width: '74px' }}
                                  value={item.qtyBeli}
                                  disabled={item.isLumpSum}
                                  onChange={(e) => handleChange(idx, 'qtyBeli', e.target.value)}
                                />
                                <span style={{ fontWeight: 700, fontSize: 12, color: item.isLumpSum ? '#fcd34d' : '#e5e7eb' }}>
                                  {item.unit}
                                </span>
                              </div>
                              {item.isLumpSum && (
                                <span style={{ fontSize: 10, color: '#fcd34d' }}>
                                  Penanda LS (eks {fmtNum(item.originalQty || item.rapQty)} {item.originalUnit})
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleToggleLumpSum(idx)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: 4,
                                  padding: '3px 8px',
                                  borderRadius: 4,
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  border: item.isLumpSum
                                    ? '1px solid rgba(251, 191, 36, 0.5)'
                                    : '1px solid rgba(96, 165, 250, 0.45)',
                                  background: item.isLumpSum
                                    ? 'rgba(251, 191, 36, 0.12)'
                                    : 'rgba(59, 130, 246, 0.12)',
                                  color: item.isLumpSum ? '#fcd34d' : '#93c5fd',
                                }}
                              >
                                <RefreshCw size={10} />
                                {item.isLumpSum ? `Kembalikan ke ${item.originalUnit || 'RAB'}` : 'Ganti ke LS'}
                              </button>
                            </div>
                          ) : (
                            <>
                              <input
                                type="number"
                                className={styles.smallInput}
                                style={{ width: '80px' }}
                                value={item.qtyBeli}
                                onChange={(e) => handleChange(idx, 'qtyBeli', e.target.value)}
                              />
                              {item.rapQty > 0 && (
                                <div style={{ marginTop: '4px', fontSize: '11px', textAlign: 'center' }}>
                                  {(() => {
                                    const diff = Math.round((Number(item.qtyBeli) - Number(item.rapQty)) * 100) / 100;
                                    if (Math.abs(diff) < 0.01) return <span style={{ color: '#888' }}>Sesuai RAP</span>;
                                    if (diff >= 0.01) return <span style={{ color: '#ef4444' }}>▲ Over {fmtNum(diff)}</span>;
                                    return <span style={{ color: '#22c55e' }}>▼ Under {fmtNum(Math.abs(diff))}</span>;
                                  })()}
                                </div>
                              )}
                            </>
                          )}
                        </td>
                        {!effectiveBorongan && <td>{item.unit}</td>}
                        <td>
                          <input
                            type="number"
                            className={styles.smallInput}
                            style={{ width: '125px' }}
                            value={item.harga}
                            disabled={effectiveBorongan && item.isLumpSum}
                            onChange={(e) => handleChange(idx, 'harga', e.target.value)}
                          />
                          {!effectiveBorongan && item.rapPrice > 0 && (
                            <div style={{ marginTop: '4px', fontSize: '11px', textAlign: 'center' }}>
                              {(() => {
                                const diff = Number(item.harga) - Number(item.rapPrice);
                                if (diff === 0) return <span style={{ color: '#888' }}>Sesuai RAP</span>;
                                if (diff > 0) return <span style={{ color: '#ef4444' }}>▲ Over {fmtRp(diff)}</span>;
                                return <span style={{ color: '#22c55e' }}>▼ Hemat {fmtRp(Math.abs(diff))}</span>;
                              })()}
                            </div>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {effectiveBorongan ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                              <input
                                type="number"
                                className={styles.smallInput}
                                style={{ width: '145px', textAlign: 'right', fontWeight: 700, color: '#facc15' }}
                                value={item.totalDeal}
                                onChange={(e) => handleTotalDealChange(idx, e.target.value)}
                              />
                              {rapTotal > 0 && (
                                <div style={{ fontSize: '11px', fontWeight: 600 }}>
                                  {diffTotal === 0 ? (
                                    <span style={{ color: '#888' }}>Sesuai RAP</span>
                                  ) : diffTotal > 0 ? (
                                    <span style={{ color: '#ef4444' }}>▲ Over RAP +{fmtRp(diffTotal)}</span>
                                  ) : (
                                    <span style={{ color: '#22c55e' }}>▼ Under / Hemat {fmtRp(Math.abs(diffTotal))}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            fmtRp(rowTotal)
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={effectiveBorongan ? 4 : 5} style={{ textAlign: 'right', padding: '12px', color: '#888' }}>
                      Total Keseluruhan :
                    </td>
                    <td style={{ textAlign: 'right', padding: '12px', color: '#e5e5e5', fontWeight: 'bold' }}>
                      {fmtRp(calculateTotal())}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>

        <div className={styles.modalFooter}>
          <button onClick={onClose} className={styles.cancelBtn} disabled={loading}>Batal</button>
          <button onClick={handleSimpan} className={styles.saveBtn} disabled={loading}>
            <Save size={18} />
            {loading ? 'Menyimpan...' : effectiveBorongan ? 'Simpan PO Borongan' : 'Simpan PO Jasa'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default POJasaModal;
