import { useEffect, useMemo, useState } from 'react';
import { Download, Eye, FileText, Plus, RefreshCw, Save, Send, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import { toast, confirmDialog } from '../components/ToastHost';
import ProjectSelector from '../components/ProjectSelector';
import { useProjects } from '../hooks/useProjects';
import { spkService } from '../services/spkService';
import glBankService from '../services/glBankService';
import {
  buildSpkPartyPayload,
  createClientPartyForm,
  createSubconPartyForm,
  mapContractPartiesToForm,
  mapSubconPartiesToForm,
  validateClientPartyForm,
  validateClientSchedule,
  validateSubconPartyForm,
} from '../utils/spkPartyForm';
import {
  rebalanceOnDpChange,
  rebalanceOnRemoveTerm,
  rebalanceOnRetentionChange,
  rebalanceOnTermPercentChange,
  rebalanceTermsToTarget,
} from '../utils/spkPaymentBalance';
import '../styles/SpkPage.css';

const money = (value) => `Rp ${Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 0 })}`;
const numberValue = (value) => Number(String(value ?? '').replace(/[^0-9.-]/g, '')) || 0;
// Input uang: simpan digit mentah, tampilkan dengan titik ribuan (id-ID).
const formatRupiahInput = (digits) => {
  const clean = String(digits ?? '').replace(/\D/g, '');
  if (!clean) return '';
  return Number(clean).toLocaleString('id-ID');
};
const itemContractTotal = (item) => {
  const rabTotal = numberValue(item?.rabTotalPrice);
  return rabTotal > 0 ? rabTotal : numberValue(item?.rapTotalPrice);
};
const dateInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};

let termSeq = 0;
const newTerm = (index = 0) => ({
  // id tetap: dipakai sebagai React key. Key tidak boleh ikut berubah saat
  // mengetik, kalau tidak input kehilangan fokus tiap 1 huruf.
  id: `term-${Date.now().toString(36)}-${(termSeq += 1)}`,
  label: `Termin ${index + 1}`,
  percent: index === 0 ? 100 : 0,
  amount: 0,
  dueDescription: '',
  milestone: '',
});

export default function SpkPage({ initialProjectId = null, type: initialType = 'CLIENT' }) {
  const { projects, loading: projectsLoading } = useProjects();
  const [projectId, setProjectId] = useState(initialProjectId || '');
  const [source, setSource] = useState(null);
  const [project, setProject] = useState(null);
  const [contracts, setContracts] = useState([]);
  const [selectedItemIds, setSelectedItemIds] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [subCategoryFilter, setSubCategoryFilter] = useState('ALL');
  const [type, setType] = useState(initialType === 'SUBCON' ? 'SUBCON' : 'CLIENT');
  const [dpMode, setDpMode] = useState('PERCENT'); // PERCENT | NOMINAL (SUBCON)
  const [dpInput, setDpInput] = useState('');
  const [retentionPercent, setRetentionPercent] = useState(0);
  const [terms, setTerms] = useState([newTerm(0)]);
  const [subconPartyName, setSubconPartyName] = useState('');
  const [subconParties, setSubconParties] = useState(() => createSubconPartyForm());
  const [clientParties, setClientParties] = useState(() => createClientPartyForm());
  const [workDurationDays, setWorkDurationDays] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [notes, setNotes] = useState('');
  // Rekening pembayaran (Pasal 3) diambil dari MasterRekeningBank.
  const [bankAccounts, setBankAccounts] = useState([]);
  const [selectedBankId, setSelectedBankId] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  // Diskon (Rp) + nilai kontrak manual. Kosong = otomatis (pembulatan ribuan).
  const [discountInput, setDiscountInput] = useState('');
  const [discountMode, setDiscountMode] = useState('NOMINAL'); // NOMINAL | PERCENT
  const [contractValueInput, setContractValueInput] = useState('');
  const [cancelModal, setCancelModal] = useState(null); // { contract, reason, confirmed, submitting }
  const [textModal, setTextModal] = useState(null); // { contract, loading, saving, editable, blocks, placeholders }

  // Master rekening bank untuk Pasal 3 (hanya dipakai SPK Client).
  useEffect(() => {
    let cancelled = false;
    glBankService.getRekeningBank({ activeOnly: '1' })
      .then((res) => {
        if (cancelled) return;
        const rows = Array.isArray(res?.data) ? res.data : [];
        setBankAccounts(rows);
        setSelectedBankId((current) => current || (rows.find((row) => row.isDefault)?.id || rows[0]?.id || ''));
      })
      .catch(() => {
        if (!cancelled) setBankAccounts([]);
      });
    return () => { cancelled = true; };
  }, []);

  const selectedBank = useMemo(
    () => bankAccounts.find((row) => row.id === selectedBankId) || null,
    [bankAccounts, selectedBankId],
  );

  const bankDataPayload = useMemo(() => {
    if (!selectedBank) return {};
    return {
      rekeningId: selectedBank.id,
      bankName: selectedBank.namaBank || '',
      accountNumber: selectedBank.nomorRekening || '',
      accountName: selectedBank.namaRekening || '',
    };
  }, [selectedBank]);

  const selectedValue = useMemo(() => Math.round((source?.items || [])
    .filter((item) => selectedItemIds.includes(item.id))
    .reduce((sum, item) => sum + itemContractTotal(item), 0)), [source, selectedItemIds]);

  // Nilai kontrak: harga penawaran - diskon -> dibulatkan ke ribuan -> boleh
  // direvisi manual lewat input (contractValueInput).
  const discountPercentValue = Math.min(100, Math.max(0, Number(String(discountInput || '0').replace(',', '.')) || 0));
  const discountAmount = discountMode === 'PERCENT'
    ? Math.max(0, Math.round((selectedValue * discountPercentValue) / 100))
    : Math.max(0, Math.round(numberValue(discountInput)));
  const netContractValue = Math.max(0, selectedValue - discountAmount);
  const roundedContractValue = Math.round(netContractValue / 1000) * 1000;
  const contractValue = contractValueInput === ''
    ? roundedContractValue
    : Math.max(0, Math.round(numberValue(contractValueInput)));
  const categoryOptions = useMemo(() => [...new Set((source?.items || [])
    .map((item) => item.categoryLabel)
    .filter(Boolean))].sort(), [source]);
  const subCategoryOptions = useMemo(() => [...new Set((source?.items || [])
    .filter((item) => categoryFilter === 'ALL' || item.categoryLabel === categoryFilter)
    .map((item) => item.subCategoryLabel)
    .filter(Boolean))].sort(), [source, categoryFilter]);
  const filteredSourceItems = useMemo(() => (source?.items || []).filter((item) =>
    (categoryFilter === 'ALL' || item.categoryLabel === categoryFilter)
    && (subCategoryFilter === 'ALL' || item.subCategoryLabel === subCategoryFilter)),
  [source, categoryFilter, subCategoryFilter]);
  const dpPercentValue = useMemo(() => {
    if (type !== 'SUBCON') return 0;
    if (dpMode === 'PERCENT') {
      return Math.min(100, Math.max(0, Number(String(dpInput || '0').replace(',', '.')) || 0));
    }
    const nom = Math.min(contractValue, Math.max(0, Math.round(numberValue(dpInput))));
    return contractValue > 0 ? Math.round((nom / contractValue) * 10000) / 100 : 0;
  }, [type, dpMode, dpInput, contractValue]);

  const dpAmount = useMemo(() => {
    if (type !== 'SUBCON') return 0;
    if (dpMode === 'PERCENT') {
      return Math.max(0, Math.round((contractValue * dpPercentValue) / 100));
    }
    return Math.min(contractValue, Math.max(0, Math.round(numberValue(dpInput))));
  }, [type, dpMode, dpInput, contractValue, dpPercentValue]);

  const termsPercent = terms.reduce((sum, term) => sum + numberValue(term.percent), 0);
  const termsAmountSum = terms.reduce((sum, term) => sum + Math.round(contractValue * numberValue(term.percent) / 100), 0);
  const totalPercent = dpPercentValue + termsPercent + numberValue(retentionPercent);
  const retentionAmount = Math.round(contractValue * numberValue(retentionPercent) / 100);
  const selectedItemsCount = selectedItemIds.length;
  const sourceItemsCount = source?.items?.length || 0;
  const selectedProjectName = project?.displayName || project?.name || 'Project belum dipilih';
  const selectedProjectLocation = project?.location || clientParties.secondParty.address || 'Lokasi project belum tersedia';
  const partyReady = type === 'CLIENT'
    ? validateClientPartyForm(clientParties).length === 0
    : validateSubconPartyForm(subconParties).length === 0;
  // Jadwal wajib di kedua tipe: Pasal 2 SPK Subcon juga memakai durasi + tanggal.
  const scheduleReady = validateClientSchedule({ workDurationDays, startDate, endDate }).length === 0;
  const paymentReady =
    Math.abs(totalPercent - 100) <= 0.05 ||
    (contractValue > 0 && Math.abs(dpAmount + termsAmountSum + retentionAmount - contractValue) <= 10);

  const handleCategoryFilterChange = (value) => {
    setCategoryFilter(value);
    setSubCategoryFilter('ALL');
    // Filter Subcon adalah scope pemilihan. Ganti scope = mulai pilih ulang.
    if (type === 'SUBCON') setSelectedItemIds([]);
  };

  const handleSubCategoryFilterChange = (value) => {
    setSubCategoryFilter(value);
    // Jangan bawa centang dari sub/kategori sebelumnya ke SPK baru.
    if (type === 'SUBCON') setSelectedItemIds([]);
  };

  const toggleAllItems = () => {
    const visibleIds = filteredSourceItems.filter((item) => !item.locked).map((item) => item.id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedItemIds.includes(id));
    setSelectedItemIds((current) => allVisibleSelected
      ? current.filter((id) => !visibleIds.includes(id))
      : [...new Set([...current, ...visibleIds])]);
  };

  const loadProjectData = async (id = projectId) => {
    if (!id) {
      setSource(null);
      setProject(null);
      setContracts([]);
      setSelectedItemIds([]);
      return;
    }
    setLoading(true);
    try {
      const sourceRequest = type === 'SUBCON'
        ? spkService.getPoJasaSource(id)
        : spkService.getRabSource(id);
      const [nextSource, nextContracts] = await Promise.all([
        sourceRequest,
        spkService.getByProjectId(id),
      ]);
      setSource(nextSource);
      setContracts(nextContracts.contracts || []);
      const loadedProject = nextContracts.project || nextSource.project || null;
      setProject(loadedProject);
      if (!editingId) {
        if (type === 'CLIENT') setClientParties(createClientPartyForm(loadedProject));
        else setSubconParties(createSubconPartyForm(loadedProject));
      }
      // Item yang sudah dipakai SPK subcon aktif tidak ikut terpilih otomatis.
      setSelectedItemIds((nextSource.items || []).filter((item) => !item.locked).map((item) => item.id));
    } catch (error) {
      toast.error(error.message || 'Gagal memuat sumber RAB/SPK.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Halaman SPK dipisah per tipe: prop `type` adalah sumber kebenaran.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setType(initialType === 'SUBCON' ? 'SUBCON' : 'CLIENT');
  }, [initialType]);

  useEffect(() => {
    // Existing page lifecycle: mirror an externally selected project.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (initialProjectId) setProjectId(initialProjectId);
  }, [initialProjectId]);

  useEffect(() => {
    // Existing page lifecycle: load when the selected project changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (projectId) loadProjectData(projectId);
  // loadProjectData is intentionally scoped to the selected project.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    // Existing page lifecycle: recalculate derived term amounts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTerms((current) => current.map((term) => ({
      ...term,
      amount: Math.round(contractValue * numberValue(term.percent) / 100),
    })));
  }, [contractValue]);

  const syncDpInputFromPercent = (nextDpPct) => {
    const pct = Math.min(100, Math.max(0, Math.round(numberValue(nextDpPct) * 100) / 100));
    if (dpMode === 'PERCENT') {
      setDpInput(pct > 0 ? String(pct) : '');
    } else {
      const nom = Math.round((contractValue * pct) / 100);
      setDpInput(nom > 0 ? String(nom) : '');
    }
  };

  const updateTerm = (index, field, value) => {
    if (field !== 'percent') {
      setTerms((current) => current.map((term, termIndex) => (
        termIndex === index ? { ...term, [field]: value } : term
      )));
      return;
    }
    const res = rebalanceOnTermPercentChange({
      terms,
      index,
      rawValue: value,
      dpPercent: dpPercentValue,
      retentionPercent,
      contractValue,
      allowDp: type === 'SUBCON',
    });
    setTerms(res.terms);
    if (res.dpChanged && type === 'SUBCON') {
      syncDpInputFromPercent(res.dpPercent);
    }
    if (res.retentionChanged) {
      setRetentionPercent(res.retentionPercent);
    }
  };

  // Tanggal selesai = tanggal mulai + (durasi - 1) hari kalender.
  // Inklusif: mulai 1 Jan + 10 hari -> selesai 10 Jan.
  const syncEndDate = (nextStart, nextDuration) => {
    const duration = numberValue(nextDuration);
    if (!nextStart || duration < 1) return;
    const start = new Date(`${nextStart}T00:00:00`);
    if (Number.isNaN(start.getTime())) return;
    start.setDate(start.getDate() + (Math.round(duration) - 1));
    const year = start.getFullYear();
    const month = String(start.getMonth() + 1).padStart(2, '0');
    const day = String(start.getDate()).padStart(2, '0');
    setEndDate(`${year}-${month}-${day}`);
  };

  const handleStartDateChange = (value) => {
    setStartDate(value);
    syncEndDate(value, workDurationDays);
  };

  const handleDurationChange = (value) => {
    setWorkDurationDays(value);
    syncEndDate(startDate, value);
  };

  // Tukar mode diskon tanpa mengubah nominal diskonnya.
  const toggleDiscountMode = () => {
    if (discountMode === 'NOMINAL') {
      const percent = selectedValue > 0 ? (discountAmount / selectedValue) * 100 : 0;
      setDiscountMode('PERCENT');
      setDiscountInput(percent > 0 ? String(Math.round(percent * 100) / 100) : '');
    } else {
      setDiscountMode('NOMINAL');
      setDiscountInput(discountAmount > 0 ? String(discountAmount) : '');
    }
  };

  const toggleDpMode = () => {
    if (dpMode === 'NOMINAL') {
      const percent = contractValue > 0 ? (dpAmount / contractValue) * 100 : 0;
      setDpMode('PERCENT');
      setDpInput(percent > 0 ? String(Math.round(percent * 100) / 100) : '');
    } else {
      setDpMode('NOMINAL');
      setDpInput(dpAmount > 0 ? String(dpAmount) : '');
    }
  };

  const handleDpInputChange = (raw) => {
    let nextInput = '';
    let nextDpPercent = 0;
    if (dpMode === 'PERCENT') {
      const clean = raw.replace(/[^\d.,]/g, '').replace(',', '.');
      const parts = clean.split('.');
      nextInput = parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}` : clean;
      const parsed = parseFloat(nextInput);
      if (Number.isFinite(parsed) && parsed > 100) {
        nextInput = '100';
        nextDpPercent = 100;
      } else {
        nextDpPercent = Math.min(100, Math.max(0, parsed || 0));
      }
    } else {
      const digits = raw.replace(/\D/g, '');
      const rawNom = Math.max(0, Math.round(numberValue(digits)));
      const clampedNom = contractValue > 0 ? Math.min(contractValue, rawNom) : rawNom;
      nextInput = digits === '' ? '' : String(clampedNom);
      nextDpPercent = contractValue > 0 ? Math.round((clampedNom / contractValue) * 10000) / 100 : 0;
    }
    const res = rebalanceOnDpChange({
      terms,
      nextDpPercent,
      retentionPercent,
      contractValue,
    });
    setDpInput(nextInput);
    setTerms(res.terms);
    if (res.retentionChanged) {
      setRetentionPercent(res.retentionPercent);
    }
  };

  const updateRetention = (value) => {
    const isBlank = String(value ?? '').trim() === '';
    const rawNum = isBlank ? 0 : numberValue(value);
    const clampedNum = Math.min(100, Math.max(0, rawNum));
    const res = rebalanceOnRetentionChange({
      terms,
      nextRetentionPercent: clampedNum,
      dpPercent: dpPercentValue,
      contractValue,
      allowDp: type === 'SUBCON',
    });
    setRetentionPercent(isBlank ? '' : (rawNum > 100 || rawNum < 0 ? res.retentionPercent : value));
    setTerms(res.terms);
    if (res.dpChanged && type === 'SUBCON') {
      syncDpInputFromPercent(res.dpPercent);
    }
  };

  const resetDraftForm = () => {
    setEditingId(null);
    setDiscountInput('');
    setDiscountMode('NOMINAL');
    setDpMode('PERCENT');
    setDpInput('');
    setContractValueInput('');
    setType(initialType === 'SUBCON' ? 'SUBCON' : 'CLIENT');
    setRetentionPercent(0);
    setTerms([newTerm(0)]);
    setSubconPartyName('');
    setSubconParties(createSubconPartyForm(project));
    setClientParties(createClientPartyForm(project));
    setWorkDurationDays('');
    setStartDate('');
    setEndDate('');
    setNotes('');
    const defaultBank = bankAccounts.find((row) => row.isDefault) || bankAccounts[0] || null;
    setSelectedBankId(defaultBank?.id || '');
  };

  const startEdit = (contract) => {
    if (contract.status !== 'DRAFT') return toast.error('Hanya SPK DRAFT yang dapat diubah.');
    setEditingId(contract.id);
    setType(initialType === 'SUBCON' ? 'SUBCON' : 'CLIENT');
    const savedRetention = numberValue(contract.retentionPercent);
    setRetentionPercent(savedRetention);
    const savedDpMode = contract.dpMode === 'NOMINAL' ? 'NOMINAL' : 'PERCENT';
    const savedDpPercent = numberValue(contract.dpPercent);
    const savedDpAmount = numberValue(contract.dpAmount);
    setDpMode(savedDpMode);
    if (savedDpMode === 'NOMINAL') {
      setDpInput(savedDpAmount > 0 ? String(Math.round(savedDpAmount)) : '');
    } else {
      setDpInput(savedDpPercent > 0 ? String(savedDpPercent) : '');
    }
    const paymentTermsOnly = (contract.terms || []).filter((t) => t.kind !== 'RETENTION');
    const savedTerms = paymentTermsOnly.length
      ? paymentTermsOnly.map((term, index) => ({
        id: term.id || `term-edit-${index}-${Date.now()}`,
        label: term.label || `Termin ${index + 1}`,
        percent: numberValue(term.percent),
        amount: numberValue(term.amount),
        dueDescription: term.dueDescription || '',
        milestone: term.milestone || '',
      }))
      : [newTerm(0)];
    const savedTarget = Math.max(0, Math.round((100 - savedRetention - (initialType === 'SUBCON' ? savedDpPercent : 0)) * 100) / 100);
    setTerms(rebalanceTermsToTarget(savedTerms, savedTarget, Number(contract.contractValue)));
    const savedPricing = contract.snapshot?.pricing || null;
    const savedMode = savedPricing?.discountMode === 'PERCENT' ? 'PERCENT' : 'NOMINAL';
    setDiscountMode(savedMode);
    if (savedMode === 'PERCENT') {
      setDiscountInput(savedPricing?.discountPercent ? String(savedPricing.discountPercent) : '');
    } else {
      setDiscountInput(savedPricing?.discountAmount ? String(Math.round(savedPricing.discountAmount)) : '');
    }
    setContractValueInput(savedPricing?.manualOverride ? String(Math.round(Number(contract.contractValue))) : '');
    if ((initialType === 'SUBCON' ? 'SUBCON' : 'CLIENT') === 'CLIENT') {
      setClientParties(mapContractPartiesToForm(contract, project));
      setSubconPartyName('');
      // Rekening tersimpan: cocokkan lewat rekeningId dulu, lalu nomor rekening.
      const savedBank = contract.bankData || {};
      const matched = bankAccounts.find((row) => row.id === savedBank.rekeningId)
        || bankAccounts.find((row) => savedBank.accountNumber && row.nomorRekening === savedBank.accountNumber)
        || bankAccounts.find((row) => row.isDefault)
        || bankAccounts[0]
        || null;
      setSelectedBankId(matched?.id || '');
    } else {
      const mapped = mapSubconPartiesToForm(contract, project);
      setSubconParties(mapped);
      setSubconPartyName(mapped.secondParty.name);
    }
    setWorkDurationDays(contract.workDurationDays ? String(contract.workDurationDays) : '');
    setStartDate(dateInput(contract.startDate));
    setEndDate(dateInput(contract.endDate));
    setNotes(contract.notes || '');
    const activeType = initialType === 'SUBCON' ? 'SUBCON' : 'CLIENT';
    setSelectedItemIds((contract.snapshot?.workScope || [])
      .map((item) => (activeType === 'SUBCON' ? (item.poJasaItemId || item.rabItemId) : item.rabItemId))
      .filter((id) => (source?.items || []).some((sourceItem) => sourceItem.id === id)));
    setCategoryFilter('ALL');
    setSubCategoryFilter('ALL');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const saveDraft = async () => {
    if (!projectId) return toast.error('Pilih project terlebih dahulu.');
    if (!selectedItemIds.length) return toast.error('Pilih minimal satu item RAB.');
    if (type === 'CLIENT') {
      const partyErrors = validateClientPartyForm(clientParties);
      if (partyErrors.length) return toast.error(partyErrors[0]);
    } else {
      const partyErrors = validateSubconPartyForm(subconParties);
      if (partyErrors.length) return toast.error(partyErrors[0]);
    }
    const scheduleErrors = validateClientSchedule({ workDurationDays, startDate, endDate });
    if (scheduleErrors.length) return toast.error(scheduleErrors[0]);
    setSaving(true);
    try {
      const partyPayload = buildSpkPartyPayload(type, { clientParties, subconParties, subconPartyName });
      const payload = {
        type,
        ...(type === 'SUBCON'
          ? { poJasaItemIds: selectedItemIds }
          : { rabItemIds: selectedItemIds }),
        ...(contractValueInput !== '' ? { contractValue } : {}),
        discountMode,
        discountPercent: discountMode === 'PERCENT' ? discountPercentValue : null,
        discountAmount,
        ...(type === 'SUBCON'
          ? {
              dpMode,
              dpPercent: dpPercentValue,
              dpAmount,
            }
          : {}),
        terms: terms.map((term) => ({ ...term, percent: numberValue(term.percent), amount: Math.round(contractValue * numberValue(term.percent) / 100) })),
        retentionPercent: numberValue(retentionPercent),
        ...partyPayload,
        workDurationDays: workDurationDays ? Number(workDurationDays) : null,
        startDate: startDate || null,
        endDate: endDate || null,
        notes,
        ...(type === 'CLIENT' ? { bankData: bankDataPayload } : {}),
      };
      if (editingId) {
        await spkService.updateDraft(editingId, payload);
        toast.success('Draft SPK berhasil diperbarui.');
      } else {
        await spkService.createDraft(projectId, payload);
        toast.success('Draft SPK berhasil disimpan.');
      }
      await loadProjectData();
      resetDraftForm();
    } catch (error) {
      toast.error(error.message || 'Gagal menyimpan draft SPK.');
    } finally {
      setSaving(false);
    }
  };

  const handleProjectChange = (event) => {
    resetDraftForm();
    setProjectId(event.target.value);
  };

  // Halaman dipisah per tipe: hanya kontrak bertipe sama yang ditampilkan.
  const visibleContracts = useMemo(
    () => (contracts || []).filter((contract) => (contract.type || 'CLIENT') === type),
    [contracts, type],
  );

  const updateClientParty = (partyKey, field, value) => {
    setClientParties((current) => ({
      ...current,
      [partyKey]: { ...current[partyKey], [field]: value },
    }));
  };

  // Ubah nomor SPK terbit secara manual (mis. tanggal/bulan atau urutan salah).
  const [numberEdit, setNumberEdit] = useState({ id: null, value: '' });

  const saveNumber = async (contract) => {
    const value = String(numberEdit.value || '').trim();
    if (!value) return toast.error('Nomor SPK wajib diisi.');
    try {
      await spkService.updateNumber(contract.id, value);
      toast.success('Nomor SPK diperbarui.');
      setNumberEdit({ id: null, value: '' });
      await loadProjectData();
    } catch (error) {
      toast.error(error.message || 'Gagal mengubah nomor SPK.');
    }
  };

  const viewPdf = async (contract) => {
    const previewWindow = window.open('', '_blank');
    if (!previewWindow) return toast.error('Izinkan pop-up browser untuk melihat PDF.');
    previewWindow.document.write('<p style="font-family:Arial,sans-serif;padding:24px">Memuat PDF SPK...</p>');
    try {
      const blob = await spkService.getPdfView(contract.id);
      const objectUrl = URL.createObjectURL(blob);
      previewWindow.location.href = objectUrl;
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error) {
      previewWindow.close();
      toast.error(error.message || 'Gagal melihat PDF SPK.');
    }
  };

  const downloadPdf = async (contract) => {
    try {
      const blob = await spkService.getPdfDownload(contract.id);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const safeNumber = (contract.spkNumber || `DRAFT-${contract.id}`).replace(/[^a-zA-Z0-9_-]+/g, '-');
      link.href = objectUrl;
      link.download = `SPK-${safeNumber}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      toast.error(error.message || 'Gagal mengunduh PDF SPK.');
    }
  };

  const openTextEditor = async (contract) => {
    setTextModal({ contract, loading: true, saving: false, editable: false, blocks: [], placeholders: [] });
    try {
      const data = await spkService.getDocumentText(contract.id);
      setTextModal({
        contract,
        loading: false,
        saving: false,
        editable: data.editable !== false,
        blocks: data.blocks || [],
        placeholders: data.placeholders || [],
      });
    } catch (error) {
      setTextModal(null);
      toast.error(error.message || 'Gagal memuat teks SPK.');
    }
  };

  const updateTextBlock = (key, value) => setTextModal((prev) => (prev
    ? { ...prev, blocks: prev.blocks.map((block) => (block.key === key ? { ...block, text: value } : block)) }
    : prev));

  const resetTextBlock = (key) => setTextModal((prev) => (prev
    ? { ...prev, blocks: prev.blocks.map((block) => (block.key === key ? { ...block, text: block.defaultText } : block)) }
    : prev));

  // Aturan yang sama dengan server: cegah teks diubah sembarangan.
  const validateTextBlocks = (blocks) => {
    for (const block of blocks) {
      const text = String(block.text || '');
      if (text.length > 4000) return `Teks "${block.label}" terlalu panjang (maksimal 4000 karakter).`;
      if (block.text !== block.defaultText && !text.trim()) {
        return `Teks "${block.label}" tidak boleh dikosongkan. Pakai "Reset ke template" untuk mengembalikan.`;
      }
      const required = [...new Set(String(block.defaultText || '').match(/\{[a-z_]+\}/g) || [])];
      const missing = required.filter((code) => !text.includes(code));
      if (missing.length) return `Teks "${block.label}" wajib memuat placeholder: ${missing.join(', ')}.`;
      if ((text.match(/\*\*/g) || []).length % 2 !== 0) return `Penanda tebal ** pada "${block.label}" tidak berpasangan.`;
      if ((text.match(/__/g) || []).length % 2 !== 0) return `Penanda miring __ pada "${block.label}" tidak berpasangan.`;
    }
    return null;
  };

  const saveText = async () => {
    if (!textModal) return;
    const validationError = validateTextBlocks(textModal.blocks);
    if (validationError) return toast.error(validationError);
    const changed = textModal.blocks.filter((block) => block.text !== block.defaultText);
    if (!changed.length) return toast.error('Tidak ada perubahan teks untuk disimpan.');
    const confirmed = await confirmDialog(
      `Simpan perubahan teks SPK (${changed.length} blok diubah)? Perubahan hanya berlaku untuk SPK ini selama status DRAFT.`,
    );
    if (!confirmed) return;
    setTextModal((prev) => ({ ...prev, saving: true }));
    try {
      const text = {};
      for (const block of textModal.blocks) {
        if (block.text !== block.defaultText && String(block.text || '').trim()) text[block.key] = block.text;
      }
      const data = await spkService.saveDocumentText(textModal.contract.id, text);
      setTextModal((prev) => (prev ? { ...prev, saving: false, blocks: data.blocks || prev.blocks } : prev));
      toast.success('Teks SPK tersimpan.');
    } catch (error) {
      setTextModal((prev) => (prev ? { ...prev, saving: false } : prev));
      toast.error(error.message || 'Gagal menyimpan teks SPK.');
    }
  };

  const issue = async (contractId) => {
    try {
      await spkService.issueSpk(contractId);
      toast.success('SPK berhasil diterbitkan. Nomor resmi sudah terpakai.');
      await loadProjectData();
    } catch (error) {
      toast.error(error.message || 'SPK belum memenuhi syarat terbit.');
    }
  };

  const sign = async (contractId) => {
    try {
      await spkService.signSpk(contractId);
      toast.success('SPK ditandai sudah ditandatangani.');
      await loadProjectData();
    } catch (error) {
      toast.error(error.message || 'Gagal menandai SPK.');
    }
  };

  const cancel = async (contract) => {
    if (contract.type === 'SUBCON' && contract.status !== 'DRAFT') {
      setCancelModal({
        contract,
        reason: 'Dibatalkan oleh pemilik proyek',
        confirmed: false,
        submitting: false,
      });
      return;
    }
    const reason = window.prompt('Alasan pembatalan SPK:', 'Dibatalkan oleh pemilik proyek');
    if (reason === null) return;
    try {
      await spkService.cancelSpk(contract.id, reason);
      toast.success(contract.status === 'DRAFT' ? 'Draft SPK dihapus.' : 'SPK dibatalkan. Nomor tidak akan dipakai ulang.');
      await loadProjectData();
    } catch (error) {
      toast.error(error.message || 'Gagal membatalkan SPK.');
    }
  };

  const confirmCancelSubcon = async () => {
    if (!cancelModal?.contract || !cancelModal.confirmed) return;
    setCancelModal((prev) => (prev ? { ...prev, submitting: true } : prev));
    try {
      const res = await spkService.cancelSpk(
        cancelModal.contract.id,
        cancelModal.reason?.trim() || 'Dibatalkan oleh pemilik proyek',
        { confirmDeleteJoSubcon: true },
      );
      const deletedCount = Number(res?.deletedJoSubconCount || 0);
      toast.success(
        deletedCount > 0
          ? `SPK Subcon dibatalkan dan ${deletedCount} data Join Opname Subcon terkait ikut dihapus permanen.`
          : 'SPK Subcon dibatalkan. Data JO Subcon terkait bersih dan item PO Jasa dapat dipakai kembali.',
      );
      setCancelModal(null);
      await loadProjectData();
    } catch (error) {
      toast.error(error.message || 'Gagal membatalkan SPK Subcon.');
      setCancelModal((prev) => (prev ? { ...prev, submitting: false } : prev));
    }
  };

  return (
    <div className="spk-page">
      <header className="spk-header">
        <div>
          <div className="spk-eyebrow">Perencanaan / Kontrak</div>
          <h1>{type === 'SUBCON' ? 'SPK Subcon' : 'SPK Client'}</h1>
          <p>Susun ruang lingkup, para pihak, jadwal, dan termin pembayaran dalam satu alur. Draf tidak mengambil nomor resmi.</p>
        </div>
        <button type="button" className="spk-btn" onClick={() => loadProjectData()} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Muat ulang
        </button>
      </header>

      <div className="spk-project-bar">
        <div className="spk-project-selector">
          <ProjectSelector projectList={projects} projectId={projectId} loading={projectsLoading} onChange={handleProjectChange} />
        </div>
        {projectId && <button type="button" className="spk-btn" onClick={resetDraftForm}>Mulai draf baru</button>}
      </div>

      {!projectId ? (
        <div className="spk-empty-state">
          <FileText size={28} />
          <h2>Pilih project untuk mulai</h2>
          <p>Data RAB, para pihak, dan riwayat SPK akan dimuat berdasarkan project yang dipilih.</p>
        </div>
      ) : (
        <>
          <div className="spk-workspace">
            <div className="spk-form-flow">
              <section className="spk-panel">
                <div className="spk-panel-header">
                  <div className="spk-panel-heading"><span className="spk-step">1</span><div><h2>{type === 'SUBCON' ? 'Ruang lingkup dari PO Jasa Approved' : 'Ruang lingkup dari RAB'}</h2><p>{type === 'SUBCON' ? 'Hanya item PO Jasa yang sudah disetujui dua tingkat.' : 'Pilih item yang akan dibekukan sebagai snapshot kontrak.'}</p></div></div>
                  <strong className="spk-panel-value">{money(selectedValue)}</strong>
                </div>
                <div className="spk-panel-body">
                  {type === 'SUBCON' && (
                    <div className="spk-payment-fields">
                      <label className="spk-field"><span>Label kategori</span><select className="spk-input" value={categoryFilter} onChange={(event) => handleCategoryFilterChange(event.target.value)}><option value="ALL">Semua kategori</option>{categoryOptions.map((label) => <option key={label} value={label}>{label}</option>)}</select></label>
                      <label className="spk-field"><span>Label subkategori</span><select className="spk-input" value={subCategoryFilter} onChange={(event) => handleSubCategoryFilterChange(event.target.value)}><option value="ALL">Semua subkategori</option>{subCategoryOptions.map((label) => <option key={label} value={label}>{label}</option>)}</select></label>
                    </div>
                  )}
                  <div className="spk-scope-toolbar">
                    <label className="spk-check-all"><input type="checkbox" checked={filteredSourceItems.length > 0 && filteredSourceItems.every((item) => item.locked || selectedItemIds.includes(item.id))} onChange={toggleAllItems} /> {type === 'SUBCON' ? 'Pilih semua hasil filter' : 'Pilih semua item'}</label>
                    <span>{selectedItemsCount} dari {sourceItemsCount} item dipilih</span>
                  </div>
                  <div className="spk-scope-list">
                    {filteredSourceItems.map((item) => {
                      const checked = selectedItemIds.includes(item.id);
                      const locked = Boolean(item.locked);
                      return <label key={item.id} className={`spk-scope-row${checked ? '' : ' is-off'}${locked ? ' is-locked' : ''}`}>
                        <input type="checkbox" checked={checked} disabled={locked} onChange={() => setSelectedItemIds((ids) => checked ? ids.filter((id) => id !== item.id) : [...ids, item.id])} />
                        <span className="spk-scope-name">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span>{item.name}</span>
                            {type === 'SUBCON' && item.isBorongan && (
                              <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: 'rgba(168,85,247,0.2)', color: '#e9d5ff', border: '1px solid rgba(168,85,247,0.45)' }}>
                                BORONGAN
                              </span>
                            )}
                            {type === 'SUBCON' && item.isLumpSum && (
                              <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: 'rgba(251,191,36,0.16)', color: '#fcd34d', border: '1px solid rgba(251,191,36,0.45)' }}>
                                LS (eks {item.originalQty} {item.originalUnit || ''})
                              </span>
                            )}
                          </span>
                          <small>{item.volume} {item.paymentUnit || ''} · {type === 'SUBCON' ? `${item.poNumber || 'PO Jasa'} · ${item.contractorName || 'Subcon'} · ${item.categoryLabel || 'Tanpa kategori'} / ${item.subCategoryLabel || 'Tanpa subkategori'}` : 'RAB'}</small>
                          {locked && <em className="spk-scope-locked">Sudah dibuatkan SPK Subcon{item.lockedBySpkNumber ? ` ${item.lockedBySpkNumber}` : ''} · {item.lockedByStatus === 'DITANDATANGANI' ? 'ditandatangani' : 'terbit'}</em>}
                        </span>
                        <span className="spk-scope-tag">{type === 'SUBCON' ? (item.subCategoryLabel || item.categoryLabel || 'Ruang lingkup') : 'Ruang lingkup'}</span>
                        <strong>{money(itemContractTotal(item))}</strong>
                      </label>;
                    })}
                    {!filteredSourceItems.length && <div className="spk-inline-empty">{type === 'SUBCON' ? 'Belum ada item PO Jasa APPROVED yang cocok dengan filter.' : 'Belum ada item RAB pada project ini.'}</div>}
                  </div>

                  {/* Diskon + revisi nilai kontrak (Client & Subcon) */}
                  <div className="spk-payment-fields" style={{ marginTop: 14 }}>
                      <div className="spk-field">
                        <span>{type === 'SUBCON' ? 'Harga penawaran (PO Jasa)' : 'Harga penawaran (RAB)'}</span>
                        <div className="spk-input spk-readonly">{money(selectedValue)}</div>
                      </div>
                      <label className="spk-field">
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          Diskon {discountMode === 'PERCENT' ? '(%)' : '(Rp)'}
                          <button
                            type="button"
                            onClick={toggleDiscountMode}
                            title="Tukar satuan diskon (Rp / %)"
                            style={{ background: '#1c1a16', border: '1px solid #4a4231', color: '#d4af37', borderRadius: 6, padding: '2px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer', lineHeight: 1.4 }}
                          >
                            {discountMode === 'PERCENT' ? 'Rp' : '%'}
                          </button>
                        </span>
                        <input
                          className="spk-input"
                          inputMode={discountMode === 'PERCENT' ? 'decimal' : 'numeric'}
                          placeholder="0"
                          value={discountMode === 'PERCENT'
                            ? String(discountInput).replace('.', ',')
                            : formatRupiahInput(discountInput)}
                          onChange={(event) => {
                            const raw = event.target.value;
                            if (discountMode === 'PERCENT') {
                              const clean = raw.replace(/[^\d.,]/g, '').replace(',', '.');
                              const parts = clean.split('.');
                              setDiscountInput(parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}` : clean);
                            } else {
                              setDiscountInput(raw.replace(/\D/g, ''));
                            }
                          }}
                        />
                        {discountMode === 'PERCENT' && discountAmount > 0 && (
                          <small style={{ fontSize: 11, color: '#8a7f63' }}>
                            = {money(discountAmount)} dari harga penawaran
                          </small>
                        )}
                      </label>
                      <label className="spk-field">
                        <span>Nilai kontrak</span>
                        <input
                          className="spk-input"
                          inputMode="numeric"
                          value={formatRupiahInput(contractValueInput === '' ? roundedContractValue : contractValueInput)}
                          onChange={(event) => setContractValueInput(event.target.value.replace(/\D/g, ''))}
                        />
                        {contractValueInput === '' ? (
                          <small style={{ fontSize: 11, color: '#8a7f63' }}>
                            Otomatis: harga penawaran − diskon, dibulatkan ke ribuan
                          </small>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setContractValueInput('')}
                            style={{ alignSelf: 'flex-start', background: 'none', border: 0, padding: 0, fontSize: 11, color: '#d4af37', cursor: 'pointer', textDecoration: 'underline' }}
                          >
                            Kembalikan ke otomatis
                          </button>
                        )}
                      </label>
                      <div className="spk-field">
                        <span>Setelah pembulatan</span>
                        <div className="spk-input spk-readonly">{money(roundedContractValue)}</div>
                      </div>
                  </div>
                  {contractValueInput !== '' && contractValue !== roundedContractValue && (
                    <div className="spk-notice" style={{ marginTop: 10 }}>
                      Nilai kontrak direvisi manual: {money(roundedContractValue)} → <strong>{money(contractValue)}</strong>
                    </div>
                  )}
                </div>
              </section>

              <section className="spk-panel">
                <div className="spk-panel-header">
                  <div className="spk-panel-heading"><span className="spk-step">2</span><div><h2>Identitas para pihak</h2><p>{type === 'CLIENT' ? 'Data dicetak pada isi dan area tanda tangan PDF SPK Client.' : 'Tentukan kontraktor pelaksana dan referensi lokasi project.'}</p></div></div>
                </div>
                <div className="spk-panel-body">
                  {type === 'CLIENT' ? (
                    <div className="spk-party-grid">
                      <div className="spk-party-card">
                        <div className="spk-party-heading"><strong>Pihak pertama</strong><span>Perusahaan / internal</span></div>
                        <div className="spk-field-grid">
                          <label className="spk-field"><span>Nama perwakilan</span><input className="spk-input" value={clientParties.firstParty.name} onChange={(event) => updateClientParty('firstParty', 'name', event.target.value)} placeholder="Nama perwakilan internal" /></label>
                          <label className="spk-field"><span>NIK</span><input className="spk-input" value={clientParties.firstParty.nik || ''} onChange={(event) => updateClientParty('firstParty', 'nik', event.target.value)} placeholder="Opsional" /></label>
                          <label className="spk-field"><span>Jabatan</span><input className="spk-input" value={clientParties.firstParty.position} onChange={(event) => updateClientParty('firstParty', 'position', event.target.value)} placeholder="Contoh: Direktur" /></label>
                          <label className="spk-field"><span>Perusahaan</span><input className="spk-input" value={clientParties.firstParty.companyName} onChange={(event) => updateClientParty('firstParty', 'companyName', event.target.value)} /></label>
                          <label className="spk-field full"><span>Alamat perusahaan</span><textarea className="spk-input" value={clientParties.firstParty.address} onChange={(event) => updateClientParty('firstParty', 'address', event.target.value)} /></label>
                        </div>
                      </div>
                      <div className="spk-party-card">
                        <div className="spk-party-heading"><strong>Pihak kedua</strong><span>Client / pemberi tugas</span></div>
                        <div className="spk-field-grid">
                          <label className="spk-field"><span>Nama client</span><input className="spk-input" value={clientParties.secondParty.name} onChange={(event) => updateClientParty('secondParty', 'name', event.target.value)} placeholder="Otomatis dari client project" /></label>
                          <label className="spk-field"><span>NIK</span><input className="spk-input" value={clientParties.secondParty.nik || ''} onChange={(event) => updateClientParty('secondParty', 'nik', event.target.value)} placeholder="Opsional" /></label>
                          <label className="spk-field"><span>Jabatan</span><input className="spk-input" value={clientParties.secondParty.position} onChange={(event) => updateClientParty('secondParty', 'position', event.target.value)} placeholder="Client / Pemberi Tugas" /></label>
                          <label className="spk-field"><span>Perusahaan</span><input className="spk-input" value={clientParties.secondParty.companyName || ''} onChange={(event) => updateClientParty('secondParty', 'companyName', event.target.value)} placeholder="Isi - bila perorangan" /></label>
                          <label className="spk-field full"><span>Alamat</span><textarea className="spk-input" value={clientParties.secondParty.address} onChange={(event) => updateClientParty('secondParty', 'address', event.target.value)} placeholder="Otomatis dari lokasi project" /></label>
                          <div className="spk-field full"><div className="spk-notice">PDF menyiapkan area tanda tangan kosong untuk kedua pihak.</div></div>
                        </div>
                      </div>
                      <div className="spk-party-card">
                        <div className="spk-party-heading"><strong>Rekening pembayaran</strong><span>Pasal 3 · master rekening bank</span></div>
                        <div className="spk-field-grid">
                          <label className="spk-field full">
                            <span>Rekening PIHAK KEDUA</span>
                            <select className="spk-input" value={selectedBankId} onChange={(event) => setSelectedBankId(event.target.value)}>
                              <option value="">— Belum dipilih —</option>
                              {bankAccounts.map((row) => (
                                <option key={row.id} value={row.id}>
                                  {[row.namaBank, row.nomorRekening, row.namaRekening ? `(${row.namaRekening})` : ''].filter(Boolean).join(' ')}
                                  {row.isDefault ? ' · default' : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                          <div className="spk-field full">
                            <div className="spk-notice">
                              {selectedBank
                                ? `Tercetak miring di Pasal 3: ${[selectedBank.namaBank, selectedBank.nomorRekening, selectedBank.namaRekening ? `(${selectedBank.namaRekening})` : ''].filter(Boolean).join(' ')}`
                                : 'Belum ada rekening aktif di Master Rekening Bank. Pasal 3 akan mencetak keterangan bahwa rekening belum diatur.'}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="spk-party-grid">
                      <div className="spk-party-card">
                        <div className="spk-party-heading"><strong>Pihak pertama</strong><span>PT Dives / pemberi tugas</span></div>
                        <div className="spk-field-grid">
                          <label className="spk-field"><span>Nama perwakilan *</span><input className="spk-input" value={subconParties.firstParty.name} onChange={(event) => setSubconParties((current) => ({ ...current, firstParty: { ...current.firstParty, name: event.target.value } }))} placeholder="Nama Direktur / perwakilan" /></label>
                          <label className="spk-field"><span>No. KTP *</span><input className="spk-input" value={subconParties.firstParty.nik || ''} onChange={(event) => setSubconParties((current) => ({ ...current, firstParty: { ...current.firstParty, nik: event.target.value } }))} placeholder="Nomor KTP" /></label>
                          <label className="spk-field"><span>Jabatan *</span><input className="spk-input" value={subconParties.firstParty.position} onChange={(event) => setSubconParties((current) => ({ ...current, firstParty: { ...current.firstParty, position: event.target.value } }))} /></label>
                          <label className="spk-field full"><span>Alamat perusahaan *</span><textarea className="spk-input" value={subconParties.firstParty.address} onChange={(event) => setSubconParties((current) => ({ ...current, firstParty: { ...current.firstParty, address: event.target.value } }))} /></label>
                        </div>
                      </div>
                      <div className="spk-party-card">
                        <div className="spk-party-heading"><strong>Pihak kedua</strong><span>Subcon / penyedia jasa</span></div>
                        <div className="spk-field-grid">
                          <label className="spk-field"><span>Nama subcon *</span><input className="spk-input" value={subconParties.secondParty.name} onChange={(event) => { const value = event.target.value; setSubconPartyName(value); setSubconParties((current) => ({ ...current, secondParty: { ...current.secondParty, name: value } })); }} placeholder="Nama kontraktor / subcon" /></label>
                          <label className="spk-field"><span>No. KTP *</span><input className="spk-input" value={subconParties.secondParty.nik || ''} onChange={(event) => setSubconParties((current) => ({ ...current, secondParty: { ...current.secondParty, nik: event.target.value } }))} placeholder="Nomor KTP" /></label>
                          <label className="spk-field"><span>Telepon</span><input className="spk-input" value={subconParties.secondParty.phone || ''} onChange={(event) => setSubconParties((current) => ({ ...current, secondParty: { ...current.secondParty, phone: event.target.value } }))} placeholder="Contoh: +62 812..." /></label>
                          <label className="spk-field"><span>Jabatan *</span><input className="spk-input" value={subconParties.secondParty.position} onChange={(event) => setSubconParties((current) => ({ ...current, secondParty: { ...current.secondParty, position: event.target.value } }))} /></label>
                          <label className="spk-field full"><span>Alamat subcon *</span><textarea className="spk-input" value={subconParties.secondParty.address} onChange={(event) => setSubconParties((current) => ({ ...current, secondParty: { ...current.secondParty, address: event.target.value } }))} placeholder="Alamat penyedia jasa" /></label>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              <section className="spk-panel">
                <div className="spk-panel-header">
                  <div className="spk-panel-heading">
                    <span className="spk-step">3</span>
                    <div>
                      <h2>Jadwal &amp; termin pembayaran</h2>
                      <p>
                        {type === 'SUBCON'
                          ? 'Total DP + termin + retensi harus tepat 100% saat SPK diterbitkan.'
                          : 'Termin dan retensi harus tepat 100% saat SPK diterbitkan.'}
                      </p>
                    </div>
                  </div>
                  <div className={`spk-percent-total${paymentReady ? ' is-ready' : ''}`}><span>Total</span><strong>{totalPercent.toFixed(2)}%</strong></div>
                </div>
                <div className="spk-panel-body">
                  <div className="spk-payment-fields">
                    <label className="spk-field"><span>Durasi pekerjaan (hari kalender) *</span><input type="number" min="1" required className="spk-input" value={workDurationDays} onChange={(event) => handleDurationChange(event.target.value)} /></label>
                    {type === 'SUBCON' && (
                      <label className="spk-field">
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          DP {dpMode === 'PERCENT' ? '(%)' : '(Rp)'}
                          <button
                            type="button"
                            onClick={toggleDpMode}
                            title="Tukar satuan DP (% / Rp)"
                            style={{ background: '#1c1a16', border: '1px solid #4a4231', color: '#d4af37', borderRadius: 6, padding: '2px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer', lineHeight: 1.4 }}
                          >
                            {dpMode === 'PERCENT' ? 'Rp' : '%'}
                          </button>
                        </span>
                        <input
                          className="spk-input"
                          inputMode={dpMode === 'PERCENT' ? 'decimal' : 'numeric'}
                          placeholder="0"
                          value={dpMode === 'PERCENT'
                            ? String(dpInput).replace('.', ',')
                            : formatRupiahInput(dpInput)}
                          onChange={(event) => handleDpInputChange(event.target.value)}
                        />
                        {dpAmount > 0 && (
                          <small style={{ fontSize: 11, color: '#d4af37' }}>
                            {dpMode === 'PERCENT'
                              ? `= ${money(dpAmount)} dari nilai kontrak`
                              : `= ${dpPercentValue.toFixed(2)}% dari nilai kontrak`}
                          </small>
                        )}
                      </label>
                    )}
                    <label className="spk-field"><span>Retensi (%)</span><input type="number" min="0" max="100" step="0.01" className="spk-input" value={retentionPercent} onChange={(event) => updateRetention(event.target.value)} /></label>
                    <div className="spk-field"><span>Nilai retensi</span><div className="spk-input spk-readonly">{money(retentionAmount)}</div></div>
                  </div>

                  <div className="spk-table-scroll">
                    <table className="spk-term-table">
                      <thead><tr><th>Termin</th><th>Persen</th><th>Nominal</th><th>Jatuh tempo / teks</th><th>Catatan miring (teks2)</th><th /></tr></thead>
                      <tbody>{terms.map((term, index) => <tr key={term.id || `term-${index}`}>
                        <td><input className="spk-input" value={term.label} onChange={(event) => updateTerm(index, 'label', event.target.value)} /></td>
                        <td><input type="number" min="0" max="100" step="0.01" className="spk-input" value={term.percent} onChange={(event) => updateTerm(index, 'percent', event.target.value)} /></td>
                        <td className="spk-term-money">{money(term.amount)}</td>
                        <td><input className="spk-input" value={term.dueDescription} placeholder="Contoh: setelah progres 50%" onChange={(event) => updateTerm(index, 'dueDescription', event.target.value)} /></td>
                        <td><input className="spk-input" value={term.milestone} placeholder="Teks tambahan, dicetak miring" onChange={(event) => updateTerm(index, 'milestone', event.target.value)} /></td>
                        <td><button type="button" className="spk-btn icon danger" aria-label={`Hapus ${term.label}`} onClick={() => setTerms((current) => rebalanceOnRemoveTerm({ terms: current, index, dpPercent: dpPercentValue, retentionPercent, contractValue, allowDp: type === 'SUBCON' }))} disabled={terms.length === 1}><Trash2 size={14} /></button></td>
                      </tr>)}</tbody>
                    </table>
                  </div>
                  <div className="spk-term-footer">
                    <button type="button" className="spk-btn" onClick={() => setTerms((current) => [...current, newTerm(current.length)])}><Plus size={15} /> Tambah termin</button>
                    <span>
                      {type === 'SUBCON' && dpAmount > 0 ? (
                        <>DP <strong>{money(dpAmount)}</strong> · </>
                      ) : null}
                      Termin dibayar <strong>{money(Math.max(0, contractValue - retentionAmount - dpAmount))}</strong>
                    </span>
                  </div>

                  <div className="spk-divider" />
                  <div className="spk-schedule-grid">
                    <label className="spk-field"><span>Tanggal mulai *</span><input type="date" required className="spk-input" value={startDate} onChange={(event) => handleStartDateChange(event.target.value)} /></label>
                    <label className="spk-field"><span>Tanggal selesai *</span><input type="date" required className="spk-input" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>
                  </div>
                  <p className="spk-helper">Durasi dan tanggal wajib diisi; tanggal selesai otomatis dihitung dari tanggal mulai + durasi (hari kalender), dan tetap boleh diubah manual.</p>
                  <label className="spk-field spk-notes"><span>Catatan kontrak</span><textarea className="spk-input" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Catatan khusus draf SPK" /></label>
                  <div className="spk-save-bar">
                    <span><i className="spk-ready-dot" /> Draf masih dapat diubah sebelum diterbitkan.</span>
                    <div>{editingId && <button type="button" className="spk-btn" onClick={resetDraftForm}>Batalkan perubahan</button>}<button type="button" className="spk-btn primary" onClick={saveDraft} disabled={saving}><Save size={15} /> {saving ? 'Menyimpan...' : editingId ? 'Perbarui Draf SPK' : 'Simpan Draf SPK'}</button></div>
                  </div>
                </div>
              </section>
            </div>

            <aside className="spk-summary-column">
              <div className="spk-summary-card">
                <div className="spk-summary-label">Ringkasan kontrak</div>
                <h3>{selectedProjectName}</h3><p>{selectedProjectLocation}</p>
                <div className="spk-divider" />
                <dl><div><dt>Tipe</dt><dd>{type === 'CLIENT' ? 'SPK Client' : 'SPK Subcon'}</dd></div><div><dt>Ruang lingkup</dt><dd>{selectedItemsCount} item RAB</dd></div><div><dt>Durasi</dt><dd>{workDurationDays ? `${workDurationDays} hari kalender` : 'Belum diisi'}</dd></div>{type === 'SUBCON' && dpAmount > 0 && <div><dt>DP Kontrak</dt><dd>{dpPercentValue.toFixed(2)}% ({money(dpAmount)})</dd></div>}<div><dt>{type === 'SUBCON' ? 'DP + termin + retensi' : 'Termin + retensi'}</dt><dd className={paymentReady ? 'ready' : ''}>{totalPercent.toFixed(2)}%</dd></div></dl>
                <div className="spk-grand-total"><span>Nilai kontrak</span><strong>{money(contractValue)}</strong></div>
              </div>
              <div className="spk-summary-card">
                <div className="spk-summary-label">Kesiapan draf</div>
                <ul className="spk-readiness"><li className={selectedItemsCount ? 'ready' : ''}>Ruang lingkup dipilih</li><li className={partyReady ? 'ready' : ''}>Identitas pihak lengkap</li><li className={scheduleReady ? 'ready' : ''}>Jadwal pekerjaan lengkap</li><li className={paymentReady ? 'ready' : ''}>{type === 'SUBCON' ? 'DP + termin + retensi = 100%' : 'Termin seimbang 100%'}</li></ul>
                <div className="spk-notice">Nomor resmi baru dibuat saat tombol <strong>Terbitkan</strong> digunakan pada daftar SPK.</div>
              </div>
            </aside>
          </div>

          <section className="spk-records">
            <div className="spk-records-header"><div><div className="spk-eyebrow">Riwayat project</div><h2>Draf &amp; SPK terbit</h2></div><span>{visibleContracts.length} dokumen</span></div>
            <div className="spk-record-list">
              {visibleContracts.map((contract) => {
                const partyName = contract.type === 'CLIENT'
                  ? contract.partyData?.secondParty?.name || contract.snapshot?.partyData?.secondParty?.name || project?.clientName || 'Client'
                  : contract.partyData?.secondParty?.name || contract.partyData?.contractorName || contract.partyData?.name || contract.snapshot?.party?.name || 'Kontraktor';
                return <article key={contract.id} className="spk-record">
                  <div><span className="spk-record-type">SPK {contract.type === 'CLIENT' ? 'Client' : 'Subcon'}</span><strong>
                    {contract.spkNumber && numberEdit.id === contract.id ? (
                      <span className="spk-number-edit">
                        <input
                          value={numberEdit.value}
                          onChange={(event) => setNumberEdit({ id: contract.id, value: event.target.value })}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') saveNumber(contract);
                            if (event.key === 'Escape') setNumberEdit({ id: null, value: '' });
                          }}
                          placeholder="002/SPK/026/011/DJP/2026"
                          aria-label="Nomor SPK"
                          autoFocus
                        />
                        <button type="button" className="spk-btn primary" onClick={() => saveNumber(contract)}><Save size={13} /> Simpan</button>
                        <button type="button" className="spk-btn" onClick={() => setNumberEdit({ id: null, value: '' })}><XCircle size={13} /> Batal</button>
                      </span>
                    ) : (contract.spkNumber
                      || (contract.releasedSpkNumber
                        ? <span style={{ textDecoration: 'line-through', opacity: 0.65 }}>{contract.releasedSpkNumber}</span>
                        : 'DRAF / belum bernomor'))}
                  </strong>
                  {!contract.spkNumber && contract.releasedSpkNumber && (
                    <small style={{ display: 'block', fontSize: 11, color: '#8a7f63' }}>nomor dibebaskan</small>
                  )}</div>
                  <div><strong>{partyName}</strong><span>{money(contract.contractValue)} · {contract.snapshot?.workScope?.length || 0} item ruang lingkup{Number(contract.dpAmount || 0) > 0 ? ` · DP ${Number(contract.dpPercent || 0)}% (${money(contract.dpAmount)})` : ''}</span></div>
                  <span className={`spk-status status-${String(contract.status).toLowerCase()}`}>{contract.status}</span>
                  <div className="spk-record-actions">
                    <button type="button" className="spk-btn" onClick={() => viewPdf(contract)}><Eye size={14} /> {contract.status === 'DRAFT' ? 'Pratinjau PDF' : 'Lihat PDF'}</button>
                    <button type="button" className="spk-btn" onClick={() => downloadPdf(contract)}><Download size={14} /> Unduh PDF</button>
                    {contract.status === 'DRAFT' && <button type="button" className="spk-btn" onClick={() => startEdit(contract)}><FileText size={14} /> Ubah</button>}
                    {contract.status === 'DRAFT' && contract.type === 'SUBCON' && <button type="button" className="spk-btn" onClick={() => openTextEditor(contract)}><FileText size={14} /> Edit Teks</button>}
                    {contract.status === 'DRAFT' && <button type="button" className="spk-btn primary" onClick={() => issue(contract.id)}><Send size={14} /> Terbitkan</button>}
                    {contract.spkNumber && contract.status !== 'DIBATALKAN' && numberEdit.id !== contract.id && <button type="button" className="spk-btn" onClick={() => setNumberEdit({ id: contract.id, value: contract.spkNumber })}><FileText size={14} /> Ubah nomor</button>}
                    {contract.status === 'TERBIT' && <button type="button" className="spk-btn" onClick={() => sign(contract.id)}><ShieldCheck size={14} /> Tandai ditandatangani</button>}
                    {(contract.status === 'DRAFT' || contract.status === 'TERBIT' || contract.status === 'DITANDATANGANI') && <button type="button" className="spk-btn danger" onClick={() => cancel(contract)}><XCircle size={14} /> Batalkan</button>}
                  </div>
                </article>;
              })}
              {!visibleContracts.length && <div className="spk-inline-empty records">Belum ada draf atau SPK terbit di proyek ini.</div>}
            </div>
          </section>
        </>
      )}

      {cancelModal && (
        <div
          className="spk-modal-backdrop"
          onClick={() => !cancelModal.submitting && setCancelModal(null)}
        >
          <div className="spk-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="spk-modal-header">
              <div>
                <div className="spk-eyebrow">Verifikasi Pembatalan SPK Subcon</div>
                <h3>Batalkan {cancelModal.contract.spkNumber || 'SPK Subcon'}?</h3>
              </div>
            </div>
            <div className="spk-modal-body">
              <div className="spk-cancel-warning">
                <strong>Peringatan Penghapusan Permanen:</strong>
                <p>
                  Jika SPK Subcon ini dibatalkan, seluruh data progress &amp; foto <strong>Join Opname Subcon</strong> yang terkait dengan SPK ini akan <strong>dihapus permanen</strong>
                  {Number(cancelModal.contract.subconProgressCount || 0) > 0
                    ? ` (tercatat ${cancelModal.contract.subconProgressCount} entri progress JO Subcon saat ini)`
                    : ''}.
                  Jika membuat SPK baru dengan subcon yang sama, Join Opname Subcon akan dimulai dari awal (0%).
                </p>
              </div>
              <label className="spk-field" style={{ marginTop: 12 }}>
                <span>Alasan pembatalan *</span>
                <textarea
                  className="spk-input"
                  value={cancelModal.reason}
                  onChange={(e) => setCancelModal((prev) => ({ ...prev, reason: e.target.value }))}
                  disabled={cancelModal.submitting}
                  placeholder="Tuliskan alasan pembatalan SPK..."
                />
              </label>
              <label className="spk-cancel-confirm-check">
                <input
                  type="checkbox"
                  checked={cancelModal.confirmed}
                  disabled={cancelModal.submitting}
                  onChange={(e) => setCancelModal((prev) => ({ ...prev, confirmed: e.target.checked }))}
                />
                <span>
                  Saya memahami bahwa pembatalan SPK Subcon ini bersifat permanen dan akan menghapus semua data Join Opname Subcon terkait.
                </span>
              </label>
            </div>
            <div className="spk-modal-footer">
              <button
                type="button"
                className="spk-btn"
                disabled={cancelModal.submitting}
                onClick={() => setCancelModal(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="spk-btn danger"
                disabled={cancelModal.submitting || !cancelModal.confirmed || !String(cancelModal.reason || '').trim()}
                onClick={confirmCancelSubcon}
              >
                {cancelModal.submitting ? 'Memproses...' : 'Ya, Batalkan & Hapus Data JO Subcon'}
              </button>
            </div>
          </div>
        </div>
      )}
      {textModal && (
        <div
          className="spk-modal-backdrop"
          onClick={() => !textModal.saving && setTextModal(null)}
        >
          <div className="spk-modal-card" style={{ maxWidth: 920 }} onClick={(e) => e.stopPropagation()}>
            <div className="spk-modal-header">
              <div>
                <div className="spk-eyebrow">Edit Isi Teks SPK Subcon</div>
                <h3>{textModal.contract.spkNumber || 'Draf / belum bernomor'}</h3>
              </div>
            </div>
            <div className="spk-modal-body">
              {textModal.loading ? (
                <div className="spk-inline-empty">Memuat teks...</div>
              ) : (
                <>
                  <div className="spk-notice">
                    Teks bisa diubah hanya saat status DRAFT. Tulis <strong>**kata**</strong> untuk teks tebal dan <strong>__kata__</strong> untuk miring.
                    Placeholder yang diisi otomatis dari form saat PDF dibuat wajib dipertahankan:{' '}
                    {textModal.placeholders.map(([code, desc]) => `${code} = ${desc}`).join(', ')}.
                    <br />
                    Aturan: teks tidak boleh dikosongkan, placeholder wajib ada, penanda ** dan __ harus berpasangan, maksimal 4000 karakter per blok.
                  </div>
                  <div style={{ display: 'grid', gap: 12, maxHeight: '52vh', overflowY: 'auto', paddingRight: 4 }}>
                    {textModal.blocks.map((block) => (
                      <label key={block.key} className="spk-field">
                        <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <span>{block.label}</span>
                          {block.text !== block.defaultText && (
                            <button
                              type="button"
                              className="spk-btn"
                              onClick={(e) => { e.preventDefault(); resetTextBlock(block.key); }}
                              disabled={textModal.saving || !textModal.editable}
                            >
                              Reset ke template
                            </button>
                          )}
                        </span>
                        <textarea
                          className="spk-input"
                          rows={block.multiline ? Math.min(8, Math.max(2, String(block.text || '').split('\n').length)) : 2}
                          value={block.text}
                          onChange={(e) => updateTextBlock(block.key, e.target.value)}
                          disabled={textModal.saving || !textModal.editable}
                        />
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="spk-modal-footer">
              <button type="button" className="spk-btn" onClick={() => setTextModal(null)} disabled={textModal.saving}>
                Tutup
              </button>
              <button
                type="button"
                className="spk-btn primary"
                onClick={saveText}
                disabled={textModal.saving || textModal.loading || !textModal.editable}
              >
                {textModal.saving ? 'Menyimpan...' : 'Simpan Teks'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
