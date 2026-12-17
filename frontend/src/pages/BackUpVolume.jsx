import React, { useState, useEffect, useRef, useCallback } from 'react';
import ProjectSelector from '../components/ProjectSelector';
import styles from '../styles/BackUpVolume.module.css';
import Header from '../components/Header';
import { useProjects } from '../hooks/useProjects';
import { useBvItems } from '../hooks/useBvItems';
import { groupService } from '../services/groupService';
import { hspkService } from '../services/hspkService';
import { workCategoryService } from '../services/workCategoryService';
import {
  changeWorkCategory,
  getInitialWorkClassification,
  getWorkClassificationLabel,
  getWorkSubCategoryValidationError,
  getBvDisciplinePayload,
  hasWorkClassificationChanged,
  requiresHeaderCategoryChangeConfirmation,
} from '../utils/workSubCategorySelection';
import { countItemsBySubCategory, filterItemTreeBySubCategory } from '../utils/workSubCategoryFilter';
import { Pencil, Trash2, Plus, RefreshCw, Download, Eye, ChevronDown, History, Copy } from 'lucide-react';
import BvRabHistoryPanel from '../components/BvRabHistoryPanel';
import BvRabApprovalBar from '../components/BvRabApprovalBar';
import { useUndoAction } from '../hooks/useUndoAction';
import { toast, confirmDialog } from '../components/ToastHost';

// Konversi angka ke romawi (mendukung nilai berapa pun, bukan cuma 1-15).
const toRoman = (value) => {
  let rest = Math.max(1, Math.floor(Number(value) || 0));
  if (rest > 3999) return String(rest);
  const table = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let out = '';
  for (const [amount, symbol] of table) {
    while (rest >= amount) {
      out += symbol;
      rest -= amount;
    }
  }
  return out;
};

// Fitur approval/baseline BV/RAB dinonaktifkan sementara. Komponen dan logika
// tetap ada agar mudah diaktifkan kembali; saat false, tidak ada bar approval,
// tidak ada kunci edit, dan Riwayat/Undo tetap berjalan seperti biasa.
const BV_RAB_APPROVAL_UI_ENABLED = false;


// ================================================================
// MODAL GROUP / SUB-GROUP
// ================================================================
function GroupModal({ isOpen, onClose, projectId, parentId, editGroup, onSuccess }) {
  const [name, setName] = useState('');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setName(editGroup?.name || '');
      setReference(editGroup?.reference || '');
      setError(null);
    }
  }, [isOpen, editGroup]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);

    try {
      if (editGroup) {
        await groupService.update(editGroup.id, { name: name.trim(), reference: reference.trim() || null });
      } else {
        await groupService.create(projectId, { name: name.trim(), parentId: parentId || null, reference: reference.trim() || null });
      }
      onSuccess();
      onClose();
    } catch (err) {
      setError(err.message || 'Gagal menyimpan Group');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalBox} style={{ maxWidth: 440 }}>
        <div className={styles.modalHeader}>
          <h3>{editGroup ? 'Edit Group' : 'Tambah Group Pekerjaan'}</h3>
          <button type="button" className={styles.closeBtn} onClick={onClose}>✕</button>
        </div>
        {error && <div style={{ color: '#ff6b6b', background: '#3a1c1c', padding: 8, borderRadius: 3, marginBottom: 10, fontSize: 11 }}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className={styles.formGroup}>
            <label>Nama Group</label>
            <input
              type="text"
              placeholder="mis. Pekerjaan Persiapan"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div style={{ marginTop: 14, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className={styles.btnOutline} onClick={onClose} disabled={saving}>Batal</button>
            <button type="submit" className={styles.btnPrimary} disabled={saving}>
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ================================================================
// MODAL TAMBAH / EDIT ITEM BV
// ================================================================
// Kunci stabil per baris breakdown dimensi. Dipakai untuk ceklis pilih-banyak
// saat memindah urutan; TIDAK dikirim ke server (payload disusun per field).
let breakdownKeySeq = 0;
const nextBreakdownKey = () => `bd-${++breakdownKeySeq}`;

const createBreakdownRow = (overrides = {}) => ({
  _key: nextBreakdownKey(),
  keterangan: '',
  // Ceklis dimensi default mati; pengguna menyalakan sendiri yang dipakai.
  panjang: '', isPChecked: false,
  lebar: '', isLChecked: false,
  tinggi: '', isTChecked: false,
  luas: '', isLuasChecked: false,
  keliling: '', isKelChecked: false,
  diameter: '',
  berat: '', isBeratChecked: false,
  jumlahSisi: 1, jumlahBh: 1, waste: 0,
  ...overrides,
});

function BvItemModal({ isOpen, onClose, projectId, groupId, parentBvItemId, parentItem, editItem, project, activeFilter, bvItems = [], onSuccess }) {
  const hspkPeriod = project?.hspkPeriod;
  const projectCategories = (project?.workCategories || [])
    .filter((entry) => entry.isActive && entry.workCategory?.isActive !== false)
    .sort((a, b) =>
      (a.workCategory?.sortOrder ?? 0) - (b.workCategory?.sortOrder ?? 0)
      || String(a.workCategory?.name || '').localeCompare(String(b.workCategory?.name || '')),
    );
  const selectableProjectCategories = projectCategories.filter(
    (entry) => String(entry.workCategory?.code || '').trim().toUpperCase() !== 'GENERAL',
  );
  const hasConfiguredWorkCategories = selectableProjectCategories.length > 0;
  const inheritedWorkCategoryId = parentItem?.workCategoryId || null;
  const initialWorkCategoryId = editItem
    ? (editItem.workCategoryId || inheritedWorkCategoryId || '')
    : (inheritedWorkCategoryId || '');
  const [mode, setMode] = useState('custom');
  const [sourceJobTypeId, setSourceJobTypeId] = useState('');
  const [name, setName] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [paymentUnit, setPaymentUnit] = useState('');
  const [ecommerceLink, setEcommerceLink] = useState('');
  const inheritedLabel = parentItem?.disciplineLabel || '';
  const isRootItem = !parentBvItemId;
  const canChooseCategory = isRootItem && !editItem?.parentBvItemId;
  const [workCategoryId, setWorkCategoryId] = useState(initialWorkCategoryId);
  const [workSubCategoryId, setWorkSubCategoryId] = useState(() => (
    getInitialWorkClassification({ editItem, parentItem }).workSubCategoryId
  ));
  const [classificationTouched, setClassificationTouched] = useState(false);
  const [subcategories, setSubcategories] = useState([]);
  const [loadingSubcategories, setLoadingSubcategories] = useState(false);
  const subcategoryRequestRef = useRef(0);
  const selectedProjectCategory = projectCategories.find(
    (entry) => entry.workCategoryId === workCategoryId,
  );
  const isLegacyGeneralEdit = Boolean(
    editItem
      && editItem.workCategoryId
      && editItem.workCategoryId === workCategoryId
      && String(selectedProjectCategory?.workCategory?.code || '').trim().toUpperCase() === 'GENERAL',
  );
  const [disciplineLabel, setDisciplineLabel] = useState(() => {
    if (editItem) return editItem.disciplineLabel || 'GENERAL';
    return inheritedLabel;
  });

  const [jobTypes, setJobTypes] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isOpen || !workCategoryId || mode === 'header') {
      subcategoryRequestRef.current += 1;
      setSubcategories([]);
      setLoadingSubcategories(false);
      return;
    }

    const requestId = subcategoryRequestRef.current + 1;
    subcategoryRequestRef.current = requestId;
    setLoadingSubcategories(true);
    workCategoryService.getSubcategories(workCategoryId)
      .then((result) => {
        if (subcategoryRequestRef.current !== requestId) return;
        const rows = Array.isArray(result) ? result : result?.data || [];
        const activeRows = rows.filter((row) => row.isActive !== false);
        setSubcategories(activeRows);
        setWorkSubCategoryId((current) => (
          current && !activeRows.some((row) => row.id === current) ? '' : current
        ));
      })
      .catch((err) => {
        if (subcategoryRequestRef.current !== requestId) return;
        setSubcategories([]);
        setError(err?.message || 'Gagal memuat subkategori.');
      })
      .finally(() => {
        if (subcategoryRequestRef.current === requestId) setLoadingSubcategories(false);
      });

    return () => {
      if (subcategoryRequestRef.current === requestId) subcategoryRequestRef.current += 1;
    };
  }, [isOpen, workCategoryId, mode]);

  // Reset kategori saat modal dibuka; anak selalu mengikuti kategori induk.
  useEffect(() => {
    if (!isOpen) return;
    const classification = getInitialWorkClassification({ editItem, parentItem });
    setWorkCategoryId(classification.workCategoryId);
    setWorkSubCategoryId(classification.workSubCategoryId);
    setClassificationTouched(false);
    setDisciplineLabel(editItem?.disciplineLabel || parentItem?.disciplineLabel || '');
  }, [
    isOpen,
    editItem?.workCategoryId,
    editItem?.workSubCategoryId,
    editItem?.isHeaderOnly,
    editItem?.disciplineLabel,
    parentItem?.workCategoryId,
    parentItem?.disciplineLabel,
    activeFilter,
    project?.id,
  ]);

  const [breakdowns, setBreakdowns] = useState(() => [createBreakdownRow()]);
  // Ceklis pilih-banyak untuk memindah beberapa baris sekaligus (tanpa drag).
  const [selectedBreakdownKeys, setSelectedBreakdownKeys] = useState([]);

  // Item baru mengikuti mode sumber harga kategori; item edit tidak diubah otomatis.
  useEffect(() => {
    if (!isOpen || editItem) return;
    setMode(selectedProjectCategory?.pricingMode === 'HSPK' ? 'hspk' : 'custom');
  }, [isOpen, editItem?.id]);

  // Muat daftar AHSP saat periode/kategori berubah; pencarian dikirim ke server
  // (debounce) agar tidak terbatas pada 100 item pertama yang ke-load.
  useEffect(() => {
    if (!isOpen) return;

    const timer = setTimeout(() => {
      const params = { limit: 100 };
      if (hspkPeriod) params.period = hspkPeriod;
      if (searchQuery.trim().length >= 2) params.search = searchQuery.trim();
      if (selectedProjectCategory) {
        params.workCategoryId = selectedProjectCategory.workCategoryId;
        if (selectedProjectCategory.grade) params.grade = selectedProjectCategory.grade;
      } else if (disciplineLabel && disciplineLabel !== 'GENERAL') {
        params.discipline = disciplineLabel;
        const matchedGrade = disciplineLabel === 'INTERIOR'
          ? project?.interiorGrade
          : disciplineLabel === 'SIPIL'
            ? project?.sipilGrade
            : null;
        if (matchedGrade) params.grade = matchedGrade;
      }

      if (selectedProjectCategory?.pricingMode !== 'CUSTOM' || !selectedProjectCategory) {
        hspkService.getJobTypes(params)
          .then(res => setJobTypes(Array.isArray(res) ? res : res?.data || []))
          .catch((err) => console.error("Gagal load jobTypes:", err));
      } else {
        setJobTypes([]);
        setSourceJobTypeId('');
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [
    isOpen,
    hspkPeriod,
    disciplineLabel,
    workCategoryId,
    searchQuery,
    selectedProjectCategory?.pricingMode,
    selectedProjectCategory?.grade,
    selectedProjectCategory?.workCategoryId,
    project?.interiorGrade,
    project?.sipilGrade,
  ]);

  // Inisialisasi isi form hanya saat modal/data item berubah.
  useEffect(() => {
    if (!isOpen) return;

    if (editItem) {
      if (editItem.isHeaderOnly) {
        setMode('header');
      } else if (editItem.sourceJobTypeId) {
        setMode('hspk');
      } else {
        setMode('custom');
      }
      setSourceJobTypeId(editItem.sourceJobTypeId || '');
      setName(editItem.name || '');
      setKeterangan(editItem.keterangan || '');
      setPaymentUnit(editItem.paymentUnit || '');
      setEcommerceLink(editItem.ecommerceLink || '');
      setDisciplineLabel(editItem.disciplineLabel || 'GENERAL');
      if (editItem.breakdowns?.length > 0) {
        setBreakdowns(editItem.breakdowns.map(b => createBreakdownRow({
          _key: b.id || nextBreakdownKey(),
          keterangan: b.keterangan || '',
          panjang: renderBvNumber(b.panjang), isPChecked: !!b.isPChecked,
          lebar: renderBvNumber(b.lebar), isLChecked: !!b.isLChecked,
          tinggi: renderBvNumber(b.tinggi), isTChecked: !!b.isTChecked,
          luas: renderBvNumber(b.luas), isLuasChecked: !!b.isLuasChecked,
          keliling: renderBvNumber(b.keliling), isKelChecked: !!b.isKelChecked,
          berat: renderBvNumber(b.berat), isBeratChecked: !!b.isBeratChecked,
          diameter: renderBvNumber(b.diameter),
          jumlahSisi: renderBvNumber(b.jumlahSisi) || 1,
          jumlahBh: renderBvNumber(b.jumlahBh) || 1,
          waste: renderBvNumber(b.waste) || 0,
        })));
      }
    } else {
      setMode('custom');
      setSourceJobTypeId('');
      setName('');
      setKeterangan('');
      setPaymentUnit('');
      setEcommerceLink('');
      setBreakdowns([createBreakdownRow()]);
    }
    setError(null);
    setSelectedBreakdownKeys([]);
  }, [isOpen, editItem, parentBvItemId]);

  const filteredJobTypes = jobTypes.filter(j =>
    !searchQuery || j.name?.toLowerCase().includes(searchQuery.toLowerCase()) || (j.code && j.code.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const handleJobTypeSelect = (e) => {
    const jtId = e.target.value;
    setSourceJobTypeId(jtId);
    if (jtId) {
      const jt = jobTypes.find(j => j.id === jtId);
      if (jt) {
        setName(jt.name);
        setPaymentUnit(jt.paymentUnit);
        // Jika BV label GENERAL, ambil disiplin dari master AHSP yang dipilih
        if (disciplineLabel === 'GENERAL' && jt.discipline) {
          // disimpan di state lokal untuk dikirim ke backend sebagai ahspDiscipline
          setDisciplineLabel(jt.discipline);
        }
      }
    }
  };

  const handleAddBreakdown = () => {
    setBreakdowns(prev => [...prev, createBreakdownRow()]);
  };

  // Panah atas/bawah per kartu: memindah satu baris satu langkah.
  const moveBreakdownByOffset = (key, direction) => {
    setBreakdowns(prev => {
      const index = prev.findIndex(b => b._key === key);
      if (index === -1) return prev;
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  // ---- Ceklis pilih-banyak (tanpa drag) ----
  const toggleBreakdownSelected = (key) => {
    setSelectedBreakdownKeys(prev => (
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    ));
  };

  // Geser semua baris terpilih satu langkah, melewati baris yang tidak terpilih.
  const nudgeSelectedBreakdown = (direction) => {
    setBreakdowns(prev => {
      const selected = new Set(selectedBreakdownKeys);
      if (selected.size === 0) return prev;
      const next = [...prev];
      if (direction < 0) {
        for (let i = 1; i < next.length; i += 1) {
          if (selected.has(next[i]._key) && !selected.has(next[i - 1]._key)) {
            [next[i - 1], next[i]] = [next[i], next[i - 1]];
          }
        }
      } else {
        for (let i = next.length - 2; i >= 0; i -= 1) {
          if (selected.has(next[i]._key) && !selected.has(next[i + 1]._key)) {
            [next[i], next[i + 1]] = [next[i + 1], next[i]];
          }
        }
      }
      return next;
    });
  };

  const selectedBreakdownSet = new Set(selectedBreakdownKeys);
  const canNudgeUp = breakdowns.some((b, i) => (
    i > 0 && selectedBreakdownSet.has(b._key) && !selectedBreakdownSet.has(breakdowns[i - 1]._key)
  ));
  const canNudgeDown = breakdowns.some((b, i) => (
    i < breakdowns.length - 1 && selectedBreakdownSet.has(b._key) && !selectedBreakdownSet.has(breakdowns[i + 1]._key)
  ));

  const normalizeBvInput = (value, field, fallback = null) => {
    const raw = String(value ?? '').trim();
    if (raw === '' || raw === '-') return fallback;
    const number = Number(raw.replace(',', '.'));
    if (!Number.isFinite(number)) throw new Error(`${field} harus berupa angka.`);
    if (number < 0) throw new Error(`${field} tidak boleh negatif.`);
    return number;
  };

  const getBreakdownPayload = (b) => ({
    keterangan: b.keterangan || null,
    diameter: normalizeBvInput(b.diameter, 'Diameter'),
    panjang: normalizeBvInput(b.panjang, 'Panjang'),
    isPChecked: b.isPChecked,
    lebar: normalizeBvInput(b.lebar, 'Lebar'),
    isLChecked: b.isLChecked,
    tinggi: normalizeBvInput(b.tinggi, 'Tinggi'),
    isTChecked: b.isTChecked,
    luas: normalizeBvInput(b.luas, 'Luas'),
    isLuasChecked: b.isLuasChecked,
    keliling: normalizeBvInput(b.keliling, 'Keliling'),
    isKelChecked: b.isKelChecked,
    berat: normalizeBvInput(b.berat, 'Berat'),
    isBeratChecked: b.isBeratChecked,
    jumlahSisi: normalizeBvInput(b.jumlahSisi, 'Jumlah sisi', 1),
    jumlahBh: normalizeBvInput(b.jumlahBh, 'Jumlah buah', 1),
    waste: normalizeBvInput(b.waste, 'Waste', 0),
  });

  const handleModeChange = (nextMode) => {
    setMode(nextMode);
    if (nextMode === 'header') {
      setWorkSubCategoryId('');
      setClassificationTouched(true);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const isHeaderOnly = mode === 'header';
      const originalClassification = editItem ? {
        isHeaderOnly: editItem.isHeaderOnly,
        workCategoryId: editItem.workCategoryId,
        workSubCategoryId: editItem.workSubCategoryId,
        parentBvItemId: editItem.parentBvItemId,
      } : null;
      const nextClassification = {
        isHeaderOnly,
        workCategoryId,
        workSubCategoryId: isHeaderOnly ? null : workSubCategoryId,
        parentBvItemId,
      };
      const classificationChanged = editItem
        ? hasWorkClassificationChanged(originalClassification, nextClassification)
        : true;
      const hasChildren = editItem
        ? bvItems.some((item) => item.parentBvItemId === editItem.id)
        : false;
      if (requiresHeaderCategoryChangeConfirmation({ editItem, hasChildren, nextWorkCategoryId: workCategoryId })
        && !(await confirmDialog('Header ini memiliki suburaian. Mengubah kategori akan mengubah klasifikasi header dan turunannya. Lanjutkan?'))) {
        setSaving(false);
        return;
      }
      const subcategoryError = getWorkSubCategoryValidationError({
        isHeaderOnly,
        projectHasWorkCategories: hasConfiguredWorkCategories,
        workCategoryId,
        workSubCategoryId,
        isEdit: Boolean(editItem),
        classificationTouched: classificationTouched || classificationChanged,
        subcategoryOptionsLoaded: hasConfiguredWorkCategories && Boolean(workCategoryId) && !loadingSubcategories,
        subcategoryOptionCount: subcategories.length,
      });
      if (subcategoryError) throw new Error(subcategoryError);
      if (projectCategories.length > 0 && !workCategoryId && !editItem) {
        throw new Error(parentBvItemId
          ? 'Kategori item induk belum ditetapkan. Edit item induk terlebih dahulu.'
          : 'Pilih kategori pekerjaan.');
      }
      if (projectCategories.length === 0 && !parentBvItemId && !editItem
        && !workCategoryId) {
        throw new Error('Proyek ini belum memiliki kategori pekerjaan aktif. Tambahkan kategori pada pengaturan proyek terlebih dahulu.');
      }
      if (canChooseCategory && workCategoryId && !isLegacyGeneralEdit) {
        const chosenCode = String(selectedProjectCategory?.workCategory?.code || '').toUpperCase();
        if (chosenCode === 'GENERAL' || !chosenCode) {
          throw new Error('Kategori General tidak dapat dipilih. Pilih kategori pekerjaan.');
        }
      }
      if (mode === 'hspk' && selectedProjectCategory?.pricingMode === 'CUSTOM') {
        throw new Error('Kategori ini memakai mode CUSTOM dan tidak memiliki master AHSP.');
      }
      const payload = {
        groupId: groupId || null,
        parentBvItemId: parentBvItemId || null,
        isHeaderOnly,
        sourceJobTypeId: mode === 'hspk' ? (sourceJobTypeId || null) : null,
        name: name.trim(),
        keterangan: keterangan.trim() || null,
        paymentUnit: isHeaderOnly ? null : paymentUnit.trim(),
        ecommerceLink: isHeaderOnly ? null : (ecommerceLink.trim() || null),
        disciplineLabel: canChooseCategory
          ? getBvDisciplinePayload({ workCategoryId, disciplineLabel })
          : undefined,
        ...(editItem && !classificationChanged
          ? {}
          : {
            workCategoryId: workCategoryId || null,
            workSubCategoryId: isHeaderOnly ? null : (workSubCategoryId || null),
          }),
        ahspDiscipline: (!workCategoryId && mode === 'hspk')
          ? (sourceJobTypeId ? undefined : null)
          : undefined,
        breakdowns: isHeaderOnly ? [] : breakdowns.map(getBreakdownPayload),
      };

      const { bvService } = await import('../services/bvService');
      if (editItem) {
        await bvService.update(editItem.id, payload);
      } else {
        await bvService.create(projectId, payload);
      }

      onSuccess();
      onClose();
      setSelectedBreakdownKeys([]);
    } catch (err) {
      setError(err.message || 'Gagal menyimpan item BV');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalBox} ${styles.bvItemModalBox}`}>
        <div className={styles.modalHeader}>
          <h3>{editItem ? 'Edit Baris Pekerjaan (BV)' : parentBvItemId ? 'Tambah Sub Uraian Pekerjaan' : 'Tambah Baris Pekerjaan (BV)'}</h3>
          <button type="button" className={styles.closeBtn} onClick={onClose}>✕</button>
        </div>

        {error && <div style={{ color: '#ff6b6b', background: '#3a1c1c', padding: 8, borderRadius: 3, marginBottom: 10, fontSize: 11 }}>{error}</div>}

        <form onSubmit={handleSubmit}>
          {/* Modal lebar: tiga bagian klasifikasi dijejer agar tidak menyisakan
              ruang kosong. Di layar sempit kembali menumpuk satu kolom. */}
          <div className={styles.bvMetaRow}>
          <div className={styles.bvInputSection}>
            <div className={styles.bvSectionTitle}>1. Sumber pekerjaan</div>
            <div className={styles.formGroup}>
              <label>Mode input</label>
              <select value={mode} onChange={(e) => handleModeChange(e.target.value)}>
                <option value="hspk">Dari Master HSPK/AHSP</option>
                <option value="custom">Custom (input manual)</option>
                {!parentBvItemId && <option value="header">Header / Judul Pekerjaan</option>}
              </select>
            </div>
          </div>

          <div className={styles.bvInputSection}>
            <div className={styles.bvSectionTitle}>2. Kategori pekerjaan</div>
            {selectableProjectCategories.length > 0 ? (
              <div className={styles.formGroup}>
                <label>{canChooseCategory ? 'Kategori proyek' : 'Kategori induk (diwariskan)'}</label>
                <select
                  value={workCategoryId}
                  onChange={async (event) => {
                    if (!canChooseCategory) return;
                    const nextId = event.target.value;
                    if (requiresHeaderCategoryChangeConfirmation({
                      editItem,
                      hasChildren: bvItems.some((item) => item.parentBvItemId === editItem?.id),
                      nextWorkCategoryId: nextId,
                    }) && !(await confirmDialog('Header ini memiliki suburaian. Mengubah kategori akan mengubah klasifikasi header dan turunannya. Lanjutkan?'))) {
                      return;
                    }
                    const changed = changeWorkCategory({ workCategoryId, workSubCategoryId }, nextId);
                    setWorkCategoryId(changed.workCategoryId);
                    setWorkSubCategoryId(changed.workSubCategoryId);
                    setClassificationTouched(true);
                    setDisciplineLabel('');
                  }}
                  disabled={!canChooseCategory}
                  required={canChooseCategory && (!editItem || classificationTouched)}
                >
                  {canChooseCategory && !workCategoryId && (
                    <option value="">Pilih kategori pekerjaan</option>
                  )}
                  {isLegacyGeneralEdit && (
                    <option value={workCategoryId}>
                      {String(selectedProjectCategory?.workCategory?.code || 'GENERAL').toUpperCase()} (kategori lama)
                    </option>
                  )}
                  {selectableProjectCategories.map((entry) => (
                    <option key={entry.workCategoryId} value={entry.workCategoryId}>
                      {String(entry.workCategory?.code || '').toUpperCase()}
                    </option>
                  ))}
                </select>
                {selectedProjectCategory?.pricingMode === 'CUSTOM' && mode === 'hspk' && (
                  <small className={styles.inheritedHint}>Kategori ini memakai sumber harga CUSTOM.</small>
                )}
              </div>
            ) : (
              <small className={styles.inheritedHint}>
                Proyek ini belum memiliki kategori pekerjaan aktif. Tambahkan kategori pada pengaturan proyek terlebih dahulu.
              </small>
            )}
          </div>

          {mode !== 'header' && workCategoryId && (
            <div className={styles.bvInputSection}>
              <div className={styles.bvSectionTitle}>3. Subkategori pekerjaan</div>
              <div className={styles.formGroup}>
                <label>{parentBvItemId ? 'Subkategori baris' : 'Subkategori'}</label>
                <select
                  value={workSubCategoryId}
                  onChange={(event) => {
                    setWorkSubCategoryId(event.target.value);
                    setClassificationTouched(true);
                  }}
                  disabled={loadingSubcategories}
                  required={!editItem || classificationTouched}
                >
                  <option value="">
                    {loadingSubcategories ? 'Memuat subkategori...' : 'Pilih subkategori pekerjaan'}
                  </option>
                  {subcategories.map((subcategory) => (
                    <option key={subcategory.id} value={subcategory.id}>
                      {subcategory.code} — {subcategory.name}
                      {subcategory.isActive === false ? ' (nonaktif)' : ''}
                    </option>
                  ))}
                </select>
                {!loadingSubcategories && subcategories.length === 0 && (
                  <small className={styles.inheritedHint}>Belum ada subkategori aktif pada kategori ini.</small>
                )}
                {!workSubCategoryId && editItem && (
                  <small className={styles.inheritedHint}>Data lama: Belum ditentukan. Pilih subkategori sebelum menyimpan.</small>
                )}
              </div>
            </div>
          )}
          </div>

          {mode === 'hspk' && (
            <div className={styles.bvInputSection}>
              <div className={styles.bvSectionTitle}>4. Pilih master AHSP ({selectedProjectCategory ? String(selectedProjectCategory.workCategory?.code || '').toUpperCase() : disciplineLabel})</div>
              <div className={styles.formGroup}>
                <label>Cari jenis pekerjaan</label>
                <input
                  type="text"
                  placeholder="Ketik kode atau nama pekerjaan..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{ marginBottom: 6 }}
                />
                <select
                  value={sourceJobTypeId}
                  onChange={handleJobTypeSelect}
                  size={5}
                  className={styles.ahspSelectList}
                >
                  {filteredJobTypes.slice(0, 40).map(j => (
                    <option key={j.id} value={j.id}>
                      [{j.reference || j.workCategory?.code || 'AHSP'}] {j.name} ({j.paymentUnit})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className={styles.bvInputSection}>
            <div className={styles.bvSectionTitle}>{mode === 'hspk' ? '5. Rincian uraian' : '4. Rincian uraian'}</div>
            <div className={styles.formGroup}>
              <label>Uraian pekerjaan / judul</label>
              <input
                type="text"
                placeholder="mis. Pasangan Dinding Bata Merah"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            {mode !== 'header' && (
              <div className={`${styles.formGridTwo} ${styles.bvUnitGrid}`}>
                <div className={styles.formGroup}>
                  <label>Satuan</label>
                  <input
                    type="text"
                    placeholder="m2 / m1 / m3 / buah"
                    value={paymentUnit}
                    onChange={(e) => setPaymentUnit(e.target.value)}
                    required={mode !== 'header'}
                  />
                </div>
                <div className={styles.formGroup}>
                  <label>Link e-commerce (opsional)</label>
                  <input
                    type="text"
                    placeholder="nama produk / link"
                    value={ecommerceLink}
                    onChange={(e) => setEcommerceLink(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          {mode !== 'header' && (
            <>
              <div className={styles.bvInputSection}>
                <div className={styles.bvSectionHeaderRow}>
                  <div className={styles.bvSectionTitle}>{mode === 'hspk' ? '6. Breakdown dimensi' : '5. Breakdown dimensi'}</div>
                  <small className={styles.inheritedHint}>Centang dimensi yang digunakan untuk perhitungan volume</small>
                </div>

                {breakdowns.length > 1 && (
                  <div className={styles.breakdownBulkBar}>
                    <span className={styles.breakdownBulkInfo}>
                      {selectedBreakdownKeys.length > 0
                        ? `${selectedBreakdownKeys.length} baris dipilih`
                        : 'Centang beberapa baris untuk dipindah bersama'}
                    </span>
                    <div className={styles.breakdownBulkActions}>
                      <button
                        type="button"
                        className={styles.btnSmall}
                        onClick={() => nudgeSelectedBreakdown(-1)}
                        disabled={!canNudgeUp}
                        title="Naikkan baris terpilih"
                      >↑ Naik</button>
                      <button
                        type="button"
                        className={styles.btnSmall}
                        onClick={() => nudgeSelectedBreakdown(1)}
                        disabled={!canNudgeDown}
                        title="Turunkan baris terpilih"
                      >↓ Turun</button>
                      {selectedBreakdownKeys.length > 0 && (
                        <button
                          type="button"
                          className={styles.btnOutline}
                          onClick={() => setSelectedBreakdownKeys([])}
                        >Kosongkan</button>
                      )}
                    </div>
                  </div>
                )}

                {breakdowns.map((b, i) => {
                  const isSelected = selectedBreakdownSet.has(b._key);
                  return (
                  <div key={b._key} className={`${styles.breakdownCard} ${isSelected ? styles.breakdownCardSelected : ''}`}>
                    <div className={styles.breakdownCardHeader}>
                      <input
                        type="checkbox"
                        className={styles.breakdownSelectBox}
                        checked={isSelected}
                        onChange={() => toggleBreakdownSelected(b._key)}
                        aria-label="Pilih baris untuk dipindah"
                        title="Pilih baris untuk dipindah"
                      />
                      <span className={styles.breakdownIndex}>{String(i + 1).padStart(2, '0')}</span>
                      <input
                        type="text"
                        placeholder="Keterangan area (mis. Lobby Area A)"
                        value={b.keterangan}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBreakdowns(prev => prev.map((item, idx) => idx === i ? { ...item, keterangan: val } : item));
                        }}
                        className={styles.breakdownDescInput}
                      />
                      {breakdowns.length > 1 && (
                        <div className={styles.breakdownMoveGroup}>
                          <button
                            type="button"
                            className={styles.breakdownMoveBtn}
                            onClick={() => moveBreakdownByOffset(b._key, -1)}
                            disabled={i === 0}
                            title="Naikkan baris ini"
                            aria-label="Naikkan baris ini"
                          >↑</button>
                          <button
                            type="button"
                            className={styles.breakdownMoveBtn}
                            onClick={() => moveBreakdownByOffset(b._key, 1)}
                            disabled={i === breakdowns.length - 1}
                            title="Turunkan baris ini"
                            aria-label="Turunkan baris ini"
                          >↓</button>
                        </div>
                      )}
                      {breakdowns.length > 1 && (
                        <button type="button" className={styles.btnDanger} onClick={() => setBreakdowns(prev => prev.filter((_, idx) => idx !== i))}>Hapus</button>
                      )}
                    </div>

                    <div className={styles.dimGridResponsive}>
                      {[
                        { key: 'panjang', checkKey: 'isPChecked', label: 'Panjang' },
                        { key: 'lebar', checkKey: 'isLChecked', label: 'Lebar' },
                        { key: 'tinggi', checkKey: 'isTChecked', label: 'Tinggi' },
                        { key: 'luas', checkKey: 'isLuasChecked', label: 'Luas manual' },
                        { key: 'keliling', checkKey: 'isKelChecked', label: 'Keliling' },
                        { key: 'diameter', label: 'Diameter' },
                        { key: 'berat', checkKey: 'isBeratChecked', label: 'Berat' },
                      ].map(f => {
                        const isChecked = f.checkKey ? !!b[f.checkKey] : true;
                        return (
                          <div key={f.key} className={`${styles.dimFieldCard} ${isChecked ? styles.dimFieldCardActive : ''}`}>
                            <label className={styles.dimFieldLabel}>
                              {f.checkKey ? (
                                <input
                                  type="checkbox"
                                  checked={b[f.checkKey]}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setBreakdowns(prev => prev.map((item, idx) => idx === i ? { ...item, [f.checkKey]: checked } : item));
                                  }}
                                />
                              ) : <span style={{ width: 14 }} />}
                              <span>{f.label}</span>
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder={f.label}
                              value={b[f.key]}
                              /* Nilai boleh diisi walau ceklis mati (mis. panjang
                                 dicentang, lebar hanya dicatat). Ceklis yang
                                 menentukan dipakai/tidaknya dimensi dalam volume. */
                              onChange={(e) => {
                                const val = e.target.value;
                                setBreakdowns(prev => prev.map((item, idx) => idx === i ? { ...item, [f.key]: val } : item));
                              }}
                            />
                          </div>
                        );
                      })}

                      {/* Pengali & waste ikut grid dimensi supaya tidak berdiri
                          sendiri di baris terpisah. */}
                      <div className={styles.dimFieldCard}>
                        <label className={styles.dimFieldLabel}>
                          <span style={{ width: 14 }} />
                          <span>Jumlah sisi</span>
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={b.jumlahSisi}
                          onChange={(e) => {
                            const val = e.target.value;
                            setBreakdowns(prev => prev.map((item, idx) => idx === i ? { ...item, jumlahSisi: val } : item));
                          }}
                        />
                      </div>
                      <div className={styles.dimFieldCard}>
                        <label className={styles.dimFieldLabel}>
                          <span style={{ width: 14 }} />
                          <span>Jumlah buah</span>
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={b.jumlahBh}
                          onChange={(e) => {
                            const val = e.target.value;
                            setBreakdowns(prev => prev.map((item, idx) => idx === i ? { ...item, jumlahBh: val } : item));
                          }}
                        />
                      </div>
                      <div className={styles.dimFieldCard}>
                        <label className={styles.dimFieldLabel}>
                          <span style={{ width: 14 }} />
                          <span>Waste %</span>
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={b.waste}
                          onChange={(e) => {
                            const val = e.target.value;
                            setBreakdowns(prev => prev.map((item, idx) => idx === i ? { ...item, waste: val } : item));
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  );
                })}

                <button type="button" className={styles.btnSmall} onClick={handleAddBreakdown}>+ Tambah Keterangan Area</button>
              </div>
            </>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className={styles.btnOutline} onClick={onClose} disabled={saving}>Batal</button>
            <button type="submit" className={styles.btnPrimary} disabled={saving}>
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ================================================================
// KOMPONEN UTAMA BACKUP VOLUME
// ================================================================
const ALL_CATEGORY_FILTER = 'SEMUA';
const LEGACY_BV_ALL_FILTER = 'GENERAL';

function parseBvHash() {
  const raw = window.location.hash.replace('#', '');
  if (!raw.startsWith('bv')) return { tab: 'bv', filter: ALL_CATEGORY_FILTER };
  const filter = raw.split('/')[1]?.trim().toUpperCase();
  // Hash lawas #bv/GENERAL tetap dialihkan ke #bv/SEMUA.
  if (!filter || filter === LEGACY_BV_ALL_FILTER) return { tab: 'bv', filter: ALL_CATEGORY_FILTER };
  return { tab: 'bv', filter };
}

function filterBvByCategory(items, category) {
  if (!category || category === ALL_CATEGORY_FILTER) return items;
  const categoryId = category.workCategoryId || category.id;
  const categoryCode = String(category.code || '').toUpperCase();
  return items.reduce((acc, it) => {
    const matchingChildren = it.children?.length
      ? filterBvByCategory(it.children, category)
      : [];
    const legacyLabel = String(it.disciplineLabel || '').toUpperCase();
    const matchesById = categoryId && it.workCategoryId === categoryId;
    const matchesLegacy = !it.workCategoryId && legacyLabel === categoryCode;
    if (matchesById || matchesLegacy || matchingChildren.length > 0) {
      acc.push({ ...it, children: matchingChildren });
    }
    return acc;
  }, []);
}

// Identitas kategori pekerjaan sebuah baris (workCategoryId baru atau
// disciplineLabel lawas) — dipakai untuk validasi pindah antar baris/group.
function getRowCategory(item) {
  if (item?.workCategoryId) return `wc:${item.workCategoryId}`;
  if (item?.disciplineLabel) return `dl:${String(item.disciplineLabel).toUpperCase()}`;
  return null;
}

export default function BackUpVolume({ initialProjectId = null, onProjectChange, onGoToRab }) {
  const { projects, loading: loadingProjects } = useProjects();
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId || '');
  const projectRef = React.useRef(selectedProjectId);
  projectRef.current = selectedProjectId;
  const [activeFilter, setActiveFilter] = useState(() => parseBvHash().filter);
  const [activeSubCategoryId, setActiveSubCategoryId] = useState('');
  const [filterSubcategories, setFilterSubcategories] = useState([]);
  const [loadingFilterSubcategories, setLoadingFilterSubcategories] = useState(false);
  const filterSubcategoryRequestRef = useRef(0);
  const [groupPage, setGroupPage] = useState(1);
  // Saat ada drag berjalan, semua group dirender (pagination dimatikan) supaya
  // baris/group bisa dipindah ke halaman lain tanpa harus ganti halaman dulu.
  const [dragMode, setDragMode] = useState(false);
  const [expandedGroupIds, setExpandedGroupIds] = useState(() => new Set());
  const GROUPS_PER_PAGE = 10;

  const toggleGroup = (groupId) => {
    setExpandedGroupIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  // Reset mode drag untuk semua jenis drag (baris, sub-group, group) walau
  // handler onDragEnd elemennya tidak terpanggil (mis. elemen ter-unmount).
  useEffect(() => {
    if (!dragMode) return undefined;
    const clear = () => setDragMode(false);
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, [dragMode]);

  // Auto-scroll saat menyeret di dekat tepi atas/bawah layar.
  useEffect(() => {
    if (!dragMode) return undefined;
    const onDragOver = (event) => {
      const y = event.clientY;
      if (y < 110) window.scrollBy(0, -20);
      else if (y > window.innerHeight - 110) window.scrollBy(0, 20);
    };
    window.addEventListener('dragover', onDragOver);
    return () => window.removeEventListener('dragover', onDragOver);
  }, [dragMode]);

  // Sinkronkan filter dengan hash URL
  useEffect(() => {
    const onHash = () => {
      const { filter } = parseBvHash();
      setActiveFilter(filter);
      setGroupPage(1);
    };
    window.addEventListener('hashchange', onHash);
    onHash();
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Saat tab BV aktif tapi hash belum ada, default ke #bv/SEMUA.
  useEffect(() => {
    const raw = window.location.hash.replace('#', '');
    if (!raw.startsWith('bv')) {
      window.location.hash = `bv/${ALL_CATEGORY_FILTER}`;
    } else if (raw.startsWith(`bv/${LEGACY_BV_ALL_FILTER}`)) {
      window.location.hash = `bv/${ALL_CATEGORY_FILTER}`;
    }
  }, []);

  React.useEffect(() => {
    if (initialProjectId) {
      setSelectedProjectId(initialProjectId);
    }
  }, [initialProjectId]);

  React.useEffect(() => {
    setGroupPage(1);
  }, [activeFilter, activeSubCategoryId, selectedProjectId]);

  const { bvItems, loading: loadingBv, refresh, deleteBvItem, deleteBulk, linkToRab, linkToRabBulk, syncBvItem, syncBulk, cloneBulk, reorderItems, reorderGroups, cloneGroup } = useBvItems(selectedProjectId);
  const { pendingIds, scheduleDelete } = useUndoAction();

  const [groups, setGroups] = useState([]);
  // Flat semua group (root + sub-group nested) — tree dari API tidak bisa
  // di-find() langsung untuk sub-group, jadi disiapkan versi rata di sini.
  const flatGroups = React.useMemo(() => {
    const acc = [];
    const walk = (list) => {
      (list || []).forEach((grp) => {
        acc.push(grp);
        if (grp.children?.length) walk(grp.children);
      });
    };
    walk(groups);
    return acc;
  }, [groups]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [checkedIds, setCheckedIds] = useState([]);
  const [collapsedHeaderIds, setCollapsedHeaderIds] = useState(new Set());
  const [draggedItemId, setDraggedItemId] = useState(null);
  const [dragOverItemId, setDragOverItemId] = useState(null);
  const [draggedGroupId, setDraggedGroupId] = useState(null);
  const [dragOverGroupId, setDragOverGroupId] = useState(null);
  const [dragOverGroupHeadId, setDragOverGroupHeadId] = useState(null);
  const [draggedSubGroupId, setDraggedSubGroupId] = useState(null);
  const [dragOverSubGroupHeadId, setDragOverSubGroupHeadId] = useState(null);
  // Baris yang sedang di-hover di AREA ATAS-nya (drop = sisip di atas,
  // bukan nest ke bawah).
  const [dragOverTopId, setDragOverTopId] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [approvalLocked, setApprovalLocked] = useState(false);
  const [rabBusyMessage, setRabBusyMessage] = useState('');

  // Approval UI belum aktif; state lock tidak boleh memblokir BV.
  useEffect(() => {
    if (!BV_RAB_APPROVAL_UI_ENABLED) setApprovalLocked(false);
  }, []);

  // Jalankan aksi ke RAB sambil menampilkan layar proses.
  const runRabAction = async (message, action) => {
    if (rabBusyMessage) return;
    setRabBusyMessage(message);
    try {
      return await action();
    } finally {
      setRabBusyMessage('');
    }
  };

  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [groupModalParentId, setGroupModalParentId] = useState(null);
  const [editGroup, setEditGroup] = useState(null);

  const [isBvModalOpen, setIsBvModalOpen] = useState(false);
  const [bvModalGroupId, setBvModalGroupId] = useState(null);
  const [bvModalParentId, setBvModalParentId] = useState(null);
  const [bvModalParentItem, setBvModalParentItem] = useState(null);
  const [editBvItem, setEditBvItem] = useState(null);

  const selectedProject = projects.find(p => p.id === selectedProjectId);
  const configuredProjectCategories = (selectedProject?.workCategories || [])
    .filter((entry) => entry.isActive && entry.workCategory?.isActive !== false)
    .filter((entry) => String(entry.workCategory?.code || '').trim().toUpperCase() !== 'GENERAL')
    .sort((a, b) =>
      (a.workCategory?.sortOrder ?? 0) - (b.workCategory?.sortOrder ?? 0)
      || String(a.workCategory?.name || '').localeCompare(String(b.workCategory?.name || '')),
    );
  const projectCategoryOptions = configuredProjectCategories.map((entry) => ({
    id: entry.workCategoryId,
    workCategoryId: entry.workCategoryId,
    code: String(entry.workCategory?.code || '').toUpperCase(),
    name: String(entry.workCategory?.code || '').toUpperCase(),
    grade: entry.grade || null,
    pricingMode: entry.pricingMode || null,
  }));
  const categoryFilterOptions = [
    { id: ALL_CATEGORY_FILTER, workCategoryId: null, code: ALL_CATEGORY_FILTER, name: 'Semua' },
    ...projectCategoryOptions,
  ];
  const selectedFilterCategory = activeFilter === ALL_CATEGORY_FILTER
    ? ALL_CATEGORY_FILTER
    : projectCategoryOptions.find((category) => category.code === activeFilter) || null;
  const activeCategoryLabel = activeFilter === ALL_CATEGORY_FILTER
    ? 'Semua'
    : selectedFilterCategory?.name || activeFilter;

  useEffect(() => {
    setActiveSubCategoryId('');
    setFilterSubcategories([]);

    const categoryId = selectedFilterCategory?.workCategoryId;
    if (!categoryId) {
      filterSubcategoryRequestRef.current += 1;
      setLoadingFilterSubcategories(false);
      return;
    }

    const requestId = filterSubcategoryRequestRef.current + 1;
    filterSubcategoryRequestRef.current = requestId;
    setLoadingFilterSubcategories(true);
    workCategoryService.getSubcategories(categoryId)
      .then((rows) => {
        if (filterSubcategoryRequestRef.current !== requestId) return;
        const list = Array.isArray(rows) ? rows : rows?.data || [];
        setFilterSubcategories(list.filter((row) => row.isActive !== false));
      })
      .catch((error) => {
        if (filterSubcategoryRequestRef.current !== requestId) return;
        console.error(error);
        setFilterSubcategories([]);
      })
      .finally(() => {
        if (filterSubcategoryRequestRef.current === requestId) setLoadingFilterSubcategories(false);
      });

    return () => {
      if (filterSubcategoryRequestRef.current === requestId) filterSubcategoryRequestRef.current += 1;
    };
  }, [selectedProjectId, selectedFilterCategory?.workCategoryId]);

  useEffect(() => {
    if (!selectedProjectId || activeFilter === ALL_CATEGORY_FILTER) return;
    if (!projectCategoryOptions.some((category) => category.code === activeFilter)) {
      window.location.hash = `bv/${ALL_CATEGORY_FILTER}`;
    }
  }, [selectedProjectId, activeFilter, projectCategoryOptions.map((category) => category.code).join('|')]);

  const fetchGroups = async () => {
      if (!selectedProjectId) {
        setGroups([]);
        return;
      }
      const requestProjectId = selectedProjectId;
      setLoadingGroups(true);
      try {
        const res = await groupService.getByProjectId(requestProjectId, '', null, 'BV');
        // Abaikan respons jika proyek sudah berganti saat request berjalan.
        if (projectRef.current !== requestProjectId) return;
        setGroups(Array.isArray(res) ? res : []);
      } catch (err) {
        console.error(err);
      } finally {
        if (projectRef.current === requestProjectId) setLoadingGroups(false);
      }
    };

  useEffect(() => {
    setGroups([]);
    setLoadingGroups(Boolean(selectedProjectId));
    fetchGroups();
  }, [selectedProjectId]);

  // Tutup seluruh modal dan bersihkan pilihan saat proyek berganti.
  // Tanpa ini, modal/pilihan lama bisa menunjuk record proyek sebelumnya.
  useEffect(() => {
    setCheckedIds([]);
    setIsGroupModalOpen(false);
    setEditGroup(null);
    setGroupModalParentId(null);
    setIsBvModalOpen(false);
    setEditBvItem(null);
    setBvModalGroupId(null);
    setBvModalParentId(null);
    setBvModalParentItem(null);
    setHistoryOpen(false);
  }, [selectedProjectId]);

  // Saat approval mengunci, tutup juga modal/pilihan agar tidak ada aksi
  // yang tertinggal terhadap data yang sedang menunggu review.
  useEffect(() => {
    if (!approvalLocked) return;
    setCheckedIds([]);
    setIsGroupModalOpen(false);
    setEditGroup(null);
    setGroupModalParentId(null);
    setIsBvModalOpen(false);
    setEditBvItem(null);
    setBvModalGroupId(null);
    setBvModalParentId(null);
    setBvModalParentItem(null);
    setHistoryOpen(false);
  }, [approvalLocked]);

  const handleOpenAddGroup = (parentId = null) => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    setEditGroup(null);
    setGroupModalParentId(parentId);
    setIsGroupModalOpen(true);
  };

  const handleOpenEditGroup = (group) => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    setEditGroup(group);
    setGroupModalParentId(null);
    setIsGroupModalOpen(true);
  };

  // Kumpulan ID group/sub-group yang memiliki baris terhubung ke RAB (langsung atau via turunannya)
  const linkedGroupIds = React.useMemo(() => {
    const directGroupIds = new Set();
    const walkItems = (list) => {
      for (const it of list || []) {
        if (!it) continue;
        const isLinked = Boolean(it.linkedRabItemId) || it.linkStatus === 'SUDAH_DILINK' || it.linkStatus === 'BELUM_SINKRON';
        if (isLinked) {
          if (it.groupId) directGroupIds.add(it.groupId);
          if (it.linkedGroupId) directGroupIds.add(it.linkedGroupId);
        }
        if (it.children?.length) walkItems(it.children);
      }
    };
    walkItems(bvItems);

    const parentMap = new Map();
    for (const g of flatGroups || []) {
      if (g?.id) parentMap.set(g.id, g.parentId || null);
    }

    const allLinkedGroupIds = new Set(directGroupIds);
    for (const gid of directGroupIds) {
      let cur = gid;
      while (cur && parentMap.has(cur)) {
        const pId = parentMap.get(cur);
        if (pId && !allLinkedGroupIds.has(pId)) {
          allLinkedGroupIds.add(pId);
          cur = pId;
        } else {
          break;
        }
      }
    }
    return allLinkedGroupIds;
  }, [bvItems, flatGroups]);

  const groupHasLinkedItems = useCallback((groupId) => {
    if (!groupId || groupId === 'none') return false;
    return linkedGroupIds.has(groupId);
  }, [linkedGroupIds]);

  function isItemOrChildrenLinked(it) {
    if (!it) return false;
    const isDirectLinked = it.linkStatus === 'SUDAH_DILINK' || it.linkStatus === 'BELUM_SINKRON' || Boolean(it.linkedRabItemId);
    if (isDirectLinked) return true;
    if (Array.isArray(it.children) && it.children.length > 0) {
      return it.children.some(isItemOrChildrenLinked);
    }
    return false;
  }

  const handleDeleteGroup = async (groupId) => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    if (groupHasLinkedItems(groupId)) {
      toast.error('Grup tidak dapat dihapus karena masih ada item didalamnya yang terhubung ke RAB. Unlink item terlebih dahulu.');
      return;
    }
    try {
      const preview = await groupService.deletePreview(groupId, 'BV');
      const groupObj = (flatGroups || []).find((g) => g?.id === groupId) || (groups || []).find((g) => g?.id === groupId);
      const groupName = groupObj?.name || 'Group';
      const msg = `Group ini beserta ${preview.subGroupCount} sub-group, ${preview.bvCount} item BV, dan ${preview.rabCount} item RAB di dalamnya akan terhapus. Lanjutkan?`;
      if (!(await confirmDialog(msg))) return;

      const allBvItemIdsInGroup = [];
      const collectBvIds = (items) => {
        for (const it of items || []) {
          if (!it) continue;
          if (it.groupId === groupId || it.linkedGroupId === groupId) {
            allBvItemIdsInGroup.push(it.id);
          }
          if (it.children?.length) collectBvIds(it.children);
        }
      };
      collectBvIds(bvItems);
      const allItemIdsToHide = [groupId, ...allBvItemIdsInGroup];

      scheduleDelete({
        itemIds: allItemIdsToHide,
        title: `Group "${groupName}" dihapus`,
        onExecute: async () => {
          await groupService.delete(groupId, 'BV');
          await fetchGroups();
          await refresh();
        },
      });
    } catch (err) {
      toast.error(err.message || 'Gagal menghapus group.');
    }
  };

  const handleOpenAddBv = (groupId = null, parentBvItemId = null) => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    setEditBvItem(null);
    setBvModalGroupId(groupId);
    setBvModalParentId(parentBvItemId);
    const parent = parentBvItemId ? bvItems.find(i => i.id === parentBvItemId) || null : null;
    setBvModalParentItem(parent);
    setIsBvModalOpen(true);
  };

  const handleOpenEditBv = (item) => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    setEditBvItem(item);
    setBvModalGroupId(item.groupId);
    setBvModalParentId(item.parentBvItemId);
    const parent = item.parentBvItemId ? bvItems.find(i => i.id === item.parentBvItemId) || null : null;
    setBvModalParentItem(parent);
    setIsBvModalOpen(true);
  };

  const handleToggleCheck = (id) => {
    if (approvalLocked) return;
    setCheckedIds(prev => {
      const isChecked = prev.includes(id);
      let newChecked = isChecked ? prev.filter(i => i !== id) : [...prev, id];
      
      const item = bvItems.find(i => i.id === id);
      if (item && (!item.parentBvItemId || item.isHeaderOnly)) {
        const children = bvItems.filter(i => i.parentBvItemId === id).map(i => i.id);
        if (isChecked) {
          newChecked = newChecked.filter(i => !children.includes(i));
        } else {
          newChecked = [...new Set([...newChecked, ...children])];
        }
      }
      return newChecked;
    });
  };

  const getAllIdsFromTable = (items) => {
    let ids = [];
    items.forEach(it => {
      ids.push(it.id);
      if (it.children && it.children.length > 0) {
        ids = ids.concat(getAllIdsFromTable(it.children));
      }
    });
    return ids;
  };

  const handleToggleCheckAll = (itemsInTable) => {
    if (approvalLocked) return;
    const tableItemIds = getAllIdsFromTable(itemsInTable);
    const isAllChecked = tableItemIds.length > 0 && tableItemIds.every(id => checkedIds.includes(id));
    
    if (isAllChecked) {
      setCheckedIds(prev => prev.filter(id => !tableItemIds.includes(id)));
    } else {
      setCheckedIds(prev => [...new Set([...prev, ...tableItemIds])]);
    }
  };

  const handleDeleteSingle = (it) => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    if (isItemOrChildrenLinked(it)) {
      toast.error('Item BV masih terhubung ke RAB. Unlink terlebih dahulu sebelum menghapus.');
      return;
    }
    const treeIds = getAllIdsFromTable([it]);
    scheduleDelete({
      itemIds: treeIds,
      title: `Item "${it.name || it.keterangan || 'Pekerjaan'}" dihapus`,
      onExecute: async () => {
        if (treeIds.length > 1) {
          await deleteBulk(treeIds);
        } else {
          await deleteBvItem(it.id);
        }
        await fetchGroups();
      },
    });
  };

  const handleBulkDelete = () => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    if (checkedIds.length === 0) return;
    const targetIds = [...checkedIds];

    const allItemsMap = new Map();
    const collectAll = (items) => {
      for (const i of items || []) {
        if (!i) continue;
        allItemsMap.set(i.id, i);
        if (i.children?.length) collectAll(i.children);
      }
    };
    collectAll(bvItems);

    const linkedCount = targetIds.filter((id) => isItemOrChildrenLinked(allItemsMap.get(id))).length;
    if (linkedCount > 0) {
      toast.error(`${linkedCount} item terpilih masih terhubung ke RAB. Unlink terlebih dahulu sebelum menghapus.`);
      return;
    }

    setCheckedIds([]);

    scheduleDelete({
      itemIds: targetIds,
      title: `${targetIds.length} item pekerjaan dihapus`,
      onExecute: async () => {
        await deleteBulk(targetIds);
        await fetchGroups();
      },
    });
  };

  const handleBulkLink = async () => {
      if (approvalLocked) {
        toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
        return;
      }
      if (checkedIds.length === 0 || rabBusyMessage) return;
    if (!(await confirmDialog(`Link ${checkedIds.length} item terpilih ke RAB?`))) return;

    const action = runRabAction(
      `Menghubungkan ${checkedIds.length} item BV ke RAB...`,
      () => linkToRabBulk(checkedIds),
    );
    toast.promise(action, {
      loading: 'Menautkan item ke RAB...',
      success: 'Berhasil menautkan item ke RAB!',
      error: 'Gagal menautkan item.'
    }).then(() => {
      setCheckedIds([]);
      refresh();
    }).catch(err => {
      console.error(err);
    });
  };

  const handleBulkSync = async () => {
      if (approvalLocked) {
        toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
        return;
      }
      if (checkedIds.length === 0 || rabBusyMessage) return;
    // Pilihan boleh campur: item yang belum ter-link akan di-link dulu, lalu
    // semuanya disinkronkan. Jadi "pilih semua -> sync" selalu bisa.
    // Catatan: baris anak tidak ada di `bvItems` (hanya root), jadi cari lewat
    // peta root+children supaya status link-nya ikut terbaca.
    const rowById = new Map();
    bvItems.forEach((root) => {
      rowById.set(root.id, root);
      (root.children || []).forEach((child) => rowById.set(child.id, child));
    });
    const selected = checkedIds.map((id) => rowById.get(id)).filter(Boolean);
    const needLink = selected
      .filter((item) => item.linkStatus === 'BELUM_DILINK' && !item.linkedRabItemId)
      .map((item) => item.id);
    const confirmText = needLink.length > 0
      ? `Link ${needLink.length} item baru lalu sync ${checkedIds.length} item terpilih ke RAB?`
      : `Sync ${checkedIds.length} item terpilih ke RAB?`;
    if (!(await confirmDialog(confirmText))) return;

    const action = runRabAction(
      `Menyinkronkan ${checkedIds.length} item BV dengan RAB...`,
      async () => {
        if (needLink.length > 0) await linkToRabBulk(needLink);
        return syncBulk(checkedIds);
      },
    );
    toast.promise(action, {
      loading: needLink.length > 0 ? 'Menautkan lalu mensinkronkan...' : 'Mensinkronkan item ke RAB...',
      success: 'Berhasil mensinkronkan item ke RAB!',
      error: 'Gagal mensinkronkan item.'
    }).then(() => {
      setCheckedIds([]);
      refresh();
    }).catch(err => {
      console.error(err);
    });
  };

  useEffect(() => {
    if (loadingBv || loadingGroups) {
      toast.loading('Memuat data Back Up Volume...', { id: 'loading-bv' });
    } else {
      toast.dismiss('loading-bv');
    }
  }, [loadingBv, loadingGroups]);

  // F-01: duplikasi item BV terpilih (beserta breakdown & anak-anaknya)
  const handleBulkClone = async () => {
    if (approvalLocked) {
      toast.error('BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.');
      return;
    }
    if (checkedIds.length === 0) return;
    if (!(await confirmDialog(`Duplikasi ${checkedIds.length} item terpilih beserta rincian dan turunannya?`))) return;

    toast.promise(cloneBulk(checkedIds), {
      loading: 'Menduplikasi item BV...',
      success: 'Berhasil menduplikasi item BV!',
      error: (err) => err?.message || 'Gagal menduplikasi item BV.',
    }).then(() => {
      setCheckedIds([]);
    }).catch((err) => console.error(err));
  };

  // F-03: collapse / expand baris header (parent) pada tabel BV
  const toggleHeaderCollapse = (id) => {
    setCollapsedHeaderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // F-02: simpan urutan setelah drag & drop item
  const persistReorder = async (orderedRows) => {
    try {
      await reorderItems(orderedRows.map((row, index) => ({ id: row.id, order: index })));
      toast.success('Urutan baris BV tersimpan.');
    } catch (err) {
      toast.error(err.message || 'Gagal menyimpan urutan.');
      refresh();
    }
  };

  // ===== Panah urut ↑↓ (grup, baris/header, dan anak) =====
  // Semua baris BV dalam satu daftar datar: induk + anak-anaknya.
  const allBvRows = [];
  (bvItems || []).forEach((root) => {
    allBvRows.push(root);
    (root.children || []).forEach((child) => allBvRows.push(child));
  });

  const compareBvOrder = (a, b) => (
    (Number(a.order) || 0) - (Number(b.order) || 0)
    || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    || String(a.id).localeCompare(String(b.id))
  );

  // Posisi tiap baris di antara saudara sekandung (grup + induk sama).
  const rowNavMap = new Map();
  {
    const buckets = new Map();
    allBvRows.forEach((row) => {
      const key = `${row.groupId || ''}|${row.parentBvItemId || ''}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(row);
    });
    buckets.forEach((list) => {
      const sorted = [...list].sort(compareBvOrder);
      sorted.forEach((row, index) => rowNavMap.set(row.id, { index, count: sorted.length }));
    });
  }

  const siblingRowsOf = (item) => allBvRows
    .filter((row) => (row.groupId || null) === (item.groupId || null)
      && (row.parentBvItemId || null) === (item.parentBvItemId || null))
    .sort(compareBvOrder);

  // Simpan urutan satu kelompok saudara: order dinomori ulang 0..n-1.
  const persistSiblingOrder = async (rows) => {
    try {
      await reorderItems(rows.map((row, index) => ({ id: row.id, order: index })));
      toast.success('Urutan tersimpan.');
      refresh();
    } catch (err) {
      toast.error(err.message || 'Gagal menyimpan urutan.');
      refresh();
    }
  };

  // Geser satu baris satu langkah di antara saudara sekandung.
  const nudgeRow = async (item, direction) => {
    if (approvalLocked) return;
    const siblings = siblingRowsOf(item);
    const from = siblings.findIndex((row) => row.id === item.id);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= siblings.length) return;
    const next = [...siblings];
    [next[from], next[to]] = [next[to], next[from]];
    await persistSiblingOrder(next);
  };

  // Geser grup level atas satu langkah.
  const nudgeGroup = async (group, direction) => {
    if (approvalLocked || group.id === 'none') return;
    const list = [...(groups || [])].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    const from = list.findIndex((grp) => grp.id === group.id);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    try {
      await reorderGroups(list.map((grp, index) => ({ id: grp.id, order: index })));
      toast.success('Urutan grup tersimpan.');
    } catch (err) {
      toast.error(err.message || 'Gagal menyimpan urutan grup.');
    }
    await fetchGroups();
  };

  // Geser sub-group di dalam grup induknya.
  const nudgeSubGroup = async (subGroup, parentGroup, direction) => {
    if (approvalLocked) return;
    const list = [...(parentGroup.children || [])]
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    const from = list.findIndex((grp) => grp.id === subGroup.id);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    try {
      await reorderGroups(list.map((grp, index) => ({ id: grp.id, order: index })));
      toast.success('Urutan sub-group tersimpan.');
    } catch (err) {
      toast.error(err.message || 'Gagal menyimpan urutan sub-group.');
    }
    await fetchGroups();
  };

  // Baris tercentang hanya boleh digeser bila satu grup + satu induk.
  const checkedBvRows = allBvRows.filter((row) => checkedIds.includes(row.id));
  const checkedSameParent = checkedBvRows.length > 0 && checkedBvRows.every((row) => (
    (row.groupId || null) === (checkedBvRows[0].groupId || null)
    && (row.parentBvItemId || null) === (checkedBvRows[0].parentBvItemId || null)
  ));

  // Geser semua baris tercentang satu langkah, melewati baris tak tercentang.
  const nudgeCheckedRows = async (direction) => {
    if (approvalLocked || checkedBvRows.length === 0 || !checkedSameParent) return;
    const siblings = siblingRowsOf(checkedBvRows[0]);
    const selected = new Set(checkedBvRows.map((row) => row.id));
    const next = [...siblings];
    if (direction < 0) {
      for (let i = 1; i < next.length; i += 1) {
        if (selected.has(next[i].id) && !selected.has(next[i - 1].id)) {
          [next[i - 1], next[i]] = [next[i], next[i - 1]];
        }
      }
    } else {
      for (let i = next.length - 2; i >= 0; i -= 1) {
        if (selected.has(next[i].id) && !selected.has(next[i + 1].id)) {
          [next[i], next[i + 1]] = [next[i + 1], next[i]];
        }
      }
    }
    if (next.every((row, index) => row.id === siblings[index].id)) {
      toast('Sudah di posisi paling ujung.');
      return;
    }
    await persistSiblingOrder(next);
  };

  const canNudgeChecked = (direction) => {
    if (!checkedSameParent) return false;
    const siblings = siblingRowsOf(checkedBvRows[0]);
    const selected = new Set(checkedBvRows.map((row) => row.id));
    if (direction < 0) {
      return siblings.some((row, i) => i > 0 && selected.has(row.id) && !selected.has(siblings[i - 1].id));
    }
    return siblings.some((row, i) => i < siblings.length - 1 && selected.has(row.id) && !selected.has(siblings[i + 1].id));
  };

  const handleRowDragStart = (event, item) => {
    if (approvalLocked) {
      event.preventDefault();
      return;
    }
    setDraggedItemId(item.id);
    setDragMode(true);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', item.id);
  };

  const handleRowDragOver = (event, item) => {
    if (!draggedItemId || draggedItemId === item.id) return;
    event.preventDefault();
    // Posisi hover: dekat tepi ATAS baris = sisip di atas; selain itu =
    // nest (kalau target header) / reorder.
    const rect = event.currentTarget.getBoundingClientRect();
    const nearTop = (event.clientY - rect.top) < Math.min(rect.height * 0.4, 22);
    setDragOverTopId(nearTop ? item.id : null);

    // Nest hanya boleh: baris biasa (top-level, bukan header, bukan sub-baris)
    // masuk ke bawah header. Sisip di atas boleh untuk tingkat yang sama.
    const isHeader = item.isHeaderOnly || (item.children?.length || 0) > 0;
    const src = bvItemsById.get(draggedItemId);
    const srcIsHeader = !!src && (src.isHeaderOnly || (src.children?.length || 0) > 0);
    const nestOK = isHeader && !!src && !srcIsHeader && !src.parentBvItemId && !nearTop;
    const sameLevel = !!src && (src.parentBvItemId || null) === (item.parentBvItemId || null);
    const crossTable = !!src && ((src.groupId || null) !== (item.groupId || null) || !!src.parentBvItemId);
    const insertOK = nearTop && sameLevel;
    event.dataTransfer.dropEffect = (crossTable && !nestOK && !insertOK) ? 'none' : 'move';
    setDragOverItemId(item.id);
  };

  // Nest baris (termasuk sub-baris) ke bawah baris HEADER tujuan.
  // Dipanggil untuk drop lintas tabel MAUPUN tabel yang sama.
  const moveRowIntoTable = async (sourceId, targetItem, tableRows) => {
    const sourceItem = bvItemsById.get(sourceId);
    if (!sourceItem) return;

    const isTargetHeader = targetItem.isHeaderOnly || (targetItem.children?.length || 0) > 0;
    if (!isTargetHeader || targetItem.parentBvItemId) {
      toast.error(`"${targetItem.name}" bukan baris induk/header — baris hanya bisa masuk ke bawah header.`);
      return;
    }

    // Aturan: hanya BARIS yang boleh jadi anak header. Header tidak boleh
    // jadi anak header lain, dan sub-baris tidak boleh pindah jadi anak header.
    const isSourceHeader = sourceItem.isHeaderOnly || (sourceItem.children?.length || 0) > 0;
    if (isSourceHeader) {
      toast.error(`"${sourceItem.name}" adalah header — header tidak bisa menjadi sub-baris header lain.`);
      return;
    }
    if (sourceItem.parentBvItemId) {
      toast.error(`"${sourceItem.name}" adalah sub-baris — sub-baris tidak bisa pindah jadi anak header lain.`);
      return;
    }

    const sourceCat = getRowCategory(sourceItem);
    const targetCat = getRowCategory(targetItem);
    if (sourceCat && targetCat && sourceCat !== targetCat) {
      toast.error('Kategori pekerjaan baris berbeda — tidak bisa dipindahkan.');
      return;
    }

    // Cegah siklus: baris tujuan tidak boleh turunan dari baris sumber.
    let cursor = targetItem.parentBvItemId || null;
    const seen = new Set();
    while (cursor && !seen.has(cursor)) {
      if (cursor === sourceId) {
        toast.error('Baris tidak bisa dipindahkan ke bawah turunannya sendiri.');
        return;
      }
      seen.add(cursor);
      const parentRow = bvItemsById.get(cursor);
      cursor = parentRow?.parentBvItemId || null;
    }

    const movedCount = sourceItem.children?.length || 0;
    if (movedCount > 0 && !(await confirmDialog(
      `"${sourceItem.name}" memiliki ${movedCount} sub-item. Seluruh sub-item ikut pindah. Lanjutkan?`
    ))) return;

    const nextGroupId = targetItem.groupId || null;
    try {
      // Pakai order terbesar + 1 (bukan jumlah anak) supaya tidak menabrak
      // order anak yang sudah ada ketika ada celah/kembar.
      const nextOrder = (targetItem.children || []).reduce(
        (max, child) => Math.max(max, Number(child.order) || 0), -1,
      ) + 1;
      await reorderItems([
        { id: sourceId, order: nextOrder, groupId: nextGroupId, parentBvItemId: targetItem.id },
      ]);
      toast.success(`Baris menjadi sub-baris dari "${targetItem.name}".`);
      refresh();
    } catch (err) {
      toast.error(err.message || 'Gagal memindahkan baris BV.');
      refresh();
    }
  };

  // Sisipkan baris tepat DI ATAS baris target (tingkat harus sama).
  // Bisa lintas group: baris pindah group dan diletakkan di atas target.
  const insertRowAbove = async (sourceId, targetItem, tableRows) => {
    const sourceItem = bvItemsById.get(sourceId);
    if (!sourceItem) return;

    if ((sourceItem.parentBvItemId || null) !== (targetItem.parentBvItemId || null)) {
      toast.error('Baris hanya bisa disisip di atas baris dengan tingkat yang sama.');
      return;
    }

    const sourceCat = getRowCategory(sourceItem);
    const targetCat = getRowCategory(targetItem);
    if (sourceCat && targetCat && sourceCat !== targetCat) {
      toast.error('Kategori pekerjaan baris berbeda — tidak bisa dipindahkan.');
      return;
    }

    const targetGroupId = targetItem.groupId || null;
    const groupChanged = (sourceItem.groupId || null) !== targetGroupId;
    const siblings = tableRows.filter((row) => row.id !== sourceId);
    const toIndex = siblings.findIndex((row) => row.id === targetItem.id);
    if (toIndex === -1) return;
    siblings.splice(toIndex, 0, sourceItem);

    try {
      await reorderItems(siblings.map((row, index) => ({
        id: row.id,
        order: index,
        ...(row.id === sourceId && groupChanged ? { groupId: targetGroupId } : {}),
      })));
      toast.success(groupChanged
        ? 'Baris dipindahkan ke tabel baru.'
        : 'Urutan baris tersimpan.');
      refresh();
    } catch (err) {
      toast.error(err.message || 'Gagal menyisipkan baris.');
      refresh();
    }
  };

  const handleRowDrop = async (event, targetItem, tableRows) => {
    event.preventDefault();
    // Stop supaya drop tidak menggelembung ke tableWrap (onDrop group) dan
    // menimpa hasil re-parent sub-baris dengan pemindahan group kedua kali.
    event.stopPropagation();
    const sourceId = draggedItemId || event.dataTransfer.getData('text/plain');
    setDragOverItemId(null);
    setDraggedItemId(null);
    setDragOverTopId(null);
    if (!sourceId || sourceId === targetItem.id) return;

    // Deteksi posisi drop pada baris (sama seperti di dragOver).
    const rect = event.currentTarget.getBoundingClientRect();
    const nearTop = (event.clientY - rect.top) < Math.min(rect.height * 0.4, 22);

    // Aturan seragam (berlaku juga di tabel/group yang sama):
    //  - drop di AREA ATAS baris → sisip di atas baris itu.
    //  - target baris HEADER (header-only atau punya sub-baris) → nest.
    //  - target baris biasa / sub-baris → hanya reorder posisi.
    if (nearTop) {
      await insertRowAbove(sourceId, targetItem, tableRows);
      return;
    }
    const targetIsHeader = targetItem.isHeaderOnly || (targetItem.children?.length || 0) > 0;
    if (targetIsHeader) {
      await moveRowIntoTable(sourceId, targetItem, tableRows);
      return;
    }

    const fromIndex = tableRows.findIndex((row) => row.id === sourceId);
    const toIndex = tableRows.findIndex((row) => row.id === targetItem.id);
    if (fromIndex === -1 || toIndex === -1) {
      // Baris berasal dari tabel lain dan target bukan header: tolak.
      toast.error(`"${targetItem.name}" bukan header — baris hanya bisa masuk ke bawah baris header.`);
      return;
    }

    const nextRows = [...tableRows];
    const [moved] = nextRows.splice(fromIndex, 1);
    nextRows.splice(toIndex, 0, moved);
    await persistReorder(nextRows);
  };

  const handleRowDragEnd = () => {
    setDragMode(false);
    setDraggedItemId(null);
    setDragOverItemId(null);
    setDragOverGroupHeadId(null);
    setDraggedSubGroupId(null);
    setDragOverSubGroupHeadId(null);
    setDragOverTopId(null);
  };

  // ===== Drag & drop sub-group (anak header pindah parent) =====
  const handleSubGroupDragStart = (event, sg) => {
    if (approvalLocked || sg.id === 'none') {
      event.preventDefault();
      return;
    }
    setDraggedSubGroupId(sg.id);
    setDragMode(true);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `subgroup:${sg.id}`);
  };

  const handleSubGroupDragOver = (event, sg) => {
    if (draggedSubGroupId) {
      if (draggedSubGroupId === sg.id) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      setDragOverSubGroupHeadId(sg.id);
      return;
    }
    // Baris BV boleh di-drop ke header sub-group lain (termasuk lintas group)
    if (draggedItemId) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      setDragOverSubGroupHeadId(sg.id);
    }
  };

  const handleSubGroupDrop = async (event, targetSg) => {
    event.preventDefault();
    event.stopPropagation();
    const sourceId = draggedSubGroupId || (event.dataTransfer.getData('text/plain') || '').replace(/^subgroup:/, '');
    setDraggedSubGroupId(null);
    setDragOverSubGroupHeadId(null);
    if (!sourceId || sourceId === targetSg.id) return;

    const source = flatGroups.find((grp) => grp.id === sourceId);
    const target = flatGroups.find((grp) => grp.id === targetSg.id);
    // Baris BV di-drop pada header sub-group: pindahkan baris ke sub-group tujuan
    if (!source && target && !draggedSubGroupId) {
      await handleRowDropToGroup(event, targetSg.id, bvByGroup[targetSg.id] || []);
      return;
    }
    if (!source || !target) return;
    if ((source.parentId || null) === (target.parentId || null) && source.parentId === target.parentId) {
      if (source.parentId === target.parentId) {
        // hanya beda urutan: reorder di parent yang sama
        const siblings = flatGroups
          .filter((grp) => (grp.parentId || null) === (target.parentId || null))
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        const fromIndex = siblings.findIndex((grp) => grp.id === sourceId);
        const toIndex = siblings.findIndex((grp) => grp.id === targetSg.id);
        if (fromIndex === -1 || toIndex === -1) return;
        const nextSiblings = [...siblings];
        const [moved] = nextSiblings.splice(fromIndex, 1);
        nextSiblings.splice(toIndex, 0, moved);
        try {
          await reorderGroups(nextSiblings.map((grp, index) => ({ id: grp.id, order: index })));
          refresh();
          toast.success('Urutan sub-baris tersimpan.');
        } catch (err) {
          toast.error(err.message || 'Gagal menyimpan urutan sub-baris.');
          refresh();
        }
        return;
      }
    }

    // pindah parent (sub-group A jadi anak header B)
    const siblings = flatGroups
      .filter((grp) => (grp.parentId || null) === (target.parentId || null) && grp.id !== sourceId)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const orderedIds = [...siblings.map((grp) => grp.id), sourceId];
    try {
      await reorderGroups(
        orderedIds.map((id, index) => ({
          id,
          order: index,
          parentId: target.parentId || null,
        }))
      );
      toast.success(`Sub-baris dipindahkan ke "${target.name}".`);
      refresh();
    } catch (err) {
      toast.error(err.message || 'Gagal memindahkan sub-baris.');
      refresh();
    }
  };

  // Drop sub-group ke header group (header lain): jadikan anak header tersebut
  const handleSubGroupDragOverGroup = (event, g) => {
    if (!draggedSubGroupId || g.id === 'none') return;
    const source = flatGroups.find((grp) => grp.id === draggedSubGroupId);
    if (!source || source.parentId === g.id) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDragOverGroupHeadId(g.id);
  };

  const handleSubGroupDropToGroup = async (event, g) => {
    event.preventDefault();
    event.stopPropagation();
    const sourceId = draggedSubGroupId || (event.dataTransfer.getData('text/plain') || '').replace(/^subgroup:/, '');
    setDraggedSubGroupId(null);
    setDragOverGroupHeadId(null);
    if (!sourceId || g.id === 'none') return;
    const source = flatGroups.find((grp) => grp.id === sourceId);
    if (!source || source.parentId === g.id) return;

    const siblings = flatGroups
      .filter((grp) => grp.parentId === g.id && grp.id !== sourceId)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const orderedIds = [...siblings.map((grp) => grp.id), sourceId];
    try {
      await reorderGroups(
        orderedIds.map((id, index) => ({ id, order: index, parentId: g.id }))
      );
      toast.success(`Sub-baris dipindahkan ke header "${g.name}".`);
      refresh();
    } catch (err) {
      toast.error(err.message || 'Gagal memindahkan sub-baris.');
      refresh();
    }
  };

  // ===== Drag & drop antar-group (item pindah group) =====
  // Item yang di-drop pada group lain akan dipindah ke group tersebut, lalu
  // urutan group tujuan disimpan. Bila item sudah ter-link ke RAB, backend
  // ikut menyinkronkan groupId & order RAB-nya.
  const handleRowDropToGroup = async (event, targetGroupId, targetRows) => {
    event.preventDefault();
    event.stopPropagation();
    const rawSource = draggedItemId || event.dataTransfer.getData('text/plain') || '';
    // Baris BV di-drop ke group head: pindahkan baris ke group tujuan
    if (!draggedItemId && rawSource.startsWith('subgroup:')) {
      const targetGroup = flatGroups.find((grp) => grp.id === targetGroupId);
      if (targetGroup) {
        await handleSubGroupDropToGroup(event, targetGroup);
        return;
      }
    }
    const sourceId = rawSource;
    setDragOverItemId(null);
    setDraggedItemId(null);
    if (!sourceId) return;

    const sourceItem = bvItemsById.get(sourceId);
    if (!sourceItem) return;

    // Kategori pekerjaan harus sama dengan baris yang sudah ada di group tujuan.
    const sourceCat = getRowCategory(sourceItem);
    if (sourceCat) {
      const targetCats = new Set(targetRows.map(getRowCategory).filter(Boolean));
      if (targetCats.size > 0 && !targetCats.has(sourceCat)) {
        toast.error('Kategori pekerjaan berbeda — baris tidak bisa dipindah ke group tersebut.');
        return;
      }
    }

    const currentGroupId = sourceItem.groupId || null;
    const nextGroupId = targetGroupId === 'none' ? null : targetGroupId;
    if (currentGroupId === nextGroupId && !sourceItem.parentBvItemId) return;

    const movedCount = sourceItem.children?.length || 0;
    if (movedCount > 0 && !(await confirmDialog(
      `"${sourceItem.name}" memiliki ${movedCount} sub-item. Seluruh sub-item ikut pindah. Lanjutkan?`
    ))) return;

    const orderedIds = [
      ...targetRows.filter((row) => row.id !== sourceId).map((row) => row.id),
      sourceId,
    ];

    try {
      await reorderItems([
        // Sub-baris yang dipindah ke group lain dilepas dari induk lama
        // (parentBvItemId: null) dan menjadi baris biasa di tabel tujuan.
        { id: sourceId, order: orderedIds.length - 1, groupId: nextGroupId, parentBvItemId: null },
        ...orderedIds.slice(0, -1).map((id, index) => ({ id, order: index, groupId: nextGroupId })),
      ]);
      toast.success('Baris BV dipindahkan ke group baru.');
      refresh();
    } catch (err) {
      toast.error(err.message || 'Gagal memindahkan baris BV.');
      refresh();
    }
  };

  // ===== Drag & drop group =====
  const handleGroupDragStart = (event, group) => {
    if (approvalLocked || group.id === 'none') {
      event.preventDefault();
      return;
    }
    setDraggedGroupId(group.id);
    setDragMode(true);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `group:${group.id}`);
  };

  const handleGroupDragOver = (event, group) => {
    if (!draggedGroupId || draggedGroupId === group.id || group.id === 'none') return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDragOverGroupId(group.id);
  };

  const handleGroupDrop = async (event, targetGroup, orderedGroups) => {
    event.preventDefault();
    event.stopPropagation();
    const sourceId = draggedGroupId;
    setDragOverGroupId(null);
    setDraggedGroupId(null);
    if (!sourceId || sourceId === targetGroup.id) return;

    const editable = orderedGroups.filter((group) => group.id !== 'none');
    const fromIndex = editable.findIndex((group) => group.id === sourceId);
    const toIndex = editable.findIndex((group) => group.id === targetGroup.id);
    if (fromIndex === -1 || toIndex === -1) return;

    const nextGroups = [...editable];
    const [moved] = nextGroups.splice(fromIndex, 1);
    nextGroups.splice(toIndex, 0, moved);

    try {
      await reorderGroups(nextGroups.map((group, index) => ({ id: group.id, order: index })));
      setGroups((prev) => {
        const byId = new Map(nextGroups.map((group, index) => [group.id, { ...group, order: index }]));
        return prev.map((group) => byId.get(group.id) || group);
      });
      toast.success('Urutan group tersimpan.');
    } catch (err) {
      toast.error(err.message || 'Gagal menyimpan urutan group.');
    }
  };

  const handleGroupDragEnd = () => {
    setDragMode(false);
    setDraggedGroupId(null);
    setDragOverGroupId(null);
  };

  // Duplikasi satu group beserta sub-group, seluruh baris BV, dan rinciannya.
  const handleCloneGroup = async (group) => {
    if (!group || group.id === 'none') return;
    const totalRows = (bvByGroup[group.id] || []).length
      + (group.children || []).reduce((sum, sg) => sum + (bvByGroup[sg.id] || []).length, 0);
    if (!(await confirmDialog(
      `Duplikasi group "${group.name}" beserta ${totalRows} baris BV dan rinciannya?\n\nHasil duplikat belum ter-link ke RAB.`
    ))) return;

    await runRabAction('Menduplikasi group...', async () => {
      try {
        await cloneGroup(group.id);
        await fetchGroups();
        toast.success('Group berhasil diduplikasi.');
      } catch (err) {
        toast.error(err.message || 'Gagal menduplikasi group.');
      }
    });
  };

  // SESUAI REQUEST: Disesuaikan dengan struktur tableHeader yang diberikan
  const renderTableHeader = (itemsInTable = []) => {
    const tableItemIds = getAllIdsFromTable(itemsInTable);
    const isAllChecked = tableItemIds.length > 0 && tableItemIds.every(id => checkedIds.includes(id));

    return (
    <thead>
      <tr>
        <th rowSpan={2} style={{ textAlign: 'center', verticalAlign: 'middle' }}>
          <input
            type="checkbox"
            onChange={() => handleToggleCheckAll(itemsInTable)}
            checked={isAllChecked}
            disabled={approvalLocked}
            title="Pilih/batal semua"
          />
        </th>
        <th rowSpan={2}>NO</th>
        <th rowSpan={2} className={styles.jobDescriptionHeader}>URAIAN PEKERJAAN</th>
        <th rowSpan={2}>KATEGORI</th>
        <th rowSpan={2}>SUBKATEGORI</th>
        <th colSpan={2} rowSpan={1}>VOLUME</th>
        <th rowSpan={2}>KETERANGAN</th>
        <th rowSpan={2}>Panjang<br />(m)</th>
        <th rowSpan={2}>Lebar<br />(m)</th>
        <th rowSpan={2}>Tinggi<br />(m)</th>
        <th rowSpan={2}>Luas<br />(m2)</th>
        <th rowSpan={2}>Keliling<br />(m1)</th>
        <th rowSpan={2}>Dia<br />(m2)</th>
        <th rowSpan={2}>Berat<br />(Kg)</th>
        <th rowSpan={2}>Sisi</th>
        <th rowSpan={2}>Bh</th>
        <th rowSpan={2}>Waste<br />(%)</th>
        <th colSpan={2} rowSpan={1}>TOTAL</th>
        <th rowSpan={2}>LINK<br />E-COMMERCE</th>
        <th rowSpan={2}>Status</th>
        <th rowSpan={2}>AKSI</th>
      </tr>
      <tr>
        <th>Sat.</th>
        <th>Vol.</th>
        <th>Vol.</th>
        <th>Sat.</th>
      </tr>
    </thead>
  )};

  const renderItemRows = (items, counterObj) => {
    return items.map((it) => {
      const no = it.isHeaderOnly ? counterObj.n++ : it.parentBvItemId ? "" : counterObj.n++;
      const isChild = !!it.parentBvItemId;
      const isChecked = checkedIds.includes(it.id);
      const isCollapsed = collapsedHeaderIds.has(it.id);
      const hasSingleBreakdown = it.breakdowns && it.breakdowns.length === 1;
      const b0 = hasSingleBreakdown ? it.breakdowns[0] : null;
      const statusLabel = it.linkStatus === 'SUDAH_DILINK'
        ? 'Sudah di-link'
        : it.linkStatus === 'BELUM_SINKRON'
          ? 'Perlu sinkronisasi'
          : 'Belum di-link';
      const statusClass = it.linkStatus === 'SUDAH_DILINK'
        ? styles.statusDotLinked
        : it.linkStatus === 'BELUM_SINKRON'
          ? styles.statusDotWarning
          : styles.statusDotUnlinked;

      let ketText = it.sourceJobType
        ? "HSPK: " + (it.sourceJobType.reference || "")
        : it.isHeaderOnly ? "" : (it.keterangan || "");

      if (hasSingleBreakdown && b0?.keterangan) {
        ketText = b0.keterangan;
      }

      const classification = getWorkClassificationLabel(it);
      const categoryCode = classification.category;
      const subcategoryLabel = it.isHeaderOnly ? '' : classification.subcategory;
      const categoryLabel = categoryCode !== ALL_CATEGORY_FILTER ? categoryCode : '';
      const categoryClass = categoryCode === 'SIPIL'
        ? styles.disciplineSipil
        : categoryCode === 'INTERIOR'
          ? styles.disciplineInterior
          : '';

      return (
        <React.Fragment key={it.id}>
          <tr
            className={[
              it.isHeaderOnly ? styles.headerRow : '',
              draggedItemId === it.id ? styles.rowDragging : '',
              dragOverItemId === it.id
                ? (() => {
                    // Hover area ATAS baris = sisip di atas (garis emas).
                    if (dragOverTopId === it.id) return styles.rowDragOver;
                    const isHeader = it.isHeaderOnly || (it.children?.length || 0) > 0;
                    const src = draggedItemId ? bvItemsById.get(draggedItemId) : null;
                    const srcIsHeader = !!src && (src.isHeaderOnly || (src.children?.length || 0) > 0);
                    const nestOK = isHeader && !!src && !srcIsHeader && !src.parentBvItemId;
                    if (nestOK) return styles.headerRowDropInto; // baris → header: boleh nest
                    const cross = !!src && ((src.groupId || null) !== (it.groupId || null) || !!src.parentBvItemId);
                    return cross ? styles.rowDropBlocked : styles.rowDragOver;
                  })()
                : '',
            ].filter(Boolean).join(' ')}
            draggable={!approvalLocked}
            onDragStart={(e) => handleRowDragStart(e, it)}
            onDragOver={(e) => handleRowDragOver(e, it)}
            onDrop={(e) => handleRowDrop(e, it, items)}
            onDragEnd={handleRowDragEnd}
          >
            <td>
              <input
                type="checkbox"
                checked={isChecked}
                disabled={approvalLocked}
                onChange={() => handleToggleCheck(it.id)}
              />
            </td>
            <td className={styles.dragCell} title={approvalLocked ? '' : 'Tahan & geser untuk mengubah urutan'}>
              <span aria-hidden="true">⠿ </span>{no}
            </td>
            <td className={styles.jobDescriptionCell} style={{ paddingLeft: isChild ? 18 : 6 }}>
              {isChild ? (
                <span className={styles.childBranchPrefix} aria-hidden="true">└─ </span>
              ) : (
                ''
              )}
              {it.isHeaderOnly && it.children && it.children.length > 0 && (
                <button
                  type="button"
                  className={styles.subgroupToggleBtn}
                  title={isCollapsed ? 'Buka rincian sub-group' : 'Ciutkan rincian sub-group'}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleHeaderCollapse(it.id)}
                  onDragStart={(e) => e.stopPropagation()}
                >
                  {isCollapsed ? '▶' : '▼'}
                </button>
              )}
              {it.name}
              {it.isHeaderOnly && it.children && it.children.length > 0 && (
                <span style={{ fontSize: 10, color: '#8b8577', marginLeft: 6 }}>({it.children.length} item)</span>
              )}
              {/* Badge saat baris lain di-drag ke header ini: membuat jelas
                  bahwa baris akan MASUK menjadi sub-baris, bukan sekadar
                  disisip di atas. */}
              {dragOverItemId === it.id
                && dragOverTopId !== it.id
                && (it.isHeaderOnly || (it.children?.length || 0) > 0)
                && draggedItemId !== it.id
                && (() => {
                  const src = draggedItemId ? bvItemsById.get(draggedItemId) : null;
                  if (!src) return false;
                  const srcIsHeader = src.isHeaderOnly || (src.children?.length || 0) > 0;
                  return !srcIsHeader && !src.parentBvItemId;
                })() && (
                <span className={styles.dropIntoBadge}>↳ masuk sebagai sub-baris di sini</span>
              )}
            </td>
            <td>
              {categoryLabel && (
                <span className={`${styles.disciplineBadge} ${categoryClass}`}>
                  {categoryLabel}
                </span>
              )}
            </td>
            <td>{subcategoryLabel}</td>
            <td>{it.paymentUnit || ''}</td>
            <td className="num">{it.isHeaderOnly ? '' : renderBvVolume(it.totalVolume)}</td>
            <td className={`${styles.left} left`} style={{ textAlign: 'left' }}>{ketText}</td>

            {hasSingleBreakdown ? (
              <>
                <td className="num">{b0.isPChecked ? '☑ ' : ''}{renderBvNumber(b0.panjang)}</td>
                <td className="num">{b0.isLChecked ? '☑ ' : ''}{renderBvNumber(b0.lebar)}</td>
                <td className="num">{b0.isTChecked ? '☑ ' : ''}{renderBvNumber(b0.tinggi)}</td>
                <td className="num">{b0.isLuasChecked ? '☑ ' : ''}{renderBvNumber(b0.luas)}</td>
                <td className="num">{b0.isKelChecked ? '☑ ' : ''}{renderBvNumber(b0.keliling)}</td>
                <td className="num">{renderBvNumber(b0.diameter)}</td>
                <td className="num">{b0.isBeratChecked ? '☑ ' : ''}{renderBvNumber(b0.berat)}</td>
                <td className="num">{renderBvNumber(b0.jumlahSisi)}</td>
                <td className="num">{renderBvNumber(b0.jumlahBh)}</td>
                <td className="num">{renderBvNumber(b0.waste ?? 0)}</td>
              </>
            ) : (
              <td colSpan={10}></td>
            )}

            <td className="num">{it.isHeaderOnly ? '' : renderBvVolume(it.totalVolume)}</td>
            <td>{it.paymentUnit || ''}</td>
            <td>{renderCleanLink(it.ecommerceLink)}</td>
            <td>
              <span
                className={`${styles.statusDot} ${statusClass}`}
                title={statusLabel}
                aria-label={statusLabel}
                role="img"
              />
            </td>

            {/* KOLOM AKSI */}
                        <td>
                          <div className={styles.rowActions} aria-disabled={approvalLocked} style={approvalLocked ? { pointerEvents: 'none', opacity: 0.5 } : undefined}>
                            {(() => {
                              const nav = rowNavMap.get(it.id) || { index: 0, count: 1 };
                              return (
                                <span className={styles.rowMoveGroup}>
                                  <button
                                    type="button"
                                    className={styles.rowMoveBtn}
                                    disabled={approvalLocked || nav.index === 0}
                                    onClick={() => nudgeRow(it, -1)}
                                    title="Naikkan baris (satu langkah)"
                                    aria-label="Naikkan baris"
                                  >↑</button>
                                  <button
                                    type="button"
                                    className={styles.rowMoveBtn}
                                    disabled={approvalLocked || nav.index >= nav.count - 1}
                                    onClick={() => nudgeRow(it, 1)}
                                    title="Turunkan baris (satu langkah)"
                                    aria-label="Turunkan baris"
                                  >↓</button>
                                </span>
                              );
                            })()}
                            <button type="button" className={styles.btnSmall} disabled={approvalLocked} onClick={() => handleOpenEditBv(it)} title="Edit">
                              <Pencil size={14} />
                            </button>
                
                            {/* TAMPILKAN TOMBOL LINK JIKA BELUM PERNAH DILINK */}
                            {(!it.linkStatus || it.linkStatus === 'BELUM_DILINK') && (
                              <button
                                type="button"
                                className={styles.btnGreen}
                                disabled={approvalLocked || Boolean(rabBusyMessage)}
                                onClick={() => {
                      const action = runRabAction(
                        'Menghubungkan BV ke RAB...',
                        () => linkToRab(it.id, { includeChildren: true }),
                      );
                      toast.promise(action, {
                        loading: 'Menautkan item ke RAB...',
                        success: 'Berhasil menautkan item ke RAB!',
                        error: 'Gagal menautkan item.'
                      }).catch(err => console.error(err));
                    }}
                  >
                    Link
                  </button>
                )}

                {/* 👇 TAMPILKAN TOMBOL SYNC JIKA STATUSNYA BELUM_SINKRON 👇 */}
                {it.linkStatus === 'BELUM_SINKRON' && (
                  <button 
                    type="button" 
                    className={`${styles.btnOutline} ${styles.btnSync}`}
                    disabled={approvalLocked || Boolean(rabBusyMessage)}
                    onClick={() => {
                      const treeIds = getAllIdsFromTable([it]);
                      const hasChildren = treeIds.length > 1;
                      const action = runRabAction(
                        hasChildren
                          ? 'Menyinkronkan header dan seluruh baris turunannya...'
                          : 'Menyinkronkan item BV dengan RAB...',
                        () => (hasChildren ? syncBulk(treeIds) : syncBvItem(it.id)),
                      );
                      toast.promise(action, {
                        loading: hasChildren ? 'Sinkronisasi header dan seluruh baris turunannya...' : 'Sinkronisasi ke RAB...',
                        success: hasChildren ? 'Header dan seluruh baris turunannya berhasil disinkronkan!' : 'Berhasil disinkronkan ke RAB!',
                        error: 'Gagal sinkronisasi.'
                      }).catch(err => console.error(err));
                    }} 
                    title="Sinkronkan item beserta seluruh turunannya ke RAB"
                  >
                    Sync Ulang
                  </button>
                )}

                {!it.parentBvItemId && (
                  <button type="button" className={styles.btnSmall} disabled={approvalLocked} onClick={() => handleOpenAddBv(it.groupId, it.id)} title="Tambah Sub">
                    <Plus size={14} /> Sub
                  </button>
                )}
                <button
                  type="button"
                  className={styles.btnDanger}
                  disabled={approvalLocked || isItemOrChildrenLinked(it)}
                  onClick={() => handleDeleteSingle(it)}
                  title={isItemOrChildrenLinked(it) ? "Unlink terlebih dahulu dari RAB untuk menghapus item ini" : "Hapus"}
                  style={isItemOrChildrenLinked(it) ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </td>
          </tr>

          {!hasSingleBreakdown && it.breakdowns && it.breakdowns.length > 0 && (
            it.breakdowns.map((b, bi) => (
              <tr key={b.id || `${it.id}-breakdown-${bi}`} className={styles.subrow}>
                <td></td>
                <td className={styles.dragCell}></td>
                <td className={styles.subrowDetailCell}></td>
                <td></td>
                <td></td>
                <td colSpan={2}></td>
                <td className={`${styles.left} left`} style={{ textAlign: 'left' }}>{b.keterangan || ''}</td>
                <td className="num">{b.isPChecked ? '☑ ' : ''}{renderBvNumber(b.panjang)}</td>
                <td className="num">{b.isLChecked ? '☑ ' : ''}{renderBvNumber(b.lebar)}</td>
                <td className="num">{b.isTChecked ? '☑ ' : ''}{renderBvNumber(b.tinggi)}</td>
                <td className="num">{b.isLuasChecked ? '☑ ' : ''}{renderBvNumber(b.luas)}</td>
                <td className="num">{b.isKelChecked ? '☑ ' : ''}{renderBvNumber(b.keliling)}</td>
                <td className="num">{renderBvNumber(b.diameter)}</td>
                <td className="num">{b.isBeratChecked ? '☑ ' : ''}{renderBvNumber(b.berat)}</td>
                <td className="num">{renderBvNumber(b.jumlahSisi)}</td>
                <td className="num">{renderBvNumber(b.jumlahBh)}</td>
                <td className="num">{renderBvNumber(b.waste ?? 0)}</td>
                <td className="num">{renderBvVolume(b.subTotal)}</td>
                <td colSpan={4}></td>
              </tr>
            ))
          )}

          {it.children && !isCollapsed && renderItemRows(it.children, counterObj)}
        </React.Fragment>
      );
    });
  };

  const activeBvItems = React.useMemo(() => {
    if (!pendingIds || pendingIds.size === 0) return bvItems;
    return bvItems.filter((item) => !pendingIds.has(item.id));
  }, [bvItems, pendingIds]);

  const categoryFilteredBvItems = filterBvByCategory(activeBvItems, selectedFilterCategory);
  const filteredBvItems = activeSubCategoryId
    ? filterItemTreeBySubCategory(categoryFilteredBvItems, activeSubCategoryId)
    : categoryFilteredBvItems;

  const bvByGroup = {};
  filteredBvItems.forEach(it => {
    const gid = it.groupId || 'none';
    if (!bvByGroup[gid]) bvByGroup[gid] = [];
    bvByGroup[gid].push(it);
  });

  // Lookup semua baris termasuk sub-baris (GET bv-items mengembalikan tree;
  // find() di root tidak akan menemukan anak, jadi diratakan ke Map).
  const bvItemsById = new Map();
  const walkBvItems = (list) => (list || []).forEach((it) => {
    bvItemsById.set(it.id, it);
    if (it.children?.length) walkBvItems(it.children);
  });
  walkBvItems(filteredBvItems);

  // Buka Tampilan BV sesuai kategori aktif dengan autentikasi.
  const viewBv = async () => {
    if (!selectedProjectId) return;

    const viewLabel = activeCategoryLabel;
    const previewWindow = window.open('', '_blank');
    if (!previewWindow) {
      toast.error('Popup diblokir browser. Izinkan popup untuk membuka View BV.');
      return;
    }

    previewWindow.document.write(`<p style="font-family:Arial,sans-serif;padding:24px">Memuat View BV ${viewLabel}...</p>`);

    try {
      const token = localStorage.getItem('token');
      const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
      const query = new URLSearchParams();
      if (selectedFilterCategory?.workCategoryId) {
        query.set('workCategoryId', selectedFilterCategory.workCategoryId);
      } else {
        query.set('discipline', activeFilter === ALL_CATEGORY_FILTER ? 'SEMUA' : activeFilter);
      }
      const viewUrl = `${apiBase}/api/projects/${selectedProjectId}/bv-items/view?${query.toString()}`;
      const res = await fetch(viewUrl, {
        headers: token
          ? { Authorization: [String.fromCharCode(66, 101, 97, 114, 101, 114), token].join(' ') }
          : {},
      });
      if (!res.ok) throw new Error(`View BV ${viewLabel} gagal (${res.status})`);

      const html = await res.text();
      previewWindow.document.open();
      previewWindow.document.write(html);
      previewWindow.document.close();
    } catch (err) {
      console.error(err);
      previewWindow.close();
      toast.error(err.message || `Gagal membuka View BV ${viewLabel}`);
    }
  };

  // Export BV ke Excel sesuai kategori proyek aktif.
  const exportBvToExcel = async ({ scope, workCategoryId = null, code, label }) => {
    if (!selectedProjectId) return;
    const exportLabel = label || code || scope;

    try {
      const token = localStorage.getItem('token');
      const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
      const query = new URLSearchParams();
      if (workCategoryId) query.set('workCategoryId', workCategoryId);
      else query.set('scope', scope || code || ALL_CATEGORY_FILTER);
      const exportUrl = `${apiBase}/api/projects/${selectedProjectId}/bv-items/export-excel?${query.toString()}`;
      const res = await fetch(exportUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || `Export gagal (${res.status})`);
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const projectName = (selectedProject?.name || 'proyek').replace(/[^a-zA-Z0-9]/g, '_');
      const downloadCode = code || scope || 'BV';
      a.download = `BV_${downloadCode}_${projectName}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Export BV ${exportLabel} berhasil`);
    } catch (err) {
      console.error(err);
      toast.error(err.message || `Gagal export BV ${exportLabel}`);
    }
  };
  const sortedGroups = [...groups].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const groupsWithDetachedBv = bvByGroup.none?.length > 0
    ? [...sortedGroups, { id: 'none', name: 'BV Tanpa Group (Terlepas dari RAB)', children: [], order: Number.MAX_SAFE_INTEGER }]
    : sortedGroups;
  const visibleGroups = groupsWithDetachedBv.filter(g => {
    if (pendingIds && pendingIds.has(g.id)) return false;
    if (activeFilter === ALL_CATEGORY_FILTER) return true;
    return bvByGroup[g.id]?.length > 0;
  });
  const totalGroupPages = Math.max(1, Math.ceil(visibleGroups.length / GROUPS_PER_PAGE));
  const safeGroupPage = Math.min(groupPage, totalGroupPages);
  const groupPageOffset = dragMode ? 0 : (safeGroupPage - 1) * GROUPS_PER_PAGE;
  const pagedGroups = dragMode
    ? visibleGroups
    : visibleGroups.slice((safeGroupPage - 1) * GROUPS_PER_PAGE, safeGroupPage * GROUPS_PER_PAGE);

  if (rabBusyMessage) {
    return (
      <div className="auth-splash">
        <div className="splash-logo" style={{ fontSize: '1rem' }}>DIVES CORP.</div>
        <div className="splash-spinner" />
        <div style={{ color: 'var(--auth-gold)', textAlign: 'center' }}>
          {rabBusyMessage}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.bvWrapper}>
      <Header />
      <div className={styles.topLine} />

      <div className={styles.bvHeader}>
        <div className={styles.headerTitle}>
          <span className={styles.pageEyebrow}>PERENCANAAN PROYEK</span>
          <h2>BV — BACK UP VOLUME</h2>
          <p>{selectedProject ? `${selectedProject.name} · ${(selectedProject.workCategories || []).filter((entry) => entry.isActive !== false && entry.workCategory?.isActive !== false).map((entry) => String(entry.workCategory?.code || '').toUpperCase()).filter(Boolean).join(' · ') || 'Kategori belum diatur'} · Periode ${selectedProject.hspkPeriod}` : 'Kelola group pekerjaan, uraian, dan rincian volume proyek.'}</p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={!selectedProjectId || approvalLocked}
            onClick={() => setHistoryOpen(true)}
            title="Lihat riwayat perubahan BV"
          >
            <History size={16} /> Riwayat
          </button>
          <button className={styles.btnPrimary} onClick={() => handleOpenAddGroup(null)} disabled={!selectedProjectId || approvalLocked}>
            <Plus size={16} /> Tambah Group
          </button>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={!selectedProjectId}
            onClick={() => onGoToRab?.(selectedProjectId)}
            title="Buka RAB untuk proyek ini"
          >
            Lihat RAB &rarr;
          </button>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={!selectedProjectId}
            onClick={viewBv}
            title={`Buka View BV ${activeCategoryLabel}`}
          >
            <Eye size={16} /> Lihat {activeCategoryLabel}
          </button>
          <details className={styles.exportDropdown}>
            <summary
              className={styles.btnOutline}
              aria-disabled={!selectedProjectId}
              onClick={(event) => {
                if (!selectedProjectId) event.preventDefault();
              }}
            >
              <Download size={16} /> Ekspor Excel <ChevronDown size={14} />
            </summary>
            <div className={styles.exportMenu}>
              {[
                ...projectCategoryOptions.map((option) => ({
                  workCategoryId: option.workCategoryId,
                  code: option.code,
                  label: `BV ${option.name}`,
                  key: `category:${option.workCategoryId || option.code}`,
                })),
                {
                  scope: 'ALL',
                  code: 'ALL',
                  label: `BV Semua Kategori — ${projectCategoryOptions.length + 1} Sheet`,
                  key: 'scope:ALL',
                },
              ].map((exportOption) => (
                <button
                  key={exportOption.key}
                  type="button"
                  className={styles.exportMenuItem}
                  disabled={!selectedProjectId}
                  onClick={(event) => {
                    event.currentTarget.closest('details')?.removeAttribute('open');
                    exportBvToExcel(exportOption);
                  }}
                >
                  {exportOption.label}
                </button>
              ))}
            </div>
          </details>
        </div>
      </div>

      {BV_RAB_APPROVAL_UI_ENABLED && (
        <BvRabApprovalBar projectId={selectedProjectId} onLockedChange={setApprovalLocked} />
      )}

      <div className={styles.workspaceControls}>
        <div className={styles.projectSelectorShell}>
          <span className={styles.projectActiveLabel}>PROJECT AKTIF</span>
          <ProjectSelector
            projectId={selectedProjectId}
            projectList={projects.map(p => {
              const categorySummary = (p.workCategories || [])
                .filter((entry) => entry.isActive !== false && entry.workCategory?.isActive !== false)
                .map((entry) => {
                  const code = String(entry.workCategory?.code || '').toUpperCase();
                  return entry.grade ? `${code}:${entry.grade}` : code;
                })
                .filter(Boolean)
                .join(' · ');
              return {
                ...p,
                displayName: `${p.name} — ${p.client?.name || '-'} (${categorySummary || 'Kategori belum diatur'} · ${p.hspkPeriod})`
              };
            })}
            loading={loadingProjects}
            onChange={(e) => {
              setExpandedGroupIds(new Set());
              setSelectedProjectId(e.target.value);
              // Saat UI approval dimatikan, jangan pernah mengunci BV.
              // Kalau dikunci di sini, tidak ada komponen yang membukanya lagi.
              setApprovalLocked(BV_RAB_APPROVAL_UI_ENABLED);
              onProjectChange?.(e.target.value || null);
            }}
          />
        </div>

        {selectedProjectId && (
          <div className={styles.controlBar}>
            <div className={styles.filterPanel}>
              <div className={styles.filterGroup}>
                <span className={styles.controlLabel}>Kategori</span>
                {categoryFilterOptions.map((option) => (
                  <a
                    key={option.id}
                    href={`#bv/${option.code}`}
                    onClick={(e) => {
                      e.preventDefault();
                      window.location.hash = `bv/${option.code}`;
                    }}
                    className={`${styles.filterBtn} ${activeFilter === option.code ? styles.filterBtnActive : ''}`}
                  >
                    {option.name}
                  </a>
                ))}
              </div>
              {selectedFilterCategory?.workCategoryId && (
                <div className={styles.subcategoryFilterRow}>
                  <span className={styles.controlLabel}>Subkategori</span>
                  <button
                    type="button"
                    className={`${styles.filterBtn} ${!activeSubCategoryId ? styles.filterBtnActive : ''}`}
                    onClick={() => setActiveSubCategoryId('')}
                  >
                    Semua
                  </button>
                  {loadingFilterSubcategories ? (
                    <span className={styles.subcategoryFilterState}>Memuat...</span>
                  ) : filterSubcategories.length === 0 ? (
                    <span className={styles.subcategoryFilterState}>Belum ada subkategori aktif</span>
                  ) : (
                    filterSubcategories.map((subcategory) => (
                      <button
                        type="button"
                        key={subcategory.id}
                        className={`${styles.filterBtn} ${activeSubCategoryId === subcategory.id ? styles.filterBtnActive : ''}`}
                        onClick={() => setActiveSubCategoryId(subcategory.id)}
                      >
                        {subcategory.code || subcategory.name}
                        <span className={styles.filterCount}>
                          ({countItemsBySubCategory(categoryFilteredBvItems, subcategory.id)})
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
            <div className={styles.selectionTools}>
              <button
                type="button"
                className={styles.btnSubtle}
                onClick={() => handleToggleCheckAll(filteredBvItems)}
                disabled={approvalLocked}
              >
                Pilih Semua
              </button>
              <span className={`${styles.selectionCount} ${checkedIds.length > 0 ? styles.selectionCountActive : ''}`}>
                {checkedIds.length} terpilih
              </span>
            </div>
          </div>
        )}
      </div>

      {checkedIds.length > 0 && (
        <div className={styles.bulkBar}>
          <span className={styles.bulkSummary}>
            <strong>{checkedIds.length}</strong> item terpilih
          </span>
          <div className={styles.bulkActions} aria-disabled={approvalLocked} style={approvalLocked ? { pointerEvents: 'none', opacity: 0.5 } : undefined}>
            <button
              type="button"
              className={styles.btnSubtle}
              disabled={approvalLocked || !canNudgeChecked(-1)}
              onClick={() => nudgeCheckedRows(-1)}
              title={checkedSameParent ? 'Naikkan semua baris terpilih' : 'Pilih baris dalam grup & induk yang sama untuk memindah bersama'}
            >
              ↑ Naik
            </button>
            <button
              type="button"
              className={styles.btnSubtle}
              disabled={approvalLocked || !canNudgeChecked(1)}
              onClick={() => nudgeCheckedRows(1)}
              title={checkedSameParent ? 'Turunkan semua baris terpilih' : 'Pilih baris dalam grup & induk yang sama untuk memindah bersama'}
            >
              ↓ Turun
            </button>
            <button type="button" className={styles.btnSubtle} disabled={approvalLocked} onClick={handleBulkClone} title="Duplikasi item terpilih beserta rinciannya">
              <Copy size={15} /> Duplikasi
            </button>
            <button type="button" className={styles.btnDanger} disabled={approvalLocked} onClick={handleBulkDelete}>
              <Trash2 size={15} /> Hapus
            </button>
            {(() => {
               // Sertakan baris anak: status link mereka tidak ada di bvItems.
               const rowById = new Map();
               bvItems.forEach((root) => {
                 rowById.set(root.id, root);
                 (root.children || []).forEach((child) => rowById.set(child.id, child));
               });
               const selectedItems = checkedIds.map((id) => rowById.get(id)).filter(Boolean);
               const needLinkCount = selectedItems.filter(i => i.linkStatus === 'BELUM_DILINK' && !i.linkedRabItemId).length;
               const linkedCount = selectedItems.length - needLinkCount;

               return (
                 <>
                   <button type="button" className={styles.btnPrimary} disabled={approvalLocked} onClick={handleBulkSync}>
                     <RefreshCw size={15} /> Sync ke RAB{needLinkCount > 0 && linkedCount > 0 ? ' (link + sync)' : ''}
                   </button>
                   {needLinkCount > 0 && (
                     <button type="button" className={styles.btnSubtle} disabled={approvalLocked} onClick={handleBulkLink} title="Hanya tautkan tanpa menyinkronkan nilai">
                       Link saja
                     </button>
                   )}
                 </>
               );
            })()}
          </div>
        </div>
      )}

      {selectedProjectId && (
        <div>
          {/* Loader hanya saat belum ada data; saat refresh (mis. setelah
              drag & drop) tabel lama tetap tampil supaya scroll tidak
              melompat ke atas. */}
          {(loadingGroups || loadingBv) && groups.length === 0 && bvItems.length === 0 ? (
            <div className={styles.pageState}>
              Memuat data BackUp Volume...
            </div>
          ) : visibleGroups.length === 0 ? (
            <div className={styles.emptyState}>
              {activeFilter === ALL_CATEGORY_FILTER
                ? 'Belum ada Group Pekerjaan. Klik "+ Tambah Group Pekerjaan" untuk memulai.'
                : `Tidak ada group yang memiliki baris pekerjaan kategori ${activeCategoryLabel}.`}
            </div>
          ) : (
            <>
            {pagedGroups.map((g, idx) => {
              const counter = { n: 1 };
              const groupItems = bvByGroup[g.id] || [];
              const groupOrdinal = groupPageOffset + idx;
              const isExpanded = expandedGroupIds.has(g.id);

              return (
                <div
                  key={g.id}
                  className={[
                    styles.groupBlock,
                    isExpanded ? styles.groupBlockExpanded : '',
                    draggedGroupId === g.id ? styles.groupDragging : '',
                    (dragOverGroupId === g.id || dragOverGroupHeadId === g.id) ? styles.groupDragOver : '',
                  ].filter(Boolean).join(' ')}
                >
                  <div
                    className={styles.groupHead}
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    draggable={!approvalLocked && g.id !== 'none'}
                    onDragStart={(e) => handleGroupDragStart(e, g)}
                    onDragOver={(e) => {
                      if (draggedSubGroupId) { handleSubGroupDragOverGroup(e, g); return; }
                      if (draggedItemId) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDragOverGroupHeadId(g.id);
                        return;
                      }
                      handleGroupDragOver(e, g);
                    }}
                    onDragLeave={() => setDragOverGroupHeadId((prev) => (prev === g.id ? null : prev))}
                    onDrop={(e) => {
                      if (draggedSubGroupId) { handleSubGroupDropToGroup(e, g); return; }
                      if (draggedItemId) { handleRowDropToGroup(e, g.id, bvByGroup[g.id] || []); return; }
                      handleGroupDrop(e, g, visibleGroups);
                    }}
                    onDragEnd={handleGroupDragEnd}
                    onClick={() => toggleGroup(g.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleGroup(g.id);
                      }
                    }}
                  >
                    <div className={styles.groupTitle}>
                      <ChevronDown className={`${styles.groupChevron} ${isExpanded ? styles.groupChevronOpen : ''}`} size={17} />
                      <span className={styles.groupIndex}>{toRoman(groupOrdinal + 1)}</span>
                      <span>{g.name}</span>
                    </div>
                    <div className={styles.groupActions} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} aria-disabled={approvalLocked} style={approvalLocked ? { pointerEvents: 'none', opacity: 0.5 } : undefined}>
                      {(() => {
                        const orderedGroups = [...(groups || [])]
                          .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
                        const gIndex = orderedGroups.findIndex((grp) => grp.id === g.id);
                        const isPseudo = g.id === 'none';
                        return (
                          <span className={styles.rowMoveGroup}>
                            <button
                              type="button"
                              className={styles.rowMoveBtn}
                              disabled={approvalLocked || isPseudo || gIndex <= 0}
                              onClick={() => nudgeGroup(g, -1)}
                              title="Naikkan grup"
                              aria-label="Naikkan grup"
                            >↑</button>
                            <button
                              type="button"
                              className={styles.rowMoveBtn}
                              disabled={approvalLocked || isPseudo || gIndex === -1 || gIndex >= orderedGroups.length - 1}
                              onClick={() => nudgeGroup(g, 1)}
                              title="Turunkan grup"
                              aria-label="Turunkan grup"
                            >↓</button>
                          </span>
                        );
                      })()}
                      <button type="button" className={styles.btnSmall} disabled={approvalLocked} onClick={() => handleOpenAddBv(g.id === 'none' ? null : g.id, null)} title={g.id === 'none' ? 'Tambah Baris (unassigned)' : 'Tambah Baris'}>
                        <Plus size={14} /> Baris
                      </button>
                      {g.id !== 'none' && (
                        <>
                          <button type="button" className={styles.btnSmall} disabled={approvalLocked} onClick={() => handleOpenEditGroup(g)} title="Edit">
                            <Pencil size={14} />
                          </button>
                          <button type="button" className={styles.btnSmall} disabled={approvalLocked} onClick={() => handleCloneGroup(g)} title="Duplikasi group beserta seluruh barisnya">
                            <Copy size={14} />
                          </button>
                          <button
                            type="button"
                            className={[styles.btnSmall, styles.btnDanger].join(' ')}
                            disabled={approvalLocked || linkedGroupIds.has(g.id)}
                            onClick={() => handleDeleteGroup(g.id)}
                            title={linkedGroupIds.has(g.id) ? "Grup tidak dapat dihapus karena ada item yang terhubung ke RAB" : "Hapus"}
                            style={linkedGroupIds.has(g.id) ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className={styles.groupContent}>

                  {g.children?.map((sg, sgIdx) => {
                    const subGroupItems = bvByGroup[sg.id] || [];
                    return (
                      <React.Fragment key={sg.id}>
                        <div
                          className={[styles.subgroupHead, dragOverSubGroupHeadId === sg.id ? styles.subgroupDragOver : ''].join(' ')}
                          draggable={!approvalLocked}
                          onDragStart={(e) => handleSubGroupDragStart(e, sg)}
                          onDragOver={(e) => handleSubGroupDragOver(e, sg)}
                          onDragLeave={() => setDragOverSubGroupHeadId((prev) => (prev === sg.id ? null : prev))}
                          onDrop={(e) => handleSubGroupDrop(e, sg)}
                        >
                          <span className={styles.subgroupTitle} title="Tahan & geser untuk memindahkan sub-baris ini ke header lain">{sgIdx + 1}. {sg.name}</span>
                          <div className={styles.groupActions} aria-disabled={approvalLocked} style={approvalLocked ? { pointerEvents: 'none', opacity: 0.5 } : undefined}>
                            {(() => {
                              const orderedSubGroups = [...(g.children || [])]
                                .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
                              const sgPos = orderedSubGroups.findIndex((item) => item.id === sg.id);
                              return (
                                <span className={styles.rowMoveGroup}>
                                  <button
                                    type="button"
                                    className={styles.rowMoveBtn}
                                    disabled={approvalLocked || sgPos <= 0}
                                    onClick={() => nudgeSubGroup(sg, g, -1)}
                                    title="Naikkan sub-group"
                                    aria-label="Naikkan sub-group"
                                  >↑</button>
                                  <button
                                    type="button"
                                    className={styles.rowMoveBtn}
                                    disabled={approvalLocked || sgPos === -1 || sgPos >= orderedSubGroups.length - 1}
                                    onClick={() => nudgeSubGroup(sg, g, 1)}
                                    title="Turunkan sub-group"
                                    aria-label="Turunkan sub-group"
                                  >↓</button>
                                </span>
                              );
                            })()}
                            <button type="button" className={styles.btnSmall} disabled={approvalLocked} onClick={() => handleOpenAddBv(sg.id, null)} title="Tambah Baris">
                              <Plus size={14} /> Baris
                            </button>
                            <button type="button" className={styles.btnSmall} disabled={approvalLocked} onClick={() => handleOpenEditGroup(sg)} title="Edit">
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              className={styles.btnDanger}
                              disabled={approvalLocked || linkedGroupIds.has(sg.id)}
                              onClick={() => handleDeleteGroup(sg.id)}
                              title={linkedGroupIds.has(sg.id) ? "Sub-group tidak dapat dihapus karena ada item yang terhubung ke RAB" : "Hapus"}
                              style={linkedGroupIds.has(sg.id) ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                        {subGroupItems.length > 0 ? (
                          <div
                            className={styles.tableWrap}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => handleRowDropToGroup(e, sg.id, subGroupItems)}
                          >
                            <table className={styles.bvTable}>
                              {renderTableHeader(subGroupItems)}
                              <tbody>{renderItemRows(subGroupItems, counter)}</tbody>
                            </table>
                          </div>
                        ) : (
                          <p
                            className={styles.subgroupEmpty}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => handleRowDropToGroup(e, sg.id, [])}
                          >
                            Belum ada baris pekerjaan di sub-group ini. Lepas baris di sini untuk memindahkan.
                          </p>
                        )}
                      </React.Fragment>
                    );
                  })}

                  {groupItems.length > 0 && (
                    <div
                      className={styles.tableWrap}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleRowDropToGroup(e, g.id, groupItems)}
                    >
                      <table className={styles.bvTable}>
                        {renderTableHeader(groupItems)}
                        <tbody>{renderItemRows(groupItems, counter)}</tbody>
                      </table>
                    </div>
                  )}
                  {groupItems.length === 0 && (!g.children || g.children.length === 0) && (
                    <div
                      className={styles.groupEmpty}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleRowDropToGroup(e, g.id, [])}
                    >
                      <span>Belum ada baris pekerjaan di group ini. Lepas baris di sini untuk memindahkan.</span>
                      <button type="button" className={styles.btnPrimary} onClick={() => handleOpenAddBv(g.id, null)}>
                        <Plus size={14} /> Tambah Baris
                      </button>
                    </div>
                  )}
                    </div>
                  )}
                </div>
              );
            })}
            {visibleGroups.length > GROUPS_PER_PAGE && (
              dragMode ? (
                <div className={styles.pagination}>
                  <span style={{ color: '#e8b04b', fontSize: 12 }}>
                    Mode pindah aktif — semua {visibleGroups.length} group ditampilkan, lepaskan di posisi tujuan.
                  </span>
                </div>
              ) : (
                <div className={styles.pagination}>
                  <button
                    type="button"
                    className={styles.btnOutline}
                    disabled={safeGroupPage <= 1}
                    onClick={() => setGroupPage(p => p - 1)}
                  >
                    Prev
                  </button>
                  <span style={{ color: '#ccc', fontSize: 12 }}>
                    Halaman {safeGroupPage} dari {totalGroupPages}
                  </span>
                  <button
                    type="button"
                    className={styles.btnOutline}
                    disabled={safeGroupPage >= totalGroupPages}
                    onClick={() => setGroupPage(p => p + 1)}
                  >
                    Next
                  </button>
                </div>
              )
            )}
            </>
          )}
        </div>
      )}

      <BvRabHistoryPanel
        projectId={selectedProjectId}
        module="BV"
        open={historyOpen && !approvalLocked}
        onClose={() => setHistoryOpen(false)}
        onUndone={async () => {
          await fetchGroups();
          await refresh();
        }}
      />

      <GroupModal
        isOpen={isGroupModalOpen}
        onClose={() => setIsGroupModalOpen(false)}
        projectId={selectedProjectId}
        parentId={groupModalParentId}
        editGroup={editGroup}
        onSuccess={fetchGroups}
      />

      <BvItemModal
        isOpen={isBvModalOpen}
        onClose={() => setIsBvModalOpen(false)}
        projectId={selectedProjectId}
        groupId={bvModalGroupId}
        parentBvItemId={bvModalParentId}
        editItem={editBvItem}
        parentItem={bvModalParentItem}
        project={selectedProject}
        activeFilter={activeFilter}
        bvItems={bvItems}
        onSuccess={() => { refresh(); fetchGroups(); }}
      />
    </div>
  );
}

const decimalObjectToString = (value) => {
  if (!value || typeof value !== 'object') return value;
  if (typeof value.toString === 'function' && value.toString !== Object.prototype.toString) {
    const text = value.toString();
    if (text !== '[object Object]') return text;
  }
  if (value.s && Number.isInteger(value.e) && Array.isArray(value.d)) {
    const digits = value.d.map((part, index) => index === 0 ? String(part) : String(part).padStart(7, '0')).join('');
    const decimalIndex = value.e + 1;
    const absolute = decimalIndex <= 0
      ? `0.${'0'.repeat(-decimalIndex)}${digits}`
      : decimalIndex >= digits.length
        ? `${digits}${'0'.repeat(decimalIndex - digits.length)}`
        : `${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
    return value.s < 0 ? `-${absolute}` : absolute;
  }
  return '';
};

const renderBvNumber = (value) => {
  if (value === null || value === undefined || value === '') return '';
  const number = Number(decimalObjectToString(value));
  return Number.isFinite(number) ? number : '';
};

const renderBvVolume = (value) => {
  const number = Number(decimalObjectToString(value));
  return Number.isFinite(number) ? number.toFixed(2) : '0.00';
};

// Helper untuk mengubah URL penuh menjadi domain bersih + validasi link redirect
const renderCleanLink = (url) => {
  if (!url || url === '-') return '-';

  // 1. Pastikan URL memiliki protocol agar tidak ter-redirect ke localhost
  const validUrl = url.startsWith('http://') || url.startsWith('https://') 
    ? url 
    : `https://${url}`;

  // 2. Ekstrak nama ringkas (misal "www.google.com/search..." -> "google")
  let label = url
    .replace(/^https?:\/\//, '') // Hapus http:// atau https://
    .replace(/^www\./, '')       // Hapus www.
    .split('/')[0]               // Ambil domain utamanya saja
    .split('.')[0];              // Ambil kata pertama sebelum .com/.co.id

  return (
    <a 
      href={validUrl} 
      target="_blank" 
      rel="noopener noreferrer"
      style={{ color: '#e2c044', textDecoration: 'underline' }}
    >
      {label || 'Link'}
    </a>
  );
};



