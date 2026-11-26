import React from 'react';
import { formatCurrency, formatNumber, formatPercent, formatDate } from '../services/utils';
import { Save, Image, X } from 'lucide-react';

const DISCIPLINE_BADGE = { INTERIOR: '#a0522d', SIPIL: '#4682b4', GENERAL: '#666' };

export default function JoinOpnameTable({
  groupedItems,
  progressInputs,
  busyItems,
  selectedDate,
  handleProgressChange,
  handleFileChange,
  handleRemovePendingFile,
  handleDeletePhoto,
  handleSaveProgress
}) {
  return (
    <div className="jo-table-wrapper">
      <table className="jo-table">
        <thead>
          <tr>
            <th>Label</th>
            <th>Pekerjaan</th>
            <th>Satuan</th>
            <th>Volume</th>
            <th>Nilai RAP</th>
            <th>Bobot</th>
            <th>Progress Rekap</th>
            <th>Status</th>
            <th className="jo-input-column">Progress {formatDate(selectedDate)}</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          {groupedItems.map(([groupName, groupItems]) => (
            <React.Fragment key={groupName}>
              <tr className="jo-group-row">
                <td colSpan={10}>{groupName}</td>
              </tr>
              {groupItems.map((item) => {
                const inputData = progressInputs[item.rabItemId] || { percent: "0", files: [], existingPhotoUrls: [] };
                const pendingFiles = Array.isArray(inputData.files) ? inputData.files : [];
                const busy = !!busyItems[item.rabItemId];

                return (
                  <tr key={item.rabItemId}>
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
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {item.isChild && <span style={{ color: '#9ca3af' }}>↳ </span>}
                        <span>{item.name}</span>
                        {item.hasChildren && <span className="jo-tag jo-tag-parent">Parent</span>}
                      </div>
                    </td>
                    <td>{item.hasChildren ? "" : (item.paymentUnit || "-")}</td>
                    <td>{item.hasChildren ? "" : formatNumber(item.volume)}</td>
                    <td className="jo-sticky-col jo-col-price">{item.hasChildren ? "" : formatCurrency(item.rapTotalPrice)}</td>
                    <td>{item.hasChildren ? "" : `${formatPercent(item.weight)}%`}</td>
                    <td>{item.hasChildren ? "" : <strong>{formatPercent(item.rekapProgress)}%</strong>}</td>
                    <td>
                      {!item.hasChildren && (
                        <span className={`jo-status jo-status-${(item.status || "").toLowerCase().replace(/\s+/g, "-")}`}>
                          {item.status}
                        </span>
                      )}
                    </td>
                    <td className="jo-input-cell">
                      {item.hasChildren ? (
                        <span className="jo-muted">Parent</span>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <div className="jo-progress-input-wrapper">
                            <input
                              type="number" max="100" step="0.01"
                              value={inputData.percent}
                              onChange={(e) => handleProgressChange(item.rabItemId, e.target.value)}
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
                              handleFileChange(item.rabItemId, e.target.files);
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
                                    onClick={() => handleRemovePendingFile?.(item.rabItemId, i)}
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
                    <td>
                      {!item.hasChildren && (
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
                      )}
                    </td>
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