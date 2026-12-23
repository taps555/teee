import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { accessService } from '../services/accessService';
import { ErrorStatusPage } from '../pages/ErrorStatusPage';

const AccessContext = createContext(null);

// Map tab FE -> key modul RBAC.
const TAB_MODULE = {
  'project-board': 'project_board',
  'task-board': 'task_board',
  'data-survey': 'survey',
  'upload-hspk': 'hspk_editor',
  'work-categories': 'hspk_editor',
  'hspk-editor': 'hspk_editor',
  bv: 'bv',
  rab: 'rab',
  'spk-client': 'spk_client',
  'spk-subcon': 'spk_subcon',
  finance: 'finance',
  'pengajuan-bayar': 'finance',
  'permintaan-bayar': 'finance',
  'pembayaran-supplier': 'finance',
  'invoice-supplier': 'finance',
  'pembayaran-jasa': 'finance',
  'invoice-jasa': 'finance',
  'pembayaran-finance': 'finance',
  'invoice-penjualan': 'finance',
  'invoice-operasional': 'finance',
  'pengajuan-tagihan': 'project',
  'buku-besar': 'finance',
  'transfer-bank': 'finance',
  'laporan-laba': 'finance',
  'po-material': 'purchasing',
  'habis-pakai': 'purchasing',
  'kelola-material': 'kelola_material',
  'global-schedule': 'project',
  'time-schedule': 'project',
  'join-opname': 'bv',
  'join-opname-subcon': 'bv',
  complain: 'project',
  'item-tracking': 'purchasing',
  'kelola-jasa': 'purchasing',
  setting: 'setting',
  'activity-log': 'audit',
};

export const AccessProvider = ({ children }) => {
  const [access, setAccess] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) { setReady(true); return; }
    let cancelled = false;
    accessService.getMyAccess()
      .then((response) => { if (!cancelled) setAccess(response.data || null); })
      .catch(() => { /* gagal muat -> fallback tampil semua, backend tetap menjaga */ })
      .finally(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, []);

  const value = useMemo(() => {
    const template = access?.template || null;
    const overrides = access?.overrides || {};
    // OWNER & ADMIN punya akses penuh (ADMIN mengolah data operasional
    // seperti OWNER; OWNER tetap punya kuasa lebih di level sistem).
    const roleNow = access?.role || (() => {
      try { return JSON.parse(localStorage.getItem('user'))?.role || null; } catch { return null; }
    })();
    const isFullAccess = roleNow === 'OWNER' || roleNow === 'ADMIN';
    const level = (module) => {
      if (isFullAccess) return 'MANAGE';
      if (!template) return 'MANAGE'; // belum termuat / fallback
      return template[module] || 'NONE';
    };
    return {
      ready,
      template,
      overrides,
      // True jika user ini punya pengecualian khusus di modul tsb.
      hasOverride: (module) => Object.keys(overrides).some((key) => key.startsWith(`${module}.`) && overrides[key]),
      projectScope: access?.projectScope ?? null,
      role: roleNow,
      level,
      can: (module, min = 'READ') => {
        const rank = { NONE: 0, READ: 1, MANAGE: 2 };
        return rank[level(module)] >= rank[min];
      },
      canTab: (tab) => {
        const module = TAB_MODULE[tab];
        if (!module) return true;
        return level(module) !== 'NONE';
      },
    };
  }, [access, ready]);

  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
};

export const useAccess = () => useContext(AccessContext) || {
  ready: true, template: null, projectScope: null, role: null,
  level: () => 'MANAGE', can: () => true, canTab: () => true,
};

// Guard halaman untuk akses URL langsung: blok tab yang tidak punya akses.
const GUARD_MESSAGE = {
  project: 'Project', survey: 'Survey', hspk_editor: 'Editor HSPK/AHSP', upload_hspk: 'Upload HSPK / AHSP', design: 'Penawaran Desain', bv: 'Back Up Volume',
  rab: 'RAB Budgeting', spk_client: 'SPK Client', spk_subcon: 'SPK Subcon',
  finance: 'Finance', purchasing: 'Purchasing', setting: 'Setting', audit: 'Activity Log',
};

export const PageGuard = ({ tab, children }) => {
  const { ready, canTab } = useAccess();
  if (!ready) {
    return (
      <div className="auth-splash" style={{ height: '100%' }}>
        <div className="splash-logo" style={{ fontSize: '1rem' }}>DIVES CORP.</div>
        <div className="splash-spinner" />
      </div>
    );
  }
  if (!canTab(tab)) {
    return <ErrorStatusPage status={403} pageLabel={GUARD_MESSAGE[tab] || tab} />;
  }
  return children;
};
