import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, Eye, FileDown, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { toast, confirmDialog } from '../components/ToastHost';
import { designQuotationService } from '../services/designQuotationService';
import { buildDocumentFilename } from '../services/authenticatedDocumentService';
import { useDesignQuotations } from '../hooks/useDesignQuotations';
import styles from '../styles/DataSurvey.module.css';

const today = () => new Date().toISOString().slice(0, 10);

const money = (value) => `Rp ${Math.round(Number(value) || 0).toLocaleString('id-ID')}`;
const number = (value) => Number(value || 0).toLocaleString('id-ID', {
  maximumFractionDigits: 2,
});

const formatInputNumber = (val) => {
  if (val === '' || val === null || val === undefined) return '';
  const digits = String(val).replace(/[^0-9]/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('id-ID');
};

const parseInputDigits = (val) => {
  if (!val) return '';
  return String(val).replace(/[^0-9]/g, '');
};

const toRoundedInputDigits = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '';
  return String(Math.round(num));
};

const surveyMetrics = (survey) => (survey?.areas || []).reduce(
  (totalAcc, area) => {
    const areaStats = (area.dimensions || []).reduce(
      (dimAcc, dimension) => ({
        area: dimAcc.area + (Number(dimension.luasan) || 0),
        unitCount: dimAcc.unitCount + (Number(dimension.unit) || 0),
      }),
      { area: 0, unitCount: 0 },
    );
    return {
      area: totalAcc.area + areaStats.area,
      unitCount: totalAcc.unitCount + areaStats.unitCount,
    };
  },
  { area: 0, unitCount: 0 },
);

const formatSurveyLabel = (survey) => {
  const dateLabel = new Date(survey.surveyDate).toLocaleDateString('id-ID');
  const parts = [];
  if (survey.calculatedVolume > 0) parts.push(`${number(survey.calculatedVolume)} m²`);
  if (survey.calculatedUnits > 0) parts.push(`${number(survey.calculatedUnits)} unit`);
  if (parts.length === 0) parts.push('0 m²');
  return `${dateLabel} — ${parts.join(' · ')}`;
};

const quotationTotal = (quotation) => {
  const subtotal = (Number(quotation.item3dVolume) || 0) * (Number(quotation.item3dPrice) || 0)
    + (Number(quotation.item2dVolume) || 0) * (Number(quotation.item2dPrice) || 0)
    + (Number(quotation.unitCount) || 0) * (Number(quotation.unitPrice) || 0);
  return Math.max(0, subtotal - (Number(quotation.discount) || 0));
};

function DesignQuotationTab({ projectId, surveys = [], projectName = '' }) {
  const { quotations, loading, error, refresh, createQuotation, updateQuotation, removeQuotation } = useDesignQuotations(projectId);
  const [surveyId, setSurveyId] = useState('');
  const [volume, setVolume] = useState('');
  const [price3d, setPrice3d] = useState('');
  const [price2d, setPrice2d] = useState('');
  const [unitCount, setUnitCount] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [manualUnitOpen, setManualUnitOpen] = useState(false);
  const [discount, setDiscount] = useState('0');
  const [quotationDate, setQuotationDate] = useState(today());
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const surveysWithVolume = useMemo(
    () => surveys.map((survey) => {
      const metrics = surveyMetrics(survey);
      return {
        ...survey,
        calculatedVolume: metrics.area,
        calculatedUnits: metrics.unitCount,
      };
    }),
    [surveys],
  );

  useEffect(() => {
    // Saat mengubah penawaran lama, isian form mengikuti data penawaran itu,
    // jangan ditimpa survey pertama.
    if (editingId) return;
    if (!surveysWithVolume.length) {
      setSurveyId('');
      setVolume('');
      setUnitCount('');
      return;
    }
    const current = surveysWithVolume.find((survey) => survey.id === surveyId);
    if (!current) {
      const first = surveysWithVolume[0];
      setSurveyId(first.id);
      setVolume(first.calculatedVolume > 0 ? String(first.calculatedVolume) : '');
      setUnitCount(first.calculatedUnits > 0 ? String(first.calculatedUnits) : '');
    }
  }, [surveysWithVolume, surveyId, editingId]);

  const selectedSurvey = surveysWithVolume.find((survey) => survey.id === surveyId);
  const activeVolume = Number(volume) || 0;
  const activeUnitCount = Number(unitCount) || 0;
  const showAreaPricing = activeVolume > 0 || activeUnitCount <= 0;
  const showUnitSection = manualUnitOpen || activeUnitCount > 0 || (selectedSurvey?.calculatedUnits || 0) > 0;

  const previewSubtotal = activeVolume * (Number(price3d) || 0)
    + activeVolume * (Number(price2d) || 0)
    + activeUnitCount * (Number(unitPrice) || 0);
  const previewTotal = Math.max(0, previewSubtotal - (Number(discount) || 0));

  const handleSurveyChange = (event) => {
    const nextId = event.target.value;
    const nextSurvey = surveysWithVolume.find((survey) => survey.id === nextId);
    setSurveyId(nextId);
    setVolume(nextSurvey?.calculatedVolume > 0 ? String(nextSurvey.calculatedVolume) : '');
    setUnitCount(nextSurvey?.calculatedUnits > 0 ? String(nextSurvey.calculatedUnits) : '');
    if (!nextSurvey || (nextSurvey.calculatedUnits || 0) <= 0) {
      setUnitPrice('');
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setPrice3d('');
    setPrice2d('');
    setUnitPrice('');
    setManualUnitOpen(false);
    setDiscount('0');
    setQuotationDate(today());
    const first = surveysWithVolume[0];
    setSurveyId(first?.id || '');
    setVolume(first && first.calculatedVolume > 0 ? String(first.calculatedVolume) : '');
    setUnitCount(first && first.calculatedUnits > 0 ? String(first.calculatedUnits) : '');
  };

  const startEdit = (quotation) => {
    setEditingId(quotation.id);
    setSurveyId(quotation.surveyReportId || '');
    setVolume(Number(quotation.item3dVolume) > 0 ? String(Number(quotation.item3dVolume)) : '');
    setPrice3d(toRoundedInputDigits(quotation.item3dPrice));
    setPrice2d(toRoundedInputDigits(quotation.item2dPrice));
    const qUnitCount = Number(quotation.unitCount) || 0;
    setUnitCount(qUnitCount > 0 ? String(qUnitCount) : '');
    setUnitPrice(toRoundedInputDigits(quotation.unitPrice));
    setManualUnitOpen(qUnitCount > 0);
    setDiscount(toRoundedInputDigits(quotation.discount) || '0');
    setQuotationDate(new Date(quotation.quotationDate).toISOString().slice(0, 10));
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDelete = async (quotation) => {
    if (typeof window !== 'undefined' && !(await confirmDialog(`Hapus penawaran desain tanggal ${new Date(quotation.quotationDate).toLocaleDateString('id-ID')}? Tindakan ini permanen.`))) return;
    setDeletingId(quotation.id);
    try {
      await removeQuotation(quotation.id);
      toast.success('Penawaran desain dihapus.');
      if (editingId === quotation.id) resetForm();
    } catch (err) {
      toast.error(err.message || 'Gagal menghapus penawaran desain.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    if (!projectId || (activeVolume <= 0 && activeUnitCount <= 0)) {
      toast.error('Pilih survey dengan luasan/unit atau isi volume/unit manual.');
      return;
    }
    if (activeVolume > 0 && ((Number(price3d) || 0) <= 0 || (Number(price2d) || 0) <= 0)) {
      toast.error('Harga Design 3D dan DED per m² harus diisi.');
      return;
    }
    if (activeUnitCount > 0 && (Number(unitPrice) || 0) <= 0) {
      toast.error('Harga per unit harus diisi.');
      return;
    }

    const payload = {
      surveyReportId: surveyId || null,
      volume: activeVolume,
      item3dPrice: activeVolume > 0 ? Number(price3d) : 0,
      item2dPrice: activeVolume > 0 ? Number(price2d) : 0,
      unitCount: activeUnitCount,
      unitPrice: activeUnitCount > 0 ? Number(unitPrice) : 0,
      discount: Number(discount) || 0,
      quotationDate: quotationDate || undefined,
    };

    setSaving(true);
    try {
      if (editingId) {
        await updateQuotation(editingId, payload);
        toast.success('Penawaran desain diperbarui.');
      } else {
        await createQuotation(payload);
        toast.success('Penawaran desain berhasil dibuat.');
      }
      resetForm();
    } catch (err) {
      toast.error(err.message || (editingId ? 'Gagal mengubah penawaran desain.' : 'Gagal membuat penawaran desain.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.quotationLayout}>
      <form className={styles.quotationForm} onSubmit={handleCreate}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            <div className={styles.titleAccent} />
            <div>
              <h3>{editingId ? 'Ubah Penawaran Desain' : 'Buat Penawaran Desain'}</h3>
              <p className={styles.quotationHint}>{projectName || 'Project terpilih'}</p>
            </div>
          </div>
          <button
            type="button"
            className={styles.btnOutline}
            onClick={() => {
              if (showUnitSection) {
                setManualUnitOpen(false);
                setUnitCount('');
                setUnitPrice('');
              } else {
                setManualUnitOpen(true);
              }
            }}
            style={{ padding: '6px 12px', fontSize: '0.76rem' }}
          >
            {showUnitSection ? 'Sembunyikan Item Unit' : '+ Tambah Item Unit'}
          </button>
        </div>

        <div className={styles.quotationFieldGrid}>
          <label className={styles.quotationField}>
            <span>Sumber Data Survey</span>
            <select value={surveyId} onChange={handleSurveyChange}>
              <option value="">Input volume / unit manual</option>
              {surveysWithVolume.map((survey) => (
                <option key={survey.id} value={survey.id}>
                  {formatSurveyLabel(survey)}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.quotationField}>
            <span>Volume Desain (m²)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={volume}
              onChange={(event) => setVolume(event.target.value)}
              placeholder="Otomatis dari survey (0 jika unit saja)"
            />
            {selectedSurvey && (
              <small>Terbaca dari {selectedSurvey.areas?.length || 0} area survey.</small>
            )}
          </label>

          {showAreaPricing && (
            <>
              <label className={styles.quotationField}>
                <span>Harga Design 3D / m²</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatInputNumber(price3d)}
                  onChange={(event) => setPrice3d(parseInputDigits(event.target.value))}
                  placeholder="Rp 0"
                  required={activeVolume > 0}
                />
              </label>

              <label className={styles.quotationField}>
                <span>Harga DED / m²</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatInputNumber(price2d)}
                  onChange={(event) => setPrice2d(parseInputDigits(event.target.value))}
                  placeholder="Rp 0"
                  required={activeVolume > 0}
                />
              </label>
            </>
          )}

          {showUnitSection && (
            <>
              <label className={styles.quotationField}>
                <span>Jumlah Unit</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={unitCount}
                  onChange={(event) => setUnitCount(event.target.value)}
                  placeholder="0"
                />
                {selectedSurvey && selectedSurvey.calculatedUnits > 0 && (
                  <small>Terbaca {number(selectedSurvey.calculatedUnits)} unit dari survey.</small>
                )}
              </label>

              <label className={styles.quotationField}>
                <span>Harga / Unit</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatInputNumber(unitPrice)}
                  onChange={(event) => setUnitPrice(parseInputDigits(event.target.value))}
                  placeholder="Rp 0"
                  required={activeUnitCount > 0}
                />
              </label>
            </>
          )}

          <label className={styles.quotationField}>
            <span>Diskon Nominal</span>
            <input
              type="text"
              inputMode="numeric"
              value={formatInputNumber(discount)}
              onChange={(event) => setDiscount(parseInputDigits(event.target.value) || '0')}
              placeholder="Rp 0"
            />
          </label>

          <label className={styles.quotationField}>
            <span>Tanggal Penawaran</span>
            <input type="date" value={quotationDate} onChange={(event) => setQuotationDate(event.target.value)} required />
          </label>
        </div>

        <div className={styles.quotationPreview}>
          <div>
            <span>Volume / Unit</span>
            <strong>
              {activeVolume > 0 && activeUnitCount > 0
                ? `${number(activeVolume)} m² · ${number(activeUnitCount)} unit`
                : activeUnitCount > 0
                  ? `${number(activeUnitCount)} unit`
                  : `${number(activeVolume)} m²`}
            </strong>
          </div>
          <div><span>Subtotal</span><strong>{money(previewSubtotal)}</strong></div>
          <div className={styles.quotationGrandTotal}><span>Total Penawaran</span><strong>{money(previewTotal)}</strong></div>
        </div>

        <div className={styles.quotationOutputNote}>
          <Calculator size={16} /> Output: <strong>Design 3D</strong> dan <strong>DED (Gambar 2D)</strong>. Tidak ada spesifikasi material konstruksi.
        </div>

        <div className={styles.actionsCell} style={{ marginTop: 4 }}>
          <button className={styles.btnGold} type="submit" disabled={saving || !projectId}>
            <Plus size={16} /> {saving ? 'Menyimpan...' : editingId ? 'Perbarui Penawaran' : 'Buat Penawaran'}
          </button>
          {editingId && (
            <button className={styles.btnIcon} type="button" onClick={resetForm} disabled={saving}>
              <X size={15} /> Batalkan perubahan
            </button>
          )}
        </div>
      </form>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitle}>
            <div className={styles.titleAccent} />
            <h3>Riwayat Penawaran Desain</h3>
          </div>
          <button className={styles.btnOutline} type="button" onClick={refresh} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {error ? <p className={styles.quotationError}>{error}</p> : null}
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>TANGGAL</th><th>VOLUME</th><th>UNIT</th><th>HARGA 3D</th><th>HARGA DED</th><th>HARGA / UNIT</th><th>TOTAL</th><th>AKSI</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className={styles.noData}>Memuat penawaran...</td></tr>
              ) : quotations.length === 0 ? (
                <tr><td colSpan={8} className={styles.noData}>Belum ada penawaran desain.</td></tr>
              ) : quotations.map((quotation) => (
                <tr key={quotation.id} style={editingId === quotation.id ? { background: 'rgba(201,162,75,0.08)' } : undefined}>
                  <td>{new Date(quotation.quotationDate).toLocaleDateString('id-ID')}</td>
                  <td>{Number(quotation.item3dVolume) > 0 ? `${number(quotation.item3dVolume)} m²` : '-'}</td>
                  <td>{Number(quotation.unitCount) > 0 ? `${number(quotation.unitCount)} unit` : '-'}</td>
                  <td>{Number(quotation.item3dVolume) > 0 ? money(quotation.item3dPrice) : '-'}</td>
                  <td>{Number(quotation.item2dVolume) > 0 ? money(quotation.item2dPrice) : '-'}</td>
                  <td>{Number(quotation.unitCount) > 0 ? money(quotation.unitPrice) : '-'}</td>
                  <td style={{ color: '#e8c874', fontWeight: 700 }}>{money(quotationTotal(quotation))}</td>
                  <td><div className={styles.actionsCell}>
                    <button
                      type="button"
                      className={styles.btnIcon}
                      onClick={async () => {
                        try {
                          await designQuotationService.openPdfView(quotation.id);
                        } catch (err) {
                          toast.error(err.message);
                        }
                      }}
                    >
                      <Eye size={14} /> PDF
                    </button>
                    <button
                      type="button"
                      className={styles.btnGold}
                      onClick={async () => {
                        try {
                          await designQuotationService.downloadPdf(
                            quotation.id,
                            buildDocumentFilename('Penawaran_Desain', projectName || 'Project', quotation.quotationDate),
                          );
                        } catch (err) {
                          toast.error(err.message);
                        }
                      }}
                      style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                    >
                      <FileDown size={13} /> Unduh
                    </button>
                    <button type="button" className={styles.btnIcon} onClick={() => startEdit(quotation)}><Pencil size={14} /> Ubah</button>
                    <button type="button" className={styles.btnDanger} onClick={() => handleDelete(quotation)} disabled={deletingId === quotation.id}><Trash2 size={14} /> {deletingId === quotation.id ? 'Menghapus...' : 'Hapus'}</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default DesignQuotationTab;
