import React from 'react';
import { formatCurrency, formatNumber, formatPercent, formatDate } from '../services/utils';
import { formatDateDisplay } from './DateInputDDMMYYYY';
import { Camera, ExternalLink, Image, Save, X } from 'lucide-react';

const DISCIPLINE_BADGE = { INTERIOR: '#a0522d', SIPIL: '#4682b4', GENERAL: '#666' };

function buildPhotoFullUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${(import.meta.env.VITE_API_URL || '').replace(/\/$/, '')}${url}`;
}

function getStatusClassSuffix(status) {
  return (status || '').toLowerCase().replace(/[()\s]+/g, '-').replace(/^-+|-+$/g, '');
}

function renderCategoryBadges(item, showEmptyDash = true) {
  const catCode = item.workCategoryCode || item.discipline;
  const subLabel =
    item.workSubCategoryCode ||
    item.workSubCategoryName ||
    item.workSubCategory?.code ||
    item.workSubCategory?.name;
  const hasAny =
    (catCode && catCode !== 'GENERAL') ||
    (subLabel && !item.hasChildren) ||
    item.isByOwner ||
    item.isStip;

  if (!hasAny) {
    return showEmptyDash ? '-' : null;
  }

  return (
    <>
      {catCode && catCode !== 'GENERAL' && (
        <span
          style={{
            fontSize: '9px',
            textTransform: 'uppercase',
            padding: '2px 6px',
            borderRadius: '4px',
            background: DISCIPLINE_BADGE[catCode] || '#666',
            color: '#fff',
            fontWeight: 600,
          }}
        >
          {catCode}
        </span>
      )}
      {subLabel && !item.hasChildren && (
        <span
          style={{
            fontSize: '9px',
            padding: '2px 6px',
            borderRadius: '4px',
            background: '#23201b',
            color: '#d4af37',
            border: '1px solid #4a4231',
            fontWeight: 600,
          }}
          title={`Sub Label: ${item.workSubCategoryName || item.workSubCategoryCode || item.workSubCategory?.name || item.workSubCategory?.code}`}
        >
          {subLabel}
        </span>
      )}
      {item.isByOwner && <span className="tsp-owner-tag">By Owner</span>}
      {item.isStip && <span className="tsp-stip-tag">Stip</span>}
    </>
  );
}

function renderItemTags(item, readOnly) {
  if (item.hasChildren) {
    return <span className="jo-tag jo-tag-parent">Parent</span>;
  }
  return (
    <>
      {item.rowTimingMode === 'EARLY' && (
        <span
          className="jo-tag jo-tag-early"
          title={`Dikerjakan sebelum jadwal TS (${formatDateDisplay(item.startDate)} s/d ${formatDateDisplay(item.endDate)})`}
        >
          Lebih Awal
        </span>
      )}
      {item.rowTimingMode !== 'EARLY' && item.isEarly && (
        <span
          className="jo-tag jo-tag-early"
          title={`Mulai dikerjakan lebih awal pada ${formatDateDisplay(item.firstProgressDate)}`}
        >
          Mulai Lebih Awal
        </span>
      )}
      {item.isCompletedLate && (
        <span
          className="jo-tag jo-tag-completed-late"
          title={`Selesai 100% melewati batas TS (${formatDateDisplay(item.endDate)})`}
        >
          Selesai (Telat)
        </span>
      )}
      {!item.isCompletedLate &&
        (item.isActiveLate || item.rowTimingMode === 'LATE') &&
        (Number(item.rekapProgress) || 0) < 100 && (
          <span
            className="jo-tag jo-tag-late"
            title={`Melewati batas akhir TS (${formatDateDisplay(item.endDate)})`}
          >
            Telat
          </span>
        )}
      {!item.hasSchedule && (
        <span className="jo-tag jo-tag-unscheduled">Belum Dijadwalkan</span>
      )}
      {readOnly && item.progressSource === 'SUBCON' && (
        <span className="jo-tag jo-tag-source-subcon" title="Progress & foto disinkronkan dari Join Opname Subcon">
          JO Subcon
        </span>
      )}
      {readOnly && item.progressSource === 'LEGACY_CLIENT' && (
        <span className="jo-tag jo-tag-source-legacy" title="Data historis Join Opname Client sebelum migrasi ke JO Subcon">
          Data Lama
        </span>
      )}
      {readOnly && item.progressSource === 'NON_SUBCON' && (
        <span className="jo-tag jo-tag-source-nonsubcon" title="Pekerjaan Non-Subcon / Internal">
          Non-Subcon
        </span>
      )}
    </>
  );
}

export default function JoinOpnameTable({
  groupedItems,
  progressInputs,
  busyItems = {},
  selectedDate,
  handleProgressChange,
  handleFileChange,
  handleRemovePendingFile,
  handleDeletePhoto,
  handleRemoveManualEarlyItem,
  handleSaveProgress,
  priceLabel = 'Nilai RAP',
  getRowId = (item) => item.rabItemId,
  getRowPrice = (item) => item.rapTotalPrice ?? item.rabTotalPrice,
  showSubconMeta = false,
  readOnly = false,
  searchQuery = '',
}) {
  const [previewPhotoUrl, setPreviewPhotoUrl] = React.useState(null);

  if (!groupedItems || groupedItems.length === 0) {
    const trimmedSearch = String(searchQuery || '').trim();
    return (
      <div className="jo-table-empty">
        {trimmedSearch ? (
          <>
            Tidak ada pekerjaan yang cocok dengan pencarian{' '}
            <strong>&ldquo;{trimmedSearch}&rdquo;</strong>.
          </>
        ) : readOnly ? (
          'Tidak ada pekerjaan terjadwal atau beraktivitas pada tanggal ini.'
        ) : (
          <>
            Tidak ada pekerjaan terjadwal atau telat pada tanggal ini. Gunakan tombol{' '}
            <strong>Input Lebih Awal</strong> jika ada pekerjaan yang dimulai sebelum jadwal TS.
          </>
        )}
      </div>
    );
  }

  const renderPhotoChips = (item, photos, { allowDelete }) => {
    if (!photos || photos.length === 0) return null;
    return (
      <div className="jo-photo-list">
        {photos.map((url, i) => {
          const fullUrl = buildPhotoFullUrl(url);
          return (
            <div key={`${url}-${i}`} className="jo-photo-chip">
              <button
                type="button"
                onClick={() => setPreviewPhotoUrl(fullUrl)}
                className="jo-btn jo-btn-secondary jo-photo-link"
                title={`Lihat Foto ${i + 1}`}
              >
                <Image size={12} />
                Foto {i + 1}
              </button>
              {allowDelete && (
                <button
                  type="button"
                  className="jo-photo-delete-btn"
                  onClick={() => handleDeletePhoto?.(item, url)}
                  disabled={!!busyItems[getRowId(item)]}
                  title={`Hapus Foto ${i + 1}`}
                  aria-label={`Hapus Foto ${i + 1}`}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderPendingChips = (rowId, pendingFiles, busy) => {
    if (!pendingFiles || pendingFiles.length === 0) return null;
    return (
      <div className="jo-photo-list">
        {pendingFiles.map((file, i) => (
          <div key={`${file.name}-${file.size}-${i}`} className="jo-photo-chip jo-photo-chip-pending">
            <span className="jo-photo-pending-name" title={file.name}>
              {file.name}
            </span>
            <button
              type="button"
              className="jo-photo-delete-btn"
              onClick={() => handleRemovePendingFile?.(rowId, i)}
              disabled={busy}
              title={`Batal pilih ${file.name}`}
              aria-label={`Batal pilih ${file.name}`}
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
    );
  };

  return (
    <>
      <div className="jo-desktop-table-view">
        <div className="jo-table-wrapper">
          <table className="jo-table">
            <thead>
              <tr>
                <th>Label</th>
                <th>Pekerjaan</th>
                <th>Satuan</th>
                <th>Volume</th>
                <th>{priceLabel}</th>
                <th>Bobot</th>
                <th>Progress Rekap</th>
                <th>Status</th>
                <th className="jo-input-column">Progress {formatDate(selectedDate)}</th>
                {!readOnly && <th>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {groupedItems.map(([groupName, groupItems]) => (
                <React.Fragment key={groupName}>
                  <tr className="jo-group-row">
                    <td colSpan={readOnly ? 9 : 10}>{groupName}</td>
                  </tr>
                  {groupItems.map((item) => {
                    const rowId = getRowId(item);
                    const inputData = progressInputs[rowId] || {
                      percent: '0',
                      files: [],
                      existingPhotoUrls: [],
                    };
                    const pendingFiles = Array.isArray(inputData.files) ? inputData.files : [];
                    const existingPhotos = Array.isArray(inputData.existingPhotoUrls)
                      ? inputData.existingPhotoUrls
                      : [];
                    const busy = !!busyItems[rowId];

                    return (
                      <tr key={rowId}>
                        <td style={{ whiteSpace: 'nowrap', fontWeight: 'bold', fontSize: '10px' }}>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                            {renderCategoryBadges(item, true)}
                          </div>
                        </td>
                        <td className="jo-name-cell">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            {item.isChild && <span style={{ color: '#9ca3af' }}>↳ </span>}
                            <span>{item.name}</span>
                            {renderItemTags(item, readOnly)}
                          </div>
                          {showSubconMeta && !item.hasChildren && (
                            <div className="jo-subcon-meta-row">
                              <span className="jo-subcon-badge">{item.contractorName || '-'}</span>
                              {item.spkNumber && <span className="jo-spk-badge">{item.spkNumber}</span>}
                            </div>
                          )}
                          {!item.hasChildren &&
                            item.hasSchedule &&
                            (item.rowTimingMode === 'EARLY' ||
                              (item.rowTimingMode === 'LATE' && (Number(item.rekapProgress) || 0) < 100)) && (
                              <div className="jo-schedule-hint">
                                {item.rowTimingMode === 'EARLY'
                                  ? `Jadwal TS mulai: ${formatDateDisplay(item.startDate)}`
                                  : `Batas TS berakhir: ${formatDateDisplay(item.endDate)}`}
                              </div>
                            )}
                        </td>
                        <td>{item.hasChildren ? '' : item.paymentUnit || '-'}</td>
                        <td>{item.hasChildren ? '' : formatNumber(item.volume)}</td>
                        <td className="jo-sticky-col jo-col-price">
                          {item.hasChildren ? '' : formatCurrency(getRowPrice(item))}
                        </td>
                        <td>{item.hasChildren ? '' : `${formatPercent(item.weight)}%`}</td>
                        <td>{item.hasChildren ? '' : <strong>{formatPercent(item.rekapProgress)}%</strong>}</td>
                        <td>
                          {!item.hasChildren && (
                            <span className={`jo-status jo-status-${getStatusClassSuffix(item.status)}`}>
                              {item.status}
                            </span>
                          )}
                        </td>
                        <td className="jo-input-cell">
                          {item.hasChildren ? (
                            <span className="jo-muted">Parent</span>
                          ) : readOnly ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                              {(() => {
                                const dailyPercent = Number(inputData.percent || 0);
                                const dailyVol = (dailyPercent / 100) * Number(item.volume || 0);
                                return (
                                  <>
                                    <div className="jo-readonly-progress-line">
                                      <strong className={dailyPercent > 0 ? 'jo-readonly-pct is-active' : 'jo-readonly-pct'}>
                                        {dailyPercent > 0 ? `+${formatPercent(dailyPercent)}%` : '0.00%'}
                                      </strong>
                                      <small className="jo-muted">Vol: {formatNumber(dailyVol)}</small>
                                    </div>
                                    {existingPhotos.length > 0 ? (
                                      renderPhotoChips(item, existingPhotos, { allowDelete: false })
                                    ) : (
                                      <span className="jo-muted" style={{ fontSize: '10px' }}>
                                        Tidak ada foto
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                              <div className="jo-progress-input-wrapper">
                                <input
                                  type="number"
                                  max="100"
                                  step="0.01"
                                  value={inputData.percent}
                                  onChange={(e) => handleProgressChange(rowId, e.target.value)}
                                  disabled={busy}
                                  className="jo-progress-input"
                                />
                                <span>%</span>
                              </div>
                              <input
                                type="file"
                                multiple
                                accept="image/*"
                                onChange={(e) => {
                                  handleFileChange(rowId, e.target.files);
                                  e.target.value = '';
                                }}
                                disabled={busy}
                                style={{ fontSize: '10px' }}
                              />
                              {renderPendingChips(rowId, pendingFiles, busy)}
                              {renderPhotoChips(item, existingPhotos, { allowDelete: true })}
                            </div>
                          )}
                        </td>
                        {!readOnly && (
                          <td>
                            {!item.hasChildren && (
                              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                <button
                                  type="button"
                                  className="jo-btn jo-btn-save"
                                  onClick={() => handleSaveProgress(item)}
                                  disabled={busy}
                                  title="Simpan"
                                  style={{ padding: '6px' }}
                                >
                                  {busy ? '...' : <Save size={14} />}
                                </button>
                                {item.isManualEarly && handleRemoveManualEarlyItem && (
                                  <button
                                    type="button"
                                    className="jo-btn jo-btn-secondary"
                                    onClick={() => handleRemoveManualEarlyItem(rowId)}
                                    disabled={busy}
                                    title="Hapus dari daftar input hari ini"
                                    style={{ padding: '6px', minHeight: 0 }}
                                  >
                                    <X size={14} />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="jo-mobile-card-list">
        {groupedItems.map(([groupName, groupItems]) => (
          <div key={`m-grp-${groupName}`} className="jo-mobile-group">
            <div className="jo-mobile-group-header">{groupName}</div>
            {groupItems.map((item) => {
              const rowId = getRowId(item);
              const inputData = progressInputs[rowId] || {
                percent: '0',
                files: [],
                existingPhotoUrls: [],
              };
              const pendingFiles = Array.isArray(inputData.files) ? inputData.files : [];
              const existingPhotos = Array.isArray(inputData.existingPhotoUrls)
                ? inputData.existingPhotoUrls
                : [];
              const busy = !!busyItems[rowId];

              if (item.hasChildren) {
                return (
                  <div key={`m-${rowId}`} className="jo-mobile-parent-card">
                    <span>{item.name}</span>
                    <span className="jo-tag jo-tag-parent">Parent</span>
                  </div>
                );
              }

              const dailyPercent = Number(inputData.percent || 0);
              const dailyVol = (dailyPercent / 100) * Number(item.volume || 0);
              const rekapPct = Math.min(100, Math.max(0, Number(item.rekapProgress) || 0));

              return (
                <div key={`m-${rowId}`} className="jo-mobile-card">
                  <div className="jo-mobile-card-top">
                    <div className="jo-mobile-card-badges">{renderCategoryBadges(item, false)}</div>
                    <span className={`jo-status jo-status-${getStatusClassSuffix(item.status)}`}>
                      {item.status}
                    </span>
                  </div>

                  <div className="jo-mobile-card-title">
                    {item.isChild && <span style={{ color: '#9ca3af' }}>↳ </span>}
                    <span>{item.name}</span>
                  </div>

                  <div className="jo-mobile-card-tags">{renderItemTags(item, readOnly)}</div>

                  {showSubconMeta && (
                    <div className="jo-subcon-meta-row">
                      <span className="jo-subcon-badge">{item.contractorName || '-'}</span>
                      {item.spkNumber && <span className="jo-spk-badge">{item.spkNumber}</span>}
                    </div>
                  )}

                  {item.hasSchedule &&
                    (item.rowTimingMode === 'EARLY' ||
                      (item.rowTimingMode === 'LATE' && rekapPct < 100)) && (
                      <div className="jo-schedule-hint">
                        {item.rowTimingMode === 'EARLY'
                          ? `Jadwal TS mulai: ${formatDateDisplay(item.startDate)}`
                          : `Batas TS berakhir: ${formatDateDisplay(item.endDate)}`}
                      </div>
                    )}

                  <div className="jo-mobile-metrics">
                    <div className="jo-mobile-metric">
                      <span>Volume</span>
                      <strong>
                        {formatNumber(item.volume)} {item.paymentUnit || '-'}
                      </strong>
                    </div>
                    <div className="jo-mobile-metric">
                      <span>{priceLabel}</span>
                      <strong>{formatCurrency(getRowPrice(item))}</strong>
                    </div>
                    <div className="jo-mobile-metric">
                      <span>Bobot</span>
                      <strong>{formatPercent(item.weight)}%</strong>
                    </div>
                    <div className="jo-mobile-metric">
                      <span>Rekap</span>
                      <strong style={{ color: '#d4af37' }}>{formatPercent(rekapPct)}%</strong>
                      <div className="jo-accum-progress-track is-mini">
                        <div className="jo-accum-progress-bar" style={{ width: `${rekapPct}%` }} />
                      </div>
                    </div>
                  </div>

                  <div className="jo-mobile-card-progress">
                    <div className="jo-mobile-progress-label">
                      Progress {formatDate(selectedDate)}
                    </div>

                    {readOnly ? (
                      <>
                        <div className="jo-readonly-progress-line">
                          <strong className={dailyPercent > 0 ? 'jo-readonly-pct is-active' : 'jo-readonly-pct'}>
                            {dailyPercent > 0 ? `+${formatPercent(dailyPercent)}%` : '0.00%'}
                          </strong>
                          <small className="jo-muted">Vol: {formatNumber(dailyVol)}</small>
                        </div>
                        {existingPhotos.length > 0 ? (
                          renderPhotoChips(item, existingPhotos, { allowDelete: false })
                        ) : (
                          <span className="jo-muted" style={{ fontSize: '11px' }}>
                            Tidak ada foto dokumentasi
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="jo-mobile-input-row">
                          <div className="jo-progress-input-wrapper jo-mobile-pct-wrap">
                            <input
                              type="number"
                              inputMode="decimal"
                              max="100"
                              step="0.01"
                              value={inputData.percent}
                              onChange={(e) => handleProgressChange(rowId, e.target.value)}
                              disabled={busy}
                              className="jo-progress-input jo-mobile-pct-input"
                            />
                            <span>%</span>
                          </div>
                          <button
                            type="button"
                            className="jo-btn jo-btn-save jo-mobile-save-btn"
                            onClick={() => handleSaveProgress(item)}
                            disabled={busy}
                          >
                            <Save size={14} />
                            <span>{busy ? 'Menyimpan...' : 'Simpan'}</span>
                          </button>
                        </div>

                        <label className={`jo-mobile-upload-btn ${busy ? 'is-disabled' : ''}`}>
                          <Camera size={15} />
                          <span>Upload / Ambil Foto</span>
                          <input
                            type="file"
                            multiple
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              handleFileChange(rowId, e.target.files);
                              e.target.value = '';
                            }}
                            disabled={busy}
                          />
                        </label>

                        {renderPendingChips(rowId, pendingFiles, busy)}
                        {renderPhotoChips(item, existingPhotos, { allowDelete: true })}

                        {item.isManualEarly && handleRemoveManualEarlyItem && (
                          <button
                            type="button"
                            className="jo-btn jo-btn-secondary jo-mobile-remove-early-btn"
                            onClick={() => handleRemoveManualEarlyItem(rowId)}
                            disabled={busy}
                          >
                            <X size={13} />
                            <span>Hapus dari daftar input hari ini</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {previewPhotoUrl && (
        <div className="jo-lightbox-backdrop" onClick={() => setPreviewPhotoUrl(null)}>
          <div className="jo-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="jo-lightbox-toolbar">
              <span>Preview Foto Dokumentasi</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <a
                  href={previewPhotoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="jo-btn jo-btn-secondary jo-lightbox-open-btn"
                >
                  <ExternalLink size={13} />
                  <span>Buka Penuh</span>
                </a>
                <button
                  type="button"
                  className="jo-modal-close"
                  onClick={() => setPreviewPhotoUrl(null)}
                  aria-label="Tutup preview foto"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="jo-lightbox-img-wrap">
              <img src={previewPhotoUrl} alt="Dokumentasi progress" className="jo-lightbox-img" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}