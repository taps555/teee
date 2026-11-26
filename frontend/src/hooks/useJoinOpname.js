import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { timeScheduleService } from "../services/timeScheduleService";
import { joinOpnameService } from "../services/joinOpnameService";
import { workCategoryService } from "../services/workCategoryService";
import toast from "react-hot-toast";
import { toInputDate } from "../services/utils";

function getLocalTodayInputDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function useJoinOpname(initialProjectId, onProjectChange) {
  const [projectId, setProjectId] = useState(initialProjectId || "");
  const [projectList, setProjectList] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectError, setProjectError] = useState(null);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  const [selectedDate, setSelectedDate] = useState("");
  const [progressInputs, setProgressInputs] = useState({});
  const [busyItems, setBusyItems] = useState({});
  const [notice, setNotice] = useState(null);
  const [discipline, setDiscipline] = useState("General");
  const [filterLabel, setFilterLabel] = useState("General");

  // State subkategori (hierarki 2-tier: Kategori -> Subkategori)
  const [activeSubCategoryId, setActiveSubCategoryId] = useState("");
  const [filterSubcategories, setFilterSubcategories] = useState([]);
  const [loadingFilterSubcategories, setLoadingFilterSubcategories] = useState(false);
  const [subCategoryCounts, setSubCategoryCounts] = useState({});
  const subcategoryRequestRef = useRef(0);

  const [unsavedChanges, setUnsavedChanges] = useState(new Set());
  const [savingBatch, setSavingBatch] = useState(false);
  const [scheduleFilter, setScheduleFilter] = useState("ALL");
  const [manualEarlyByDate, setManualEarlyByDate] = useState({});

  const showNotice = useCallback((type, message) => {
    if (type === 'success') {
      toast.success(message);
    } else {
      toast.error(message);
    }
  }, []);

  const buildProgressInputs = useCallback((items, date) => {
    const result = {};
    if (!date) return result;
    
    items.forEach((item) => {
      const entry = item.progressEntries?.[date];
      const breakdown = (item.dailyBreakdown || []).find((day) => toInputDate(day.date) === date);
      const hasEntry = !!entry || !!breakdown?.hasProgress;
      
      let defaultPercent = "0";
      if (hasEntry) {
        defaultPercent = String((entry?.percent ?? breakdown?.progress) ?? 0);
      }

      result[item.rabItemId] = {
        percent: defaultPercent,
        files: [],
        existingPhotoUrls: entry?.photoUrls || breakdown?.photoUrls || []
      };
    });
    return result;
  }, []);

  const fetchProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const json = await joinOpnameService.getProjects();
      const projects = Array.isArray(json) ? json : (json?.data || json?.projects || []);
      setProjectList(projects);
      // Auto-selection dihilangkan atas permintaan user
      // if (!projectId && projects.length > 0) setProjectId(projects[0].id);
    } catch (err) {
      setProjectError(err.message);
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  // Muat subkategori saat kategori aktif berubah (hierarki: Kategori -> Subkategori)
  useEffect(() => {
    setActiveSubCategoryId("");
    setFilterSubcategories([]);
    setSubCategoryCounts({});

    if (!projectId || !discipline || discipline === "General") {
      subcategoryRequestRef.current += 1;
      setLoadingFilterSubcategories(false);
      return;
    }

    const reqId = subcategoryRequestRef.current + 1;
    subcategoryRequestRef.current = reqId;
    setLoadingFilterSubcategories(true);

    workCategoryService.getSubcategories(discipline)
      .then((rows) => {
        if (subcategoryRequestRef.current !== reqId) return;
        const list = Array.isArray(rows) ? rows : rows?.data || [];
        setFilterSubcategories(list.filter((r) => r.isActive !== false));
      })
      .catch((err) => {
        if (subcategoryRequestRef.current !== reqId) return;
        console.error("Gagal mengambil subkategori:", err);
        setFilterSubcategories([]);
      })
      .finally(() => {
        if (subcategoryRequestRef.current === reqId) setLoadingFilterSubcategories(false);
      });
  }, [projectId, discipline]);

  // Hitung jumlah item per subkategori saat data kategori dimuat
  useEffect(() => {
    if (!data?.items) {
      setSubCategoryCounts({});
      return;
    }
    const counts = {};
    data.items.forEach((it) => {
      if (it.workSubCategoryId) {
        counts[it.workSubCategoryId] = (counts[it.workSubCategoryId] || 0) + 1;
      }
    });
    setSubCategoryCounts((prev) => {
      if (!activeSubCategoryId) return counts;
      return prev;
    });
  }, [data, activeSubCategoryId]);

  const fetchJoinOpname = useCallback(async (id, disc = discipline, subCatId = activeSubCategoryId) => {
    if (!id) { setData(null); return; }
    setLoading(true); setError(null);
    try {
      const json = await joinOpnameService.getJoinOpname(id, disc === "General" ? "" : disc, subCatId);
      setData(json);
      if (!selectedDate) {
        const initDate = getLocalTodayInputDate();
        setSelectedDate(initDate);
        setProgressInputs(buildProgressInputs(json?.items || [], initDate));
      } else {
        setProgressInputs(buildProgressInputs(json?.items || [], selectedDate));
      }
    } catch (err) { setError(err.message); } finally { setLoading(false); }
  }, [selectedDate, buildProgressInputs, discipline, activeSubCategoryId]);

  useEffect(() => { if (initialProjectId) setProjectId(initialProjectId); }, [initialProjectId]);
  useEffect(() => { fetchProjects(); }, [fetchProjects]);
  useEffect(() => {
    if (projectId) fetchJoinOpname(projectId, discipline, activeSubCategoryId);
    else setData(null);
  }, [projectId, discipline, activeSubCategoryId, fetchJoinOpname]);

  const handleProjectChange = (e) => {
    if (unsavedChanges.size > 0 && !window.confirm("Ada pekerjaan yang belum disimpan! Yakin ingin pindah project?")) return false;
    const nextProjectId = e.target.value;
    setProjectId(nextProjectId);
    setData(null); setError(null); setProgressInputs({}); setSelectedDate("");
    setUnsavedChanges(new Set());
    setManualEarlyByDate({});
    setScheduleFilter("ALL");
    onProjectChange?.(nextProjectId || null);
    return true;
  };

  const handleDateChange = (e) => {
    if (unsavedChanges.size > 0 && !window.confirm("Ada pekerjaan yang belum disimpan! Yakin ingin pindah tanggal?")) return;
    const date = e.target.value;
    setSelectedDate(date);
    setProgressInputs(buildProgressInputs(data?.items || [], date));
    setUnsavedChanges(new Set());
  };

  const handleAddManualEarlyItems = useCallback((rabItemIds) => {
    if (!selectedDate || !Array.isArray(rabItemIds) || rabItemIds.length === 0) return;
    setManualEarlyByDate((prev) => {
      const existing = prev[selectedDate] || [];
      const merged = Array.from(new Set([...existing, ...rabItemIds]));
      return { ...prev, [selectedDate]: merged };
    });
  }, [selectedDate]);

  const handleRemoveManualEarlyItem = useCallback((rabItemId) => {
    if (!selectedDate) return;
    setManualEarlyByDate((prev) => {
      const existing = prev[selectedDate] || [];
      return { ...prev, [selectedDate]: existing.filter((id) => id !== rabItemId) };
    });
  }, [selectedDate]);

  const handleProgressChange = (rabItemId, value) => {
    let numericValue = value.replace(/[^0-9.-]/g, "");
    if (numericValue !== "" && numericValue !== "-" && Number(numericValue) > 100) numericValue = "100";
    setProgressInputs((prev) => ({
      ...prev,
      [rabItemId]: { ...prev[rabItemId], percent: numericValue }
    }));
    setUnsavedChanges(prev => new Set(prev).add(rabItemId));
  };

  const handleFileChange = (rabItemId, fileList) => {
    const newFiles = Array.from(fileList || []);
    if (newFiles.length === 0) return;
    setProgressInputs((prev) => {
      const current = prev[rabItemId] || { percent: "0", files: [], existingPhotoUrls: [] };
      return {
        ...prev,
        [rabItemId]: {
          ...current,
          files: [...(current.files || []), ...newFiles]
        }
      };
    });
    setUnsavedChanges(prev => new Set(prev).add(rabItemId));
  };

  const handleRemovePendingFile = (rabItemId, fileIndex) => {
    const current = progressInputs[rabItemId];
    if (!current || !Array.isArray(current.files)) return;
    const nextFiles = current.files.filter((_, idx) => idx !== fileIndex);
    setProgressInputs((prev) => ({
      ...prev,
      [rabItemId]: { ...prev[rabItemId], files: nextFiles }
    }));

    if (nextFiles.length === 0) {
      const item = (data?.items || []).find((it) => it.rabItemId === rabItemId);
      const breakdown = (item?.dailyBreakdown || []).find((day) => toInputDate(day.date) === selectedDate);
      const initialPercent = breakdown && breakdown.hasProgress ? String(breakdown.progress ?? 0) : "0";
      if (String(current.percent ?? "0") === initialPercent) {
        setUnsavedChanges((prev) => {
          const next = new Set(prev);
          next.delete(rabItemId);
          return next;
        });
      }
    }
  };

  const handleDeletePhoto = async (item, photoUrl) => {
    if (!projectId || !selectedDate || !photoUrl) return;
    if (!window.confirm("Yakin ingin menghapus foto ini?")) return;

    setBusyItems((prev) => ({ ...prev, [item.rabItemId]: true }));

    try {
      await toast.promise(
        joinOpnameService.deleteProgressPhoto(item.rabItemId, selectedDate, photoUrl),
        {
          loading: "Menghapus foto...",
          success: "Foto berhasil dihapus.",
          error: (err) => err.message || "Gagal menghapus foto."
        }
      );

      setProgressInputs((prev) => {
        const current = prev[item.rabItemId];
        if (!current) return prev;
        return {
          ...prev,
          [item.rabItemId]: {
            ...current,
            existingPhotoUrls: (current.existingPhotoUrls || []).filter((u) => u !== photoUrl)
          }
        };
      });

      setData((prev) => {
        if (!prev?.items) return prev;
        return {
          ...prev,
          items: prev.items.map((it) => {
            if (it.rabItemId !== item.rabItemId) return it;
            return {
              ...it,
              dailyBreakdown: (it.dailyBreakdown || []).map((day) => {
                if (toInputDate(day.date) !== selectedDate) return day;
                return {
                  ...day,
                  photoUrls: (day.photoUrls || []).filter((u) => u !== photoUrl)
                };
              })
            };
          })
        };
      });
    } catch (err) {
      console.error(err);
    } finally {
      setBusyItems((prev) => ({ ...prev, [item.rabItemId]: false }));
    }
  };

  const handleSaveProgress = async (item) => {
    if (!projectId) return;
    if (!selectedDate) return showNotice("error", "Pilih tanggal progress terlebih dahulu.");

    const inputData = progressInputs[item.rabItemId];
    const progress = Number(inputData?.percent || 0);

    if (!Number.isFinite(progress) || progress > 100) {
      return showNotice("error", "Progress maksimal 100%.");
    }

    setBusyItems((prev) => ({ ...prev, [item.rabItemId]: true }));
    
    toast.promise(joinOpnameService.updateProgress(item.rabItemId, selectedDate, progress, inputData.files), {
      loading: 'Menyimpan progress...',
      success: `Progress "${item.name}" berhasil disimpan.`,
      error: (err) => err.message || 'Gagal menyimpan progress.'
    }).then(() => {
      setUnsavedChanges((prev) => {
        const next = new Set(prev);
        next.delete(item.rabItemId);
        return next;
      });
      fetchJoinOpname(projectId, discipline, activeSubCategoryId);
    }).catch(err => {
      console.error(err);
    }).finally(() => {
      setBusyItems((prev) => ({ ...prev, [item.rabItemId]: false }));
    });
  };

  const handleSaveAllProgress = async () => {
    if (!projectId) return;
    if (!selectedDate) return showNotice("error", "Pilih tanggal progress terlebih dahulu.");
    if (unsavedChanges.size === 0) return;

    const itemsToSave = (data?.items || []).filter(i => unsavedChanges.has(i.rabItemId) && !i.hasChildren);
    if (itemsToSave.length === 0) return;

    setSavingBatch(true);
    const newBusy = {};
    itemsToSave.forEach(i => newBusy[i.rabItemId] = true);
    setBusyItems(prev => ({ ...prev, ...newBusy }));

    const promises = itemsToSave.map(item => {
      const inputData = progressInputs[item.rabItemId];
      const progress = Number(inputData?.percent || 0);
      return joinOpnameService.updateProgress(item.rabItemId, selectedDate, progress, inputData.files);
    });

    toast.promise(Promise.all(promises), {
      loading: 'Menyimpan semua progress...',
      success: `Berhasil menyimpan ${itemsToSave.length} pekerjaan.`,
      error: 'Beberapa progress gagal disimpan.'
    }).then(() => {
      setUnsavedChanges(new Set());
      fetchJoinOpname(projectId, discipline, activeSubCategoryId);
    }).finally(() => {
      setSavingBatch(false);
      setBusyItems(prev => {
        const next = { ...prev };
        itemsToSave.forEach(i => next[i.rabItemId] = false);
        return next;
      });
    });
  };

  const items = useMemo(() => data?.items || [], [data]);
  const days = useMemo(() => data?.days || [], [data]);
  const totalDays = data?.totalDays || 0;
  const startDate = data?.startDate || null;

  const manualEarlySet = useMemo(
    () => new Set(manualEarlyByDate[selectedDate] || []),
    [manualEarlyByDate, selectedDate]
  );

  const { groupedItems, scheduleFilterCounts, earlyCandidates } = useMemo(() => {
    const counts = { ALL: 0, IN_SCHEDULE: 0, EARLY: 0, LATE: 0 };
    const candidates = [];
    const classifiedLeaves = new Map();

    items.forEach((item) => {
      if (item.hasChildren) return;

      const entry = item.progressEntries?.[selectedDate];
      const breakdown = (item.dailyBreakdown || []).find((day) => toInputDate(day.date) === selectedDate);
      const hasProgressToday = !!entry || !!breakdown?.hasProgress;
      const rekap = Number(item.rekapProgress) || 0;
      const isManualEarly = manualEarlySet.has(item.rabItemId);

      let rowTimingMode;
      let shouldInclude;

      if (!item.hasSchedule || !item.startDate || !item.endDate) {
        rowTimingMode = "UNSCHEDULED";
        shouldInclude = rekap < 100 || hasProgressToday;
      } else if (selectedDate && selectedDate < item.startDate) {
        rowTimingMode = "EARLY";
        shouldInclude = hasProgressToday || isManualEarly;
        if (!shouldInclude && rekap < 100) {
          candidates.push(item);
        }
      } else if (selectedDate && selectedDate > item.endDate) {
        rowTimingMode = "LATE";
        shouldInclude = rekap < 100 || hasProgressToday;
      } else {
        rowTimingMode = "IN_SCHEDULE";
        shouldInclude = true;
      }

      if (!shouldInclude) return;

      counts.ALL += 1;
      if (rowTimingMode === "EARLY") counts.EARLY += 1;
      else if (rowTimingMode === "LATE") counts.LATE += 1;
      else counts.IN_SCHEDULE += 1;

      const matchesFilter =
        scheduleFilter === "ALL" ||
        (scheduleFilter === "EARLY" && rowTimingMode === "EARLY") ||
        (scheduleFilter === "LATE" && rowTimingMode === "LATE") ||
        (scheduleFilter === "IN_SCHEDULE" && (rowTimingMode === "IN_SCHEDULE" || rowTimingMode === "UNSCHEDULED"));

      if (matchesFilter) {
        classifiedLeaves.set(item.rabItemId, {
          ...item,
          rowTimingMode,
          isManualEarly: isManualEarly && !hasProgressToday,
        });
      }
    });

    const visibleParentIds = new Set();
    classifiedLeaves.forEach((leaf) => {
      if (leaf.parentRabItemId) visibleParentIds.add(leaf.parentRabItemId);
    });

    const groups = new Map();
    items.forEach((item) => {
      if (item.hasChildren) {
        if (!visibleParentIds.has(item.rabItemId)) return;
        const groupName = item.groupName || "Tanpa Group";
        if (!groups.has(groupName)) groups.set(groupName, []);
        groups.get(groupName).push(item);
      } else {
        const enriched = classifiedLeaves.get(item.rabItemId);
        if (!enriched) return;
        const groupName = item.groupName || "Tanpa Group";
        if (!groups.has(groupName)) groups.set(groupName, []);
        groups.get(groupName).push(enriched);
      }
    });

    return {
      groupedItems: Array.from(groups.entries()).filter(([, groupItems]) =>
        groupItems.some((it) => !it.hasChildren)
      ),
      scheduleFilterCounts: counts,
      earlyCandidates: candidates,
    };
  }, [items, selectedDate, manualEarlySet, scheduleFilter]);

  const selectedDay = useMemo(() => days.find((day) => toInputDate(day.date) === selectedDate), [days, selectedDate]);

  const summary = useMemo(() => {
    if (!items.length) return { totalItems: 0, completed: 0, qualityCheck: 0, onProgress: 0, notStarted: 0, accumulatedWeight: 0, unfilledDays: 0 };
    let completed = 0, qualityCheck = 0, onProgress = 0, notStarted = 0;
    let accumulatedWeight = 0;

    let totalItems = 0;

    items.forEach((item) => {
      if (item.hasChildren) return;
      totalItems += 1;
      const progress = Number(item.rekapProgress) || 0;
      accumulatedWeight += (Number(item.weight) * progress) / 100;

      if (progress >= 100) completed += 1;
      else if (progress >= 95) qualityCheck += 1;
      else if (progress > 0) onProgress += 1;
      else notStarted += 1;
    });

    let unfilledDays = 0;
    if (days.length > 0) {
      const today = new Date().setHours(0,0,0,0);
      days.forEach(day => {
        const dayTime = new Date(day.date).setHours(0,0,0,0);
        if (dayTime > today) return; // Ignore future days
        
        let hasExpected = false;
        let missed = false;
        
        items.forEach(item => {
          if (item.hasChildren) return;
          if (item.rekapProgress >= 100) return; // Ignore jika sudah 100%
          
          const breakdown = item.dailyBreakdown?.find(r => r.dayNumber === day.dayNumber);
          if (breakdown?.inSchedule) {
            hasExpected = true;
            if (!breakdown.hasProgress) {
              missed = true;
            }
          }
        });
        
        if (hasExpected && missed) {
          unfilledDays++;
        }
      });
    }

    return { totalItems, completed, qualityCheck, onProgress, notStarted, accumulatedWeight, unfilledDays };
  }, [items, days]);

  return {
    projectId, projectList, loadingProjects, projectError,
    data, loading, error, notice,
    selectedDate, progressInputs, busyItems,
    handleProjectChange, handleDateChange, handleProgressChange, handleFileChange, handleRemovePendingFile, handleDeletePhoto, handleSaveProgress,
    items, days, totalDays, startDate, groupedItems, selectedDay, summary,
    discipline, setDiscipline, filterLabel, setFilterLabel,
    activeSubCategoryId, setActiveSubCategoryId,
    filterSubcategories, loadingFilterSubcategories, subCategoryCounts,
    unsavedChanges, savingBatch, handleSaveAllProgress,
    scheduleFilter, setScheduleFilter, scheduleFilterCounts,
    earlyCandidates, handleAddManualEarlyItems, handleRemoveManualEarlyItem
  };
}