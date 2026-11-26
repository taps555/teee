import React, { useState, useMemo } from 'react';
import { formatCurrency, formatWeight, formatPercent } from '../services/utils';
import { formatDateDisplay } from './DateInputDDMMYYYY';
import { Save, Trash2, CheckSquare } from 'lucide-react';
import toast from 'react-hot-toast';
import DateInputDDMMYYYY from './DateInputDDMMYYYY';
import { timeScheduleService } from '../services/timeScheduleService';

const DISCIPLINE_BADGE = { INTERIOR: '#a0522d', SIPIL: '#4682b4', GENERAL: '#666' };

const formatDateShort = (dateString) => {
  if (!dateString) return '';
  const d = new Date(dateString);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
};

export default function TimeScheduleTable({
  variant = 'input', // 'input' | 'chart'
  items = [],
  groupedItems = [],
  periods = [],
  editDrafts = {},
  setEditDrafts,
  busyItems = {},
  handleSaveItemSchedule,
  handleDeleteItemSchedule,
  projectId,
  onScheduleUpdated,
}) {
  const isChart = variant === 'chart';

  // Selection states for bulk actions (only used in 'input' variant)
  const [selectedItemIds, setSelectedItemIds] = useState([]);
  const [bulkStartDate, setBulkStartDate] = useState('');
  const [bulkEndDate, setBulkEndDate] = useState('');
  const [isApplyingBatch, setIsApplyingBatch] = useState(false);

  // Schedulable items (exclude parent headers)
  const schedulableItems = useMemo(() => {
    return items.filter((it) => !it.hasChildren);
  }, [items]);

  const timingStats = useMemo(() => {
    let early = 0;
    let activeLate = 0;
    let completedLate = 0;
    schedulableItems.forEach((it) => {
      if (it.isEarly) early += 1;
      if (it.isCompletedLate) completedLate += 1;
      else if (it.isActiveLate) activeLate += 1;
    });
    return { early, activeLate, completedLate };
  }, [schedulableItems]);

  const isAllSelected = useMemo(() => {
    return (
      schedulableItems.length > 0 &&
      schedulableItems.every((it) => selectedItemIds.includes(it.rabItemId))
    );
  }, [schedulableItems, selectedItemIds]);

  const isSomeSelected = useMemo(() => {
    return (
      schedulableItems.some((it) => selectedItemIds.includes(it.rabItemId)) &&
      !isAllSelected
    );
  }, [schedulableItems, selectedItemIds, isAllSelected]);

  const handleToggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedItemIds([]);
    } else {
      setSelectedItemIds(schedulableItems.map((it) => it.rabItemId));
    }
  };

  const handleToggleGroup = (groupSchedulable) => {
    const validGroupIds = groupSchedulable.map((it) => it.rabItemId);
    if (validGroupIds.length === 0) return;

    const isGroupAllSelected = validGroupIds.every((id) =>
      selectedItemIds.includes(id)
    );

    if (isGroupAllSelected) {
      setSelectedItemIds((prev) =>
        prev.filter((id) => !validGroupIds.includes(id))
      );
    } else {
      setSelectedItemIds((prev) =>
        Array.from(new Set([...prev, ...validGroupIds]))
      );
    }
  };

  const handleToggleItem = (rabItemId) => {
    setSelectedItemIds((prev) =>
      prev.includes(rabItemId)
        ? prev.filter((id) => id !== rabItemId)
        : [...prev, rabItemId]
    );
  };

  // Bulk Apply & Save
  const handleApplyBulkSchedule = async () => {
    if (selectedItemIds.length === 0) {
      toast.error('Pilih minimal 1 item pekerjaan.');
      return;
    }
    if (!bulkStartDate && !bulkEndDate) {
      toast.error('Harap isi tanggal mulai atau tanggal selesai.');
      return;
    }
    if (bulkStartDate && bulkEndDate && new Date(bulkEndDate) < new Date(bulkStartDate)) {
      toast.error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
      return;
    }

    const schedulesToSave = [];
    const updatedDrafts = { ...editDrafts };

    for (const rabItemId of selectedItemIds) {
      const it = items.find((i) => i.rabItemId === rabItemId);
      if (!it) continue;

      const existingDraft = editDrafts[rabItemId] || {};
      const effectiveStart =
        bulkStartDate ||
        existingDraft.startDate ||
        (it.startDate ? String(it.startDate).slice(0, 10) : '');
      const effectiveEnd =
        bulkEndDate ||
        existingDraft.endDate ||
        (it.endDate ? String(it.endDate).slice(0, 10) : '');

      if (effectiveStart && effectiveEnd) {
        if (new Date(effectiveEnd) < new Date(effectiveStart)) {
          toast.error(`Item "${it.name}": Tanggal selesai sebelum tanggal mulai.`);
          return;
        }
        schedulesToSave.push({
          rabItemId,
          startDate: effectiveStart,
          endDate: effectiveEnd,
        });
        updatedDrafts[rabItemId] = { startDate: effectiveStart, endDate: effectiveEnd };
      }
    }

    if (schedulesToSave.length === 0) {
      toast.error('Item yang dipilih belum memiliki pasangan tanggal mulai dan selesai yang lengkap.');
      return;
    }

    setIsApplyingBatch(true);
    try {
      if (projectId) {
        await timeScheduleService.updateBatchSchedule(projectId, schedulesToSave);
        toast.success(`${schedulesToSave.length} jadwal item berhasil disimpan!`);
        setSelectedItemIds([]);
        setBulkStartDate('');
        setBulkEndDate('');
        if (onScheduleUpdated) {
          await onScheduleUpdated();
        }
      } else {
        setEditDrafts(updatedDrafts);
        toast.success(`${schedulesToSave.length} jadwal item diterapkan ke draft.`);
        setSelectedItemIds([]);
      }
    } catch (err) {
      console.error(err);
      toast.error(err.message || 'Gagal menyimpan jadwal massal.');
    } finally {
      setIsApplyingBatch(false);
    }
  };

  const getDraft = (item) => {
    const currentDraft = editDrafts[item.rabItemId] || {};
    return {
      startDate: currentDraft.startDate ?? (item.startDate ? String(item.startDate).slice(0, 10) : ''),
      endDate: currentDraft.endDate ?? (item.endDate ? String(item.endDate).slice(0, 10) : ''),
    };
  };

  const updateDraft = (rabItemId, patch) => {
    setEditDrafts((prev) => ({
      ...prev,
      [rabItemId]: { ...(prev[rabItemId] || {}), ...patch },
    }));
  };

  const validateDraft = (draft) => {
    if (!draft.startDate || !draft.endDate) return 'Tanggal wajib diisi.';
    const start = new Date(draft.startDate);
    const end = new Date(draft.endDate);
    if (end < start) return 'Selesai < Mulai.';
    return null;
  };

  if (items.length === 0) {
    return (
      <div className="tsp-empty-state">
        <p>Belum ada item pekerjaan.</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
      {(timingStats.early > 0 || timingStats.activeLate > 0 || timingStats.completedLate > 0) && (
        <div className="tsp-timing-legend">
          <span className="tsp-timing-legend-title">Status Pelaksanaan:</span>
          {timingStats.early > 0 && (
            <span className="tsp-timing-badge is-early">
              Lebih Awal: {timingStats.early}
            </span>
          )}
          {timingStats.activeLate > 0 && (
            <span className="tsp-timing-badge is-late">
              Telat: {timingStats.activeLate}
            </span>
          )}
          {timingStats.completedLate > 0 && (
            <span className="tsp-timing-badge is-completed-late">
              Selesai (Telat): {timingStats.completedLate}
            </span>
          )}
        </div>
      )}
      {/* Bulk Assignment Toolbar (hanya saat mode input dan ada item terpilih) */}
      {!isChart && selectedItemIds.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            background: 'linear-gradient(135deg, #1c1915 0%, #26221c 100%)',
            border: '1px solid #d4af37',
            borderRadius: '8px',
            padding: '12px 16px',
            marginBottom: '12px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: 'rgba(212, 175, 55, 0.2)',
                color: '#d4af37',
                padding: '5px 12px',
                borderRadius: '20px',
                fontWeight: 'bold',
                fontSize: '12px',
              }}
            >
              <CheckSquare size={15} />
              <span>{selectedItemIds.length} item dipilih</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '11px', color: '#9ca3af' }}>Tanggal Mulai:</span>
              <DateInputDDMMYYYY
                value={bulkStartDate}
                onChange={(val) => setBulkStartDate(val)}
                placeholder="Mulai (DD/MM/YYYY)"
                style={{ width: '140px' }}
              />
            </div>

            <span style={{ color: '#9ca3af', fontSize: '12px' }}>s/d</span>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '11px', color: '#9ca3af' }}>Tanggal Selesai:</span>
              <DateInputDDMMYYYY
                value={bulkEndDate}
                min={bulkStartDate}
                onChange={(val) => setBulkEndDate(val)}
                placeholder="Selesai (DD/MM/YYYY)"
                style={{ width: '140px' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              style={{
                background: '#d4af37',
                color: '#0c0b09',
                fontWeight: 'bold',
                fontSize: '12px',
                padding: '7px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                border: 'none',
                borderRadius: '6px',
                cursor:
                  isApplyingBatch || (!bulkStartDate && !bulkEndDate)
                    ? 'not-allowed'
                    : 'pointer',
                opacity:
                  isApplyingBatch || (!bulkStartDate && !bulkEndDate) ? 0.6 : 1,
              }}
              onClick={handleApplyBulkSchedule}
              disabled={isApplyingBatch || (!bulkStartDate && !bulkEndDate)}
              title="Terapkan dan simpan tanggal untuk semua item yang dicentang"
            >
              <Save size={14} />
              {isApplyingBatch ? 'Menyimpan...' : 'Terapkan & Simpan Jadwal'}
            </button>

            <button
              type="button"
              style={{
                background: 'transparent',
                border: '1px solid #4a4231',
                color: '#9ca3af',
                fontSize: '12px',
                padding: '6px 12px',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
              onClick={() => setSelectedItemIds([])}
              title="Batalkan pilihan item"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* Tabel Gantt / Jadwal */}
      <div className="tsp-gantt-scroll">
        <table className="tsp-gantt-table">
          <thead>
            <tr>
              {!isChart && (
                <th
                  className="tsp-sticky-col tsp-col-select"
                  style={{
                    left: 0,
                    minWidth: '40px',
                    maxWidth: '40px',
                    width: '40px',
                    textAlign: 'center',
                    padding: '8px 4px',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = isSomeSelected;
                    }}
                    onChange={handleToggleSelectAll}
                    style={{ cursor: 'pointer', width: '15px', height: '15px', accentColor: '#d4af37' }}
                    title={isAllSelected ? 'Batalkan semua pilihan' : 'Pilih semua item'}
                  />
                </th>
              )}
              <th
                className="tsp-sticky-col tsp-col-name"
                style={{ left: !isChart ? '40px' : 0 }}
              >
                Nama Pekerjaan
              </th>
              <th
                className="tsp-sticky-col tsp-col-label"
                style={{ left: !isChart ? '290px' : '250px' }}
              >
                Label
              </th>
              <th
                className="tsp-sticky-col tsp-col-unit"
                style={{ left: !isChart ? '410px' : '370px' }}
              >
                Satuan
              </th>
              <th
                className="tsp-sticky-col tsp-col-volume"
                style={{ left: !isChart ? '480px' : '440px' }}
              >
                Volume
              </th>
              <th
                className="tsp-sticky-col tsp-col-price"
                style={{ left: !isChart ? '560px' : '520px' }}
              >
                Nilai RAP
              </th>
              <th
                className="tsp-sticky-col tsp-col-weight"
                style={{ left: !isChart ? '690px' : '650px' }}
              >
                Bobot
              </th>
              {!isChart && (
                <th
                  className="tsp-sticky-col tsp-col-range"
                  style={{ left: '770px', minWidth: '270px', maxWidth: '270px' }}
                >
                  Rentang Tanggal (DD/MM/YYYY)
                </th>
              )}
              {!isChart && (
                <th
                  className="tsp-sticky-col tsp-col-action"
                  style={{ left: '1040px' }}
                >
                  Aksi
                </th>
              )}
              {isChart &&
                periods.map((p) => (
                  <th
                    key={p.index}
                    className="tsp-week-col"
                    style={{ minWidth: '80px' }}
                  >
                    <div>{p.label}</div>
                    <div className="tsp-week-date">
                      {formatDateShort(p.start)} - {formatDateShort(p.end)}
                    </div>
                  </th>
                ))}
            </tr>
          </thead>
          <tbody>
            {groupedItems.map(([groupName, groupItems]) => {
              const groupSchedulable = groupItems.filter((it) => !it.hasChildren);
              const groupSelectedCount = groupSchedulable.filter((it) =>
                selectedItemIds.includes(it.rabItemId)
              ).length;
              const isGroupAllSelected =
                groupSchedulable.length > 0 &&
                groupSelectedCount === groupSchedulable.length;
              const isGroupSomeSelected =
                groupSelectedCount > 0 && !isGroupAllSelected;

              return (
                <React.Fragment key={groupName}>
                  <tr className="tsp-group-heading-row">
                    {!isChart && (
                      <td
                        className="tsp-sticky-col"
                        style={{
                          left: 0,
                          minWidth: '40px',
                          maxWidth: '40px',
                          textAlign: 'center',
                          padding: '8px 4px',
                          background: '#1e1c18',
                          zIndex: 16,
                        }}
                      >
                        {groupSchedulable.length > 0 && (
                          <input
                            type="checkbox"
                            checked={isGroupAllSelected}
                            ref={(el) => {
                              if (el) el.indeterminate = isGroupSomeSelected;
                            }}
                            onChange={() => handleToggleGroup(groupSchedulable)}
                            style={{
                              cursor: 'pointer',
                              width: '15px',
                              height: '15px',
                              accentColor: '#d4af37',
                            }}
                            title={`Pilih semua item di group ${groupName}`}
                          />
                        )}
                      </td>
                    )}
                    <td
                      className="tsp-sticky-col tsp-group-heading"
                      style={{ left: !isChart ? '40px' : 0 }}
                      colSpan={isChart ? 6 : 8}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span>{groupName}</span>
                        {groupSchedulable.length > 0 && !isChart && (
                          <span
                            style={{
                              fontSize: '10px',
                              color: '#9ca3af',
                              fontWeight: 'normal',
                            }}
                          >
                            ({groupSelectedCount}/{groupSchedulable.length} dipilih)
                          </span>
                        )}
                      </div>
                    </td>
                    {isChart &&
                      periods.map((p) => (
                        <td
                          key={p.index}
                          className="tsp-week-col tsp-group-heading-cell"
                        />
                      ))}
                  </tr>
                  {groupItems.map((item) => {
                    const draft = getDraft(item);
                    const busy = !!busyItems[item.rabItemId];
                    const disabled = item.hasChildren;
                    const hasSchedule =
                      item.startDate != null && item.endDate != null;
                    const draftErr = validateDraft(draft);
                    const isSelected = selectedItemIds.includes(item.rabItemId);

                    return (
                      <tr
                        key={item.rabItemId}
                        className={item.hasChildren ? 'tsp-parent-row' : ''}
                        style={{
                          backgroundColor: isSelected
                            ? 'rgba(212, 175, 55, 0.08)'
                            : undefined,
                        }}
                      >
                        {!isChart && (
                          <td
                            className="tsp-sticky-col tsp-col-select"
                            style={{
                              left: 0,
                              minWidth: '40px',
                              maxWidth: '40px',
                              textAlign: 'center',
                              padding: '8px 4px',
                            }}
                          >
                            {!disabled && (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => handleToggleItem(item.rabItemId)}
                                style={{
                                  cursor: 'pointer',
                                  width: '15px',
                                  height: '15px',
                                  accentColor: '#d4af37',
                                }}
                                title="Centang item ini untuk pengaturan jadwal massal"
                              />
                            )}
                          </td>
                        )}
                        <td
                          className="tsp-sticky-col tsp-col-name"
                          style={{ left: !isChart ? '40px' : 0 }}
                        >
                          <div className="tsp-name-wrapper" style={{ flexWrap: 'wrap', gap: '4px' }}>
                            {item.isChild && (
                              <span className="tsp-child-indent">↳ </span>
                            )}
                            <span>{item.name}</span>
                            {!item.hasChildren && item.isEarly && (
                              <span
                                className="tsp-timing-badge is-early"
                                title={`Mulai aktual: ${formatDateDisplay(item.firstProgressDate)} (Jadwal: ${formatDateDisplay(item.startDate)})`}
                              >
                                Lebih Awal
                              </span>
                            )}
                            {!item.hasChildren && item.isCompletedLate && (
                              <span
                                className="tsp-timing-badge is-completed-late"
                                title={`Selesai 100% pada ${formatDateDisplay(item.lastProgressDate)} (Batas jadwal: ${formatDateDisplay(item.endDate)})`}
                              >
                                Selesai (Telat)
                              </span>
                            )}
                            {!item.hasChildren && item.isActiveLate && (
                              <span
                                className="tsp-timing-badge is-late"
                                title={`Melewati batas jadwal ${formatDateDisplay(item.endDate)} (Progress: ${formatPercent(item.rekapProgress)}%)`}
                              >
                                Telat
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className="tsp-sticky-col tsp-col-label"
                          style={{ left: !isChart ? '290px' : '250px' }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              gap: '4px',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                            }}
                          >
                            {(item.workCategoryCode || item.discipline) &&
                              (item.workCategoryCode || item.discipline) !==
                                'GENERAL' && (
                                <span
                                  style={{
                                    fontSize: '9px',
                                    textTransform: 'uppercase',
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    background:
                                      DISCIPLINE_BADGE[
                                        item.workCategoryCode || item.discipline
                                      ] || '#666',
                                    color: '#fff',
                                    fontWeight: 600,
                                  }}
                                >
                                  {item.workCategoryCode || item.discipline}
                                </span>
                              )}
                            {(item.workSubCategoryCode ||
                              item.workSubCategoryName) &&
                              !item.hasChildren && (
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
                                  title={`Sub Label: ${item.workSubCategoryName || item.workSubCategoryCode}`}
                                >
                                  {item.workSubCategoryCode ||
                                    item.workSubCategoryName}
                                </span>
                              )}
                            {item.isByOwner && (
                              <span className="tsp-owner-tag">By Owner</span>
                            )}
                            {item.isStip && (
                              <span className="tsp-stip-tag">Stip</span>
                            )}
                          </div>
                        </td>
                        <td
                          className="tsp-sticky-col tsp-col-unit"
                          style={{ left: !isChart ? '410px' : '370px' }}
                        >
                          {item.paymentUnit || '-'}
                        </td>
                        <td
                          className="tsp-sticky-col tsp-col-volume"
                          style={{ left: !isChart ? '480px' : '440px' }}
                        >
                          {item.volume ?? 0}
                        </td>
                        <td
                          className="tsp-sticky-col tsp-col-price"
                          style={{ left: !isChart ? '560px' : '520px' }}
                        >
                          {formatCurrency(item.rapTotalPrice)}
                        </td>
                        <td
                          className="tsp-sticky-col tsp-col-weight"
                          style={{ left: !isChart ? '690px' : '650px' }}
                        >
                          {formatWeight(item.weight)}%
                        </td>

                        {!isChart && (
                          <>
                            <td
                              className="tsp-sticky-col tsp-col-range"
                              style={{
                                left: '770px',
                                minWidth: '270px',
                                maxWidth: '270px',
                              }}
                            >
                              {disabled ? (
                                <span className="tsp-muted">
                                  Tidak dapat diedit
                                </span>
                              ) : (
                                <div
                                  className="tsp-range-inputs"
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                  }}
                                >
                                  <DateInputDDMMYYYY
                                    value={draft.startDate}
                                    onChange={(val) =>
                                      updateDraft(item.rabItemId, {
                                        startDate: val,
                                      })
                                    }
                                    disabled={busy}
                                    placeholder="Mulai"
                                    style={{ flex: 1, minWidth: '105px' }}
                                  />
                                  <span
                                    style={{
                                      fontSize: '10px',
                                      color: '#9ca3af',
                                    }}
                                  >
                                    s/d
                                  </span>
                                  <DateInputDDMMYYYY
                                    value={draft.endDate}
                                    min={draft.startDate}
                                    onChange={(val) =>
                                      updateDraft(item.rabItemId, {
                                        endDate: val,
                                      })
                                    }
                                    disabled={busy}
                                    placeholder="Selesai"
                                    style={{ flex: 1, minWidth: '105px' }}
                                  />
                                </div>
                              )}
                              {!disabled && draftErr && (
                                <div className="tsp-field-error">
                                  {draftErr}
                                </div>
                              )}
                            </td>
                            <td
                              className="tsp-sticky-col tsp-col-action"
                              style={{ left: '1040px' }}
                            >
                              {!disabled && (
                                <div className="tsp-action-buttons">
                                  <button
                                    className="tsp-btn tsp-btn-primary tsp-btn-icon"
                                    title="Simpan Jadwal"
                                    disabled={
                                      busy ||
                                      !!draftErr ||
                                      (draft.startDate ===
                                        (item.startDate
                                          ? String(item.startDate).slice(0, 10)
                                          : '') &&
                                        draft.endDate ===
                                          (item.endDate
                                            ? String(item.endDate).slice(0, 10)
                                            : ''))
                                    }
                                    onClick={() =>
                                      handleSaveItemSchedule(item, draft)
                                    }
                                  >
                                    <Save size={16} />
                                  </button>
                                  {hasSchedule && (
                                    <button
                                      className="tsp-btn tsp-btn-danger tsp-btn-icon"
                                      title="Hapus Jadwal"
                                      disabled={busy}
                                      onClick={() =>
                                        handleDeleteItemSchedule(item)
                                      }
                                    >
                                      <Trash2 size={16} />
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </>
                        )}

                        {isChart &&
                          periods.map((p) => {
                            if (
                              !hasSchedule ||
                              item.hasChildren ||
                              item.isByOwner
                            ) {
                              return (
                                <td
                                  key={p.index}
                                  className="tsp-week-col tsp-empty-cell"
                                />
                              );
                            }

                            const pw = item.periodWeight?.[p.index];
                            const isActive = pw > 0;
                            return (
                              <td
                                key={p.index}
                                className={`tsp-week-col ${isActive ? 'tsp-active-cell' : ''}`}
                              >
                                {isActive && (
                                  <div
                                    className="tsp-progress-block"
                                    title={`Bobot: ${formatWeight(pw)}%`}
                                  />
                                )}
                              </td>
                            );
                          })}
                      </tr>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
