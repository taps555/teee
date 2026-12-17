import React, { useEffect, useSyncExternalStore } from "react";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
  Loader2,
  X,
  HelpCircle,
} from "lucide-react";
import "../styles/ToastHost.css";

// ============================================================
// Store toast internal (pengganti react-hot-toast)
// API kompatibel: toast(), toast.success/error/loading/promise,
// toast.custom, toast.dismiss, toast.remove.
// ============================================================

let toasts = [];
let seq = 0;
const listeners = new Set();
const removeTimers = new Map();

const emit = () => {
  toasts = [...toasts];
  listeners.forEach((listener) => listener());
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = () => toasts;

const DEFAULT_DURATION = 4000;
const ERROR_DURATION = 5000;
const LEAVE_MS = 260;

function removeToastNow(id) {
  const pending = removeTimers.get(id);
  if (pending) {
    clearTimeout(pending);
    removeTimers.delete(id);
  }
  toasts = toasts.filter((item) => item.id !== id);
  emit();
}

function dismissToast(id) {
  if (id === undefined) {
    toasts.forEach((item) => dismissToast(item.id));
    return;
  }
  const target = toasts.find((item) => item.id === id);
  if (!target || target.leaving) return;
  clearTimeout(target.timer);
  toasts = toasts.map((item) => (
    item.id === id ? { ...item, leaving: true, timer: null } : item
  ));
  emit();
  const timer = setTimeout(() => removeToastNow(id), LEAVE_MS);
  removeTimers.set(id, timer);
}

function scheduleDismiss(id, duration) {
  if (!Number.isFinite(duration)) return null;
  return setTimeout(() => dismissToast(id), duration);
}

function upsertToast(type, message, opts = {}) {
  const id = opts.id ?? `dts-${++seq}`;
  const existing = toasts.find((item) => item.id === id);
  if (existing) {
    clearTimeout(existing.timer);
    const pendingRemoval = removeTimers.get(id);
    if (pendingRemoval) {
      clearTimeout(pendingRemoval);
      removeTimers.delete(id);
    }
  }
  const defaultDuration =
    type === "loading" ? Infinity : type === "error" ? ERROR_DURATION : DEFAULT_DURATION;
  const duration = opts.duration !== undefined ? opts.duration : defaultDuration;
  const next = {
    id,
    type,
    message,
    icon: opts.icon,
    duration,
    createdAt: Date.now(),
    leaving: false,
    timer: null,
    render: opts.render,
  };
  next.timer = scheduleDismiss(id, duration);
  if (existing) {
    toasts = toasts.map((item) => (item.id === id ? next : item));
  } else {
    toasts = [...toasts, next];
  }
  emit();
  return id;
}

const toast = (message, opts) => upsertToast("blank", message, opts);
toast.success = (message, opts) => upsertToast("success", message, opts);
toast.error = (message, opts) => upsertToast("error", message, opts);
toast.loading = (message, opts) => upsertToast("loading", message, opts);
toast.warning = (message, opts) => upsertToast("warning", message, opts);
toast.info = (message, opts) => upsertToast("info", message, opts);
toast.dismiss = (id) => dismissToast(id);
toast.remove = (id) => dismissToast(id);

toast.custom = (render, opts = {}) => {
  const id = opts.id ?? `dts-${++seq}`;
  return upsertToast("custom", null, { ...opts, id, render });
};

toast.promise = (promise, messages = {}, opts = {}) => {
  const id = opts.id ?? `dts-${++seq}`;
  const loadingMsg =
    typeof messages.loading === "function" ? messages.loading(promise) : messages.loading;
  upsertToast("loading", loadingMsg || "Memproses...", { ...opts, id, duration: Infinity });
  return Promise.resolve(promise).then(
    (value) => {
      const successMsg =
        typeof messages.success === "function" ? messages.success(value) : messages.success;
      upsertToast("success", successMsg || "Berhasil!", {
        ...opts,
        id,
        duration: opts.success?.duration ?? opts.duration ?? DEFAULT_DURATION,
      });
      return value;
    },
    (error) => {
      const errorMsg =
        typeof messages.error === "function" ? messages.error(error) : messages.error;
      upsertToast("error", errorMsg || "Gagal!", { ...opts, id });
      throw error;
    },
  );
};

// ============================================================
// Komponen host
// ============================================================

const ICONS = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
  loading: Loader2,
  blank: Info,
};

function ToastItem({ item }) {
  const Icon = ICONS[item.type] || Info;
  const isCustom = item.type === "custom";
  const hasTimer = Number.isFinite(item.duration) && item.duration > 0;

  return (
    <div
      className={`dts-toast dts-${item.type}${item.leaving ? " dts-leaving" : ""}`}
      role={item.type === "error" ? "alert" : "status"}
      aria-live="polite"
    >
      {isCustom ? (
        <div className="dts-custom-body">
          {typeof item.render === "function"
            ? item.render({ id: item.id, visible: !item.leaving, dismiss: () => dismissToast(item.id) })
            : item.render}
        </div>
      ) : (
        <>
          <span className="dts-icon-wrap">
            {item.icon ? (
              <span className="dts-emoji">{item.icon}</span>
            ) : (
              <Icon size={18} strokeWidth={2.4} className="dts-icon" />
            )}
          </span>
          <div className="dts-content">
            <div className="dts-message">{item.message}</div>
          </div>
          <button
            type="button"
            className="dts-close"
            onClick={() => dismissToast(item.id)}
            aria-label="Tutup notifikasi"
          >
            <X size={14} />
          </button>
        </>
      )}

      {!isCustom && item.type !== "loading" && hasTimer && (
        <span
          className="dts-progress"
          style={{ animationDuration: `${item.duration}ms` }}
        />
      )}
      {!isCustom && item.type === "loading" && <span className="dts-progress dts-progress-indeterminate" />}
    </div>
  );
}


// ============================================================
// Dialog konfirmasi (pengganti window.confirm) — promise-based,
// tampil sebagai popup animasi di tengah layar.
// confirmDialog("Hapus item?") -> Promise<boolean>
// confirmDialog({ title, message, confirmText, cancelText, danger })
// ============================================================

let confirmState = null;
let confirmSeq = 0;
const confirmListeners = new Set();

const emitConfirm = () => {
  confirmListeners.forEach((listener) => listener());
};
const subscribeConfirm = (listener) => {
  confirmListeners.add(listener);
  return () => confirmListeners.delete(listener);
};
const getConfirmSnapshot = () => confirmState;

export function confirmDialog(input) {
  const options = typeof input === "string" ? { message: input } : (input || {});
  return new Promise((resolve) => {
    confirmState = {
      id: `dtc-${++confirmSeq}`,
      title: options.title ?? "Konfirmasi",
      message: options.message ?? "",
      confirmText: options.confirmText ?? "Ya",
      cancelText: options.cancelText ?? "Batal",
      danger: Boolean(options.danger),
      leaving: false,
      resolve,
    };
    emitConfirm();
  });
}

function finishConfirm(accepted) {
  const current = confirmState;
  if (!current || current.leaving) return;
  confirmState = { ...current, leaving: true };
  emitConfirm();
  setTimeout(() => {
    if (confirmState && confirmState.id === current.id) confirmState = null;
    emitConfirm();
    current.resolve(accepted);
  }, 200);
}

function ConfirmHost() {
  const state = useSyncExternalStore(subscribeConfirm, getConfirmSnapshot, getConfirmSnapshot);

  useEffect(() => {
    if (!state) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") finishConfirm(false);
      if (event.key === "Enter") finishConfirm(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state?.id]);

  if (!state) return null;
  return (
    <div
      className={`dtc-overlay${state.leaving ? " dtc-leaving" : ""}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) finishConfirm(false);
      }}
      role="presentation"
    >
      <div
        className={`dtc-dialog${state.danger ? " dtc-danger" : ""}${state.leaving ? " dtc-leaving" : ""}`}
        role="alertdialog"
        aria-modal="true"
        aria-label={state.title}
      >
        <div className="dtc-icon-wrap">
          {state.danger ? <AlertTriangle size={22} /> : <HelpCircle size={22} />}
        </div>
        <div className="dtc-body">
          <h4 className="dtc-title">{state.title}</h4>
          {state.message ? <p className="dtc-message">{state.message}</p> : null}
        </div>
        <div className="dtc-actions">
          <button type="button" className="dtc-btn dtc-btn-cancel" onClick={() => finishConfirm(false)}>
            {state.cancelText}
          </button>
          <button
            type="button"
            className={`dtc-btn ${state.danger ? "dtc-btn-danger" : "dtc-btn-confirm"}`}
            onClick={() => finishConfirm(true)}
            autoFocus
          >
            {state.confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastHost() {
  const items = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <>
      <div className="dts-container" aria-label="Notifikasi">
        {items.map((item) => (
          <ToastItem key={item.id} item={item} />
        ))}
      </div>
      <ConfirmHost />
    </>
  );
}

export { toast };
export default ToastHost;
