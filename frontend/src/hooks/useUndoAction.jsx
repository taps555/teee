import React, { useState, useRef, useEffect, useCallback } from 'react';
import { toast } from '../components/ToastHost';
import UndoToast from '../components/UndoToast';

/**
 * Hook untuk menangani aksi tertunda dengan kemampuan pembatalan (Undo).
 * Sangat ideal untuk penghapusan (delete) tunggal maupun massal.
 */
export function useUndoAction() {
  const [pendingIds, setPendingIds] = useState(new Set());
  const pendingActionsRef = useRef(new Map());

  // Membersihkan aksi pending saat unmount (eksekusi langsung sebelum keluar halaman)
  useEffect(() => {
    const currentActions = pendingActionsRef.current;
    return () => {
      currentActions.forEach((action) => {
        if (action.timerId) clearTimeout(action.timerId);
        // Jalankan eksekusi backend di latar belakang agar data tidak menggantung
        try {
          action.onExecute?.().catch((err) => console.error('Unmount delete error:', err));
        } catch (e) {
          console.error(e);
        }
      });
      currentActions.clear();
    };
  }, []);

  const scheduleDelete = useCallback(({
    itemIds = [],
    title = 'Item dihapus',
    onExecute,
    delay = 8000,
  }) => {
    if (!itemIds || itemIds.length === 0) return;

    const actionId = `action-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    const idsToHide = Array.isArray(itemIds) ? itemIds : [itemIds];

    // 1. Sembunyikan item seketika dari UI (Optimistic hide)
    setPendingIds((prev) => {
      const next = new Set(prev);
      idsToHide.forEach((id) => next.add(id));
      return next;
    });

    let toastId = null;

    // Fungsi pembatalan (Undo)
    const handleUndo = () => {
      const action = pendingActionsRef.current.get(actionId);
      if (action) {
        if (action.timerId) clearTimeout(action.timerId);
        pendingActionsRef.current.delete(actionId);
      }

      if (toastId) {
        toast.dismiss(toastId);
      }

      // Kembalikan item ke UI
      setPendingIds((prev) => {
        const next = new Set(prev);
        idsToHide.forEach((id) => next.delete(id));
        return next;
      });

      toast.success('Penghapusan dibatalkan.', {
        id: `undo-success-${actionId}`,
        icon: '↩️',
        duration: 3000,
      });
    };

    // Fungsi eksekusi ke backend saat timer habis atau user klik X
    const handleCommit = async () => {
      const action = pendingActionsRef.current.get(actionId);
      if (!action) return; // Sudah dieksekusi atau dibatalkan

      if (action.timerId) clearTimeout(action.timerId);
      pendingActionsRef.current.delete(actionId);

      if (toastId) {
        toast.dismiss(toastId);
      }

      try {
        await onExecute?.();
      } catch (err) {
        console.error('Error executing delete after undo window:', err);
        toast.error(err?.message || 'Gagal menghapus item dari server.');
      } finally {
        // Hapus dari pending set
        setPendingIds((prev) => {
          const next = new Set(prev);
          idsToHide.forEach((id) => next.delete(id));
          return next;
        });
      }
    };

    // Set timer otomatis
    const timerId = setTimeout(() => {
      handleCommit();
    }, delay);

    // Simpan referensi action
    pendingActionsRef.current.set(actionId, {
      timerId,
      onExecute: handleCommit,
      ids: idsToHide,
    });

    // 2. Munculkan Toast Undo di layar
    toastId = toast.custom(
      (t) =>
        React.createElement(UndoToast, {
          t,
          message: title,
          duration: delay,
          onUndo: handleUndo,
          onCommit: handleCommit,
        }),
      {
        duration: delay + 500,
        position: 'bottom-center',
      }
    );
  }, []);

  const isPendingDelete = useCallback((id) => {
    return pendingIds.has(id);
  }, [pendingIds]);

  return {
    pendingIds,
    isPendingDelete,
    scheduleDelete,
  };
}
