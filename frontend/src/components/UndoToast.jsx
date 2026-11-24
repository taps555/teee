import React, { useState, useEffect, useRef } from 'react';
import { Trash2, Undo2, X } from 'lucide-react';

/**
 * Komponen Toast Undo dengan progress bar dan countdown detik.
 * Didesain khusus untuk tema dark gold Divescorp.
 */
export default function UndoToast({
  t,
  message = 'Item dihapus',
  duration = 8000,
  onUndo,
  onCommit,
}) {
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(duration / 1000));
  const startTimeRef = useRef(Date.now());
  const [progress, setProgress] = useState(100);

  useEffect(() => {
    const totalMs = duration;
    const interval = setInterval(() => {
      const elapsed = Date.now() - startTimeRef.current;
      const remainingMs = Math.max(0, totalMs - elapsed);
      const remainingSec = Math.ceil(remainingMs / 1000);

      setSecondsLeft(remainingSec);
      setProgress((remainingMs / totalMs) * 100);

      if (remainingMs <= 0) {
        clearInterval(interval);
      }
    }, 100);

    return () => clearInterval(interval);
  }, [duration]);

  return (
    <div
      style={{
        background: '#161412',
        border: '1px solid #d4af37',
        borderRadius: '8px',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.85), 0 0 12px rgba(212, 175, 55, 0.2)',
        color: '#f5efe6',
        padding: '10px 14px',
        minWidth: '320px',
        maxWidth: '440px',
        position: 'relative',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        fontFamily: "'Manrope', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        {/* Ikon tong sampah merah lembut */}
        <div
          style={{
            width: '28px',
            height: '28px',
            borderRadius: '6px',
            background: 'rgba(239, 68, 68, 0.15)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#ef4444',
            flexShrink: 0,
          }}
        >
          <Trash2 size={14} />
        </div>

        {/* Info item & countdown */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: '12.5px',
              fontWeight: 600,
              color: '#f5efe6',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              lineHeight: 1.3,
            }}
            title={message}
          >
            {message}
          </div>
          <div style={{ fontSize: '11px', color: '#a8a29e', marginTop: '1px' }}>
            Dihapus dalam <strong style={{ color: '#d4af37' }}>{secondsLeft}s</strong>
          </div>
        </div>

        {/* Tombol Batalkan (Undo) */}
        <button
          type="button"
          onClick={() => onUndo && onUndo()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            padding: '5px 11px',
            background: 'rgba(212, 175, 55, 0.16)',
            border: '1px solid #d4af37',
            borderRadius: '6px',
            color: '#d4af37',
            fontWeight: 700,
            fontSize: '11.5px',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            flexShrink: 0,
            letterSpacing: '0.02em',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = '#d4af37';
            e.currentTarget.style.color = '#12110f';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'rgba(212, 175, 55, 0.16)';
            e.currentTarget.style.color = '#d4af37';
          }}
        >
          <Undo2 size={13} />
          BATALKAN
        </button>

        {/* Tombol Close (Hapus sekarang tanpa menunggu) */}
        <button
          type="button"
          onClick={() => onCommit && onCommit()}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#78716c',
            cursor: 'pointer',
            padding: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '4px',
            flexShrink: 0,
          }}
          title="Hapus sekarang tanpa menunggu timer"
          onMouseEnter={(e) => {
            e.currentTarget.style.color = '#e7e5e4';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = '#78716c';
          }}
        >
          <X size={14} />
        </button>
      </div>

      {/* Progress bar di bagian bawah toast */}
      <div
        style={{
          width: '100%',
          height: '2px',
          background: 'rgba(212, 175, 55, 0.2)',
          borderRadius: '1px',
          overflow: 'hidden',
          marginTop: '2px',
        }}
      >
        <div
          style={{
            width: `${progress}%`,
            height: '100%',
            background: '#d4af37',
            transition: 'width 0.1s linear',
          }}
        />
      </div>
    </div>
  );
}
