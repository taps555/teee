import React, { useMemo, useRef } from 'react';
import { Calendar } from 'lucide-react';

export const formatDateDisplay = (dateStr) => {
  if (!dateStr) return '';
  try {
    const cleanStr = String(dateStr).slice(0, 10);
    const [y, m, d] = cleanStr.split('-');
    if (y && m && d) return `${d}/${m}/${y}`;
  } catch {}
  return dateStr;
};

export default function DateInputDDMMYYYY({
  value,
  min,
  max,
  onChange,
  disabled = false,
  placeholder = 'DD/MM/YYYY',
  style = {},
  inputStyle = {},
}) {
  const dateInputRef = useRef(null);

  const displayValue = useMemo(() => {
    return formatDateDisplay(value);
  }, [value]);

  const openPicker = () => {
    if (disabled) return;
    if (dateInputRef.current) {
      if (typeof dateInputRef.current.showPicker === 'function') {
        try {
          dateInputRef.current.showPicker();
          return;
        } catch {}
      }
      dateInputRef.current.focus();
    }
  };

  return (
    <div
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        width: '100%',
        minWidth: '110px',
        opacity: disabled ? 0.6 : 1,
        ...style,
      }}
    >
      <input
        type="text"
        readOnly
        value={displayValue}
        placeholder={placeholder}
        onClick={openPicker}
        disabled={disabled}
        style={{
          width: '100%',
          padding: '6px 26px 6px 8px',
          background: '#0c0b09',
          border: '1px solid #4a4231',
          borderRadius: '6px',
          color: '#e5e7eb',
          fontSize: '11px',
          fontWeight: 600,
          outline: 'none',
          cursor: disabled ? 'not-allowed' : 'pointer',
          letterSpacing: '0.3px',
          ...inputStyle,
        }}
      />
      <input
        ref={dateInputRef}
        type="date"
        value={value ? String(value).slice(0, 10) : ''}
        min={min ? String(min).slice(0, 10) : undefined}
        max={max ? String(max).slice(0, 10) : undefined}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        tabIndex={-1}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          opacity: 0,
          cursor: disabled ? 'not-allowed' : 'pointer',
          zIndex: 1,
        }}
      />
      <Calendar
        size={13}
        style={{
          position: 'absolute',
          right: '8px',
          color: '#d4af37',
          pointerEvents: 'none',
          zIndex: 2,
        }}
      />
    </div>
  );
}
