import React from 'react';
import { formatCurrency, formatNumber, formatPercent, formatDate } from '../services/utils';
import { formatDateDisplay } from './DateInputDDMMYYYY';
import { Save, Image, X } from 'lucide-react';

const DISCIPLINE_BADGE = { INTERIOR: '#a0522d', SIPIL: '#4682b4', GENERAL: '#666' };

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
  priceLabel = "Nilai RAP",
  getRowId = (item) => item.rabItemId,
  getRowPrice = (item) => item.rapTotalPrice ?? item.rabTotalPrice,
  showSubconMeta = false,
  readOnly = false,
}) {
  if (!groupedItems || groupedItems.length === 0) {
    return (
      <div className="jo-table-empty">
        {readOnly ? (
          "Tidak ada pekerjaan terjadwal atau beraktivitas pada tanggal ini."
        ) : (
          <>
            Tidak ada pekerjaan terjadwal atau telat pada tanggal ini. Gunakan tombol{" "}
            <strong>Input Lebih Awal</strong> jika ada pekerjaan yang dimulai sebelum jadwal TS.
          </>
        )}
      </div>
    );
  }

  return (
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
                const inputData = progressInputs[rowId] || { percent: "0", files: [], existingPhotoUrls: [] };
                const pendingFiles = Array.isArray(inputData.files) ? inputData.files : [];
                const busy = !!busyItems[rowId];

                return (
                  <tr key={rowId}>
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 'bold', fontSize: '10px' }}>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                        {(item.workCategoryCode || item.discipline) && (item.workCategoryCode || item.discipline) !== 'GENERAL' && (
                          <span
                            style={{
                              fontSize: '9px',
                              textTransform: 'uppercase',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              background: DISCIPLINE_BADGE[item.workCategoryCode || item.discipline] || '#666',
                              color: '#fff',
                              fontWeight: 600,
                            }}
                          >
                            {item.workCategoryCode || item.discipline}
                          </span>
                        )}
                        {(item.workSubCategoryCode || item.workSubCategoryName || item.workSubCategory?.code || item.workSubCategory?.name) && !item.hasChildren && (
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
                            {item.workSubCategoryCode || item.workSubCategoryName || item.workSubCategory?.code || item.workSubCategory?.name}
                          </span>
                        )}
                        {item.isByOwner && <span className="tsp-owner-tag">By Owner</span>}
                        {item.isStip && <span className="tsp-stip-tag">Stip</span>}
                        {!item.workCategoryCode && !item.discipline && !(item.workSubCategoryCode || item.workSubCategoryName || item.workSubCategory) && !item.isByOwner && !item.isStip && "-"}
                      </div>
                    </td>
                    <td className="jo-name-cell">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {item.isChild && <span style={{ color: '#9ca3af' }}>↳ </span>}
                        <span>{item.name}</span>
                        {item.hasChildren && <span className="jo-tag jo-tag-parent">Parent</span>}
                        {!item.hasChildren && item.rowTimingMode === "EARLY" && (
                          <span
                            className="jo-tag jo-tag-early"
                            title={`Dikerjakan sebelum jadwal TS (${formatDateDisplay(item.startDate)} s/d ${formatDateDisplay(item.endDate)})`}
                          >
                            Lebih Awal
                          </span>
                        )}
                        {!item.hasChildren && item.rowTimingMode !== "EARLY" && item.isEarly && (
                          <span
                            className="jo-tag jo-tag-early"
                            title={`Mulai dikerjakan lebih awal pada ${formatDateDisplay(item.firstProgressDate)}`}
                          >
                            Mulai Lebih Awal
                          </span>
                        )}
                        {!item.hasChildren && item.isCompletedLate && (
                          <span
                            className="jo-tag jo-tag-completed-late"
                            title={`Selesai 100% melewati batas TS (${formatDateDisplay(item.endDate)})`}
                          >
                            Selesai (Telat)
                          </span>
                        )}
                        {!item.hasChildren && !item.isCompletedLate && (item.isActiveLate || item.rowTimingMode === "LATE") && (Number(item.rekapProgress) || 0) < 100 && (
                          <span
                            className="jo-tag jo-tag-late"
                            title={`Melewati batas akhir TS (${formatDateDisplay(item.endDate)})`}
                          >
                            Telat
                          </span>
                        )}
                        {!item.hasChildren && !item.hasSchedule && (
                          <span className="jo-tag jo-tag-unscheduled">Belum Dijadwalkan</span>
                        )}
                        {readOnly && !item.hasChildren && item.progressSource === "SUBCON" && (
                          <span className="jo-tag jo-tag-source-subcon" title="Progress & foto disinkronkan dari Join Opname Subcon">
                            JO Subcon
                          </span>
                        )}
                        {readOnly && !item.hasChildren && item.progressSource === "LEGACY_CLIENT" && (
                          <span className="jo-tag jo-tag-source-legacy" title="Data historis Join Opname Client sebelum migrasi ke JO Subcon">
                            Data Lama
                          </span>
                        )}
                        {readOnly && !item.hasChildren && item.progressSource === "NON_SUBCON" && (
                          <span className="jo-tag jo-tag-source-nonsubcon" title="Pekerjaan Non-Subcon / Internal">
                            Non-Subcon
                          </span>
                        )}
                      </div>
                      {showSubconMeta && !item.hasChildren && (
                        <div className="jo-subcon-meta-row">
                          <span className="jo-subcon-badge">{item.contractorName || "-"}</span>
                          {item.spkNumber && (
                            <span className="jo-spk-badge">{item.spkNumber}</span>
                          )}
                        </div>
                      )}
                      {!item.hasChildren && item.hasSchedule && (item.rowTimingMode === "EARLY" || (item.rowTimingMode === "LATE" && (Number(item.rekapProgress) || 0) < 100)) && (
                        <div className="jo-schedule-hint">
                          {item.rowTimingMode === "EARLY"
                            ? `Jadwal TS mulai: ${formatDateDisplay(item.startDate)}`
                            : `Batas TS berakhir: ${formatDateDisplay(item.endDate)}`}
                        </div>
                      )}
                    </td>
                    <td>{item.hasChildren ? "" : (item.paymentUnit || "-")}</td>
                    <td>{item.hasChildren ? "" : formatNumber(item.volume)}</td>
                    <td className="jo-sticky-col jo-col-price">{item.hasChildren ? "" : formatCurrency(getRowPrice(item))}</td>
                    <td>{item.hasChildren ? "" : `${formatPercent(item.weight)}%`}</td>
                    <td>{item.hasChildren ? "" : <strong>{formatPercent(item.rekapProgress)}%</strong>}</td>
                    <td>
                      {!item.hasChildren && (
                        <span className={`jo-status jo-status-${(item.status || "").toLowerCase().replace(/[()\s]+/g, "-").replace(/^-+|-+$/g, "")}`}>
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
                            const photos = Array.isArray(inputData.existingPhotoUrls) ? inputData.existingPhotoUrls : [];
                            return (
                              <>
                                <div className="jo-readonly-progress-line">
                                  <strong className={dailyPercent > 0 ? "jo-readonly-pct is-active" : "jo-readonly-pct"}>
                                    {dailyPercent > 0 ? `+${formatPercent(dailyPercent)}%` : "0.00%"}
                                  </strong>
                                  <small className="jo-muted">Vol: {formatNumber(dailyVol)}</small>
                                </div>
                                {photos.length > 0 ? (
                                  <div className="jo-photo-list">
                                    {photos.map((url, i) => (
                                      <div key={`${url}-${i}`} className="jo-photo-chip">
                                        <a
                                          href={`${(import.meta.env.VITE_API_URL || '').replace(/\/$/, '')}${url}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="jo-btn jo-btn-secondary jo-photo-link"
                                        >
                                          <Image size={12} />
                                          Foto {i + 1}
                                        </a>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="jo-muted" style={{ fontSize: '10px' }}>Tidak ada foto</span>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <div className="jo-progress-input-wrapper">
                            <input
                              type="number" max="100" step="0.01"
                              value={inputData.percent}
                              onChange={(e) => handleProgressChange(rowId, e.target.value)}
                              disabled={busy}
                              className="jo-progress-input"
                            />
                            <span>%</span>
                          </div>
                          {/* File input untuk foto progres */}
                          <input 
                            type="file" 
                            multiple
                            accept="image/*" 
                            onChange={(e) => {
                              handleFileChange(rowId, e.target.files);
                              e.target.value = "";
                            }}
                            disabled={busy}
                            style={{ fontSize: '10px' }}
                          />
                          {pendingFiles.length > 0 && (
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
                          )}
                          {inputData.existingPhotoUrls && inputData.existingPhotoUrls.length > 0 && (
                            <div className="jo-photo-list">
                              {inputData.existingPhotoUrls.map((url, i) => (
                                <div key={`${url}-${i}`} className="jo-photo-chip">
                                  <a 
                                    href={`${(import.meta.env.VITE_API_URL || '').replace(/\/$/, '')}${url}`} 
                                    target="_blank" 
                                    rel="noopener noreferrer" 
                                    className="jo-btn jo-btn-secondary jo-photo-link"
                                  >
                                    <Image size={12} />
                                    Foto {i + 1}
                                  </a>
                                  <button
                                    type="button"
                                    className="jo-photo-delete-btn"
                                    onClick={() => handleDeletePhoto?.(item, url)}
                                    disabled={busy}
                                    title={`Hapus Foto ${i + 1}`}
                                    aria-label={`Hapus Foto ${i + 1}`}
                                  >
                                    <X size={12} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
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
                              {busy ? "..." : <Save size={14} />}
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
  );
}