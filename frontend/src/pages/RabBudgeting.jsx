import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import {
  Wallet,
  ClipboardList,
  Scale,
  TrendingUp,
  Search,
  ChevronDown,
  ChevronLeft,
  RefreshCw,
  Pencil,
  Trash2,
  Plus,
  Tag,
  History,
  Info,
  Eye,
} from "lucide-react";
import BvRabHistoryPanel from "../components/BvRabHistoryPanel";
import RabSyncMasterModal from "../components/RabSyncMasterModal";
import BvRabApprovalBar from "../components/BvRabApprovalBar";
import ProjectSelector from "../components/ProjectSelector";
import styles from "../styles/RabBudgeting.module.css";
import Header from "../components/Header";
import { useProjects } from "../hooks/useProjects";
import { useRabGroups } from "../hooks/useRabGroups";
import { useRabItems } from "../hooks/useRabItems";
import { useUndoAction } from "../hooks/useUndoAction";
import { toast, confirmDialog } from '../components/ToastHost';
import { fetchAPI } from "../services/api";
import { rabService } from "../services/rabService";
import { useAccess } from "../contexts/AccessContext";
import { workCategoryService } from "../services/workCategoryService";
import { priceItemService } from "../services/priceItemService";
import {
  buildRabSwitchClassification,
  getWorkClassificationLabel,
  resolveBulkRabWorkCategoryId,
} from "../utils/workSubCategorySelection";
import { countGroupItemsBySubCategory, filterGroupTreeBySubCategory } from "../utils/workSubCategoryFilter";

const rawApi = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
const API_BASE = rawApi ? `${rawApi}/api` : '/api';

const fmtRp = (n) =>
  "Rp " +
  Number(n || 0).toLocaleString("id-ID", {
    maximumFractionDigits: 0,
  });

const formatInputNumber = (val) => {
  if (val === "" || val === null || val === undefined) return "";
  const numStr = String(val).replace(/[^0-9]/g, "");
  if (!numStr) return "";
  return Number(numStr).toLocaleString("id-ID");
};

const parseInputNumber = (val) => {
  if (!val) return "";
  return String(val).replace(/[^0-9]/g, "");
};

const ALL_CATEGORY_FILTER = 'SEMUA';
const BV_RAB_APPROVAL_UI_ENABLED = false;
const DISCIPLINE_BADGE = { INTERIOR: '#a0522d', SIPIL: '#4682b4', GENERAL: '#666', MEP: '#2e8b57', SEMUA: '#666' };

// Baris kosong untuk rincian bahan/alat manual (item custom yang tidak ada di AHSP)
const blankComponent = () => ({
  name: "",
  unit: "",
  section: "BAHAN",
  coefficient: "1",
  unitPrice: "",
  grade: "A",
});

// Subtotal satu baris komponen = koefisien x harga satuan
const compLineTotal = (c) =>
  (Number(c.coefficient) || 0) * (Number(String(c.unitPrice).replace(/[^0-9]/g, "")) || 0);

const RabBudgeting = ({ initialProjectId = null, onBack, onProjectChange, onBackToBv }) => {
  const user = (() => {
    try { return JSON.parse(localStorage.getItem("user")); } catch { return null; }
  })();
  const [projectId, setProjectId] = useState(initialProjectId);
  const [approvalLocked, setApprovalLocked] = useState(false);
  const [search, setSearch] = useState("");
  const [budgetMode, setBudgetMode] = useState("rap");
  // Hak export mengikuti pengaturan akses (RBAC), bukan role hardcode:
  // - RAP (harga modal)      : cukup akses modul rab.
  // - RAB / RAP+RAB (jual)   : butuh Kelola RAB atau izin harga jual (override rab.*).
  // - Back Up Volume         : cukup akses modul bv.
  const { can, hasOverride } = useAccess();
  const canExportRap = can("rab", "READ");
  // Harga jual punya izin sendiri (Pengaturan > Akses: Harga Jual RAB).
  const canSellPrice = can("rab_selling", "READ") || hasOverride("rab_selling");
  const canExportSelling = canSellPrice;
  const canExportBv = can("bv", "READ");
  const canExportRAB = canExportSelling;
  const isSuperAdmin = user?.role === "OWNER" || user?.role === "ADMIN";
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuRef = useRef(null);
  
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);
  
  const [activeFilter, setActiveFilter] = useState(() => {
    const raw = window.location.hash.replace('#', '');
    if (!raw.startsWith('rab')) return ALL_CATEGORY_FILTER;
    const parts = raw.split('/');
    const filter = parts[1]?.toUpperCase();
    return filter || ALL_CATEGORY_FILTER;
  });
  const [activeSubCategoryId, setActiveSubCategoryId] = useState('');
  const [filterSubcategories, setFilterSubcategories] = useState([]);
  const [loadingFilterSubcategories, setLoadingFilterSubcategories] = useState(false);
  const filterSubcategoryRequestRef = useRef(0);

  useEffect(() => {
    const onHash = () => {
      const raw = window.location.hash.replace('#', '');
      if (!raw.startsWith('rab')) {
        window.location.hash = `rab/${ALL_CATEGORY_FILTER}`;
        return;
      }
      const parts = raw.split('/');
      const filter = parts[1]?.toUpperCase();
      setActiveFilter(filter || ALL_CATEGORY_FILTER);
    };
    window.addEventListener('hashchange', onHash);
    onHash();
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // ==========================================================
  // CUSTOM HOOKS
  // ==========================================================
  const { projects: projectList, loading: loadingProjects } = useProjects();

  const project = useMemo(() => projectList.find(p => p.id === projectId), [projectList, projectId]);
  const isFinanceLocked = project?.rabStatus === "LOCKED";
  const isRabLocked = approvalLocked || isFinanceLocked;
  const lockErrorMessage = isFinanceLocked
    ? "RAB terkunci karena sudah dikirim ke Finance. Klik Batal Kirim Finance terlebih dahulu untuk mengedit."
    : "BV/RAB sedang menunggu review atau sudah disetujui. Buat revisi baru dulu.";
  // Hak ubah RAP/RAB mengikuti Pengaturan > Akses (modul RAB, level Kelola).
  const canEditRap = can("rab", "MANAGE") && !isRabLocked;
  // Overhead (%) adalah lever margin yang juga dipegang OWNER dan ADMIN di view RAB Selling.
  const canEditOverhead = can("rab", "MANAGE") && !isRabLocked;
  const canManageOhComponents = can("rab", "MANAGE") && !isRabLocked;

  const formatActivePoError = (item) => {
    const refs = [
      ...(Array.isArray(item?.activePoNumbers) ? item.activePoNumbers : []),
      ...(Array.isArray(item?.activeSpkNumbers) ? item.activeSpkNumbers : []),
    ];
    return `Item "${item?.name || 'ini'}" terkunci karena sudah memiliki PO/SPK aktif${refs.length ? ` (${refs.join(", ")})` : ""}. Tolak atau batalkan PO/SPK terkait terlebih dahulu.`;
  };

  // Kategori proyek dinamis (sama pola dengan BV)
  const configuredProjectCategories = (project?.workCategories || [])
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
    ? null
    : projectCategoryOptions.find((cat) => cat.code === activeFilter) || null;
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
  }, [projectId, selectedFilterCategory?.workCategoryId]);

  // Redirect hash ke SEMUA jika kategori tidak ditemukan pada project
  useEffect(() => {
    if (!projectId || activeFilter === ALL_CATEGORY_FILTER) return;
    if (!projectCategoryOptions.some((cat) => cat.code === activeFilter)) {
      window.location.hash = `rab/${ALL_CATEGORY_FILTER}`;
    }
  }, [projectId, activeFilter, projectCategoryOptions.map((cat) => cat.code).join('|')]);

  // Kirim workCategoryId ke backend saat kategori spesifik dipilih
  const activeWorkCategoryId = selectedFilterCategory?.workCategoryId || null;
  const activeDiscipline = (!activeWorkCategoryId && activeFilter !== ALL_CATEGORY_FILTER) ? activeFilter : '';

  const { rabGroups: groups, loadingGroups, errorGroups: fetchError, refreshGroups, createGroup, deleteGroup } = useRabGroups(projectId, activeDiscipline, activeWorkCategoryId);
  const { deleteRabItem, updateRabItem, deleteBulk, bulkPrice, bulkSwitchJob, switchJob, loading: loadingItems } = useRabItems(projectId);

  // Penjaga klik ganda: aksi simpan yang sama dalam 2 detik diabaikan supaya
  // tombol yang terklik dua kali tidak mengirim dua request (penyebab baris dobel).
  const submitGuardRef = useRef(new Set());
  const guardSubmit = (key) => {
    if (submitGuardRef.current.has(key)) return false;
    submitGuardRef.current.add(key);
    setTimeout(() => submitGuardRef.current.delete(key), 2000);
    return true;
  };
  const { pendingIds, scheduleDelete } = useUndoAction();

  // State untuk Tambah Group
  const [groupModal, setGroupModal] = useState(null);

  // State untuk Edit Individual + detail breakdown OH
  const [editModal, setEditModal] = useState(null);
  const [ohDetailItem, setOhDetailItem] = useState(null);
  // Mode terkunci (sudah kirim ke Finance) atau tanpa izin kelola: data tetap
  // bisa dilihat read-only lewat ikon mata per baris dan per group.
  const [viewItem, setViewItem] = useState(null);
  const [viewGroup, setViewGroup] = useState(null);
  const [ohEditDrafts, setOhEditDrafts] = useState({});
  const [masterSyncModal, setMasterSyncModal] = useState(null);
  // Sinkron harga master (bahan/alat/jasa) → RAB: modal pilih komponen + undo.
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [ohDrafts, setOhDrafts] = useState({});
  // Draft teks spesifikasi per sub baris RAB (disimpan saat blur / Enter).
  const [specDrafts, setSpecDrafts] = useState({});
  const [saveAsJobModal, setSaveAsJobModal] = useState(null);
  const [ovhNewComponent, setOvhNewComponent] = useState({ name: "", percent: "" });

  // State untuk Hapus Massal & Checkbox
  const [selectedItemIds, setSelectedItemIds] = useState([]);
  
  // State untuk 3 Modal Bulk (Sapu Jagat) yang sesuai Backend
  const [bulkPriceModal, setBulkPriceModal] = useState(null);
  const [bulkSwitchModal, setBulkSwitchModal] = useState(null);
  const [bulkNameModal, setBulkNameModal] = useState(null);

  const [historyOpen, setHistoryOpen] = useState(false);

  // ==========================================================
  // FLATTEN ITEM & SUBTOTAL
  // ==========================================================
  const flattenItems = (groupList) =>
    (groupList || []).flatMap((group) => [
      ...(group.items || []),
      ...flattenItems(group.children),
    ]);

  const matchesQuery = (item, query) =>
    item.name?.toLowerCase().includes(query) ||
    item.category?.toLowerCase().includes(query) ||
    item.reference?.toLowerCase().includes(query);

  const filterGroups = (groupList, query) => {
    if (!query) return groupList;
    return (groupList || []).map((group) => {
      const filteredItems = (group.items || []).filter((item) => matchesQuery(item, query));
      const filteredChildren = filterGroups(group.children, query);
      if (filteredItems.length === 0 && filteredChildren.length === 0) return null;
      return { ...group, items: filteredItems, children: filteredChildren };
    }).filter(Boolean);
  };

  // Backend sudah memfilter berdasarkan kategori; tidak perlu filter lokal ganda.
  const filterGroupByDiscipline = (groupList, label) => groupList;

  const filterGroupsExcludingPending = (groupList, pendingSet) => {
    if (!pendingSet || pendingSet.size === 0) return groupList;
    return (groupList || []).map((group) => {
      const filteredItems = (group.items || []).filter((it) => !pendingSet.has(it.id));
      const filteredChildren = filterGroupsExcludingPending(group.children, pendingSet);
      return { ...group, items: filteredItems, children: filteredChildren };
    });
  };

  const activeGroups = useMemo(
    () => filterGroupsExcludingPending(groups, pendingIds),
    [groups, pendingIds]
  );

  const categoryGroups = activeGroups;
  const subcategoryGroups = useMemo(
    () => (activeSubCategoryId
      ? filterGroupTreeBySubCategory(categoryGroups, activeSubCategoryId)
      : categoryGroups),
    [categoryGroups, activeSubCategoryId],
  );

  // Group yang belum punya item sama sekali (atau belum ditautkan ke RAB)
  // disembunyikan; group induk tanpa isi juga ikut hilang.
  const pruneEmptyGroups = (groupList) => (groupList || []).map((group) => {
    const children = pruneEmptyGroups(group.children);
    return { ...group, items: group.items || [], children };
  }).filter((group) => group.items.length > 0 || group.children.length > 0);

  const visibleGroups = useMemo(() => {
    return pruneEmptyGroups(filterGroups(subcategoryGroups, search.trim().toLowerCase()));
  }, [subcategoryGroups, search]);

  const allItems = useMemo(() => flattenItems(categoryGroups), [categoryGroups]);
  const visibleAllItems = useMemo(() => flattenItems(visibleGroups), [visibleGroups]);

  // Baris header/judul (isHeaderOnly atau punya anak) memang tidak punya harga
  // (backend memaksa 0) — keluarkan dari semua itungan kartu statistik supaya
  // progres bisa mencapai 100% saat semua baris pekerjaan terisi.
  const headerItemIds = useMemo(() => {
    const ids = new Set();
    for (const it of visibleAllItems) {
      if (it.parentId) ids.add(it.parentId);
      if (it.isHeaderOnly) ids.add(it.id);
    }
    return ids;
  }, [visibleAllItems]);
  const priceableItems = useMemo(
    () => visibleAllItems.filter((it) => !headerItemIds.has(it.id)),
    [visibleAllItems, headerItemIds],
  );

  const sumGroupRecursive = (group) => {
    const totalField = budgetMode === "rab" && canSellPrice ? "rabTotalPrice" : "rapTotalPrice";
    let total = (group.items || []).reduce((sum, item) => sum + Number(item[totalField] || 0), 0);
    for (const child of group.children || []) {
      total += sumGroupRecursive(child);
    }
    return total;
  };

  const totalRab = visibleAllItems.reduce((sum, item) => sum + Number(item.rabTotalPrice || 0), 0);
  const totalRap = visibleAllItems.reduce((sum, item) => sum + Number(item.rapTotalPrice || 0), 0);
  const margin = totalRab - totalRap;
  const marginPercent = totalRab > 0 ? (margin / totalRab) * 100 : 0;
  const selectedMode = budgetMode === "rab" && canSellPrice ? "RAB Selling" : "RAP Costing";

  // Nominal tiap komponen OH, sama seperti backend: nominal = RAP total x persen / 100.
  // (RAB - RAP) selalu sama dengan total OH ketiga komponen.
  const sumOhComponent = (field) =>
    visibleAllItems.reduce((sum, item) => {
      const rapTotal = Number(item.rapTotalPrice || 0);
      const pct = Number(item[field] ?? 0);
      return sum + rapTotal * (pct / 100);
    }, 0);
  const totalOperational = sumOhComponent("operationalPercent");
  const totalWasteBudget = sumOhComponent("wastePercent");
  const totalProfit = sumOhComponent("profitPercent");
  // Total OVH harus sama dengan backend: RAB - RAP (mencakup komponen
  // OPERATIONAL, WASTE, PROFIT, dan CUSTOM sekaligus).
  const totalOh = visibleAllItems.reduce(
    (sum, item) => sum + (Number(item.rabTotalPrice || 0) - Number(item.rapTotalPrice || 0)),
    0,
  );
  const showRabBreakdown = budgetMode === "rab" && canSellPrice;

  const filledItemCount = priceableItems.filter((it) => {
    if (it.isByOwner || it.isStip) return true;
    return Number(it.rapUnitPrice || 0) > 0;
  }).length;
  const progressPercent = priceableItems.length > 0 ? Math.round((filledItemCount / priceableItems.length) * 100) : 0;
  const byOwnerCount = priceableItems.filter((it) => it.isByOwner).length;
  const stipCount = priceableItems.filter((it) => it.isStip).length;
  const specialCount = byOwnerCount + stipCount;

  useEffect(() => {
    if (loadingProjects || loadingGroups || loadingItems) {
      toast.loading('Memuat data RAB...', { id: 'loading-rab' });
    } else {
      toast.dismiss('loading-rab');
    }
  }, [loadingProjects, loadingGroups, loadingItems]);

  // Tutup seluruh modal dan bersihkan pilihan saat proyek berganti.
  useEffect(() => {
    setGroupModal(null);
    setEditModal(null);
    setSelectedItemIds([]);
    setBulkPriceModal(null);
    setBulkSwitchModal(null);
    setBulkNameModal(null);
    setHistoryOpen(false);
    setShowExportMenu(false);
  }, [projectId]);

  // Saat approval atau Finance mengunci, tutup modal/pilihan agar tidak ada aksi.
  useEffect(() => {
    if (!isRabLocked) return;
    setGroupModal(null);
    setEditModal(null);
    setSelectedItemIds([]);
    setBulkPriceModal(null);
    setBulkSwitchModal(null);
    setBulkNameModal(null);
    setHistoryOpen(false);
  }, [isRabLocked]);

  // ==========================================================
  // ADD GROUP & SUB-GROUP
  // ==========================================================
  const openGroupForm = (parentId = null) => {
    if (isRabLocked) {
      toast.error(lockErrorMessage);
      return;
    }
    setGroupModal({ parentId, name: "", reference: "" });
  };

  const handleSaveGroup = async () => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    if (!groupModal?.name?.trim()) return toast.error("Nama wajib diisi.");
    
    toast.promise(createGroup({
      name: groupModal.name.trim(),
      reference: groupModal.reference.trim() || null,
      parentId: groupModal.parentId,
    }), {
      loading: 'Menyimpan group...',
      success: 'Group berhasil disimpan!',
      error: 'Gagal menyimpan group.'
    }).then(() => {
      setGroupModal(null);
    }).catch(error => console.error(error));
  };

  // ==========================================================
  // DELETE ACTIONS & SELECTION
  // ==========================================================
  const handleDeleteGroup = async (id) => {
    if (isRabLocked) {
      toast.error(lockErrorMessage);
      return;
    }
    const groupObj = groups.find(g => g.id === id);
    const groupName = groupObj?.name || 'Group';
    const collectRabItems = (grp) => {
      let list = [...(grp?.items || [])];
      for (const child of grp?.children || []) {
        list = list.concat(collectRabItems(child));
      }
      return list;
    };
    const groupItems = groupObj ? collectRabItems(groupObj) : [];
    const activeItemInGroup = groupItems.find((it) => it.hasActivePo);
    if (activeItemInGroup) {
      toast.error(formatActivePoError(activeItemInGroup));
      return;
    }
    if (!(await confirmDialog("Hapus group ini? Semua sub-group dan baris pekerjaan di dalamnya akan ikut terhapus."))) return;

    const relatedItemIds = groupItems.map((i) => i.id);
    const allIdsToHide = [id, ...relatedItemIds];

    scheduleDelete({
      itemIds: allIdsToHide,
      title: `Group "${groupName}" dihapus`,
      onExecute: async () => {
        await deleteGroup(id);
        await refreshGroups();
      },
    });
  };

  const deleteItem = async (id) => {
    if (isRabLocked) {
      toast.error(lockErrorMessage);
      return;
    }
    const targetItem = allItems.find((it) => it.id === id);
    const childItems = allItems.filter((it) => it.parentId === id);
    const blockedItem = [targetItem, ...childItems].find((it) => it?.hasActivePo);
    if (blockedItem) {
      toast.error(formatActivePoError(blockedItem));
      return;
    }
    const itemName = targetItem?.name || 'Pekerjaan';
    const childIds = childItems.map((it) => it.id);
    const allIds = [id, ...childIds];

    scheduleDelete({
      itemIds: allIds,
      title: `Item "${itemName}" dihapus`,
      onExecute: async () => {
        if (allIds.length > 1) {
          await deleteBulk(allIds);
        } else {
          await deleteRabItem(id);
        }
        await refreshGroups();
      },
    });
  };

  const toggleSelection = (id) => {
    if (isRabLocked) return;
    setSelectedItemIds((prev) => prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id]);
  };

  const toggleAllCheckboxes = () => {
    if (isRabLocked) return;
    const visibleSelectable = visibleAllItems.filter((it) => !it.hasChildren);
    if (selectedItemIds.length > 0) {
      setSelectedItemIds([]);
    } else {
      setSelectedItemIds(visibleSelectable.map(item => item.id));
    }
  };

  const handleBulkDelete = () => {
    if (isRabLocked) {
      toast.error(lockErrorMessage);
      return;
    }
    if (selectedItemIds.length === 0) return;
    const blockedItem = allItems.find((it) => selectedItemIds.includes(it.id) && it.hasActivePo);
    if (blockedItem) {
      toast.error(formatActivePoError(blockedItem));
      return;
    }
    const targetIds = [...selectedItemIds];
    setSelectedItemIds([]);

    scheduleDelete({
      itemIds: targetIds,
      title: `${targetIds.length} item pekerjaan dihapus`,
      onExecute: async () => {
        await deleteBulk(targetIds);
        await refreshGroups();
      },
    });
  };

  // ==========================================================
  // EDIT ITEM INDIVIDUAL
  // ==========================================================
  const openEdit = async (item, itemNumber = "") => {
    if (isRabLocked) {
      toast.error(lockErrorMessage);
      return;
    }
    if (item?.hasActivePo) {
      toast.error(formatActivePoError(item));
      return;
    }

    // List RAB tidak mengirim komponen (payload 75% lebih kecil), jadi ambil
    // komponen item ini saja saat modal dibuka.
    let itemComponents = item.components;
    // Selalu ambil dari server kalau list belum membawa komponen (satu request
    // kecil per item, bukan per halaman). Jangan bergantung pada componentCount
    // karena sebagian jalur data bisa tidak membawanya.
    // Baris non-header selalu minta komponen ke server kalau belum ada di state
    // (list RAB tidak lagi mengirim komponen). Satu request kecil per modal.
    const needsFetch = !item.isHeaderOnly
      && (!Array.isArray(itemComponents) || itemComponents.length === 0);
    if (needsFetch) {
      try {
        const res = await fetchAPI(`/rab-items/${item.id}/components`);
        itemComponents = res?.components || res?.data?.components || [];
      } catch (err) {
        toast.error(err?.message || 'Gagal memuat komponen item.');
        itemComponents = [];
      }
    }

    const existingComps = Array.isArray(itemComponents) && itemComponents.length > 0
      ? itemComponents.map((c) => ({
          name: c.name,
          unit: c.unit,
          section: c.section,
          coefficient: String(c.coefficient),
          unitPrice: String(c.unitPrice),
          grade: c.grade || "A",
          priceItemId: c.priceItemId || null,
          // Tipe master dipakai untuk mendeteksi baris yang jenisnya tidak
          // cocok (server menolak saat simpan HSPK).
          priceType: c.priceItem?.type || c.priceType || null,
        }))
      : [blankComponent()];
    const initialComponents = itemOhComponents(item);

        // Mode awal HARUS sama dengan aturan label di daftar (getItemSource):
        // ada komponen -> tab Komponen, kalau tidak ada baru AHSP/manual.
        // Kalau dibalik (AHSP dulu), baris berlabel "Komponen" membuka tab
        // AHSP — itu yang dikeluhkan.
        let initialPricingMode = "manual";
        let initialSourceJobId = "";
        const adaKomponen = existingComps.length > 0
          && String(existingComps[0].name || "").trim() !== "";
        if (adaKomponen) {
          initialPricingMode = "komponen";
          initialSourceJobId = item.sourceJobTypeId || "";
        } else if (item.sourceJobTypeId) {
          initialPricingMode = "ahsp";
          initialSourceJobId = item.sourceJobTypeId;
        }

        setEditModal({
          item,
          pricingMode: initialPricingMode,
          rapUnitPrice: item.rapUnitPrice ?? 0,
          manualPoTarget: item.manualPoTarget || "",
          ohComponents: initialComponents,
          isByOwner: !!item.isByOwner,
          isStip: !!item.isStip,
          specification: item.specification || "",
          sourceJobId: initialSourceJobId,
          switchQuery: "",
          switchResults: [],
          components: existingComps,
          bahanQuery: "",
          bahanResults: [],
          bahanTargetIdx: null,
        });
  };

  // Lihat detail baris read-only (tanpa input / simpan).
  const openViewItem = async (item, itemNumber = "") => {
    setViewItem({ item, itemNumber, components: [], loading: !item.isHeaderOnly });
    if (item.isHeaderOnly) return;
    try {
      const res = await fetchAPI(`/rab-items/${item.id}/components`);
      const rows = res?.components || res?.data?.components || [];
      setViewItem((prev) => (prev && prev.item.id === item.id ? { ...prev, components: rows, loading: false } : prev));
    } catch (err) {
      toast.error(err?.message || "Gagal memuat komponen item.");
      setViewItem((prev) => (prev && prev.item.id === item.id ? { ...prev, components: [], loading: false } : prev));
    }
  };

  const openViewGroup = (group) => setViewGroup(group);

  const projectOhDefinitions = useMemo(() => {
    const fromProject = visibleAllItems.find((item) => Array.isArray(item.ohDefinitions))?.ohDefinitions;
    if (Array.isArray(fromProject)) return fromProject;
    return [
      { id: "operational", name: "Ops", kind: "OPERATIONAL" },
      { id: "waste", name: "Waste", kind: "WASTE" },
      { id: "profit", name: "Laba", kind: "PROFIT" },
    ];
  }, [visibleAllItems]);

  const itemOhComponents = (item) => {
    const values = new Map((Array.isArray(item?.ohComponents) ? item.ohComponents : []).map((component) => [component.id, component]));
    return projectOhDefinitions.map((definition) => ({
      ...definition,
      percent: Number(values.get(definition.id)?.percent ?? (
        definition.id === "operational" ? item?.operationalPercent ?? item?.overheadPercent ?? 0
          : definition.id === "waste" ? item?.wastePercent ?? 0
            : definition.id === "profit" ? item?.profitPercent ?? 0
              : 0
      )),
    }));
  };

  const saveOhComponents = (item, ohComponents, successMsg, ohDefinitions = projectOhDefinitions) => {
    const total = ohComponents.reduce((sum, c) => sum + Number(c.percent || 0), 0);
    const subtotal = (kind) => ohComponents.filter((c) => c.kind === kind).reduce((sum, c) => sum + Number(c.percent || 0), 0);
    // Master kolom OH hanya dikirim kalau bentuknya berubah (tambah/ubah
    // nama/hapus komponen). Kalau yang berubah cuma persen, backend tidak
    // perlu menulis ulang OH seluruh item project.
    const definitionsChanged = ohDefinitions.length !== projectOhDefinitions.length
      || ohDefinitions.some((def, index) => (
        def.id !== projectOhDefinitions[index]?.id
        || def.name !== projectOhDefinitions[index]?.name
        || def.kind !== projectOhDefinitions[index]?.kind
      ));
    return updateRabItem(item.id, {
      operationalPercent: subtotal("OPERATIONAL"),
      wastePercent: subtotal("WASTE"),
      profitPercent: subtotal("PROFIT"),
      overheadPercent: total,
      ohComponents,
      ...(definitionsChanged ? { ohDefinitions } : {}),
    }).then(() => refreshGroups()).then(() => toast.success(successMsg))
      .catch((e) => { console.error(e); toast.error("Gagal menyimpan OH."); });
  };

  const handleAddOhComponent = async (item, name, rawPercent) => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    const trimmed = String(name || "").trim();
    if (!trimmed) return toast.error("Nama komponen OH wajib diisi.");
    if (trimmed.length > 60) return toast.error("Nama komponen OH maksimal 60 karakter.");
    const percent = Number(rawPercent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 1000) return toast.error("Persen komponen OH harus 0-1000.");
    const current = itemOhComponents(item);
    if (projectOhDefinitions.length >= 10) return toast.error("Komponen OH maksimal 10.");
    if (projectOhDefinitions.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) return toast.error("Nama komponen OH sudah ada.");
    const definition = { id: `custom-${Date.now()}`, name: trimmed, kind: "CUSTOM" };
    const nextDefinitions = [...projectOhDefinitions, definition];
    const next = [...current, { ...definition, percent }];
    setOhDetailItem((prev) => (prev && prev.item?.id === item.id ? { ...prev, item: { ...prev.item, ohComponents: next, ohDefinitions: nextDefinitions } } : prev));
    setOvhNewComponent({ name: "", percent: "" });
    return saveOhComponents(item, next, "Komponen OH ditambahkan ke seluruh project.", nextDefinitions);
  };

  const handleEditOhComponent = async (item, componentId, changes) => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    const name = typeof changes.name === "string" ? changes.name.trim() : undefined;
    if (name !== undefined && !name) return toast.error("Nama komponen OH wajib diisi.");
    const percent = changes.percent !== undefined ? Number(changes.percent) : undefined;
    if (percent !== undefined && (!Number.isFinite(percent) || percent < 0 || percent > 1000)) return toast.error("Persen komponen OH harus 0-1000.");
    const current = itemOhComponents(item);
    const nextDefinitions = projectOhDefinitions.map((definition) => (
      definition.id === componentId && name !== undefined ? { ...definition, name } : definition
    ));
    const next = current.map((c) => (c.id === componentId ? { ...c, ...(name !== undefined ? { name } : {}), ...(percent !== undefined ? { percent } : {}) } : c));
    setOhDetailItem((prev) => (prev && prev.item?.id === item.id ? { ...prev, item: { ...prev.item, ohComponents: next, ohDefinitions: nextDefinitions } } : prev));
    return saveOhComponents(item, next, "Komponen OH diperbarui.", nextDefinitions);
  };

  const handleRemoveOhComponent = async (item, componentId) => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    if (["operational", "waste", "profit"].includes(componentId)) {
      return toast.error("Ops, Waste, dan Laba wajib tersedia untuk setiap item.");
    }
    if (!(await confirmDialog("Hapus komponen OH ini dari seluruh item dalam project?"))) return;
    const nextDefinitions = projectOhDefinitions.filter((definition) => definition.id !== componentId);
    const next = itemOhComponents(item).filter((c) => c.id !== componentId);
    setOhDetailItem((prev) => (prev && prev.item?.id === item.id ? { ...prev, item: { ...prev.item, ohComponents: next, ohDefinitions: nextDefinitions } } : prev));
    return saveOhComponents(item, next, "Komponen OH dihapus dari seluruh project.", nextDefinitions);
  };

  // Nilai tiap komponen OH tetap per item; struktur kolomnya global per project.
  const handleUpdateOhComponent = async (item, componentId, rawValue) => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value < 0 || value > 1000) {
      return toast.error("Nilai OH harus 0-1000.");
    }
    const ohComponents = itemOhComponents(item).map((component) => (
      component.id === componentId ? { ...component, percent: value } : component
    ));
    const subtotal = (kind) => ohComponents.filter((component) => component.kind === kind).reduce((sum, component) => sum + Number(component.percent || 0), 0);
    const payload = {
      operationalPercent: subtotal("OPERATIONAL"),
      wastePercent: subtotal("WASTE"),
      profitPercent: subtotal("PROFIT"),
      overheadPercent: ohComponents.reduce((sum, component) => sum + Number(component.percent || 0), 0),
      ohComponents,
    };
    toast.promise(
      updateRabItem(item.id, payload).then(() => refreshGroups()),
      {
        loading: "Menyimpan OH...",
        success: "OH tersimpan.",
        error: "Gagal menyimpan OH.",
      },
    ).catch((e) => console.error(e));
  };

  // Draft inline OVH di RAB Billing: nilai ditahan di tabel, baru dikirim
  // saat user klik Simpan (lihat RabItemsTable / ohDrafts).
  const handleSaveOhDraft = async (item, draftMap) => {
    if (isRabLocked) {
      toast.error(lockErrorMessage);
      return Promise.reject(new Error("locked"));
    }
    const entries = Object.entries(draftMap || {});
    if (entries.length === 0) return undefined;
    let ohComponents;
    try {
      ohComponents = itemOhComponents(item).map((component) => {
        const raw = draftMap[component.id];
        if (raw === undefined || raw === null || raw === "") return component;
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0 || value > 1000) {
          throw new TypeError(`Persen ${component.name} harus angka 0-1000.`);
        }
        return { ...component, percent: value };
      });
    } catch (e) {
      toast.error(e.message);
      return Promise.reject(e);
    }
    const subtotal = (kind) => ohComponents.filter((c) => c.kind === kind).reduce((sum, c) => sum + Number(c.percent || 0), 0);
    const payload = {
      operationalPercent: subtotal("OPERATIONAL"),
      wastePercent: subtotal("WASTE"),
      profitPercent: subtotal("PROFIT"),
      overheadPercent: ohComponents.reduce((sum, c) => sum + Number(c.percent || 0), 0),
      ohComponents,
    };
    return updateRabItem(item.id, payload)
      .then(() => refreshGroups())
      .then(() => toast.success("Perubahan OVH tersimpan."))
      .catch((e) => { console.error(e); toast.error("Gagal menyimpan OVH."); throw e; });
  };

  // Tombol global di atas tabel: simpan semua draft OVH sekaligus.
  const draftCount = Object.keys(ohDrafts).length;
  const handleSaveAllOhDrafts = async () => {
    if (draftCount === 0) return;
    const entries = Object.entries(ohDrafts);
    const results = await Promise.allSettled(
      entries.map(([itemId, draftMap]) => {
        const item = visibleAllItems.find((it) => it.id === itemId);
        if (!item) return Promise.resolve();
        return Promise.resolve(handleSaveOhDraft(item, draftMap));
      }),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed === 0) {
      setOhDrafts({});
      toast.success(`${entries.length} item OVH tersimpan.`);
    } else {
      toast.error(`${failed} item gagal disimpan. Draft tetap ada, cek kembali.`);
    }
  };
  const handleDiscardAllOhDrafts = () => setOhDrafts({});

  // Simpan baris pekerjaan RAB menjadi satuan pekerjaan (JobType master).
  const canSaveAsJob = can("rab", "MANAGE");
  const openSaveAsJob = () => {
    if (!editModal?.item) return;
    setSaveAsJobModal({
      name: editModal.item.name || "",
      paymentUnit: editModal.item.paymentUnit || "",
      reference: "",
      grade: editModal.item.grade || project?.grade || "A",
      saving: false,
      error: "",
    });
  };
  const submitSaveAsJob = async () => {
    const form = saveAsJobModal;
    if (!form) return;
    const rows = (editModal.components || [])
      .filter((c) => c.name.trim() && Number(c.coefficient) > 0)
      .map((c) => ({
        name: c.name.trim(),
        section: ["BAHAN", "UPAH", "ALAT"].includes(c.section) ? c.section : "BAHAN",
        coefficient: Number(c.coefficient),
        unitPrice: Number(String(c.unitPrice).replace(/[^0-9]/g, "")) || 0,
        ...(c.priceItemId ? { priceItemId: c.priceItemId } : {}),
      }));
    if (!form.name.trim()) return setSaveAsJobModal({ ...form, error: "Nama satuan pekerjaan wajib diisi." });
    if (rows.some((r) => !r.priceItemId)) return setSaveAsJobModal({ ...form, error: "Semua komponen harus tersambung ke master bahan/jasa. Simpan rincian dulu (tombol Simpan Perubahan) sebelum menjadikan satuan pekerjaan." });
    setSaveAsJobModal({ ...form, saving: true, error: "" });
    try {
      const res = await priceItemService.createFromRab({
        name: form.name.trim(),
        paymentUnit: form.paymentUnit,
        reference: form.reference || undefined,
        grade: form.grade,
        period: project?.hspkPeriod || new Date().getFullYear(),
        // Kategori mengikuti kategori baris RAB yang disimpan (bukan tab
        // aktif) — kalau item di kategori Interior, master tersimpan di
        // Interior, bukan nempel default ke kategori pertama.
        workCategoryId: (editModal?.item?.workCategoryId || activeWorkCategoryId) || undefined,
        components: rows,
      });
      toast.success(res?.message || "Satuan pekerjaan tersimpan.");
      setSaveAsJobModal(null);
    } catch (e) {
      setSaveAsJobModal((prev) => ({ ...prev, saving: false, error: e.message || "Gagal menyimpan satuan pekerjaan." }));
    }
  };

  // ===== Sinkron harga master (bahan/alat/jasa) → RAB =====
  // Buka modal: preview per baris + per komponen, bisa dipilih, bisa di-undo.
  const openSyncFromMaster = () => {
    if (!projectId) return toast.error("Pilih project terlebih dahulu!");
    if (approvalLocked) return toast.error("BV/RAB sedang dikunci oleh approval.");
    setSyncModalOpen(true);
  };

  // Popup "Simpan ke master?": kirim ulang save dengan syncToMaster=true/false.
  const resolveMasterSync = async (syncToMaster) => {
    const ctx = masterSyncModal;
    if (!ctx) return;
    if (!guardSubmit(`baj:${ctx.item?.id}`)) return toast.error("Rincian sedang disimpan, tunggu sebentar.");
    setMasterSyncModal(null);
    const compPromise = updateRabItem(ctx.item.id, {
      components: ctx.rows,
      ...ctx.breakdownPayload,
      isByOwner: ctx.isByOwner,
      isStip: ctx.isStip,
      grade: ctx.gradeToSave,
      ...(ctx.specification !== undefined ? { specification: ctx.specification } : {}),
      syncToMaster,
    }).then(() => refreshGroups());
    toast.promise(compPromise, {
      loading: syncToMaster ? "Menyimpan rincian + master..." : "Menyimpan rincian bahan & alat...",
      success: syncToMaster ? "Rincian tersimpan, master bahan/jasa ikut diperbarui!" : "Rincian bahan & alat tersimpan!",
      error: "Gagal menyimpan rincian bahan & alat.",
    }).then(() => setEditModal(null)).catch((err) => console.error(err));
  };

  // Spesifikasi inputan bebas per sub baris. Semua ketikan ditahan di draft
  // dan baru dikirim bersamaan lewat satu tombol "Simpan Spesifikasi".
  const specDirtyIds = Object.keys(specDrafts).filter((id) => {
    const item = allItems.find((it) => it.id === id);
    if (!item) return false;
    return String(specDrafts[id] ?? "").trim() !== String(item.specification ?? "").trim();
  });

  const handleSaveAllSpecs = async () => {
    if (specDirtyIds.length === 0) return;
    const entries = specDirtyIds.map((id) => {
      const item = allItems.find((it) => it.id === id);
      return { item, value: String(specDrafts[id] ?? "").trim() };
    });
    try {
      await rabService.bulkUpdateSpecification(
        entries.map((entry) => ({ id: entry.item.id, specification: entry.value })),
      );
      await refreshGroups();
      setSpecDrafts({});
      toast.success(`Spesifikasi tersimpan (${entries.length} item).`);
    } catch (error) {
      toast.error(error.message || "Gagal menyimpan spesifikasi.");
    }
  };

  const handleDiscardSpecs = () => setSpecDrafts({});

  const handleUpdateOverhead = async (item, newValue) => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    const totalOh = Number(newValue);
    if (!Number.isFinite(totalOh) || totalOh < 0) {
      return toast.error("Overhead tidak valid.");
    }
    const wastePercent = Number(item.wastePercent ?? 0);
    const profitPercent = Number(item.profitPercent ?? 0);
    const operationalPercent = Math.max(0, totalOh - wastePercent - profitPercent);
    toast.promise(
      updateRabItem(item.id, { operationalPercent, wastePercent, profitPercent }).then(() => refreshGroups()),
      {
        loading: "Menyimpan overhead...",
        success: "Overhead berhasil diperbarui.",
        error: "Gagal memperbarui overhead.",
      },
    ).catch((e) => console.error(e));
  };

  const toggleByOwner = () => {
    setEditModal((prev) => {
      const next = !prev.isByOwner;
      return { ...prev, isByOwner: next, rapUnitPrice: next ? 0 : prev.rapUnitPrice };
    });
  };

  const toggleStip = () => {
    setEditModal((prev) => {
      const next = !prev.isStip;
      return { ...prev, isStip: next, rapUnitPrice: next ? 0 : prev.rapUnitPrice };
    });
  };

  const searchSwitchJobs = async (query) => {
    setEditModal((prev) => ({ ...prev, switchQuery: query }));
    if (query.trim().length < 2) {
      setEditModal((prev) => ({ ...prev, switchResults: [] }));
      return;
    }
    try {
      const item = editModal?.item || {};
      const itemWorkCategoryId = item.workCategoryId || activeWorkCategoryId;
      const discipline = itemWorkCategoryId ? '' : (item.discipline || activeDiscipline || "");
      // Grade mengikuti kategori item (bukan tab aktif): kalau item punya kategori,
      // ambil grade dari konfigurasi proyek untuk kategori tersebut — supaya saat
      // browsing di tab SEMUA pun hasil pencarian tetap scoped ke grade yang dipilih
      // saat pembuatan project, bukan semua grade di periode itu.
      const categoryConfig = itemWorkCategoryId
        ? (project?.workCategories || []).find((wc) => wc.workCategoryId === itemWorkCategoryId)
        : null;
      const grade = itemWorkCategoryId
        ? (categoryConfig?.grade || item.grade || selectedFilterCategory?.grade || null)
        : (item.grade || project?.grade || null);
      // HSPK GLOBAL: master satuan pekerjaan dipakai lintas semua kategori
      // (struktur/arsitek/MEP/interior saling bisa narik) — pencarian hanya
      // per keyword + grade + periode, tanpa scope kategori.
      const params = new URLSearchParams({ q: query.trim() });
      if (grade) params.set("grade", grade);
      if (project?.hspkPeriod) params.set("period", project.hspkPeriod);

      const response = await fetch(`${API_BASE}/jobs?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (response.ok) {
        const results = await response.json();
        setEditModal((prev) => ({
          ...prev,
          switchResults: Array.isArray(results) ? results : (Array.isArray(results?.data) ? results.data : []),
        }));
      }
    } catch (error) {
      console.error("Gagal memuat hasil pencarian:", error);
    }
  };

  // Cari bahan/alat/upah (jasa) dari master PriceItem untuk mengisi nama + satuan + harga
  // Debounce pencarian bahan: ketikan cepat tidak menembak 3 request per huruf.
  const bahanSearchTimer = useRef(null);
  const bahanSearchSeq = useRef(0);

  const searchBahan = (query, targetIdx) => {
    setEditModal((prev) => ({ ...prev, bahanQuery: query, bahanTargetIdx: targetIdx }));
    if (bahanSearchTimer.current) clearTimeout(bahanSearchTimer.current);
    if (query.trim().length < 2) {
      setEditModal((prev) => ({ ...prev, bahanResults: [] }));
      return;
    }
    bahanSearchTimer.current = setTimeout(() => runSearchBahan(query.trim()), 350);
  };

  const runSearchBahan = async (query) => {
    const seq = ++bahanSearchSeq.current;
    try {
      // HSPK GLOBAL: master dicari lintas semua kategori — sama seperti
      // penarikan HSPK. Yang tetap difilter: grade & periode.
      // Pemilik sistem minta pencarian tetap menampilkan BAHAN/ALAT/UPAH
      // sekaligus (tidak difilter per jenis); pencegahan salah pilih dilakukan
      // lewat peringatan di baris + penjagaan saat simpan.
      const item = editModal.item || {};
      const itemWorkCategoryId = item.workCategoryId || activeWorkCategoryId;
      const categoryConfig = itemWorkCategoryId
        ? (project?.workCategories || []).find((entry) => entry.workCategoryId === itemWorkCategoryId)
        : null;
      const period = project?.hspkPeriod;
      const grade = item.grade || categoryConfig?.grade || project?.grade || "";
      const scope = new URLSearchParams({ q: query });
      if (grade) scope.set("grade", grade);
      if (period) scope.set("period", period);
      const queryString = scope.toString();
      const [rb, ra, ru] = await Promise.all([
        fetch(`${API_BASE}/price-items?type=BAHAN&${queryString}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        }),
        fetch(`${API_BASE}/price-items?type=ALAT&${queryString}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        }),
        fetch(`${API_BASE}/price-items?type=UPAH&${queryString}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        }),
      ]);
      const [db, da, du] = await Promise.all([
        rb.ok ? rb.json() : { data: [] },
        ra.ok ? ra.json() : { data: [] },
        ru.ok ? ru.json() : { data: [] },
      ]);
      if (seq !== bahanSearchSeq.current) return; // hasil usang, sudah ada ketikan lebih baru
      const toItems = (response) => Array.isArray(response) ? response : (Array.isArray(response?.data) ? response.data : []);
      const merged = [
        ...toItems(db),
        ...toItems(da),
        ...toItems(du),
      ];
      setEditModal((prev) => ({ ...prev, bahanResults: merged.slice(0, 30) }));
    } catch {
      if (seq !== bahanSearchSeq.current) return;
      setEditModal((prev) => ({ ...prev, bahanResults: [] }));
    }
  };

  // Pilih bahan/alat/upah dari hasil pencarian -> isi baris komponen
  const pickBahan = (priceItem) => {
    setEditModal((prev) => {
      const rows = [...prev.components];
      const idx = prev.bahanTargetIdx ?? 0;
      rows[idx] = {
        ...rows[idx],
        name: priceItem.name,
        unit: priceItem.unit || rows[idx].unit,
        section: priceItem.type === "ALAT" ? "ALAT" : priceItem.type === "UPAH" ? "UPAH" : "BAHAN",
        unitPrice: String(Math.round(Number(priceItem.price) || 0)),
        grade: rows[idx].grade || priceItem.grade || "A",
        priceItemId: priceItem.id,
        // Tipe master disimpan untuk mendeteksi baris yang section-nya diubah
        // setelah memilih master (penyebab error "jenis master tidak cocok").
        priceType: priceItem.type || null,
      };
      return { ...prev, components: rows, bahanResults: [], bahanQuery: "" };
    });
  };

  const addComponentRow = () =>
    setEditModal((prev) => ({ ...prev, components: [...prev.components, blankComponent()] }));

  const removeComponentRow = (idx) =>
    setEditModal((prev) => ({
      ...prev,
      components: (prev.components || []).filter((_, i) => i !== idx),
    }));

  const setComponentField = (idx, field, value) =>
    setEditModal((prev) => {
      const rows = [...prev.components];
      rows[idx] = { ...rows[idx], [field]: value };
      return { ...prev, components: rows };
    });

  // Drag & drop baris komponen (bahan/alat/jasa) di modal Ubah Baris Pekerjaan:
  // hanya memindahkan posisi; urutan tersimpan saat "Simpan Perubahan".
  const [dragCompIdx, setDragCompIdx] = useState(null);
  const [dragOverCompIdx, setDragOverCompIdx] = useState(null);

  const moveComponentRow = (from, to) => {
    setDragCompIdx(null);
    setDragOverCompIdx(null);
    setEditModal((prev) => {
      if (!prev) return prev;
      const rows = [...(prev.components || [])];
      if (from < 0 || from >= rows.length || to < 0 || to >= rows.length || from === to) return prev;
      const [moved] = rows.splice(from, 1);
      rows.splice(to, 0, moved);
      return { ...prev, components: rows };
    });
  };

  const handleSaveEdit = async () => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    if (!editModal) return;
    if (!guardSubmit(`edit:${editModal.item?.id}`)) return toast.error("Sedang menyimpan, tunggu sebentar.");
    if (editModal.item?.hasActivePo) return toast.error(formatActivePoError(editModal.item));
    const { item, pricingMode, isByOwner, isStip, rapUnitPrice, sourceJobId, grade } = editModal;
    const gradeToSave = grade || item.grade || project?.grade || null;
    const nextSpecification = String(editModal.specification ?? "").trim();
    const specChanged = nextSpecification !== String(item.specification ?? "").trim();
    const breakdownPayload = {
      ohComponents: editModal.ohComponents,
      operationalPercent: editModal.ohComponents.filter((c) => c.kind === "OPERATIONAL").reduce((s, c) => s + Number(c.percent || 0), 0),
      wastePercent: editModal.ohComponents.filter((c) => c.kind === "WASTE").reduce((s, c) => s + Number(c.percent || 0), 0),
      profitPercent: editModal.ohComponents.filter((c) => c.kind === "PROFIT").reduce((s, c) => s + Number(c.percent || 0), 0),
      overheadPercent: editModal.ohComponents.reduce((s, c) => s + Number(c.percent || 0), 0),
    };
    const totalOverhead = breakdownPayload.overheadPercent;
    if (!Number.isFinite(totalOverhead) || totalOverhead < 0 || totalOverhead > 1000) {
      return toast.error("Persen komponen OVH harus antara 0 - 1000%.");
    }
    const hasInvalidComponentPercent = (editModal.ohComponents || []).some((c) => {
      const p = Number(c.percent);
      return !Number.isFinite(p) || p < 0 || p > 1000;
    });
    if (hasInvalidComponentPercent) {
      return toast.error("Setiap komponen OVH harus memiliki persentase valid (0 - 1000%).");
    }

    if (pricingMode === "manual") {
      const rawPrice = isByOwner || isStip ? 0 : editModal.rapUnitPrice;
      const parsedPrice = Number(String(rawPrice || 0).replace(/[^0-9.]/g, ""));
      if (!isByOwner && !isStip && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
        return toast.error("Harga satuan manual harus berupa angka positif.");
      }
      if (!isByOwner && !isStip && !["MATERIAL", "JASA"].includes(editModal.manualPoTarget)) {
        return toast.error("Pilih tujuan PO (PO Material atau PO Jasa) terlebih dahulu!");
      }

      const updatePromise = updateRabItem(item.id, {
          rapUnitPrice: isByOwner || isStip ? 0 : parsedPrice,
          manualPoTarget: isByOwner || isStip ? null : editModal.manualPoTarget,
          ...breakdownPayload,
          isByOwner,
          isStip,
          grade: gradeToSave,
          specification: nextSpecification,
      }).then(() => refreshGroups());
      
      toast.promise(updatePromise, {
        loading: 'Menyimpan harga manual...',
        success: 'Harga manual berhasil disimpan!',
        error: (err) => err?.message || 'Gagal menyimpan harga manual.'
      }).then(() => {
        setEditModal(null);
      }).catch(err => console.error(err));
    } else if (pricingMode === "ahsp") {
      if (!sourceJobId) return toast.error("Pilih Master Pekerjaan (AHSP) dari daftar!");

      const switchClassification = buildRabSwitchClassification({
        itemWorkCategoryId: item.workCategoryId,
        activeWorkCategoryId,
        activeDiscipline,
        allCategoryFilter: ALL_CATEGORY_FILTER,
      });
      const switchPromise = switchJob(
        item.id,
        sourceJobId,
        breakdownPayload,
        switchClassification.ahspDiscipline,
        switchClassification.workCategoryId,
      ).then(async () => {
        // switch-job belum menerima field spesifikasi, jadi dikirim terpisah.
        if (specChanged) {
          await rabService.bulkUpdateSpecification([{ id: item.id, specification: nextSpecification }]);
        }
        await refreshGroups();
      });

      toast.promise(switchPromise, {
        loading: 'Menarik data Master AHSP...',
        success: 'Berhasil menghubungkan data AHSP!',
        error: 'Gagal menarik data Master AHSP.'
      }).then(() => {
        setEditModal(null);
      }).catch(err => console.error(err));
    } else if (pricingMode === "komponen") {
      // Rincian bahan & alat manual untuk item custom (tidak ada padanan AHSP).
      // Backend menghitung modal dari total komponen, lalu RAB = modal + overhead%.
      // Cegah dini: baris yang section-nya tidak sama dengan tipe master akan
      // ditolak server ("Jenis master ... tidak cocok dengan section ...").
      const sectionMismatch = (editModal.components || []).find((c) => (
        c.priceItemId && c.priceType && c.section && c.priceType !== c.section
      ));
      if (sectionMismatch) {
        const label = (value) => (value === "UPAH" ? "Jasa" : value === "ALAT" ? "Alat" : "Bahan");
        return toast.error(
          `Master "${sectionMismatch.name}" bertipe ${label(sectionMismatch.priceType)}, `
          + `sedangkan baris ini ${label(sectionMismatch.section)}. `
          + `Pilih master bertipe ${label(sectionMismatch.section)} atau ubah jenis baris menjadi ${label(sectionMismatch.priceType)}.`,
        );
      }
      const rows = (editModal.components || [])
        .filter((c) => c.name.trim() && Number(c.coefficient) > 0)
        .map((c) => ({
          name: c.name.trim(),
          unit: c.unit.trim() || "-",
          section: ["BAHAN", "UPAH", "ALAT"].includes(c.section) ? c.section : "BAHAN",
          coefficient: Number(c.coefficient),
          unitPrice: Number(String(c.unitPrice).replace(/[^0-9]/g, "")) || 0,
          grade: ["A", "B", "C", "D"].includes(c.grade) ? c.grade : "A",
          ...(c.priceItemId ? { priceItemId: c.priceItemId } : {}),
        }));

      if (rows.length === 0) {
        return toast.error("Isi minimal satu baris bahan/alat.");
      }

      // Popup "Simpan ke master?": deteksi komponen ber-link master yang
      // datanya berubah (nama/harga/satuan). Tanpa link = auto master
      // di backend (rule Tambah Baris), tanpa popup.
      const linkedRows = rows.filter((c) => c.priceItemId);
      if (linkedRows.length > 0) {
        // Cek master secara paralel; sebelumnya satu-per-satu (lambat kalau komponen banyak).
        const checked = await Promise.all(
          linkedRows.map(async (row) => {
            try {
              const res = await priceItemService.get(row.priceItemId);
              const master = res?.data;
              if (master && (master.name !== row.name || master.unit !== row.unit || Number(master.price) !== row.unitPrice)) {
                return { row, master };
              }
            } catch { /* master check gagal: lanjut save biasa */ }
            return null;
          }),
        );
        const diffs = checked.filter(Boolean);
        if (diffs.length > 0) {
          setMasterSyncModal({ rows, breakdownPayload, item, isByOwner, isStip, gradeToSave, diffs, specification: nextSpecification });
          return;
        }
      }

      const compPromise = updateRabItem(item.id, {
        components: rows,
        ...breakdownPayload,
        isByOwner,
        isStip,
        grade: gradeToSave,
        specification: nextSpecification,
      }).then(() => refreshGroups());

      toast.promise(compPromise, {
        loading: 'Menyimpan rincian bahan & alat...',
        success: 'Rincian bahan & alat tersimpan!',
        error: 'Gagal menyimpan rincian bahan & alat.'
      }).then(() => {
        setEditModal(null);
      }).catch(err => console.error(err));
    }
  };

  // ==========================================================
  // BULK ACTIONS
  // ==========================================================
  const handleSaveBulkPrice = async () => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    if (!bulkPriceModal) return;
    if (!canEditRap) return toast.error("Akses ubah RAB tidak tersedia. Minta izin Kelola di Pengaturan > Akses.");
    const hasRapPrice = bulkPriceModal.rapUnitPrice !== "";
    const hasPoTarget = ["MATERIAL", "JASA"].includes(bulkPriceModal.manualPoTarget);
    const hasOh =
      bulkPriceModal.operationalPercent !== "" ||
      bulkPriceModal.wastePercent !== "" ||
      bulkPriceModal.profitPercent !== "";
    if (!hasRapPrice && !hasPoTarget && !hasOh) return toast.error("Isi salah satu nilai!");
    if (hasRapPrice && !hasPoTarget) {
      return toast.error("Pilih tujuan PO (PO Material atau PO Jasa) saat mengubah harga manual massal!");
    }
    if (hasRapPrice || hasPoTarget) {
      const blockedItem = allItems.find((it) => selectedItemIds.includes(it.id) && it.hasActivePo);
      if (blockedItem) return toast.error(formatActivePoError(blockedItem));
    }

    const bulkPricePromise = bulkPrice(
        selectedItemIds,
        hasRapPrice ? Number(bulkPriceModal.rapUnitPrice) : undefined,
        {
          operationalPercent: bulkPriceModal.operationalPercent !== "" ? Number(bulkPriceModal.operationalPercent) : undefined,
          wastePercent: bulkPriceModal.wastePercent !== "" ? Number(bulkPriceModal.wastePercent) : undefined,
          profitPercent: bulkPriceModal.profitPercent !== "" ? Number(bulkPriceModal.profitPercent) : undefined,
        },
        hasPoTarget ? bulkPriceModal.manualPoTarget : undefined,
    ).then(() => refreshGroups());
    
    toast.promise(bulkPricePromise, {
      loading: 'Menyimpan harga massal...',
      success: 'Harga massal berhasil disimpan!',
      error: (err) => err?.message || 'Gagal menyimpan harga massal.'
    }).then(() => {
      setBulkPriceModal(null);
      setSelectedItemIds([]);
    }).catch(e => console.error(e));
  };

  const searchBulkSwitchJobs = async (query) => {
    setBulkSwitchModal((prev) => ({ ...prev, switchQuery: query }));
    if (query.trim().length < 2) return setBulkSwitchModal((prev) => ({ ...prev, switchResults: [] }));
    try {
      let bulkWorkCategoryId;
      try {
        bulkWorkCategoryId = resolveBulkRabWorkCategoryId(
          allItems,
          selectedItemIds,
          activeWorkCategoryId,
        );
      } catch (error) {
        setBulkSwitchModal((prev) => ({ ...prev, switchResults: [] }));
        return toast.error(error.message);
      }
      const categoryConfig = bulkWorkCategoryId
        ? (project?.workCategories || []).find((entry) => entry.workCategoryId === bulkWorkCategoryId)
        : null;
      const grade = categoryConfig?.grade || null;
      // HSPK GLOBAL: bulk switch juga mencari lintas semua kategori.
      const params = new URLSearchParams({ q: query.trim() });
      if (grade) params.set("grade", grade);
      if (project?.hspkPeriod) params.set("period", project.hspkPeriod);

      const res = await fetch(`${API_BASE}/jobs?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (res.ok) {
        const data = await res.json();
        setBulkSwitchModal((prev) => ({ ...prev, switchResults: Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []) }));
      }
    } catch (error) {
      console.error("Gagal memuat hasil pencarian:", error);
    }
  };

  const handleSaveBulkSwitch = async () => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    if (!bulkSwitchModal) return;
    if (!bulkSwitchModal.sourceJobId) return toast.error("ID Master Pekerjaan wajib dipilih!");
    const blockedItem = allItems.find((it) => selectedItemIds.includes(it.id) && it.hasActivePo);
    if (blockedItem) return toast.error(formatActivePoError(blockedItem));
    
    let bulkWorkCategoryId;
    try {
      bulkWorkCategoryId = resolveBulkRabWorkCategoryId(
        allItems,
        selectedItemIds,
        activeWorkCategoryId,
      );
    } catch (error) {
      return toast.error(error.message);
    }
    const switchClassification = buildRabSwitchClassification({
      activeWorkCategoryId: bulkWorkCategoryId,
      activeDiscipline,
      allCategoryFilter: ALL_CATEGORY_FILTER,
    });
    const bulkSwitchPromise = bulkSwitchJob(
        selectedItemIds,
        bulkSwitchModal.sourceJobId,
        {
          operationalPercent: bulkSwitchModal.operationalPercent !== "" ? Number(bulkSwitchModal.operationalPercent) : undefined,
          wastePercent: bulkSwitchModal.wastePercent !== "" ? Number(bulkSwitchModal.wastePercent) : undefined,
          profitPercent: bulkSwitchModal.profitPercent !== "" ? Number(bulkSwitchModal.profitPercent) : undefined,
        },
        switchClassification.ahspDiscipline,
        switchClassification.workCategoryId,
    ).then(() => refreshGroups());
    
    toast.promise(bulkSwitchPromise, {
      loading: 'Mengubah master pekerjaan massal...',
      success: 'Berhasil mengubah master pekerjaan!',
      error: 'Gagal mengubah master pekerjaan.'
    }).then(() => {
      setBulkSwitchModal(null);
      setSelectedItemIds([]);
    }).catch(e => console.error(e));
  };

  const handleSaveBulkName = async () => {
    if (isRabLocked) return toast.error(lockErrorMessage);
    if (!bulkNameModal) return;
    if (!bulkNameModal.name || !bulkNameModal.rapUnitPrice) return toast.error("Nama item dan harga baru wajib diisi!");
    
    const sapuJagatPromise = fetch(`${API_BASE}/projects/${projectId}/rab-items/bulk-price-by-name`, {
      method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` },
      body: JSON.stringify({ name: bulkNameModal.name, newUnitPrice: Number(bulkNameModal.rapUnitPrice) })
    }).then(async (res) => {
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Gagal Sapu Jagat.");
      }
      return refreshGroups();
    });
    
    toast.promise(sapuJagatPromise, {
      loading: 'Menyapu jagat...',
      success: 'Berhasil mengubah harga massal by name!',
      error: (err) => err?.message || 'Gagal melakukan Sapu Jagat.'
    }).then(() => {
      setBulkNameModal(null);
    }).catch(e => console.error(e));
  };

  // ==========================================================
  // EXPORT & VIEW
  // ==========================================================
  const exportRabExcel = async (mode = "COMBINED") => {
    if (mode === "RAP" && !canExportRap) {
      return toast.error("Role ini belum punya akses modul RAB untuk export RAP.");
    }
    if (mode !== "RAP" && !canExportSelling) {
      return toast.error("Export RAB / RAP+RAB memuat harga jual. Minta akses Kelola RAB atau izin harga jual kepada Owner.");
    }
    if (!projectId) return;
    try {
      const params = new URLSearchParams({ mode });
      const response = await fetch(`${API_BASE}/projects/${projectId}/rab-items/export?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (!response.ok) throw new Error("Gagal export RAP/RAB.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      const label = mode === "COMBINED" ? "RAP_RAB" : mode;
      link.download = `${label}_${project?.name || projectId}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(`Export ${label} seluruh kategori berhasil.`);
    } catch (error) {
      toast.error(error.message);
    }
  };
  const exportBvExcel = async () => {
    if (!canExportBv) return toast.error("Role ini belum punya akses Back Up Volume.");
    if (!projectId) return;
    try {
      const params = new URLSearchParams();
      if (activeWorkCategoryId) params.set("workCategoryId", activeWorkCategoryId);
      else if (activeDiscipline && activeDiscipline !== ALL_CATEGORY_FILTER) params.set("discipline", activeDiscipline);
      const response = await fetch(`${API_BASE}/projects/${projectId}/bv-items/export?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (!response.ok) throw new Error("Gagal export BV.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `BV_${project?.name || projectId}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error.message);
    }
  };
  const exportFullExcel = async () => {
    if (!canExportSelling) return toast.error("Export lengkap memuat harga jual. Minta izin Harga Jual RAB kepada Owner (Pengaturan > Akses).");
    if (!projectId) return;
    const response = await fetch(`${API_BASE}/projects/${projectId}/export-all-tabs`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
    if (!response.ok) return toast.error("Gagal export lengkap.");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a"); link.href = url; link.download = `Project_${project?.name || projectId}.xlsx`; link.click(); URL.revokeObjectURL(url);
  };
  const scheduleExport = async () => {
    if (!projectId) return;
    const response = await fetch(`${API_BASE}/projects/${projectId}/time-schedule/export`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
    if (!response.ok) return toast.error("Gagal export Time Schedule.");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a"); link.href = url; link.download = `TimeSchedule_${project?.name || projectId}.xlsx`; link.click(); URL.revokeObjectURL(url);
  };
  const openRabDocument = async ({ mode = "RAP" } = {}) => {
    if (!projectId) return;
    if (mode === "RAB" && !canExportSelling) {
      return toast.error("Dokumen RAB Selling memuat harga jual. Minta akses Kelola RAB atau izin harga jual kepada Owner.");
    }

    const previewWindow = window.open("", "_blank");
    if (!previewWindow) {
      return toast.error("Popup diblokir browser. Izinkan popup untuk membuka dokumen RAB.");
    }
    previewWindow.document.write('<p style="font-family:Arial,sans-serif;padding:24px">Memuat dokumen RAB...</p>');

    try {
      const params = new URLSearchParams({ mode });
      if (activeWorkCategoryId) params.set("workCategoryId", activeWorkCategoryId);
      else if (activeDiscipline && activeDiscipline !== ALL_CATEGORY_FILTER) params.set("discipline", activeDiscipline);
      const response = await fetch(`${API_BASE}/projects/${projectId}/rab-items/view?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(message || "Gagal membuka dokumen RAB.");
      }
      const html = await response.text();
      previewWindow.document.open();
      previewWindow.document.write(html);
      previewWindow.document.close();
    } catch (error) {
      previewWindow.close();
      toast.error(error.message);
    }
  };
  const viewRap = () => openRabDocument({ mode: "RAP" });
  const viewRab = () => openRabDocument({ mode: "RAB" });

  // ==========================================================
  // SYNC FINANCE
  // ==========================================================
  const handleSyncFinance = async () => {
    if (!(await confirmDialog("Yakin ingin mengirim RAB ini ke Finance? Proses ini akan membuat daftar Procurement dan mengunci RAB."))) return;

    const syncPromise = fetch(`${API_BASE}/projects/${projectId}/sync-finance`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    }).then(async res => {
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Gagal mengirim data ke Finance.");
      }
    });

    toast.promise(syncPromise, {
      loading: 'Mengirim RAB ke Finance...',
      success: 'Berhasil dikirim ke Finance! RAB sekarang terkunci.',
      error: 'Gagal mengirim RAB ke Finance.'
    }).then(() => {
      setTimeout(() => window.location.reload(), 1500);
    }).catch(err => console.error(err));
  };

  const handleCancelFinance = async () => {
    if (!(await confirmDialog("Yakin ingin membatalkan kiriman ke Finance? Ini akan menghapus data di dasbor Finance dan membuka kunci RAB."))) return;
    
    const cancelPromise = fetch(`${API_BASE}/projects/${projectId}/cancel-finance`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    }).then(async res => {
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Gagal membatalkan sinkronisasi.");
      }
    });

    toast.promise(cancelPromise, {
      loading: 'Membatalkan kiriman ke Finance...',
      success: 'Batal kirim berhasil. RAB kembali terbuka (DRAFT).',
      error: 'Gagal membatalkan sinkronisasi.'
    }).then(() => {
      setTimeout(() => window.location.reload(), 1500);
    }).catch(err => console.error(err));
  };

  // ==========================================================
  // RENDER
  // ==========================================================
  return (
    <div className={styles["rab-wrapper"]}>
      <Header />
      <header className={styles["rab-header"]}>
        {onBack && (
          <button className={styles["rab-back-btn"]} onClick={onBack} type="button">
            <ChevronLeft size={18} /> Kembali
          </button>
        )}
        {/* Modul BV = hulu dari RAB: selalu tersedia, proyek ikut terbawa */}
        {onBackToBv && (
          <button className={styles["rab-back-btn"]} onClick={() => onBackToBv(projectId)} type="button">
            <ChevronLeft size={18} /> Kembali ke BV
          </button>
        )}
        <div className={styles["rab-header-main"]}>
          <p className={styles["rab-eyebrow"]}>{project?.name ? `Project: ${project.name}` : "Financial Control"}</p>
          <div className={styles["rab-title-row"]}>
            <h2 className={styles["rab-title"]}>RAB &amp; Budgeting</h2>
            <span className={styles["rab-status-badge"]}>{project?.rabStatus === "LOCKED" ? "LOCKED" : "DRAFT"}</span>
          </div>
          <p className={styles["rab-subtitle"]}>{selectedMode}{selectedMode === "RAB Selling" ? " · RAB Selling · izin Harga Jual RAB" : ""}</p>
        </div>
        <div style={{ minWidth: '300px' }}>
          <ProjectSelector 
            projectId={projectId}
            projectList={projectList}
            loading={loadingProjects}
            onChange={(e) => {
              setApprovalLocked(true);
              setProjectId(e.target.value || null);
              onProjectChange?.(e.target.value || null);
            }}
          />
        </div>
      </header>

      <main className={styles["rab-content"]}>
        {!projectId ? (
          <div className={styles["rab-empty-state"]}>
            <ClipboardList size={42} className={styles["rab-empty-icon"]} />
            <h3>Belum ada project yang dipilih</h3>
            <p>Pilih project yang sudah memiliki laporan Survey dari dropdown di atas untuk melihat RAB.</p>
          </div>
        ) : (
          <>
            {BV_RAB_APPROVAL_UI_ENABLED && (
              <BvRabApprovalBar projectId={projectId} onLockedChange={setApprovalLocked} />
            )}

            {isFinanceLocked && (
              <div className={styles["rab-finance-lock-banner"]}>
                <span>
                  <strong>RAB Terkunci (Sudah Dikirim ke Finance)</strong> — Klik{" "}
                  <b>Batal Kirim Finance</b> terlebih dahulu jika ingin mengedit harga atau memilih tujuan PO.
                </span>
              </div>
            )}

            {/* Toolbar utama */}
            <div className={styles["rab-toolbar"]}>
              {canEditRap && (
                <>
                  <button className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")} onClick={toggleAllCheckboxes} type="button">
                    ☑ Pilih/Batal Semua
                  </button>
                  <span className={styles["rab-count"]}>{selectedItemIds.length} item terpilih</span>
                  <button
                    className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
                    onClick={() => selectedItemIds.length ? setBulkPriceModal({ rapUnitPrice: "", operationalPercent: "", wastePercent: "", profitPercent: "", manualPoTarget: "" }) : toast.error("Pilih baris yang akan diedit harganya terlebih dahulu!")}
                    disabled={selectedItemIds.length === 0}
                    type="button"
                  >
                    <Pencil size={14} /> Ubah Harga
                  </button>
                  <button
                    className={[styles["rab-btn"], styles["rab-btn-small"], styles["rab-btn-success"]].join(" ")}
                    onClick={() => selectedItemIds.length ? setBulkSwitchModal({ sourceJobId: "", switchQuery: "", switchResults: [], operationalPercent: "", wastePercent: "", profitPercent: "" }) : toast.error("Pilih baris yang akan disuntik AHSP terlebih dahulu!")}
                    disabled={selectedItemIds.length === 0}
                    type="button"
                  >
                    <RefreshCw size={14} /> Suntik AHSP
                  </button>
                  <button
                    className={[styles["rab-btn"], styles["rab-btn-small"], styles["rab-btn-danger"]].join(" ")}
                    onClick={handleBulkDelete}
                    disabled={selectedItemIds.length === 0}
                    type="button"
                  >
                    <Trash2 size={14} /> Hapus
                  </button>
                  <button
                    className={[styles["rab-btn"], styles["rab-btn-small"], styles["rab-btn-primary"]].join(" ")}
                    onClick={() => projectId ? setBulkNameModal({ name: "", rapUnitPrice: "" }) : toast.error("Pilih project terlebih dahulu!")}
                    type="button"
                  >
                    <Tag size={14} /> By Nama
                  </button>
                </>
              )}

              <button
                className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
                onClick={() => setHistoryOpen(true)}
                disabled={isRabLocked}
                type="button"
              >
                <History size={14} /> Riwayat &amp; Undo
              </button>

              {canEditRap && (
                <button
                  className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
                  onClick={openSyncFromMaster}
                  disabled={!projectId || approvalLocked || loadingItems}
                  title="Samakan harga komponen RAB dengan master bahan/alat/jasa"
                  type="button"
                >
                  <RefreshCw size={14} /> Sinkron Harga Master
                </button>
              )}

              <span className="spacer" />

              <div className={styles["rab-modebar"]}>
                <div className={styles["rab-segmented"]}>
                  <button type="button" className={budgetMode === "rap" ? styles["on"] : ""} onClick={() => setBudgetMode("rap")}>
                    RAP Costing
                  </button>
                  <button type="button" className={budgetMode === "rab" ? styles["on"] : ""} onClick={() => setBudgetMode("rab")} disabled={!canSellPrice} title={!canSellPrice ? "Butuh izin Harga Jual RAB (Pengaturan > Akses)" : ""}>
                    RAB Selling {!canSellPrice && <span className={styles["rab-lock"]}>Terkunci</span>}
                  </button>
                </div>
              </div>

              <div style={{ position: 'relative' }} ref={exportMenuRef}>
                <button
                  className={styles["rab-btn"]}
                  onClick={() => projectId ? setShowExportMenu(!showExportMenu) : toast.error("Pilih project terlebih dahulu!")}
                  style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
                  type="button"
                >
                  ⬇ Ekspor <ChevronDown size={14} style={{ transition: 'transform 0.2s', transform: showExportMenu ? 'rotate(180deg)' : 'none' }} />
                </button>
                {showExportMenu && (
                  <div style={{
                    position: 'absolute',
                    top: '100%',
                    right: 0,
                    marginTop: '8px',
                    backgroundColor: '#1a1a1a',
                    border: '1px solid #333',
                    borderRadius: '8px',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.8)',
                    zIndex: 100,
                    minWidth: '220px',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    padding: '6px 0'
                  }}>
                    {[
                      ...(canExportRap ? [
                        { label: `Ekspor RAP (Semua Kategori)`, action: () => exportRabExcel("RAP") },
                      ] : []),
                      ...(canExportSelling ? [
                        { label: `Ekspor RAB (Semua Kategori)`, action: () => exportRabExcel("RAB") },
                        { label: `Ekspor RAP + RAB (Semua Kategori)`, action: () => exportRabExcel("COMBINED") },
                      ] : []),
                      ...(canExportBv ? [{ label: `BackUp Volume (${activeCategoryLabel})`, action: exportBvExcel }] : []),
                      { divider: true },
                      ...(canExportSelling ? [{ label: 'Semua Label (Lengkap)', action: exportFullExcel }] : []),
                      { label: 'Time Schedule', action: scheduleExport }
                    ].map((item, idx) => item.divider ? (
                      <div key={idx} style={{ height: '1px', backgroundColor: '#333', margin: '4px 0' }} />
                    ) : (
                      <button
                        key={idx}
                        onClick={() => { item.action(); setShowExportMenu(false); }}
                        style={{
                          padding: '10px 16px',
                          background: 'transparent',
                          border: 'none',
                          color: '#fff',
                          textAlign: 'left',
                          cursor: 'pointer',
                          fontSize: '13px',
                          width: '100%'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(212,175,55,0.15)'}
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {can("rab", "READ") && (
                <button className={styles["rab-btn"]} onClick={viewRap} type="button">Lihat RAP</button>
              )}
              {canSellPrice && (
                <button className={styles["rab-btn"]} onClick={viewRab} type="button">Lihat RAB</button>
              )}

              {can("rab", "MANAGE") && (project?.rabStatus === "LOCKED" ? (
                <button className={[styles["rab-btn"], styles["rab-btn-danger"]].join(" ")} onClick={handleCancelFinance} type="button">Batal Kirim Finance</button>
              ) : (
                <button className={[styles["rab-btn"], styles["rab-btn-success"]].join(" ")} onClick={handleSyncFinance} type="button">Kirim ke Finance</button>
              ))}

              <button className={styles["rab-btn"]} onClick={refreshGroups} type="button">
                <RefreshCw size={15} /> Refresh
              </button>
            </div>

              {projectId && (
                <div className={styles["rab-filter-panel"]}>
                  <div className={styles["rab-filter-row"]}>
                    <span className={styles["rab-filter-label"]}>Kategori</span>
                    {categoryFilterOptions.map((opt) => {
                      const cnt = allItems.filter((it) => {
                        if (opt.code === ALL_CATEGORY_FILTER) return true;
                        const itemCode = String(it.workCategory?.code || it.discipline || 'GENERAL').toUpperCase();
                        return itemCode === opt.code;
                      }).length;
                      return (
                        <a
                          key={opt.id}
                          href={`#rab/${opt.code}`}
                          onClick={(e) => {
                            e.preventDefault();
                            window.location.hash = `rab/${opt.code}`;
                          }}
                          className={[styles["rab-chip"], activeFilter === opt.code ? styles["on"] : ""].join(" ")}
                        >
                          {opt.name} <span className={styles["cnt"]}>({cnt})</span>
                        </a>
                      );
                    })}
                  </div>
                  {selectedFilterCategory?.workCategoryId && (
                    <div className={styles["rab-filter-row"]}>
                      <span className={styles["rab-filter-label"]}>Subkategori</span>
                      <button
                        type="button"
                        className={[styles["rab-chip"], !activeSubCategoryId ? styles["on"] : ""].join(" ")}
                        onClick={() => setActiveSubCategoryId('')}
                      >
                        Semua
                      </button>
                      {loadingFilterSubcategories ? (
                        <span className={styles["rab-filter-state"]}>Memuat...</span>
                      ) : filterSubcategories.length === 0 ? (
                        <span className={styles["rab-filter-state"]}>Belum ada subkategori aktif</span>
                      ) : (
                        filterSubcategories.map((subcategory) => (
                          <button
                            type="button"
                            key={subcategory.id}
                            className={[styles["rab-chip"], activeSubCategoryId === subcategory.id ? styles["on"] : ""].join(" ")}
                            onClick={() => setActiveSubCategoryId(subcategory.id)}
                          >
                            {subcategory.code || subcategory.name}
                            <span className={styles["cnt"]}>({countGroupItemsBySubCategory(categoryGroups, subcategory.id)})</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Ringkasan Billing: tampilkan alokasi OH saat mode RAB Selling. */}
              <div className={[styles["rab-stats-grid"], showRabBreakdown ? styles["rab-selling-stats"] : ""].filter(Boolean).join(" ")}>
                <div className={styles["rab-plate"]}>
                  <div className={styles["rab-stat-header"]}><ClipboardList size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Total RAP</span></div>
                  <div className={[styles["rab-stat-value"], styles["gold"]].join(" ")}>{fmtRp(totalRap)}</div>
                  <div className={styles["rab-stat-desc"]}>Modal pelaksanaan murni</div>
                </div>
                {showRabBreakdown ? (
                  <>
                    <div className={styles["rab-plate"]}>
                      <div className={styles["rab-stat-header"]}><Wallet size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Operasional</span></div>
                      <div className={styles["rab-stat-value"]}>{fmtRp(totalOperational)}</div>
                      <div className={styles["rab-stat-desc"]}>Budget biaya operasional</div>
                    </div>
                    <div className={styles["rab-plate"]}>
                      <div className={styles["rab-stat-header"]}><Scale size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Waste Anggaran</span></div>
                      <div className={styles["rab-stat-value"]}>{fmtRp(totalWasteBudget)}</div>
                      <div className={styles["rab-stat-desc"]}>Cadangan risiko biaya</div>
                    </div>
                    <div className={styles["rab-plate"]}>
                      <div className={styles["rab-stat-header"]}><TrendingUp size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Laba Rencana</span></div>
                      <div className={styles["rab-stat-value"]}>{fmtRp(totalProfit)}</div>
                      <div className={styles["rab-stat-desc"]}>Target laba, bukan pengeluaran</div>
                    </div>
                    <div className={styles["rab-plate"]}>
                      <div className={styles["rab-stat-header"]}><Scale size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Total OVH</span></div>
                      <div className={styles["rab-stat-value"]}>{fmtRp(totalOh)}</div>
                      <div className={styles["rab-stat-desc"]}>Operasional + waste + laba</div>
                    </div>
                    <div className={[styles["rab-plate"], styles["rab-stat-hero"]].join(" ")}>
                      <div className={styles["rab-stat-header"]}><Wallet size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Total RAB Billing</span></div>
                      <div className={[styles["rab-stat-value"], styles["gold"]].join(" ")}>{fmtRp(totalRab)}</div>
                      <div className={styles["rab-stat-desc"]}>RAP + Total OVH</div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className={styles["rab-plate"]}>
                      <div className={styles["rab-stat-header"]}><TrendingUp size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Progres Pengisian</span></div>
                      <div className={styles["rab-stat-value"]}>{progressPercent}%</div>
                      <div className={styles["rab-pbar"]}><div style={{ width: `${progressPercent}%` }} /></div>
                      <div className={styles["rab-stat-desc"]}>{filledItemCount} dari {priceableItems.length} item sudah punya harga</div>
                    </div>
                    <div className={styles["rab-plate"]}>
                      <div className={styles["rab-stat-header"]}><Wallet size={18} className={styles["rab-stat-icon"]} /><span className={styles["rab-stat-label"]}>Item Khusus</span></div>
                      <div className={styles["rab-stat-value"]}>{specialCount}</div>
                      <div className={styles["rab-stat-desc"]}>{byOwnerCount} By Owner · {stipCount} Stip</div>
                    </div>
                  </>
                )}
              </div>

              {/* Legend */}
              <div className={styles["rab-legend"]}>
                <span className={styles["rab-legend-label"]}>Sumber harga:</span>
                <span className={styles["rab-legend-item"]}><span className={[styles["rab-dot"], styles["gold"]].join(" ")} /> AHSP</span>
                <span className={styles["rab-legend-item"]}><span className={[styles["rab-dot"], styles["silver"]].join(" ")} /> Manual</span>
                <span className={styles["rab-legend-item"]}><span className={[styles["rab-dot"], styles["blue"]].join(" ")} /> Komponen</span>
                <span className={styles["rab-legend-item"]}><span className={[styles["rab-dot"], styles["purple"]].join(" ")} /> By Owner</span>
                <span className={styles["rab-legend-item"]}><span className={[styles["rab-dot"], styles["red"]].join(" ")} /> Stip</span>
                <span className={styles["rab-legend-item"]} title="Border kiri emas = baris belum punya harga / belum diisi">Belum diisi</span>
              </div>

              <div className={[styles["rab-plate"], styles["rab-search-plate"]].join(" ")}>
                <div className={styles["rab-search-box"]}>
                  <Search size={15} className={styles["rab-search-icon"]} />
                  <input type="text" placeholder="Cari nama, kategori, atau reference..." value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
              </div>

              {draftCount > 0 && budgetMode === "rab" && canSellPrice && canEditOverhead && (
                <div className={styles["rab-draft-bar"]}>
                  <span className={styles["rab-draft-msg"]}>
                    <span className={styles["rab-draft-badge"]}>{draftCount}</span>
                    perubahan OVH belum disimpan
                  </span>
                  <div className={styles["rab-draft-bar-actions"]}>
                    <button className={styles["rab-btn"]} type="button" onClick={handleDiscardAllOhDrafts}>Buang</button>
                    <button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} type="button" onClick={handleSaveAllOhDrafts}>Simpan Semua OVH</button>
                  </div>
                </div>
              )}
              {specDirtyIds.length > 0 && (
                <div className={styles["rab-draft-bar"]}>
                  <span className={styles["rab-draft-msg"]}>
                    <span className={styles["rab-draft-badge"]}>{specDirtyIds.length}</span>
                    perubahan spesifikasi belum disimpan
                  </span>
                  <div className={styles["rab-draft-bar-actions"]}>
                    <button className={styles["rab-btn"]} type="button" onClick={handleDiscardSpecs}>Buang</button>
                    <button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} type="button" onClick={handleSaveAllSpecs}>Simpan Spesifikasi</button>
                  </div>
                </div>
              )}
              <div className={[styles["rab-plate"], styles["rab-tree-plate"]].join(" ")}>
                {loadingGroups && groups.length === 0 ? (
                  <p className={styles["rab-state-message"]}>Memuat data RAB...</p>
                ) : fetchError ? (
                  <p className={[styles["rab-state-message"], styles["rab-state-error"]].join(" ")}>{fetchError}</p>
                ) : visibleGroups.length === 0 ? (
                  <p className={styles["rab-state-message"]}>Belum ada Group Pekerjaan. Buat dari tombol di atas.</p>
                ) : (
                  visibleGroups.map((group) => (
                    <RabGroupNode
                      key={group.id} group={group} depth={0}
                      sumGroupRecursive={sumGroupRecursive}
                      onDeleteGroup={canEditRap ? handleDeleteGroup : null}
                      onEditItem={canEditRap ? openEdit : null}
                      onDeleteItem={canEditRap ? deleteItem : null}
                      onViewGroup={!canEditRap ? openViewGroup : null}
                      onViewItem={!canEditRap ? openViewItem : null}
                      onUpdateOverhead={canEditOverhead ? handleUpdateOverhead : null}
                      onUpdateOhComponent={canEditOverhead ? handleUpdateOhComponent : null}
                      onSaveOhDraft={canEditOverhead ? handleSaveOhDraft : null}
                      ohDrafts={ohDrafts}
                      setOhDrafts={setOhDrafts}
                      onSaveSpec={canEditRap ? handleSaveAllSpecs : null}
                      specDrafts={specDrafts}
                      setSpecDrafts={setSpecDrafts}
                      ohDefinitions={projectOhDefinitions}
                      onShowOhDetail={(it, num) => setOhDetailItem({ item: it, itemNumber: num })}
                      canEditRap={canEditRap}
                      canEditOverhead={canEditOverhead}
                      budgetMode={budgetMode}
                      isSuperAdmin={canSellPrice}
                      selectedItemIds={selectedItemIds}
                      onToggleSelect={toggleSelection}
                    />
                  ))
                )}
              </div>

            </>
          )}
        </main>

      {/* ================= MODAL TAMBAH GROUP ================= */}
      {groupModal && (
        <div className={styles["rab-modal-overlay"]}>
          <div className={styles["rab-modal"]}>
            <h3>{groupModal.parentId ? "Tambah Sub-Group Pekerjaan" : "Tambah Group Pekerjaan"}</h3>
            <label className={styles["rab-form-label"]} style={{ marginTop: '16px' }}>
              Nama
              <input type="text" className={styles["rab-form-input"]} placeholder="mis. PEKERJAAN PERSIAPAN" value={groupModal.name} onChange={(e) => setGroupModal({ ...groupModal, name: e.target.value })} />
            </label>
            <label className={styles["rab-form-label"]} style={{ marginTop: '16px' }}>
              Referensi (opsional)
              <input type="text" className={styles["rab-form-input"]} placeholder="mis. 1 atau 1.1" value={groupModal.reference} onChange={(e) => setGroupModal({ ...groupModal, reference: e.target.value })} />
            </label>
            <div className={styles["rab-modal-actions"]} style={{ marginTop: '24px' }}>
              <button className={styles["rab-btn"]} onClick={() => setGroupModal(null)} type="button">Batal</button>
              <button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} onClick={handleSaveGroup} type="button">Simpan Group</button>
            </div>
          </div>
        </div>
      )}

      {/* ================= DETAIL OH BREAKDOWN ================= */}
      {saveAsJobModal && (
        <div className={styles["rab-modal-overlay-top"]} onClick={() => !saveAsJobModal.saving && setSaveAsJobModal(null)}>
          <div className={styles["rab-modal"]} style={{ width: "min(520px, 100%)" }} onClick={(e) => e.stopPropagation()}>
            <h3>Simpan sebagai Satuan Pekerjaan</h3>
            <p className={styles["rab-form-hint"]}>
              Baris pekerjaan ini beserta rincian bahan/alat/jasanya akan tersimpan di master HSPK.
              Nanti bisa dipanggil lewat "Tarik Master AHSP" tanpa input ulang.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                Nama satuan pekerjaan
                <input
                  className={styles["rab-form-input"]}
                  value={saveAsJobModal.name}
                  onChange={(e) => setSaveAsJobModal((p) => ({ ...p, name: e.target.value }))}
                  placeholder="cth: Pasang keramik 60x60 lantai"
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                Satuan
                <input
                  className={styles["rab-form-input"]}
                  value={saveAsJobModal.paymentUnit}
                  onChange={(e) => setSaveAsJobModal((p) => ({ ...p, paymentUnit: e.target.value }))}
                  placeholder="cth: m2"
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                Kode/Reference (opsional)
                <input
                  className={styles["rab-form-input"]}
                  value={saveAsJobModal.reference}
                  onChange={(e) => setSaveAsJobModal((p) => ({ ...p, reference: e.target.value }))}
                  placeholder="kosongkan untuk auto"
                />
              </label>
              {saveAsJobModal.error && (
                <div style={{ padding: "8px 10px", border: "1px solid #c0392b", borderRadius: 6, color: "#e74c3c", fontSize: 12 }}>
                  {saveAsJobModal.error}
                </div>
              )}
            </div>
            <div className={styles["rab-modal-actions"]} style={{ marginTop: 18 }}>
              <button className={styles["rab-btn"]} type="button" disabled={saveAsJobModal.saving} onClick={() => setSaveAsJobModal(null)}>Batal</button>
              <button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} type="button" disabled={saveAsJobModal.saving} onClick={submitSaveAsJob}>
                {saveAsJobModal.saving ? "Menyimpan..." : "Simpan ke Master HSPK"}
              </button>
            </div>
          </div>
        </div>
      )}

      {masterSyncModal && (() => {
        const fmt = (v) => Number(v || 0).toLocaleString("id-ID");
        return (
          <div className={styles["rab-modal-overlay-top"]} onClick={() => setMasterSyncModal(null)}>
            <div className={styles["rab-modal"]} onClick={(e) => e.stopPropagation()}>
              <h3>Simpan ke master bahan dan jasa?</h3>
              <table className={styles["rab-oh-detail-table"]}>
                <thead>
                  <tr><th>Item</th><th>Master (sebelum)</th><th>RAB (baru)</th></tr>
                </thead>
                <tbody>
                  {masterSyncModal.diffs.map(({ row, master }) => (
                    <tr key={row.priceItemId}>
                      <td><b>{master.name}</b><small> ({row.section}, {master.unit})</small></td>
                      <td>{master.name !== row.name ? `${master.name} · ` : ""}{fmt(master.price)}</td>
                      <td><b>{row.name}</b> · {fmt(row.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className={styles["rab-form-hint"]}>
                Ya = master bahan/jasa diperbarui dan HSPK yang memakainya ikut harga baru.
                Tidak = perubahan hanya berlaku untuk item RAB ini.
              </p>
              <div className={styles["rab-modal-actions"]}>
                <button className={styles["rab-btn"]} type="button" onClick={() => setMasterSyncModal(null)}>Batal</button>
                <button className={styles["rab-btn"]} type="button" onClick={() => resolveMasterSync(false)}>Hanya RAB ini</button>
                <button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} type="button" onClick={() => resolveMasterSync(true)}>Simpan ke Master</button>
              </div>
            </div>
          </div>
        );
      })()}

      {ohDetailItem && (() => {
        const it = ohDetailItem.item;
        const rapUnit = Number(it.rapUnitPrice || 0);
        const vol = Number(it.volume || 0);
        const rapTotal = Number(it.rapTotalPrice ?? rapUnit * vol);
        const components = itemOhComponents(it);
        const totalPct = components.reduce((sum, c) => sum + Number(c.percent || 0), 0);
        const ohNom = components.reduce((sum, c) => sum + rapTotal * (Number(c.percent || 0) / 100), 0);
        const rabTotal = Number(it.rabTotalPrice ?? rapTotal + ohNom);
        return (
          <div className={styles["rab-modal-overlay"]} onClick={() => setOhDetailItem(null)}>
            <div className={styles["rab-modal"]} onClick={(e) => e.stopPropagation()}>
              <h3>Detail OVH</h3>
              <p className={styles["rab-edit-meta"]}>
                {it.name} · {it.paymentUnit} · Vol: {vol.toFixed(2)}
              </p>

              <table className={styles["rab-oh-detail-table"]}>
                <thead>
                  <tr>
                    <th>Komponen</th>
                    <th style={{ textAlign: "right" }}>Persen</th>
                    <th style={{ textAlign: "right" }}>Nominal</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {components.map((component) => {
                    const draft = ohEditDrafts[it.id]?.[component.id] || {};
                    const draftName = draft.name ?? component.name;
                    const draftPercent = draft.percent ?? component.percent;
                    return (
                      <tr key={component.id}>
                        <td>
                          <input
                            className={styles["rab-form-input"]}
                            value={draftName}
                            onChange={(e) => setOhEditDrafts((prev) => ({
                              ...prev,
                              [it.id]: { ...(prev[it.id] || {}), [component.id]: { name: e.target.value, percent: draftPercent } },
                            }))}
                          />
                        </td>
                        <td>
                          <input
                            className={styles["rab-form-input"]}
                            type="number"
                            min="0"
                            max="1000"
                            step="0.01"
                            value={draftPercent}
                            onChange={(e) => setOhEditDrafts((prev) => ({
                              ...prev,
                              [it.id]: { ...(prev[it.id] || {}), [component.id]: { name: draftName, percent: e.target.value } },
                            }))}
                          />
                        </td>
                        <td className={styles["rab-mono"]} style={{ textAlign: "right" }}>
                          {fmtRp(rapTotal * (Number(component.percent || 0) / 100))}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")} type="button" onClick={() => handleEditOhComponent(it, component.id, { name: draftName, percent: draftPercent })}>Simpan</button>
                          {component.kind === "CUSTOM" && (
                            <button className={[styles["rab-btn"], styles["rab-btn-small"], styles["rab-btn-danger"]].join(" ")} type="button" onClick={() => handleRemoveOhComponent(it, component.id)}>Hapus</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className={styles["rab-oh-detail-total"]}>
                    <td>Total OVH</td>
                    <td className={styles["rab-mono"]} style={{ textAlign: "right" }}>{totalPct.toFixed(2)}%</td>
                    <td className={styles["rab-mono"]} style={{ textAlign: "right" }}>{fmtRp(ohNom)}</td>
                    <td></td>
                  </tr>
                  <tr>
                    <td><input className={styles["rab-form-input"]} placeholder="Nama OH baru" value={ovhNewComponent.name} onChange={(e) => setOvhNewComponent({ ...ovhNewComponent, name: e.target.value })} /></td>
                    <td><input className={styles["rab-form-input"]} type="number" min="0" max="1000" step="0.01" placeholder="Persen" value={ovhNewComponent.percent} onChange={(e) => setOvhNewComponent({ ...ovhNewComponent, percent: e.target.value })} /></td>
                    <td></td>
                    <td><button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} type="button" disabled={!canManageOhComponents} onClick={() => handleAddOhComponent(it, ovhNewComponent.name, ovhNewComponent.percent)}>Tambah OH</button></td>
                  </tr>
                </tbody>
              </table>

              <table className={styles["rab-oh-detail-table"]} style={{ marginTop: "14px" }}>
                <tbody>
                  <tr>
                    <td>RAP Total</td>
                    <td className={styles["rab-mono"]} style={{ textAlign: "right" }}>{fmtRp(rapTotal)}</td>
                  </tr>
                  <tr className={styles["rab-oh-detail-total"]}>
                    <td>RAB Total</td>
                    <td className={styles["rab-mono"]} style={{ textAlign: "right" }}>{fmtRp(rabTotal)}</td>
                  </tr>
                </tbody>
              </table>

              <p className={styles["rab-form-hint"]}>
                RAB = RAP × (1 + Total OVH% ÷ 100). Waste di sini adalah waste anggaran RAB,
                terpisah dari Waste Volume pada BV.
              </p>

              <div className={styles["rab-modal-actions"]}>
                <button className={styles["rab-btn"]} onClick={() => setOhDetailItem(null)} type="button">Tutup</button>
                {canEditOverhead && (
                  <button
                    className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")}
                    type="button"
                    onClick={() => { setOhDetailItem(null); openEdit(it, ohDetailItem.itemNumber); }}
                  >Ubah OVH</button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================= MODAL LIHAT BARIS (READ-ONLY) ================= */}
      {viewItem && (() => {
        const it = viewItem.item;
        const rapUnit = Number(it.rapUnitPrice || 0);
        const vol = Number(it.volume || 0);
        const rapTotal = Number(it.rapTotalPrice ?? rapUnit * vol);
        const source = getItemSource(it);
        const comps = Array.isArray(viewItem.components) ? viewItem.components : [];
        const compTotal = comps.reduce((sum, c) => sum + Number(c.lineTotal || 0), 0);
        const sectionLabel = (value) => (value === "UPAH" ? "Jasa" : value === "ALAT" ? "Alat" : "Bahan");
        return (
          <div className={styles["rab-modal-overlay"]} onClick={() => setViewItem(null)}>
            <div className={styles["rab-modal"]} onClick={(e) => e.stopPropagation()}>
              <h3>{it.name}</h3>
              <p className={styles["rab-edit-meta"]}>
                {it.paymentUnit || "-"} · Vol: {vol.toFixed(2)} · Baris {viewItem.itemNumber}
                {" · "}
                <span className={[styles["rab-src"], styles[source.key]].join(" ")}>{source.label}</span>
              </p>

              <div className={styles["rab-view-grid"]}>
                <div className={styles["rab-view-kv"]}><span>Satuan</span><b>{it.paymentUnit || "-"}</b></div>
                <div className={styles["rab-view-kv"]}><span>Grade</span><b>{it.grade || "-"}</b></div>
                <div className={styles["rab-view-kv"]}><span>Spesifikasi</span><b>{it.specification || "-"}</b></div>
                <div className={styles["rab-view-kv"]}><span>Kategori</span><b>{it.workCategory?.name || it.category || "-"}</b></div>
              </div>

              <table className={styles["rab-oh-detail-table"]} style={{ marginTop: "12px" }}>
                <tbody>
                  <tr className={styles["rab-oh-detail-total"]}>
                    <td>RAP satuan</td>
                    <td className={styles["rab-mono"]} style={{ textAlign: "right" }}>{fmtRp(rapUnit)}</td>
                    <td>RAP total</td>
                    <td className={styles["rab-mono"]} style={{ textAlign: "right" }}>{fmtRp(rapTotal)}</td>
                  </tr>
                </tbody>
              </table>

              {viewItem.loading ? (
                <p className={styles["rab-form-hint"]}>Memuat rincian komponen...</p>
              ) : comps.length > 0 && (
                <>
                  <p className={styles["rab-view-sec"]}>Rincian Bahan, Alat, dan Jasa</p>
                  <div className={styles["rab-view-table-wrap"]}>
                    <table className={styles["rab-view-table"]}>
                      <thead>
                        <tr>
                          <th className={styles["rab-view-left"]}>Jenis</th>
                          <th className={styles["rab-view-left"]}>Nama</th>
                          <th className={styles["rab-view-center"]}>Satuan</th>
                          <th>Koef./Qty</th>
                          <th>Harga Satuan</th>
                          <th>Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comps.map((c) => (
                          <tr key={c.id}>
                            <td className={styles["rab-view-left"]}>{sectionLabel(c.section)}</td>
                            <td className={styles["rab-view-left"]}>{c.name}</td>
                            <td className={styles["rab-view-center"]}>{c.unit}</td>
                            <td className={styles["rab-mono"]}>{Number(c.coefficient || 0).toLocaleString("id-ID", { maximumFractionDigits: 4 })}</td>
                            <td className={styles["rab-mono"]}>{fmtRp(c.unitPrice)}</td>
                            <td className={styles["rab-mono"]}>{fmtRp(c.lineTotal)}</td>
                          </tr>
                        ))}
                        <tr className={styles["rab-oh-detail-total"]}>
                          <td className={styles["rab-view-left"]} colSpan={5}>Modal ({comps.length} baris)</td>
                          <td className={styles["rab-mono"]}>{fmtRp(compTotal)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              <div className={styles["rab-modal-actions"]}>
                <button className={styles["rab-btn"]} onClick={() => setViewItem(null)} type="button">Tutup</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================= MODAL LIHAT GROUP (READ-ONLY) ================= */}
      {viewGroup && (() => {
        const collectGroupRows = (node, depth) => {
          const rows = [];
          const own = node.items || [];
          const parents = own.filter((it) => !it.parentId);
          const childrenByParent = new Map();
          for (const it of own) {
            if (!it.parentId) continue;
            if (!childrenByParent.has(it.parentId)) childrenByParent.set(it.parentId, []);
            childrenByParent.get(it.parentId).push(it);
          }
          parents.forEach((parent, idx) => {
            const kids = childrenByParent.get(parent.id) || [];
            rows.push({ item: parent, isParent: true, hasChildren: kids.length > 0, number: String(idx + 1) });
            kids.forEach((kid, kidIdx) => {
              rows.push({ item: kid, isParent: false, hasChildren: false, number: `${idx + 1}.${kidIdx + 1}` });
            });
          });
          for (const child of node.children || []) {
            rows.push({ sectionTitle: child.name, depth: depth + 1 });
            rows.push(...collectGroupRows(child, depth + 1));
          }
          return rows;
        };
        const rows = collectGroupRows(viewGroup, 0);
        const leaves = rows.filter((row) => row.item && !row.hasChildren && !row.item.isHeaderOnly);
        const totalRapGroup = leaves.reduce((sum, row) => sum + Number(row.item.rapTotalPrice || 0), 0);
        return (
          <div className={styles["rab-modal-overlay"]} onClick={() => setViewGroup(null)}>
            <div className={styles["rab-modal"]} onClick={(e) => e.stopPropagation()}>
              <h3>{viewGroup.reference ? `${viewGroup.reference} · ${viewGroup.name}` : viewGroup.name}</h3>
              <p className={styles["rab-edit-meta"]}>Ringkasan group · {leaves.length} baris pekerjaan</p>

              <div className={styles["rab-view-cards"]}>
                <div className={styles["rab-view-card"]}>
                  <span>Total RAP</span>
                  <b>{fmtRp(totalRapGroup)}</b>
                </div>
              </div>

              <div className={styles["rab-view-table-wrap"]}>
                <table className={styles["rab-view-table"]}>
                  <thead>
                    <tr>
                      <th className={styles["rab-view-center"]}>No</th>
                      <th className={styles["rab-view-left"]}>Uraian Pekerjaan</th>
                      <th className={styles["rab-view-center"]}>Satuan</th>
                      <th>Volume</th>
                      <th>Harga RAP</th>
                      <th>Total RAP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      if (row.sectionTitle) {
                        return (
                          <tr key={`sec-${index}`} className={styles["rab-view-section-row"]}>
                            <td colSpan={6}>{row.sectionTitle}</td>
                          </tr>
                        );
                      }
                      const it = row.item;
                      if (row.hasChildren || it.isHeaderOnly) {
                        return (
                          <tr key={it.id} className={styles["rab-view-parent-row"]}>
                            <td className={[styles["rab-view-center"], styles["rab-mono"]].join(" ")}>{row.number}</td>
                            <td className={styles["rab-view-left"]}>{it.name}</td>
                            <td colSpan={4}></td>
                          </tr>
                        );
                      }
                      const isChild = row.number.includes(".");
                      return (
                        <tr key={it.id}>
                          <td className={[styles["rab-view-center"], styles["rab-mono"]].join(" ")}>{row.number}</td>
                          <td className={[styles["rab-view-left"], isChild ? styles["rab-view-child-name"] : ""].filter(Boolean).join(" ")}>{it.name}</td>
                          <td className={styles["rab-view-center"]}>{it.paymentUnit || "-"}</td>
                          <td className={styles["rab-mono"]}>{Number(it.volume || 0).toLocaleString("id-ID", { maximumFractionDigits: 4 })}</td>
                          <td className={styles["rab-mono"]}>{fmtRp(it.rapUnitPrice)}</td>
                          <td className={styles["rab-mono"]}>{fmtRp(it.rapTotalPrice)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className={styles["rab-modal-actions"]}>
                <button className={styles["rab-btn"]} onClick={() => setViewGroup(null)} type="button">Tutup</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================= EDIT MODAL INDIVIDUAL ================= */}
      {editModal && (
        <div className={styles["rab-modal-overlay"]}>
          <div className={styles["rab-modal"]}>
            <h3>Ubah Baris Pekerjaan</h3>
            <p className={styles["rab-edit-meta"]}>{editModal.item.name} · {editModal.item.paymentUnit} · Vol: {Number(editModal.item.volume).toFixed(2)}</p>

            <label className={styles["rab-form-label"]}>
              Grade baris (A = sesuai master, B/C/D = harga disesuaikan manual)
              <select
                className={styles["rab-form-input"]}
                value={editModal.grade || editModal.item.grade || project?.grade || "A"}
                onChange={(e) => setEditModal({ ...editModal, grade: e.target.value })}
              >
                {["A", "B", "C", "D"].map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>

            <label className={styles["rab-form-label"]}>
              Spesifikasi ringkas
              <textarea
                className={[styles["rab-form-input"], styles["rab-spec-modal"]].join(" ")}
                rows={2}
                maxLength={500}
                placeholder="Tulis ringkasan spesifikasi inputan..."
                value={editModal.specification || ""}
                onChange={(e) => setEditModal({ ...editModal, specification: e.target.value })}
              />
            </label>

            <div className={styles["rab-toggle-row"]}>
              <button type="button" className={[styles["rab-btn"], styles["rab-btn-small"], editModal.isByOwner ? styles["rab-btn-active"] : ""].join(" ")} onClick={toggleByOwner}>
                {editModal.isByOwner ? "✓ By Owner" : "Set By Owner"}
              </button>
              <button type="button" className={[styles["rab-btn"], styles["rab-btn-small"], editModal.isStip ? styles["rab-btn-active"] : ""].join(" ")} onClick={toggleStip}>
                {editModal.isStip ? "Batal Set Stip" : "Set Harga Stip (-)"}
              </button>
            </div>

            <div className={styles["rab-oh-grid"]}>
              {(editModal.ohComponents || []).map((component) => (
                <label key={component.id} className={styles["rab-form-label"]}>
                  {component.name} (%)
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1000"
                    className={styles["rab-form-input"]}
                    value={editModal.isByOwner || editModal.isStip ? "" : component.percent}
                    disabled={editModal.isByOwner || editModal.isStip}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setEditModal((prev) => ({
                        ...prev,
                        ohComponents: (prev.ohComponents || []).map((c) => (
                          c.id === component.id ? { ...c, percent: nextVal } : c
                        )),
                      }));
                    }}
                  />
                </label>
              ))}
            </div>

            <p className={styles["rab-form-hint"]} style={{ marginBottom: '24px' }}>
              Total OVH: <strong>{(
                (editModal.ohComponents || []).reduce((sum, c) => sum + (Number(c.percent) || 0), 0)
              ).toFixed(2)}%</strong> — RAB dihitung otomatis dari RAP + seluruh komponen ini.
            </p>

            <div className={styles["rab-mode-cards"]}>
              <div
                className={[styles["rab-mode-card"], editModal.pricingMode === "manual" ? styles["active"] : ""].join(" ")}
                onClick={() => {
                  const hasComponents = (editModal.components || []).some((c) => String(c.name || "").trim());
                  const hasAhsp = Boolean(editModal.sourceJobId || editModal.item?.sourceJobTypeId);
                  if ((editModal.pricingMode === "komponen" && hasComponents) || (editModal.pricingMode === "ahsp" && hasAhsp)) {
                    toast.error("Mode tersimpan tidak dihapus. Ubah rincian atau sumber AHSP langsung.");
                    return;
                  }
                  setEditModal({ ...editModal, pricingMode: "manual" });
                }}
              >
                <div className={styles["rab-mode-title"]}>Input Manual</div>
                <div className={styles["rab-mode-desc"]}>Ketik harga modal langsung + overhead / profit.</div>
              </div>
              <div className={[styles["rab-mode-card"], editModal.pricingMode === "ahsp" ? styles["active"] : ""].join(" ")} onClick={() => setEditModal({ ...editModal, pricingMode: "ahsp" })}>
                <div className={styles["rab-mode-title"]}>Tarik Master AHSP</div>
                <div className={styles["rab-mode-desc"]}>Ambil harga otomatis dari master pekerjaan AHSP.</div>
              </div>
              <div className={[styles["rab-mode-card"], editModal.pricingMode === "komponen" ? styles["active"] : ""].join(" ")} onClick={() => setEditModal({ ...editModal, pricingMode: "komponen" })}>
                <div className={styles["rab-mode-title"]}>Rincian Bahan, Alat &amp; Jasa</div>
                <div className={styles["rab-mode-desc"]}>Susun modal dari bahan, alat, dan jasa (upah/mandor) custom.</div>
              </div>
            </div>

            {editModal.pricingMode === "manual" && (
              <div className={styles["rab-ahsp-box"]}>
                <label className={styles["rab-form-label"]}>
                  Harga Modal / RAP (Satuan)
                  <input type="text" className={styles["rab-form-input"]} value={editModal.isByOwner || editModal.isStip ? "" : formatInputNumber(editModal.rapUnitPrice)} disabled={editModal.isByOwner || editModal.isStip} onChange={(e) => setEditModal({ ...editModal, rapUnitPrice: parseInputNumber(e.target.value) })} />
                </label>

                {!editModal.isByOwner && !editModal.isStip ? (
                  <div className={styles["rab-po-target-group"]}>
                    <span className={styles["rab-po-target-label"]}>
                      Tujuan PO saat Kirim ke Finance *
                    </span>
                    <div className={styles["rab-po-target-grid"]}>
                      <button
                        type="button"
                        className={[
                          styles["rab-po-target-card"],
                          editModal.manualPoTarget === "MATERIAL" ? styles["active-material"] : "",
                        ].join(" ")}
                        onClick={() => setEditModal({ ...editModal, manualPoTarget: "MATERIAL" })}
                      >
                        <span className={styles["rab-po-target-title"]}>PO Material</span>
                        <span className={styles["rab-po-target-desc"]}>
                          Masuk ke halaman PO Material saat dikirim ke Finance.
                        </span>
                      </button>
                      <button
                        type="button"
                        className={[
                          styles["rab-po-target-card"],
                          editModal.manualPoTarget === "JASA" ? styles["active-jasa"] : "",
                        ].join(" ")}
                        onClick={() => setEditModal({ ...editModal, manualPoTarget: "JASA" })}
                      >
                        <span className={styles["rab-po-target-title"]}>PO Jasa</span>
                        <span className={styles["rab-po-target-desc"]}>
                          Masuk ke PO Jasa → SPK Subcon → Join Opname Subcon saat dikirim ke Finance.
                        </span>
                      </button>
                    </div>
                    {!editModal.manualPoTarget && (
                      <p className={styles["rab-form-hint"]} style={{ color: "#fcd34d", marginTop: "8px", marginBottom: 0 }}>
                        Wajib pilih tujuan PO (PO Material atau PO Jasa) sebelum menyimpan.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className={styles["rab-form-hint"]} style={{ marginBottom: 0 }}>
                    Item By Owner / Harga Stip tidak dikirim ke PO Material maupun PO Jasa.
                  </p>
                )}
              </div>
            )}

            {editModal.pricingMode === "ahsp" && (
              <div className={styles["rab-ahsp-box"]}>
                <label className={styles["rab-form-label"]}>
                  Cari Jenis Pekerjaan Master
                  <input className={styles["rab-form-input"]} placeholder="Ketik nama pekerjaan dari AHSP..." value={editModal.switchQuery} onChange={(e) => searchSwitchJobs(e.target.value)} />
                </label>
                {editModal.switchResults.length > 0 && (
                  <div className={styles["rab-job-results"]}>
                    {editModal.switchResults.map((job) => (
                      <button
                        key={job.id}
                        type="button"
                        className={[styles["rab-job-result"], editModal.sourceJobId === job.id ? styles["rab-job-result-selected"] : ""].join(" ")}
                        onClick={() => setEditModal((prev) => ({ ...prev, sourceJobId: job.id }))}
                        title={job.name}
                      >
                        <span className={styles["rab-job-code"]}>{job.reference || '—'}</span>
                        <span className={styles["rab-job-info"]}>
                          <b>{job.name}</b>
                          <small>
                            {job.workCategory?.code || job.discipline || 'TANPA KATEGORI'} · {job.paymentUnit || '-'} · Grade {job.grade || '-'} · {job.period}
                          </small>
                        </span>
                        {job.needsReview && <span className={styles["rab-job-flag"]}>perlu dicek</span>}
                      </button>
                    ))}
                  </div>
                )}
                {editModal.sourceJobId && (() => {
                  const picked = editModal.switchResults.find(j => j.id === editModal.sourceJobId);
                  return picked ? (
                    <div className={styles["rab-ahsp-hint"]}>
                      AHSP terpilih: <b>{picked.reference || ''} {picked.name}</b>
                      <small> — {picked.workCategory?.name || picked.discipline || 'tanpa kategori'} · {picked.paymentUnit} · grade {picked.grade || '-'} · periode {picked.period}</small>
                    </div>
                  ) : null;
                })()}
              </div>
            )}

            {editModal.pricingMode === "komponen" && (
              <div className={styles["rab-ahsp-box"]}>
                <p className={styles["rab-form-hint"]} style={{ marginTop: 0 }}>
                  Dipakai untuk item yang tidak ada padanannya di AHSP (mis. furniture custom).
                  Isi bahan dan alat, lalu sisanya dihitung dari overhead di atas.
                </p>

                <table className={styles["rab-komp-table"]}>
                  <thead>
                    <tr>
                      <th style={{ width: '3%' }}></th>
                      <th style={{ width: '27%' }}>Bahan / Alat / Jasa</th>
                      <th style={{ width: '8%' }}>Satuan</th>
                      <th style={{ width: '9%' }}>Jenis</th>
                      <th style={{ width: '10%' }}>Koef./Qty</th>
                      <th style={{ width: '7%' }}>Grade</th>
                      <th style={{ width: '15%' }}>Harga Satuan</th>
                      <th style={{ width: '15%' }}>Subtotal</th>
                      <th style={{ width: '8%' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(editModal.components || []).map((c, idx) => {
                      const sectionMismatch = Boolean(
                        c.priceItemId && c.priceType && c.section && c.priceType !== c.section,
                      );
                      const sectionLabel = (value) => (value === "UPAH" ? "Jasa" : value === "ALAT" ? "Alat" : "Bahan");
                      return (
                      <Fragment key={idx}>
                      <tr
                        className={[
                          dragCompIdx === idx ? styles["rab-komp-row-dragging"] : "",
                          dragOverCompIdx === idx && dragCompIdx !== idx ? styles["rab-komp-row-over"] : "",
                          sectionMismatch ? styles["rab-komp-row-mismatch"] : "",
                        ].filter(Boolean).join(" ")}
                        onDragOver={(e) => {
                          if (dragCompIdx === null || dragCompIdx === idx) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          setDragOverCompIdx(idx);
                        }}
                        onDrop={(e) => {
                          if (dragCompIdx === null) return;
                          e.preventDefault();
                          moveComponentRow(dragCompIdx, idx);
                        }}
                      >
                        <td className={styles["rab-komp-dragcell"]}>
                          <span
                            draggable
                            title="Tahan & geser untuk mengubah urutan baris"
                            onDragStart={() => setDragCompIdx(idx)}
                            onDragEnd={() => { setDragCompIdx(null); setDragOverCompIdx(null); }}
                          >⠿</span>
                        </td>
                        <td>
                          <input
                            className={styles["rab-form-input"]}
                            style={{ marginTop: 0 }}
                            placeholder="ketik min. 2 huruf untuk cari..."
                            value={c.name}
                            onChange={(e) => {
                              setComponentField(idx, "name", e.target.value);
                              searchBahan(e.target.value, idx);
                            }}
                          />
                        </td>
                        <td>
                          <input
                            className={styles["rab-form-input"]}
                            style={{ marginTop: 0 }}
                            placeholder="-"
                            value={c.unit}
                            onChange={(e) => setComponentField(idx, "unit", e.target.value)}
                          />
                        </td>
                        <td>
                          <select
                            className={styles["rab-form-input"]}
                            style={{ marginTop: 0 }}
                            value={c.section}
                            onChange={(e) => setComponentField(idx, "section", e.target.value)}
                          >
                            <option value="BAHAN">Bahan</option>
                            <option value="ALAT">Alat</option>
                            <option value="UPAH">Jasa</option>
                          </select>
                        </td>
                        <td>
                          <input
                            className={styles["rab-form-input"]}
                            style={{ marginTop: 0 }}
                            value={c.coefficient}
                            onChange={(e) => setComponentField(idx, "coefficient", e.target.value)}
                          />
                        </td>
                        <td>
                          <select
                            className={styles["rab-form-input"]}
                            style={{ marginTop: 0 }}
                            value={c.grade || "A"}
                            onChange={(e) => setComponentField(idx, "grade", e.target.value)}
                          >
                            <option value="A">A</option>
                            <option value="B">B</option>
                            <option value="C">C</option>
                            <option value="D">D</option>
                          </select>
                        </td>
                        <td>
                          <input
                            className={styles["rab-form-input"]}
                            style={{ marginTop: 0 }}
                            value={formatInputNumber(c.unitPrice)}
                            onChange={(e) => setComponentField(idx, "unitPrice", parseInputNumber(e.target.value))}
                          />
                        </td>
                        <td style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '12px', color: 'var(--rab-gold-bright)' }}>
                          {fmtRp(compLineTotal(c))}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
                            onClick={() => removeComponentRow(idx)}
                            title="Hapus baris"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                      {sectionMismatch && (
                        <tr className={styles["rab-komp-row-warning"]}>
                          <td colSpan={8} className={styles["rab-komp-warning-cell"]}>
                            Master “{c.name}” bertipe <b>{sectionLabel(c.priceType)}</b>, baris ini <b>{sectionLabel(c.section)}</b>.
                            {" "}Pilih master bertipe {sectionLabel(c.section)}, atau ubah jenis baris menjadi {sectionLabel(c.priceType)}.
                          </td>
                        </tr>
                      )}
                      </Fragment>
                      );
                    })}
                  </tbody>
                </table>

                {editModal.bahanResults.length > 0 && (
                  <div className={styles["rab-komp-results"]}>
                    {editModal.bahanResults.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={styles["rab-komp-result-item"]}
                        onClick={() => pickBahan(p)}
                      >
                        <span>{p.name}</span>
                        <span style={{ opacity: 0.7 }}>
                          {p.workCategory?.code || 'GLOBAL'} · {p.type === "UPAH" ? "Jasa" : p.type === "ALAT" ? "Alat" : "Bahan"} · {p.unit} · {fmtRp(p.price)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '12px' }}>
                  <button
                    type="button"
                    className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
                    onClick={addComponentRow}
                  >
                    + Tambah Baris
                  </button>
                  <span className={styles["rab-form-hint"]} style={{ margin: 0 }}>
                    Modal ({(editModal.components || []).length} baris):{" "}
                    <strong>{fmtRp((editModal.components || []).reduce((s, c) => s + compLineTotal(c), 0))}</strong>
                                        {" "}· Harga jual: <strong>{fmtRp(
                                          (editModal.components || []).reduce((s, c) => s + compLineTotal(c), 0) *
                      (1 + (
                        (editModal.ohComponents || []).reduce((s, c) => s + (Number(c.percent) || 0), 0)
                      ) / 100)
                    )}</strong>
                  </span>
                </div>
              </div>
            )}

            <div className={styles["rab-modal-actions"]} style={{ marginTop: '24px' }}>
              <button className={styles["rab-btn"]} onClick={() => setEditModal(null)} type="button">Batal</button>
              {canSaveAsJob && editModal.pricingMode === "komponen" && (
                <button className={styles["rab-btn"]} onClick={openSaveAsJob} type="button" title="Simpan baris pekerjaan ini ke master HSPK agar bisa dipakai lagi nanti">Simpan sebagai Satuan Pekerjaan</button>
              )}
              <button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} onClick={handleSaveEdit} type="button">Simpan Perubahan</button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL BULK PRICE ================= */}
      {bulkPriceModal && (
        <div className={styles["rab-modal-overlay"]}>
          <div className={styles["rab-modal"]}>
            <h3>Ubah Harga Massal (Terpilih)</h3>
            <label className={styles["rab-form-label"]} style={{ marginTop: '16px' }}>Harga Baru (RAP Satuan)
              <input type="text" className={styles["rab-form-input"]} placeholder="Kosongkan jika tidak ingin ubah" value={formatInputNumber(bulkPriceModal.rapUnitPrice)} onChange={(e) => setBulkPriceModal({ ...bulkPriceModal, rapUnitPrice: parseInputNumber(e.target.value) })} />
            </label>
            <div className={styles["rab-po-target-group"]}>
              <span className={styles["rab-po-target-label"]}>
                Tujuan PO (Input Manual) {bulkPriceModal.rapUnitPrice !== "" ? "*" : "(opsional jika hanya ubah OVH)"}
              </span>
              <div className={styles["rab-po-target-grid"]}>
                <button
                  type="button"
                  className={[
                    styles["rab-po-target-card"],
                    bulkPriceModal.manualPoTarget === "MATERIAL" ? styles["active-material"] : "",
                  ].join(" ")}
                  onClick={() => setBulkPriceModal({ ...bulkPriceModal, manualPoTarget: "MATERIAL" })}
                >
                  <span className={styles["rab-po-target-title"]}>PO Material</span>
                  <span className={styles["rab-po-target-desc"]}>Masuk ke halaman PO Material.</span>
                </button>
                <button
                  type="button"
                  className={[
                    styles["rab-po-target-card"],
                    bulkPriceModal.manualPoTarget === "JASA" ? styles["active-jasa"] : "",
                  ].join(" ")}
                  onClick={() => setBulkPriceModal({ ...bulkPriceModal, manualPoTarget: "JASA" })}
                >
                  <span className={styles["rab-po-target-title"]}>PO Jasa</span>
                  <span className={styles["rab-po-target-desc"]}>Masuk ke PO Jasa → Join Opname Subcon.</span>
                </button>
              </div>
              {bulkPriceModal.manualPoTarget && bulkPriceModal.rapUnitPrice === "" && (
                <button
                  type="button"
                  className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
                  style={{ marginTop: "8px" }}
                  onClick={() => setBulkPriceModal({ ...bulkPriceModal, manualPoTarget: "" })}
                >
                  Reset pilihan tujuan PO
                </button>
              )}
            </div>
            <div className={styles["rab-oh-grid"]} style={{ marginTop: '16px' }}>
              <label className={styles["rab-form-label"]}>Operasional (%)
                <input type="number" step="0.01" className={styles["rab-form-input"]} placeholder="Kosongkan bila tidak diubah" value={bulkPriceModal.operationalPercent} onChange={(e) => setBulkPriceModal({ ...bulkPriceModal, operationalPercent: e.target.value })} />
              </label>
              <label className={styles["rab-form-label"]}>Waste Anggaran (%)
                <input type="number" step="0.01" className={styles["rab-form-input"]} placeholder="Kosongkan bila tidak diubah" value={bulkPriceModal.wastePercent} onChange={(e) => setBulkPriceModal({ ...bulkPriceModal, wastePercent: e.target.value })} />
              </label>
              <label className={styles["rab-form-label"]}>Laba / Profit (%)
                <input type="number" step="0.01" className={styles["rab-form-input"]} placeholder="Kosongkan bila tidak diubah" value={bulkPriceModal.profitPercent} onChange={(e) => setBulkPriceModal({ ...bulkPriceModal, profitPercent: e.target.value })} />
              </label>
            </div>
            <p className={styles["rab-form-hint"]}>
              Total OVH: <strong>{(
                (Number(bulkPriceModal.operationalPercent) || 0) +
                (Number(bulkPriceModal.wastePercent) || 0) +
                (Number(bulkPriceModal.profitPercent) || 0)
              ).toFixed(2)}%</strong> — kolom yang dikosongkan memakai nilai item masing-masing.
            </p>
            <div className={styles["rab-modal-actions"]} style={{ marginTop: '24px' }}>
              <button className={styles["rab-btn"]} onClick={() => setBulkPriceModal(null)}>Batal</button>
              <button className={[styles["rab-btn"], styles["rab-btn-primary"]].join(" ")} onClick={handleSaveBulkPrice}>Update Massal</button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL SINKRON HARGA MASTER → RAB ================= */}
      {syncModalOpen && (
        <RabSyncMasterModal
          projectId={projectId}
          onClose={() => setSyncModalOpen(false)}
          onApplied={refreshGroups}
        />
      )}

      {/* ================= MODAL BULK SWITCH AHSP ================= */}
      {bulkSwitchModal && (
        <div className={styles["rab-modal-overlay"]}>
          <div className={styles["rab-modal"]}>
            <h3>Suntik AHSP Massal (Terpilih)</h3>
            <div style={{ padding: '12px', background: '#1a1a1a', borderRadius: '6px', border: '1px solid #333', marginTop: '16px' }}>
              <label className={styles["rab-form-label"]}>Cari Master Pekerjaan
                <input className={styles["rab-form-input"]} placeholder="Ketik nama pekerjaan..." value={bulkSwitchModal.switchQuery} onChange={(e) => searchBulkSwitchJobs(e.target.value)} />
              </label>
              {bulkSwitchModal.switchResults.length > 0 && (
                <div className={styles["rab-job-results"]} style={{ marginTop: '12px' }}>
                  {bulkSwitchModal.switchResults.map((job) => (
                    <button
                      key={job.id}
                      type="button"
                      className={[styles["rab-job-result"], bulkSwitchModal.sourceJobId === job.id ? styles["rab-job-result-selected"] : ""].join(" ")}
                      onClick={() => setBulkSwitchModal((prev) => ({ ...prev, sourceJobId: job.id }))}
                      title={job.name}
                    >
                      <span className={styles["rab-job-code"]}>{job.reference || '—'}</span>
                      <span className={styles["rab-job-info"]}>
                        <b>{job.name}</b>
                        <small>
                          {job.workCategory?.code || job.discipline || 'TANPA KATEGORI'} · {job.paymentUnit || '-'} · Grade {job.grade || '-'} · {job.period}
                        </small>
                      </span>
                      {job.needsReview && <span className={styles["rab-job-flag"]}>perlu dicek</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className={styles["rab-oh-grid"]} style={{ marginTop: '16px' }}>
              <label className={styles["rab-form-label"]}>Operasional (%)
                <input type="number" step="0.01" className={styles["rab-form-input"]} placeholder="Kosongkan untuk pakai default" value={bulkSwitchModal.operationalPercent} onChange={(e) => setBulkSwitchModal({ ...bulkSwitchModal, operationalPercent: e.target.value })} />
              </label>
              <label className={styles["rab-form-label"]}>Waste Anggaran (%)
                <input type="number" step="0.01" className={styles["rab-form-input"]} placeholder="Kosongkan untuk pakai default" value={bulkSwitchModal.wastePercent} onChange={(e) => setBulkSwitchModal({ ...bulkSwitchModal, wastePercent: e.target.value })} />
              </label>
              <label className={styles["rab-form-label"]}>Laba / Profit (%)
                <input type="number" step="0.01" className={styles["rab-form-input"]} placeholder="Kosongkan untuk pakai default" value={bulkSwitchModal.profitPercent} onChange={(e) => setBulkSwitchModal({ ...bulkSwitchModal, profitPercent: e.target.value })} />
              </label>
            </div>
            <p className={styles["rab-form-hint"]}>
              Total OVH: <strong>{(
                (Number(bulkSwitchModal.operationalPercent) || 0) +
                (Number(bulkSwitchModal.wastePercent) || 0) +
                (Number(bulkSwitchModal.profitPercent) || 0)
              ).toFixed(2)}%</strong> — dikosongkan berarti memakai default Master AHSP / nilai item.
            </p>
            <div className={styles["rab-modal-actions"]} style={{ marginTop: '24px' }}>
              <button className={styles["rab-btn"]} onClick={() => setBulkSwitchModal(null)}>Batal</button>
              <button className={[styles["rab-btn"], styles["rab-btn-success"]].join(" ")} onClick={handleSaveBulkSwitch}>Suntik Massal</button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL SAPU JAGAT BY NAMA ================= */}
      {bulkNameModal && (
        <div className={styles["rab-modal-overlay"]}>
          <div className={styles["rab-modal"]}>
            <h3>Sapu Jagat: Update By Nama</h3>
            <label className={styles["rab-form-label"]} style={{ marginTop: '16px' }}>Nama Item (Harus Sama Persis)
              <input type="text" className={styles["rab-form-input"]} placeholder="Misal: Cat Dinding Dalam" value={bulkNameModal.name} onChange={(e) => setBulkNameModal({ ...bulkNameModal, name: e.target.value })} />
            </label>
            <label className={styles["rab-form-label"]} style={{ marginTop: '16px' }}>Harga Baru (RAP Satuan)
              <input type="text" className={styles["rab-form-input"]} value={formatInputNumber(bulkNameModal.rapUnitPrice)} onChange={(e) => setBulkNameModal({ ...bulkNameModal, rapUnitPrice: parseInputNumber(e.target.value) })} />
            </label>
            <div className={styles["rab-modal-actions"]} style={{ marginTop: '24px' }}>
              <button className={styles["rab-btn"]} onClick={() => setBulkNameModal(null)}>Batal</button>
              <button className={[styles["rab-btn"], styles["rab-btn-danger"]].join(" ")} onClick={handleSaveBulkName}>Eksekusi Sapu Jagat</button>
            </div>
          </div>
        </div>
      )}

      <BvRabHistoryPanel
        projectId={projectId}
        module="RAB"
        open={historyOpen && !isRabLocked}
        onClose={() => setHistoryOpen(false)}
        onUndone={() => refreshGroups()}
      />

    </div>
  );
};

// ==========================================================
// GROUP NODE & ITEMS TABLE
// ==========================================================
// ==========================================================
// HELPERS
// ==========================================================
function getItemSource(item) {
  if (item.isByOwner) return { key: "owner", label: "By Owner" };
  if (item.isStip) return { key: "stip", label: "Stip" };
  if ((item.componentCount || 0) > 0 || (Array.isArray(item.components) && item.components.length > 0)) {
    return { key: "komp", label: "Komponen" };
  }
  if (item.sourceJobTypeId) return { key: "ahsp", label: "AHSP" };
  return { key: "manual", label: "Manual" };
}

function getItemRef(item, source) {
  if (source.key === "ahsp") {
    const ref = item.sourceJobType?.reference || item.reference;
    const sourceLabel = item.workCategory?.code || item.discipline || 'kategori dinamis';
    if (ref) return `AHSP ${ref} · ${sourceLabel}${item.grade ? ` · Grade ${item.grade}` : ""}`;
  }
  if (source.key === "manual" && item.reference) return `Ref: ${item.reference}`;
  if (source.key === "komp") return "Rincian bahan & alat manual";
  if (source.key === "manual") return "Harga diisi manual";
  if (source.key === "owner") return "Pekerjaan oleh owner";
  if (source.key === "stip") return "Pekerjaan sesuai stipulasi";
  return "";
}

function renderNumber(item, idx, parentNum, isParent) {
  if (isParent) return String(idx + 1);
  return `${parentNum}.${idx + 1}`;
}

function RabGroupNode({
  group,
  depth,
  sumGroupRecursive,
  onDeleteGroup,
  onEditItem,
  onDeleteItem,
  onViewGroup,
  onViewItem,
  onUpdateOverhead,
  onUpdateOhComponent,
  onSaveOhDraft,
  ohDrafts,
  setOhDrafts,
  onSaveSpec,
  specDrafts,
  setSpecDrafts,
  ohDefinitions,
  onShowOhDetail,
  canEditRap,
  canEditOverhead,
  budgetMode,
  isSuperAdmin,
  selectedItemIds,
  onToggleSelect,
}) {
  const subtotal = sumGroupRecursive(group);
  const groupRef = group.reference || group.name;
  const childRows = (group.items || []).filter((it) => !it.parentId);

  return (
    <div className={styles["rab-group-block"]} style={{ marginLeft: depth > 0 ? 18 : 0 }}>
      <div className={styles["rab-group-hdr"]}>
        {group.reference && <span className={styles["rab-group-ref"]}>{group.reference}</span>}
        <span className={styles["rab-group-name"]}>{group.name}</span>
        {!group.workCategory?.code && group.discipline && group.discipline !== "GENERAL" && (
          <span className={styles["rab-group-discipline"]} style={{ background: DISCIPLINE_BADGE[group.discipline] || "#666", color: "#fff" }}>
            {group.discipline}
          </span>
        )}
        {group.workCategory?.code && group.workCategory?.code !== 'GENERAL' && (
          <span className={styles["rab-group-discipline"]} style={{ background: DISCIPLINE_BADGE[group.workCategory?.code] || "#666", color: "#fff" }}>
            {group.workCategory.code}
          </span>
        )}
        <span className={styles["rab-group-subtotal"]}>{fmtRp(subtotal)}</span>
        {onViewGroup && (
          <button className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")} onClick={() => onViewGroup(group)} type="button" title="Lihat data group">
            <Eye size={14} />
          </button>
        )}
        {onDeleteGroup && (
          <button className={[styles["rab-btn"], styles["rab-btn-small"], styles["rab-btn-danger"]].join(" ")} onClick={() => onDeleteGroup(group.id)} type="button" title="Hapus group">
            <Trash2 size={14} />
          </button>
        )}
      </div>
      {(group.items || []).length > 0 && (
        <RabItemsTable
          items={group.items || []}
          parentNum={group.reference || "1"}
          onEdit={onEditItem}
          onDelete={onDeleteItem}
          onViewItem={onViewItem}
          onUpdateOverhead={onUpdateOverhead}
          onUpdateOhComponent={onUpdateOhComponent}
          onSaveOhDraft={onSaveOhDraft}
          ohDrafts={ohDrafts}
          setOhDrafts={setOhDrafts}
          onSaveSpec={onSaveSpec}
          specDrafts={specDrafts}
          setSpecDrafts={setSpecDrafts}
          ohDefinitions={ohDefinitions}
          onShowOhDetail={onShowOhDetail}
          canEditRap={canEditRap}
          canEditOverhead={canEditOverhead}
          budgetMode={budgetMode}
          isSuperAdmin={isSuperAdmin}
          selectedItemIds={selectedItemIds}
          onToggleSelect={onToggleSelect}
          visibleAllItems={[]}
          onToggleAll={() => {}}
        />
      )}
      {(group.children || []).map((child) => (
        <RabGroupNode
          key={child.id}
          group={child}
          depth={depth + 1}
          sumGroupRecursive={sumGroupRecursive}
          onDeleteGroup={onDeleteGroup}
          onEditItem={onEditItem}
          onDeleteItem={onDeleteItem}
          onViewGroup={onViewGroup}
          onViewItem={onViewItem}
          onUpdateOverhead={onUpdateOverhead}
          onUpdateOhComponent={onUpdateOhComponent}
          onSaveOhDraft={onSaveOhDraft}
          ohDrafts={ohDrafts}
          setOhDrafts={setOhDrafts}
          onSaveSpec={onSaveSpec}
          specDrafts={specDrafts}
          setSpecDrafts={setSpecDrafts}
          ohDefinitions={ohDefinitions}
          onShowOhDetail={onShowOhDetail}
          canEditRap={canEditRap}
          canEditOverhead={canEditOverhead}
          budgetMode={budgetMode}
          isSuperAdmin={isSuperAdmin}
          selectedItemIds={selectedItemIds}
          onToggleSelect={onToggleSelect}
        />
      ))}
    </div>
  );
}

function RabItemsTable({ items, parentNum, onEdit, onDelete, onViewItem, onUpdateOverhead, onUpdateOhComponent, onSaveOhDraft, ohDrafts, setOhDrafts, onSaveSpec, specDrafts, setSpecDrafts, ohDefinitions, onShowOhDetail, canEditRap, canEditOverhead, budgetMode, isSuperAdmin, selectedItemIds, onToggleSelect, visibleAllItems, onToggleAll }) {
  const parents = (items || []).filter((it) => !it.parentId);
  const childrenByParent = useMemo(() => {
    const map = new Map();
    for (const it of items || []) {
      if (it.parentId) {
        if (!map.has(it.parentId)) map.set(it.parentId, []);
        map.get(it.parentId).push(it);
      }
    }
    return map;
  }, [items]);

  const dynamicOhComponents = useMemo(() => (
    Array.isArray(ohDefinitions)
      ? ohDefinitions
      : (() => {
          const seen = new Map();
          for (const item of items || []) {
            for (const component of Array.isArray(item.ohDefinitions) ? item.ohDefinitions : []) {
              if (!seen.has(component.id)) seen.set(component.id, { id: component.id, name: component.name, kind: component.kind });
            }
          }
          return [...seen.values()];
        })()
  ), [ohDefinitions, items]);
  const rowOhComponents = (item) => {
    const values = new Map((Array.isArray(item?.ohComponents) ? item.ohComponents : []).map((component) => [component.id, component]));
    return dynamicOhComponents.map((definition) => ({
      ...definition,
      percent: Number(values.get(definition.id)?.percent ?? 0),
    }));
  };

  const renderRow = (item, idx, isParent = false, hasChildren = false) => {
      const source = getItemSource(item);
                const rowHasDraft = Boolean(ohDrafts[item.id] && Object.keys(ohDrafts[item.id]).length);
                const rowClass = [
                  selectedItemIds.includes(item.id) ? styles["rab-row-selected"] : "",
                  rowHasDraft ? styles["rab-row-draft"] : "",
                  isParent ? styles["rab-parent-row"] : styles["rab-child-row"],
                  // Hanya baris header/induk (punya anak atau header-only) yang
                  // menyembunyikan label sumber harga. Baris tunggal tingkat atas
                  // (tanpa anak) tetap wajib menampilkan label Manual/Komponen.
                  (hasChildren || item.isHeaderOnly) ? styles["rab-header-row"] : "",
        !item.isByOwner && !item.isStip && Number(item.rapUnitPrice || 0) <= 0 && !hasChildren ? styles["rab-unfilled"] : "",
      ].filter(Boolean).join(" ");

      // Mode RAB Selling untuk OWNER: kolom RAP & RAB tampil berdampingan;
      // lever edit utama adalah Overhead (%) yang sudah memperbarui RAB otomatis.
      const isSellingMode = budgetMode === "rab" && isSuperAdmin; // prop = izin harga jual
      const rapUnit = item.rapUnitPrice;
      const rapTotal = item.rapTotalPrice;
      const rabUnit = item.rabUnitPrice;
      const rabTotal = item.rabTotalPrice;
      const unitPriceDisplay = isSellingMode ? rabUnit : rapUnit;
      const totalPriceDisplay = isSellingMode ? rabTotal : rapTotal;
      const emptyPrice = Number(unitPriceDisplay || 0) <= 0 && !item.isByOwner && !item.isStip && !hasChildren;
      const itemRef = !hasChildren ? getItemRef(item, source) : "Header / Sub-Group";
      const itemNumber = renderNumber(item, idx, parentNum, isParent);
      const classification = getWorkClassificationLabel(item);
      const subcategoryLabel = hasChildren ? '' : classification.subcategory;

    return (
      <tr key={item.id} className={rowClass}>
        <td style={{ textAlign: "center" }}>
          {!hasChildren && (
            <input
              type="checkbox"
              className={styles["rab-checkbox"]}
              checked={selectedItemIds.includes(item.id)}
              onChange={() => onToggleSelect(item.id)}
            />
          )}
        </td>
        <td className={styles["rab-mono"]}>{renderNumber(item, idx, parentNum, isParent)}</td>
        <td>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <span className={styles["rab-item-name"]}>{item.name}</span>
          </div>
        </td>
        <td>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
            {(!hasChildren || (item.componentCount || 0) > 0 || (Array.isArray(item.components) && item.components.length > 0)) && (
              <span className={[styles["rab-src"], styles[source.key]].join(" ")}>{source.label}</span>
            )}
            {!hasChildren && source.key === "manual" && !item.isByOwner && !item.isStip && (() => {
              const effectiveTarget =
                item.manualPoTarget === "JASA"
                  ? "JASA"
                  : item.manualPoTarget === "MATERIAL"
                    ? "MATERIAL"
                    : ["UPAH", "JASA"].includes(String(item.category || "").toUpperCase())
                      ? "JASA"
                      : "LEGACY_MATERIAL";
              if (effectiveTarget === "JASA") {
                return (
                  <span className={[styles["rab-po-badge"], styles["jasa"]].join(" ")} title="Masuk ke PO Jasa saat dikirim ke Finance">
                    PO Jasa
                  </span>
                );
              }
              if (effectiveTarget === "MATERIAL") {
                return (
                  <span className={[styles["rab-po-badge"], styles["material"]].join(" ")} title="Masuk ke PO Material saat dikirim ke Finance">
                    PO Material
                  </span>
                );
              }
              return (
                <span className={[styles["rab-po-badge"], styles["legacy"]].join(" ")} title="Item manual lama: default masuk PO Material, wajib pilih ulang saat diedit">
                  PO Material (Default)
                </span>
              );
            })()}
            {!hasChildren && item.hasActivePo && (
              <span
                className={[styles["rab-po-badge"], styles["active-po"]].join(" ")}
                title={`Terkunci karena ada PO/SPK aktif: ${[...(item.activePoNumbers || []), ...(item.activeSpkNumbers || [])].join(", ")}`}
              >
                PO Aktif
              </span>
            )}
            {item.workCategory?.code && item.workCategory?.code !== 'GENERAL' && (
              <span className={styles["rab-group-discipline"]} style={{ background: DISCIPLINE_BADGE[item.workCategory?.code] || "#666", color: "#fff" }}>
                {item.workCategory.code}
              </span>
            )}
            {item.discipline && item.discipline !== "GENERAL" && !item.workCategory?.code && (
              <span className={styles["rab-group-discipline"]} style={{ background: DISCIPLINE_BADGE[item.discipline] || "#666", color: "#fff" }}>
                {item.discipline}
              </span>
            )}
          </div>
        </td>
        <td className={styles["rab-spec-cell"]}>
          {!hasChildren && !item.isHeaderOnly && (() => {
            const draft = specDrafts?.[item.id];
            const value = draft !== undefined ? draft : (item.specification || "");
            return (
              <>
                <textarea
                  className={styles["rab-spec-input"]}
                  rows={1}
                  title={value}
                  value={value}
                  placeholder={onSaveSpec ? "Tulis spesifikasi..." : "Belum ada spesifikasi"}
                  maxLength={500}
                  disabled={!onSaveSpec}
                  onChange={(event) => setSpecDrafts((drafts) => ({ ...drafts, [item.id]: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setSpecDrafts((drafts) => {
                        const copy = { ...drafts };
                        delete copy[item.id];
                        return copy;
                      });
                    }
                  }}
                />
              </>
            );
          })()}
        </td>
        <td>{subcategoryLabel}</td>
        <td>
          {!hasChildren && emptyPrice && <span className={styles["rab-unfilled-tag"]}>BELUM DIISI</span>}
        </td>
        <td>{hasChildren ? "" : item.paymentUnit}</td>
        <td className={styles["rab-mono"]}>{item.volume != null && !hasChildren ? Number(item.volume).toFixed(2) : ""}</td>
        {isSellingMode && (
          <>
            <td className={styles["rab-mono"]}>{hasChildren ? "" : fmtRp(rapUnit)}</td>
            <td className={styles["rab-mono"]}>{hasChildren ? "" : fmtRp(rapTotal)}</td>
          </>
        )}
        {isSellingMode && (
          <>
            {dynamicOhComponents.map((component) => {
              const current = rowOhComponents(item).find((c) => c.id === component.id);
              const itemDraft = ohDrafts[item.id] || {};
              const draftValue = itemDraft[component.id];
              const savedPercent = Number(current?.percent || 0);
              return (
                <td key={component.id} className={[styles["rab-mono"], styles["rab-oh-cell"]].join(" ")}>
                  {!hasChildren && (
                    canEditOverhead && onSaveOhDraft ? (
                      <input
                        className={styles["rab-oh-inline-input"]}
                        type="number"
                        min="0"
                        max="1000"
                        step="0.01"
                        value={draftValue !== undefined ? draftValue : savedPercent}
                        key={`${item.id}-${component.id}-${savedPercent}`}
                        aria-label={`${component.name} (%) untuk ${item.name}`}
                        title={`${component.name} (%) — perubahan ditahan, klik Simpan di kolom OVH untuk menyimpan`}
                        onChange={(e) => {
                          setOhDrafts((prev) => ({
                            ...prev,
                            [item.id]: { ...(prev[item.id] || {}), [component.id]: e.target.value },
                          }));
                        }}
                      />
                    ) : `${savedPercent.toFixed(2)}%`
                  )}
                </td>
              );
            })}
            <td className={[styles["rab-mono"], styles["rab-oh-cell"]].join(" ")}>
              {!hasChildren && (
                <div className={styles["rab-oh-inline"]}>
                  <strong>{Number(item.overheadPercent ?? item.overhead ?? 0).toFixed(2)}%</strong>
                  <button
                    className={styles["rab-oh-detail"]}
                    title="Lihat rincian OVH"
                    onClick={() => onShowOhDetail && onShowOhDetail(item, itemNumber)}
                    type="button"
                  >
                    <Info size={12} />
                  </button>
                </div>
              )}
              {!hasChildren && canEditOverhead && onSaveOhDraft && ohDrafts[item.id] && (() => {
                const draftPct = rowOhComponents(item).reduce((sum, component) => {
                  const raw = ohDrafts[item.id]?.[component.id];
                  const value = raw !== undefined && raw !== "" && raw !== null ? Number(raw) : Number(component.percent || 0);
                  return sum + (Number.isFinite(value) ? value : 0);
                }, 0);
                const draftRabUnit = Number(item.rapUnitPrice || 0) * (1 + draftPct / 100);
                const currentRabUnit = Number(item.rabUnitPrice || 0);
                if (draftRabUnit === currentRabUnit) return null;
                return (
                  <span className={styles["rab-oh-preview"]}>
                    Preview RAB: {fmtRp(draftRabUnit)}
                  </span>
                );
              })()}
            </td>
          </>
        )}
        <td className={[styles["rab-mono"], emptyPrice ? styles["rab-empty-price"] : ""].join(" ")}>
          {hasChildren ? "" : emptyPrice ? "-" : fmtRp(unitPriceDisplay)}
        </td>
        <td className={styles["rab-mono"]}>{hasChildren ? "" : fmtRp(totalPriceDisplay)}</td>
        {isSellingMode && (
          <td className={styles["rab-mono"]}>
            {hasChildren ? "" : fmtRp(Number(item.rabTotalPrice || 0) - Number(item.rapTotalPrice || 0))}
          </td>
        )}
        <td className={styles["rab-row-actions"]}>
          {onViewItem && !hasChildren && (
            <button
              className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
              onClick={() => onViewItem(item, itemNumber)}
              type="button"
              title="Lihat detail baris"
            >
              <Eye size={14} />
            </button>
          )}
          {onEdit && !hasChildren && (
            <button
              className={[styles["rab-btn"], styles["rab-btn-small"]].join(" ")}
              style={item.hasActivePo ? { opacity: 0.45 } : undefined}
              onClick={() => onEdit(item, itemNumber)}
              type="button"
              title={item.hasActivePo ? "Terkunci: sudah ada PO/SPK aktif" : (isSellingMode ? "Edit RAB" : "Edit")}
            >
              <Pencil size={14} />
            </button>
          )}
          {onDelete && (
            <button
              className={[styles["rab-btn"], styles["rab-btn-small"], styles["rab-btn-danger"]].join(" ")}
              style={item.hasActivePo ? { opacity: 0.45 } : undefined}
              onClick={() => onDelete(item.id)}
              type="button"
              title={item.hasActivePo ? "Terkunci: sudah ada PO/SPK aktif" : "Hapus"}
            >
              <Trash2 size={14} />
            </button>
          )}
        </td>
      </tr>
    );
  };

  return (
    <table className={styles["rab-items-table"]}>
      <thead>
        <tr>
          <th style={{ width: "36px", textAlign: "center" }}>✓</th>
          <th style={{ width: "55px", textAlign: "center" }}>No</th>
          <th style={{ width: "23%" }}>Uraian Pekerjaan</th>
          <th style={{ width: "8%" }}>Kategori</th>
          <th style={{ width: "240px" }}>Spesifikasi</th>
          <th style={{ width: "10%" }}>Subkategori</th>
          <th style={{ width: "8%" }}>Status</th>
          <th style={{ width: "7%" }}>Sat</th>
          <th style={{ width: "7%" }}>Vol</th>
          {budgetMode === "rab" && isSuperAdmin && (
            <>
              <th style={{ width: "10%" }}>RAP Satuan</th>
              <th style={{ width: "10%" }}>RAP Total</th>
              {dynamicOhComponents.map((component) => (
                <th key={component.id} style={{ width: "9%" }} title={component.name}>{component.name} %</th>
              ))}
              <th style={{ width: "8%" }} title="Total semua komponen OH">OVH %</th>
            </>
          )}
          <th style={{ width: "10%" }}>{budgetMode === "rab" && isSuperAdmin ? "RAB Satuan" : "RAP Satuan"}</th>
          <th style={{ width: "10%" }}>{budgetMode === "rab" && isSuperAdmin ? "RAB Total" : "RAP Total"}</th>
          {budgetMode === "rab" && isSuperAdmin && <th style={{ width: "8%" }} title="Selisih RAB - RAP = semua komponen OH">Total OVH</th>}
          <th style={{ width: "60px" }}></th>
        </tr>
      </thead>
      <tbody>
        {parents.map((item, idx) => {
          const childItems = childrenByParent.get(item.id) || [];
          return (
            <Fragment key={item.id}>
              {renderRow(item, idx, true, childItems.length > 0)}
              {childItems.map((child, cidx) => renderRow(child, cidx, false, false))}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

export default RabBudgeting;
