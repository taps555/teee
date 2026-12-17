import React, { useState, useMemo, useRef } from 'react';
import { 
  format, addMonths, subMonths, startOfMonth, endOfMonth, 
  startOfWeek, endOfWeek, eachDayOfInterval, isSameMonth, isToday
} from 'date-fns';
import { id } from 'date-fns/locale';
import { Palette, Trash2, Edit2, Plus, Check, X, Calendar, Tag, AlertCircle } from 'lucide-react';
import { toast, confirmDialog } from './ToastHost';
import { timeScheduleService } from '../services/timeScheduleService';

import DateInputDDMMYYYY, { formatDateDisplay } from './DateInputDDMMYYYY';

// Default fallback palette
const COLOR_PALETTE = [
  '#8b5a2b', // Bronze
  '#556b2f', // Olive
  '#b8860b', // Dark Gold
  '#708090', // Slate Gray
  '#800020', // Burgundy
  '#2f4f4f', // Muted Teal
  '#b7410e', // Rust/Copper
  '#483d8b', // Dark Slate Blue
  '#003153', // Prussian Blue
  '#8b0000', // Dark Red
  '#5c4033', // Dark Brown
  '#4a5d23', // Army Green
];

// Curated Adobe & Modern luxury color templates
const ADOBE_PALETTES = [
  {
    theme: 'Gold & Luxury (Signature)',
    colors: ['#d4af37', '#b8860b', '#c5a059', '#8b5a2b', '#996515']
  },
  {
    theme: 'Warm Terracotta & Copper',
    colors: ['#b7410e', '#c2410c', '#d97706', '#ea580c', '#5c4033']
  },
  {
    theme: 'Emerald & Forest Green',
    colors: ['#10b981', '#059669', '#15803d', '#556b2f', '#2f4f4f']
  },
  {
    theme: 'Royal Blue & Steel',
    colors: ['#3b82f6', '#0284c7', '#003153', '#483d8b', '#1d4ed8']
  },
  {
    theme: 'Ruby, Red & Burgundy',
    colors: ['#ef4444', '#dc2626', '#be123c', '#800020', '#8b0000']
  },
  {
    theme: 'Violet & Slate Muted',
    colors: ['#8b5cf6', '#6366f1', '#64748b', '#708090', '#475569']
  }
];

const stringToColor = (str) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % COLOR_PALETTE.length;
  return COLOR_PALETTE[index];
};

const getGroupColor = (groupName) => {
  if (!groupName) return '#2f4f4f';
  const name = groupName.toUpperCase();
  if (name.includes('SIPIL')) return '#b7410e'; // Rust for Sipil
  if (name.includes('INTERIOR')) return '#556b2f'; // Olive for Interior
  if (name.includes('MEP')) return '#003153'; // Blue for MEP
  return stringToColor(groupName);
};

export default function TimeScheduleCalendar({ items = [], discipline, projectStartDate, onScheduleUpdated }) {
  const { minDate } = useMemo(() => {
    let min = null;
    items.forEach(item => {
      if (item.startDate) {
        const s = new Date(item.startDate);
        if (!min || s < min) min = s;
      }
    });
    if (!min && projectStartDate) min = new Date(projectStartDate);
    return { minDate: min || new Date() };
  }, [items, projectStartDate]);

  const [currentMonth, setCurrentMonth] = useState(startOfMonth(minDate));
  const [popupData, setPopupData] = useState(null);
  const [colorEditor, setColorEditor] = useState(null);

  const nextMonth = () => setCurrentMonth(addMonths(currentMonth, 1));
  const prevMonth = () => setCurrentMonth(subMonths(currentMonth, 1));
  const goToToday = () => setCurrentMonth(startOfMonth(new Date()));

  const handleMonthChange = (e) => {
    const newMonth = new Date(currentMonth);
    newMonth.setMonth(parseInt(e.target.value, 10));
    setCurrentMonth(newMonth);
  };

  const handleYearChange = (e) => {
    const newMonth = new Date(currentMonth);
    newMonth.setFullYear(parseInt(e.target.value, 10));
    setCurrentMonth(newMonth);
  };

  const currentYearBase = new Date().getFullYear();
  const years = Array.from({ length: 21 }, (_, i) => currentYearBase - 10 + i);
  const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

  const calendarDays = useMemo(() => {
    const start = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [currentMonth]);

  // Default color calculation
  const getItemDefaultColor = (item) => {
    if (discipline === 'General') {
      return getGroupColor(item.groupName);
    } else {
      return stringToColor(item.name || item.rabItemId);
    }
  };

  // Determine item color on a specific date (multi-color support)
  const getItemColorForDay = (item, dayDate) => {
    if (item.colors && item.colors.length > 0) {
      const targetTime = new Date(dayDate).setHours(0, 0, 0, 0);
      for (let i = item.colors.length - 1; i >= 0; i--) {
        const c = item.colors[i];
        const s = new Date(c.startDate).setHours(0, 0, 0, 0);
        const e = new Date(c.endDate).setHours(23, 59, 59, 999);
        if (targetTime >= s && targetTime <= e) {
          return c.color;
        }
      }
    }
    return getItemDefaultColor(item);
  };

  // Determine item phase label on a specific date
  const getItemLabelForDay = (item, dayDate) => {
    if (item.colors && item.colors.length > 0) {
      const targetTime = new Date(dayDate).setHours(0, 0, 0, 0);
      for (let i = item.colors.length - 1; i >= 0; i--) {
        const c = item.colors[i];
        const s = new Date(c.startDate).setHours(0, 0, 0, 0);
        const e = new Date(c.endDate).setHours(23, 59, 59, 999);
        if (targetTime >= s && targetTime <= e) {
          return c.label || null;
        }
      }
    }
    return null;
  };

  const eventsMap = useMemo(() => {
    const map = new Map();
    const pushEvent = (dayStr, item, kind) => {
      if (!map.has(dayStr)) map.set(dayStr, []);
      map.get(dayStr).push({ item, kind });
    };

    items.forEach((item) => {
      if (item.hasChildren) return;
      const plannedDays = new Set();

      if (item.startDate && item.endDate) {
        const s = new Date(item.startDate);
        s.setHours(0, 0, 0, 0);
        const e = new Date(item.endDate);
        e.setHours(23, 59, 59, 999);

        const intervalDays = eachDayOfInterval({ start: s, end: e });
        intervalDays.forEach((day) => {
          const dayStr = format(day, 'yyyy-MM-dd');
          plannedDays.add(dayStr);
          pushEvent(dayStr, item, 'PLANNED');
        });
      }

      (item.earlyDates || []).forEach((dayStr) => {
        if (!plannedDays.has(dayStr)) {
          pushEvent(dayStr, item, 'EARLY');
        }
      });

      (item.lateDates || []).forEach((dayStr) => {
        if (!plannedDays.has(dayStr)) {
          pushEvent(dayStr, item, 'LATE');
        }
      });
    });
    return map;
  }, [items]);

  const handleOpenPopup = (day) => {
    setPopupData({ day });
  };

  // Synchronized popup events for the selected day
  const currentPopupEvents = useMemo(() => {
    if (!popupData?.day) return [];
    const dayStr = format(popupData.day, 'yyyy-MM-dd');
    return eventsMap.get(dayStr) || [];
  }, [popupData, eventsMap]);

  // Open the Color Range Editor for a specific item
  const handleOpenColorEditor = (item, selectedDay) => {
    const defaultDateStr = format(selectedDay, 'yyyy-MM-dd');
    const itemStartStr = item.startDate ? format(new Date(item.startDate), 'yyyy-MM-dd') : defaultDateStr;
    const itemEndStr = item.endDate ? format(new Date(item.endDate), 'yyyy-MM-dd') : defaultDateStr;

    // Check if there is an active custom color for this date
    const activeColor = getItemColorForDay(item, selectedDay);
    const activeLabel = getItemLabelForDay(item, selectedDay) || '';
    const existingColorObj = (item.colors || []).find(c => {
      const targetTime = new Date(selectedDay).setHours(0, 0, 0, 0);
      const s = new Date(c.startDate).setHours(0, 0, 0, 0);
      const e = new Date(c.endDate).setHours(23, 59, 59, 999);
      return targetTime >= s && targetTime <= e;
    });

    setColorEditor({
      item,
      editingColorId: existingColorObj ? existingColorObj.id : null,
      color: existingColorObj ? existingColorObj.color : activeColor,
      startDate: existingColorObj ? format(new Date(existingColorObj.startDate), 'yyyy-MM-dd') : defaultDateStr,
      endDate: existingColorObj ? format(new Date(existingColorObj.endDate), 'yyyy-MM-dd') : defaultDateStr,
      label: existingColorObj ? (existingColorObj.label || '') : activeLabel,
      minDate: itemStartStr,
      maxDate: itemEndStr,
      isSubmitting: false,
    });
  };

  const handleSelectExistingColorToEdit = (c) => {
    setColorEditor(prev => ({
      ...prev,
      editingColorId: c.id,
      color: c.color,
      startDate: format(new Date(c.startDate), 'yyyy-MM-dd'),
      endDate: format(new Date(c.endDate), 'yyyy-MM-dd'),
      label: c.label || '',
    }));
  };

  const handleResetToNewRange = () => {
    if (!colorEditor) return;
    const defaultDateStr = popupData?.day ? format(popupData.day, 'yyyy-MM-dd') : format(new Date(), 'yyyy-MM-dd');
    setColorEditor(prev => ({
      ...prev,
      editingColorId: null,
      color: '#d4af37',
      startDate: defaultDateStr,
      endDate: defaultDateStr,
      label: '',
    }));
  };

  const handleSaveColorRange = async () => {
    if (!colorEditor) return;
    const { item, editingColorId, color, startDate, endDate, label } = colorEditor;

    if (!color || !startDate || !endDate) {
      toast.error('Warna, tanggal mulai, dan tanggal selesai wajib diisi.');
      return;
    }
    if (new Date(endDate) < new Date(startDate)) {
      toast.error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
      return;
    }

    setColorEditor(prev => ({ ...prev, isSubmitting: true }));
    try {
      if (editingColorId) {
        await timeScheduleService.updateItemScheduleColor(item.rabItemId, editingColorId, {
          startDate,
          endDate,
          color,
          label: label || null,
        });
        toast.success('Warna berhasil diperbarui!');
      } else {
        await timeScheduleService.addItemScheduleColor(item.rabItemId, {
          startDate,
          endDate,
          color,
          label: label || null,
        });
        toast.success('Rentang warna baru berhasil disimpan!');
      }

      if (onScheduleUpdated) {
        await onScheduleUpdated();
      }
      setColorEditor(null);
    } catch (err) {
      console.error(err);
      toast.error(err.message || 'Gagal menyimpan warna.');
      setColorEditor(prev => ({ ...prev, isSubmitting: false }));
    }
  };

  const handleDeleteColorRange = async (colorId) => {
    if (!colorEditor) return;
    if (!(await confirmDialog('Hapus rentang warna ini?'))) return;
    try {
      await timeScheduleService.deleteItemScheduleColor(colorEditor.item.rabItemId, colorId);
      toast.success('Rentang warna berhasil dihapus.');

      if (onScheduleUpdated) {
        await onScheduleUpdated();
      }

      if (colorEditor.editingColorId === colorId) {
        handleResetToNewRange();
      }
    } catch (err) {
      console.error(err);
      toast.error(err.message || 'Gagal menghapus warna.');
    }
  };

  const projectStartStr = projectStartDate ? format(new Date(projectStartDate), 'yyyy-MM-dd') : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', background: '#161513', padding: '16px', borderRadius: '12px', border: '1px solid #363024' }}>
      
      {/* Header & Controls */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '0 8px' }}>
        <button 
          onClick={prevMonth} 
          style={{ padding: '8px 16px', cursor: 'pointer', borderRadius: '8px', border: '1px solid #4a4231', backgroundColor: '#0c0b09', color: '#e5e7eb', fontWeight: 'bold' }}
        >
          &#8592; Sebelumnya
        </button>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'center' }}>
          <select 
            value={currentMonth.getMonth()} 
            onChange={handleMonthChange}
            style={{ padding: '4px 8px', fontSize: '20px', borderRadius: '6px', border: '1px solid transparent', backgroundColor: 'transparent', color: '#d4af37', fontFamily: 'Fraunces, serif', cursor: 'pointer', outline: 'none' }}
          >
            {months.map((m, i) => <option key={i} value={i} style={{backgroundColor: '#0c0b09', color: '#d4af37', fontFamily: 'sans-serif', fontSize: '15px'}}>{m}</option>)}
          </select>
          <select 
            value={currentMonth.getFullYear()} 
            onChange={handleYearChange}
            style={{ padding: '4px 8px', fontSize: '20px', borderRadius: '6px', border: '1px solid transparent', backgroundColor: 'transparent', color: '#d4af37', fontFamily: 'Fraunces, serif', cursor: 'pointer', outline: 'none' }}
          >
            {years.map(y => <option key={y} value={y} style={{backgroundColor: '#0c0b09', color: '#d4af37', fontFamily: 'sans-serif', fontSize: '15px'}}>{y}</option>)}
          </select>
          <button 
            onClick={goToToday} 
            style={{ padding: '6px 10px', cursor: 'pointer', borderRadius: '6px', border: '1px solid #d4af37', backgroundColor: 'rgba(212, 175, 55, 0.1)', color: '#d4af37', fontWeight: 'bold', fontSize: '11px', marginLeft: '4px' }}
            title="Kembali ke Hari Ini"
          >
            Hari Ini
          </button>
        </div>

        <button 
          onClick={nextMonth} 
          style={{ padding: '8px 16px', cursor: 'pointer', borderRadius: '8px', border: '1px solid #4a4231', backgroundColor: '#0c0b09', color: '#e5e7eb', fontWeight: 'bold' }}
        >
          Selanjutnya &#8594;
        </button>
      </div>

      {/* Calendar Grid Container (Responsive Scroll) */}
      <div style={{ overflowX: 'auto', paddingBottom: '8px' }}>
        <div style={{ 
          display: 'grid', 
          gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', 
          minWidth: '800px',
          border: '1px solid #363024',
          borderRadius: '8px',
          overflow: 'hidden',
          backgroundColor: '#0c0b09'
        }}>
          {/* Days of week header */}
          {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((day, i) => (
            <div key={day} style={{
              padding: '12px 8px',
              textAlign: 'center',
              fontWeight: 'bold',
              borderBottom: '1px solid #363024',
              borderRight: i < 6 ? '1px solid #363024' : 'none',
              backgroundColor: '#161513',
              color: '#d4af37',
              fontSize: '14px'
            }}>
              {day}
            </div>
          ))}

          {/* Calendar Cells */}
          {calendarDays.map((day, i) => {
            const dayStr = format(day, 'yyyy-MM-dd');
            const dayEvents = eventsMap.get(dayStr) || [];
            const isCurrentMonth = isSameMonth(day, currentMonth);
            const isWeekend = [0, 6].includes(day.getDay());
            const isProjectStart = dayStr === projectStartStr;
            
            const visibleEvents = dayEvents.slice(0, 3);
            const hiddenCount = Math.max(0, dayEvents.length - 3);

            return (
              <div 
                key={dayStr} 
                onClick={() => handleOpenPopup(day)}
                style={{
                  minHeight: '120px',
                  padding: '8px',
                  borderBottom: '1px solid #363024',
                  borderRight: (i + 1) % 7 !== 0 ? '1px solid #363024' : 'none',
                  backgroundColor: isCurrentMonth ? (isWeekend ? '#110f0b' : '#0c0b09') : '#1a1815',
                  border: isProjectStart ? '2px solid #d4af37' : undefined,
                  opacity: isCurrentMonth ? 1 : 0.6,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  cursor: 'pointer',
                  transition: 'background-color 0.2s',
                }}
                onMouseOver={(e) => { e.currentTarget.style.backgroundColor = isCurrentMonth ? '#1a1815' : '#221f1b'; }}
                onMouseOut={(e) => { e.currentTarget.style.backgroundColor = isCurrentMonth ? (isWeekend ? '#110f0b' : '#0c0b09') : '#1a1815'; }}
              >
                <div style={{ 
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center',
                  marginBottom: '4px'
                }}>
                  <span style={{ 
                    fontWeight: isToday(day) ? 'bold' : 'normal',
                    backgroundColor: isToday(day) ? '#d4af37' : 'transparent',
                    color: isToday(day) ? '#0c0b09' : (isCurrentMonth ? '#e5e7eb' : '#6b7280'),
                    borderRadius: '50%',
                    width: '28px',
                    height: '28px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '13px'
                  }}>
                    {format(day, 'd')}
                  </span>
                  {isProjectStart && (
                    <span style={{ fontSize: '10px', background: '#d4af37', color: '#0c0b09', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold' }}>START</span>
                  )}
                </div>

                {/* Events List for this Day */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', flexGrow: 1 }}>
                  {visibleEvents.map((entry, idx) => {
                    const ev = entry.item;
                    const kind = entry.kind;
                    const eventColor =
                      kind === 'EARLY'
                        ? '#0369a1'
                        : kind === 'LATE'
                          ? '#991b1b'
                          : getItemColorForDay(ev, day);
                    const phaseLabel = kind === 'PLANNED' ? getItemLabelForDay(ev, day) : null;
                    const timingShort =
                      kind === 'EARLY'
                        ? 'AWAL'
                        : kind === 'LATE'
                          ? 'TELAT'
                          : ev.isCompletedLate
                            ? 'SELESAI TELAT'
                            : ev.isActiveLate
                              ? 'TELAT'
                              : ev.isEarly
                                ? 'AWAL'
                                : null;

                    return (
                      <div key={idx} style={{
                        backgroundColor: eventColor,
                        color: '#fff',
                        fontSize: '11px',
                        padding: '3px 6px',
                        borderRadius: '4px',
                        border:
                          kind === 'EARLY'
                            ? '1px dashed #38bdf8'
                            : kind === 'LATE'
                              ? '1px dashed #f87171'
                              : undefined,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.3)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '4px',
                      }} title={`${ev.name}${phaseLabel ? ` [${phaseLabel}]` : ''}${timingShort ? ` (${timingShort})` : ''}`}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                          {ev.name}
                        </span>
                        {timingShort && (
                          <span style={{
                            fontSize: '8.5px',
                            backgroundColor:
                              kind === 'LATE' || ev.isActiveLate
                                ? 'rgba(239,68,68,0.85)'
                                : kind === 'EARLY' || ev.isEarly
                                  ? 'rgba(14,165,233,0.85)'
                                  : 'rgba(245,158,11,0.85)',
                            color: '#fff',
                            padding: '1px 4px',
                            borderRadius: '3px',
                            fontWeight: 700,
                            flexShrink: 0,
                          }}>
                            {timingShort}
                          </span>
                        )}
                        {phaseLabel && (
                          <span style={{
                            fontSize: '9px',
                            backgroundColor: 'rgba(0,0,0,0.4)',
                            padding: '1px 4px',
                            borderRadius: '3px',
                            fontWeight: 600,
                            letterSpacing: '0.3px',
                            flexShrink: 0,
                          }}>
                            {phaseLabel}
                          </span>
                        )}
                      </div>
                    );
                  })}

                  {hiddenCount > 0 && (
                    <div style={{
                      color: '#d4af37',
                      fontSize: '11px',
                      fontWeight: 'bold',
                      padding: '2px 0',
                      textAlign: 'left',
                      marginTop: 'auto'
                    }}>
                      + {hiddenCount} Lainnya
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Popup / Modal Rincian Hari */}
      {popupData && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.75)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          backdropFilter: 'blur(3px)'
        }} onClick={() => setPopupData(null)}>
          <div style={{
            backgroundColor: '#161513',
            border: '1px solid #363024',
            borderRadius: '12px',
            padding: '24px',
            width: '90%',
            maxWidth: '540px',
            maxHeight: '82vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 20px 25px -5px rgba(0,0,0,0.6)'
          }} onClick={e => e.stopPropagation()}>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '18px', color: '#d4af37', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Calendar size={18} />
                  Jadwal: {format(popupData.day, 'dd MMMM yyyy', { locale: id })}
                </h3>
                <span style={{ fontSize: '12px', color: '#9ca3af' }}>
                  {currentPopupEvents.length} item pekerjaan aktif di hari ini
                </span>
              </div>
              <button 
                onClick={() => setPopupData(null)}
                style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', color: '#9ca3af', padding: '4px' }}
                title="Tutup"
              >
                &times;
              </button>
            </div>
            
            {currentPopupEvents.length === 0 ? (
              <div style={{ color: '#9ca3af', textAlign: 'center', padding: '30px 20px', border: '1px dashed #363024', borderRadius: '8px' }}>
                Tidak ada jadwal pekerjaan pada tanggal ini.
              </div>
            ) : (
              <div style={{ overflowY: 'auto', flexGrow: 1, paddingRight: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {currentPopupEvents.map((entry, idx) => {
                  const ev = entry.item;
                  const kind = entry.kind;
                  const dayColor =
                    kind === 'EARLY'
                      ? '#38bdf8'
                      : kind === 'LATE'
                        ? '#ef4444'
                        : getItemColorForDay(ev, popupData.day);
                  const dayLabel = kind === 'PLANNED' ? getItemLabelForDay(ev, popupData.day) : null;
                  const totalColors = (ev.colors || []).length;

                  return (
                    <div key={idx} style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      borderLeft: `5px solid ${dayColor}`,
                      backgroundColor: '#0c0b09',
                      borderTop: '1px solid #2a261e',
                      borderRight: '1px solid #2a261e',
                      borderBottom: '1px solid #2a261e',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                        <div>
                          <div style={{ fontWeight: 'bold', color: '#e5e7eb', fontSize: '14px', lineHeight: 1.3, display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span>{ev.name}</span>
                            {kind === 'EARLY' && (
                              <span className="tsp-timing-badge is-early">Realisasi Lebih Awal</span>
                            )}
                            {kind === 'LATE' && (
                              <span className="tsp-timing-badge is-late">Realisasi Lewat Jadwal</span>
                            )}
                            {kind === 'PLANNED' && ev.isEarly && (
                              <span className="tsp-timing-badge is-early">Lebih Awal</span>
                            )}
                            {kind === 'PLANNED' && ev.isCompletedLate && (
                              <span className="tsp-timing-badge is-completed-late">Selesai (Telat)</span>
                            )}
                            {kind === 'PLANNED' && ev.isActiveLate && (
                              <span className="tsp-timing-badge is-late">Telat</span>
                            )}
                          </div>
                          {dayLabel && (
                            <div style={{ marginTop: '4px', display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: 'rgba(212, 175, 55, 0.15)', border: '1px solid rgba(212, 175, 55, 0.4)', color: '#d4af37', padding: '2px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 600 }}>
                              <Tag size={12} />
                              Fase Hari Ini: {dayLabel}
                            </div>
                          )}
                        </div>

                        {kind === 'PLANNED' && (
                          <button
                            type="button"
                            onClick={() => handleOpenColorEditor(ev, popupData.day)}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '6px 10px',
                              borderRadius: '6px',
                              backgroundColor: '#1c1915',
                              border: '1px solid #4a4231',
                              color: '#d4af37',
                              fontSize: '11px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              flexShrink: 0,
                              transition: 'all 0.15s ease',
                            }}
                            onMouseOver={(e) => { e.currentTarget.style.borderColor = '#d4af37'; e.currentTarget.style.backgroundColor = '#26221c'; }}
                            onMouseOut={(e) => { e.currentTarget.style.borderColor = '#4a4231'; e.currentTarget.style.backgroundColor = '#1c1915'; }}
                            title="Ubah warna item untuk tanggal ini atau rentang tertentu"
                          >
                            <Palette size={13} style={{ color: dayColor }} />
                            Ganti Warna
                          </button>
                        )}
                      </div>

                      <div style={{ fontSize: '12px', color: '#9ca3af', display: 'flex', gap: '12px', flexWrap: 'wrap', borderTop: '1px solid #1a1713', paddingTop: '6px' }}>
                        <span>Group: <strong style={{color: '#d4af37'}}>{ev.groupName || '-'}</strong></span>
                        {(ev.workSubCategoryCode || ev.workSubCategoryName) && (
                          <span>Sub Label: <strong style={{color: '#d4af37'}}>{ev.workSubCategoryCode || ev.workSubCategoryName}</strong></span>
                        )}
                        <span>Durasi TS: {format(new Date(ev.startDate), 'dd/MM/yyyy')} s/d {format(new Date(ev.endDate), 'dd/MM/yyyy')}</span>
                        {ev.rekapProgress != null && (
                          <span>Rekap JO: <strong style={{ color: '#e5e7eb' }}>{Number(ev.rekapProgress).toFixed(2)}%</strong></span>
                        )}
                        {kind === 'PLANNED' && totalColors > 0 && (
                          <span style={{ color: '#60a5fa' }}>{totalColors} rentang warna aktif</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-Modal: Color Range Editor */}
      {colorEditor && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.82)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          backdropFilter: 'blur(4px)'
        }} onClick={() => !colorEditor.isSubmitting && setColorEditor(null)}>
          <div style={{
            backgroundColor: '#161513',
            border: '1px solid #4a4231',
            borderRadius: '12px',
            padding: '24px',
            width: '90%',
            maxWidth: '560px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 25px 30px -5px rgba(0,0,0,0.7)',
            overflowY: 'auto',
            gap: '16px'
          }} onClick={e => e.stopPropagation()}>
            
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #363024', paddingBottom: '12px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '17px', color: '#d4af37', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Palette size={18} />
                  {colorEditor.editingColorId ? 'Edit Rentang Warna' : 'Atur Warna & Fase Item'}
                </h3>
                <div style={{ fontSize: '13px', color: '#e5e7eb', marginTop: '4px', fontWeight: 600 }}>
                  {colorEditor.item.name}
                </div>
                <div style={{ fontSize: '11px', color: '#9ca3af' }}>
                  Jadwal pengerjaan: {format(new Date(colorEditor.item.startDate), 'dd/MM/yyyy')} s/d {format(new Date(colorEditor.item.endDate), 'dd/MM/yyyy')}
                </div>
              </div>
              <button 
                onClick={() => !colorEditor.isSubmitting && setColorEditor(null)}
                style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', color: '#9ca3af' }}
              >
                &times;
              </button>
            </div>

            {/* Existing custom colors list (if any) */}
            {colorEditor.item.colors && colorEditor.item.colors.length > 0 && (
              <div style={{ background: '#0c0b09', border: '1px solid #2a261e', borderRadius: '8px', padding: '10px 12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '11px', textTransform: 'uppercase', color: '#d4af37', fontWeight: 'bold', letterSpacing: '0.5px' }}>
                    Daftar Warna yang Sudah Disimpan ({colorEditor.item.colors.length})
                  </span>
                  {colorEditor.editingColorId && (
                    <button
                      type="button"
                      onClick={handleResetToNewRange}
                      style={{ fontSize: '11px', color: '#60a5fa', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                    >
                      + Buat Rentang Baru
                    </button>
                  )}
                </div>
                
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '120px', overflowY: 'auto' }}>
                  {colorEditor.item.colors.map((c) => {
                    const isSelected = colorEditor.editingColorId === c.id;
                    return (
                      <div key={c.id} style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        borderRadius: '6px',
                        background: isSelected ? 'rgba(212, 175, 55, 0.12)' : '#161513',
                        border: isSelected ? '1px solid #d4af37' : '1px solid #2a261e',
                        fontSize: '12px'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ width: '14px', height: '14px', borderRadius: '3px', backgroundColor: c.color, display: 'inline-block', flexShrink: 0 }} />
                          <span style={{ color: '#e5e7eb' }}>
                            {format(new Date(c.startDate), 'dd/MM/yyyy')} s/d {format(new Date(c.endDate), 'dd/MM/yyyy')}
                          </span>
                          {c.label && (
                            <span style={{ color: '#d4af37', background: 'rgba(212, 175, 55, 0.15)', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                              {c.label}
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => handleSelectExistingColorToEdit(c)}
                            style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', padding: '2px' }}
                            title="Edit rentang ini"
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteColorRange(c.id)}
                            style={{ background: 'none', border: 'none', color: '#f87171', cursor: 'pointer', padding: '2px' }}
                            title="Hapus rentang ini"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Rentang Tanggal Pilihan */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '12px', fontWeight: 600, color: '#e5e7eb' }}>
                Rentang Tanggal Berlaku Warna Ini (DD/MM/YYYY):
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <span style={{ fontSize: '10px', color: '#9ca3af' }}>Dari Tanggal (DD/MM/YYYY):</span>
                  <DateInputDDMMYYYY
                    value={colorEditor.startDate}
                    min={colorEditor.minDate}
                    max={colorEditor.maxDate}
                    onChange={(val) => setColorEditor(prev => ({ ...prev, startDate: val }))}
                  />
                </div>
                <span style={{ color: '#9ca3af', fontSize: '12px', marginTop: '14px' }}>s/d</span>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <span style={{ fontSize: '10px', color: '#9ca3af' }}>Sampai Tanggal (DD/MM/YYYY):</span>
                  <DateInputDDMMYYYY
                    value={colorEditor.endDate}
                    min={colorEditor.startDate || colorEditor.minDate}
                    max={colorEditor.maxDate}
                    onChange={(val) => setColorEditor(prev => ({ ...prev, endDate: val }))}
                  />
                </div>
              </div>
            </div>

            {/* Label / Keterangan Fase (Opsional) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '12px', fontWeight: 600, color: '#e5e7eb' }}>
                Label / Keterangan Fase <span style={{ color: '#9ca3af', fontWeight: 'normal' }}>(Opsional):</span>
              </label>
              <input 
                type="text"
                placeholder="Misal: Fabrikasi, Pengiriman, Finishing, Instalasi, dll."
                value={colorEditor.label}
                onChange={(e) => setColorEditor(prev => ({ ...prev, label: e.target.value }))}
                style={{
                  padding: '8px 12px',
                  background: '#0c0b09',
                  border: '1px solid #4a4231',
                  borderRadius: '6px',
                  color: '#e5e7eb',
                  fontSize: '12px',
                  outline: 'none'
                }}
              />
            </div>

            {/* Pilihan Warna (Template Palette Adobe & Custom Hexcode) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ fontSize: '12px', fontWeight: 600, color: '#e5e7eb' }}>
                  Pilih Template Warna (Adobe-style Palettes):
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '11px', color: '#9ca3af' }}>Hex:</span>
                  <input 
                    type="text"
                    value={colorEditor.color}
                    onChange={(e) => {
                      const val = e.target.value;
                      setColorEditor(prev => ({ ...prev, color: val.startsWith('#') ? val : `#${val}` }));
                    }}
                    style={{
                      width: '85px',
                      padding: '4px 8px',
                      background: '#0c0b09',
                      border: '1px solid #4a4231',
                      borderRadius: '4px',
                      color: '#d4af37',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      textAlign: 'center',
                      outline: 'none'
                    }}
                  />
                  <input 
                    type="color"
                    value={colorEditor.color && /^#[0-9A-Fa-f]{6}$/.test(colorEditor.color) ? colorEditor.color : '#d4af37'}
                    onChange={(e) => setColorEditor(prev => ({ ...prev, color: e.target.value }))}
                    style={{
                      width: '32px',
                      height: '28px',
                      padding: '0',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer'
                    }}
                    title="Buka Color Wheel Bebas"
                  />
                </div>
              </div>

              {/* Swatch Palettes Grid */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', background: '#0c0b09', padding: '10px', borderRadius: '8px', border: '1px solid #2a261e' }}>
                {ADOBE_PALETTES.map((group, gIdx) => (
                  <div key={gIdx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '11px', color: '#9ca3af' }}>{group.theme}</span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      {group.colors.map((cHex) => {
                        const isChosen = colorEditor.color?.toLowerCase() === cHex.toLowerCase();
                        return (
                          <button
                            key={cHex}
                            type="button"
                            onClick={() => setColorEditor(prev => ({ ...prev, color: cHex }))}
                            style={{
                              width: '26px',
                              height: '26px',
                              borderRadius: '6px',
                              backgroundColor: cHex,
                              border: isChosen ? '2px solid #fff' : '1px solid rgba(255,255,255,0.15)',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: isChosen ? '0 0 6px rgba(212, 175, 55, 0.8)' : 'none',
                              transform: isChosen ? 'scale(1.15)' : 'scale(1)',
                              transition: 'transform 0.1s ease',
                            }}
                            title={cHex}
                          >
                            {isChosen && <Check size={14} color="#fff" style={{ filter: 'drop-shadow(0 1px 1px #000)' }} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Live Preview Card */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ fontSize: '11px', color: '#9ca3af' }}>Preview Tampilan di Kalender:</span>
              <div style={{
                backgroundColor: colorEditor.color || '#d4af37',
                color: '#fff',
                fontSize: '12px',
                padding: '7px 12px',
                borderRadius: '6px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                boxShadow: '0 2px 4px rgba(0,0,0,0.4)',
                gap: '8px',
              }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{colorEditor.item.name}</div>
                  <div style={{ fontSize: '10px', opacity: 0.85, marginTop: '2px' }}>
                    {formatDateDisplay(colorEditor.startDate)} s/d {formatDateDisplay(colorEditor.endDate)}
                  </div>
                </div>
                {colorEditor.label && (
                  <span style={{ backgroundColor: 'rgba(0,0,0,0.35)', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold' }}>
                    {colorEditor.label}
                  </span>
                )}
              </div>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px', borderTop: '1px solid #363024', paddingTop: '14px' }}>
              <button
                type="button"
                disabled={colorEditor.isSubmitting}
                onClick={() => setColorEditor(null)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '6px',
                  background: '#1c1915',
                  border: '1px solid #4a4231',
                  color: '#e5e7eb',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Batal
              </button>

              <button
                type="button"
                disabled={colorEditor.isSubmitting}
                onClick={handleSaveColorRange}
                style={{
                  padding: '8px 18px',
                  borderRadius: '6px',
                  background: '#d4af37',
                  border: 'none',
                  color: '#0c0b09',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: colorEditor.isSubmitting ? 'not-allowed' : 'pointer',
                  opacity: colorEditor.isSubmitting ? 0.7 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {colorEditor.isSubmitting ? 'Menyimpan...' : (colorEditor.editingColorId ? 'Simpan Perubahan' : 'Simpan Warna')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
