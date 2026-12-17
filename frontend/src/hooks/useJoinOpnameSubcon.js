import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { toast, confirmDialog } from '../components/ToastHost';
import { joinOpnameSubconService } from "../services/joinOpnameSubconService";
import { toInputDate } from "../services/utils";
import {
  matchesJoinOpnameSearch,
  filterBreakdownItemsBySearch,
} from "../utils/joinOpnameSearch";

function getLocalTodayInputDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function useJoinOpnameSubcon(initialProjectId, onProjectChange) {
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId || "");
  const [prevInitialProjectId, setPrevInitialProjectId] = useState(initialProjectId || "");
  if ((initialProjectId || "") !== prevInitialProjectId) {
    setPrevInitialProjectId(initialProjectId || "");
    if (initialProjectId) {
      setSelectedProjectId(initialProjectId);
    }
  }
  const projectId = selectedProjectId;

  const [projectList, setProjectList] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectError, setProjectError] = useState(null);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const [selectedDate, setSelectedDate] = useState("");
  const [progressInputs, setProgressInputs] = useState({});
  const [busyItems, setBusyItems] = useState({});

  const [workCategoryId, setWorkCategoryId] = useState("");
  const [activeSubCategoryId, setActiveSubCategoryId] = useState("");
  const [unsavedChanges, setUnsavedChanges] = useState(new Set());
  const [savingBatch, setSavingBatch] = useState(false);
  const [scheduleFilter, setScheduleFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [manualEarlyByDate, setManualEarlyByDate] = useState({});

  const requestSeqRef = useRef(0);
  const skipNextFetchRef = useRef(false);
  const selectedDateRef = useRef(selectedDate);
  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  const buildProgressInputs = useCallback((items, date) => {
    const result = {};
    if (!date) return result;
    items.forEach((item) => {
      const entry = item.progressEntries?.[date];
      const breakdown = (item.dailyBreakdown || []).find(
        (day) => toInputDate(day.date) === date,
      );
      const hasEntry = Boolean(entry) || Boolean(breakdown?.hasProgress);

      let defaultPercent = "0";
      if (hasEntry) {
        defaultPercent = String(entry?.percent ?? breakdown?.progress ?? 0);
      }

      result[item.itemKey] = {
        percent: defaultPercent,
        files: [],
        existingPhotoUrls: entry?.photoUrls || breakdown?.photoUrls || [],
      };
    });
    return result;
  }, []);

  const reloadSubconData = useCallback(
    async (id, catId = workCategoryId, subCatId = activeSubCategoryId) => {
      if (!id) {
        setData(null);
        return;
      }
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const json = await joinOpnameSubconService.getJoinOpnameSubcon(
          id,
          catId,
          subCatId,
        );
        if (seq !== requestSeqRef.current) return;
        setData(json);
        if (!catId && json?.activeWorkCategoryId) {
          skipNextFetchRef.current = true;
          setWorkCategoryId(json.activeWorkCategoryId);
        }
        const currentDate = selectedDateRef.current;
        if (!currentDate) {
          const initDate = getLocalTodayInputDate();
          setSelectedDate(initDate);
          setProgressInputs(buildProgressInputs(json?.items || [], initDate));
        } else {
          setProgressInputs(buildProgressInputs(json?.items || [], currentDate));
        }
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(err.message);
      } finally {
        if (seq === requestSeqRef.current) setLoading(false);
      }
    },
    [workCategoryId, activeSubCategoryId, buildProgressInputs],
  );

  useEffect(() => {
    let cancelled = false;
    joinOpnameSubconService
      .getProjects()
      .then((json) => {
        if (cancelled) return;
        const projects = Array.isArray(json)
          ? json
          : json?.data || json?.projects || [];
        setProjectList(projects);
      })
      .catch((err) => {
        if (!cancelled) setProjectError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingProjects(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    if (!projectId) return;

    let cancelled = false;
    const seq = ++requestSeqRef.current;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
    });

    joinOpnameSubconService
      .getJoinOpnameSubcon(projectId, workCategoryId, activeSubCategoryId)
      .then((json) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setData(json);
        if (!workCategoryId && json?.activeWorkCategoryId) {
          skipNextFetchRef.current = true;
          setWorkCategoryId(json.activeWorkCategoryId);
        }
        const currentDate = selectedDateRef.current;
        if (!currentDate) {
          const initDate = getLocalTodayInputDate();
          setSelectedDate(initDate);
          setProgressInputs(buildProgressInputs(json?.items || [], initDate));
        } else {
          setProgressInputs(buildProgressInputs(json?.items || [], currentDate));
        }
      })
      .catch((err) => {
        if (!cancelled && seq === requestSeqRef.current) {
          setError(err.message);
        }
      })
      .finally(() => {
        if (!cancelled && seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, workCategoryId, activeSubCategoryId, buildProgressInputs]);

  const handleProjectChange = async (e) => {
    if (
      unsavedChanges.size > 0 &&
      !(await confirmDialog("Ada pekerjaan yang belum disimpan! Yakin ingin pindah project?"))
    ) {
      return false;
    }
    const nextProjectId = e.target.value;
    setSelectedProjectId(nextProjectId);
    setData(null);
    setError(null);
    setProgressInputs({});
    setSelectedDate("");
    setWorkCategoryId("");
    setActiveSubCategoryId("");
    setUnsavedChanges(new Set());
    setManualEarlyByDate({});
    setScheduleFilter("ALL");
    setSearchQuery("");
    onProjectChange?.(nextProjectId || null);
    return true;
  };

  const handleSelectCategory = async (cat) => {
    if (!cat?.unlocked) {
      toast.error("SPK Subcon kategori ini belum di tandatangani", {
        id: "jo-subcon-locked",
      });
      return;
    }
    if (cat.workCategoryId === workCategoryId) return;
    if (
      unsavedChanges.size > 0 &&
      !(await confirmDialog("Ada pekerjaan yang belum disimpan! Yakin ingin ganti kategori?"))
    ) {
      return;
    }
    setWorkCategoryId(cat.workCategoryId);
    setActiveSubCategoryId("");
    setUnsavedChanges(new Set());
    setManualEarlyByDate({});
    setScheduleFilter("ALL");
  };

  const handleSelectSubCategory = async (subCatId) => {
    if (subCatId === activeSubCategoryId) return;
    if (
      unsavedChanges.size > 0 &&
      !(await confirmDialog("Ada pekerjaan yang belum disimpan! Yakin ingin ganti subkategori?"))
    ) {
      return;
    }
    setActiveSubCategoryId(subCatId);
    setUnsavedChanges(new Set());
  };

  const handleDateChange = async (e) => {
    if (
      unsavedChanges.size > 0 &&
      !(await confirmDialog("Ada pekerjaan yang belum disimpan! Yakin ingin pindah tanggal?"))
    ) {
      return;
    }
    const date = e.target.value;
    setSelectedDate(date);
    setProgressInputs(buildProgressInputs(data?.items || [], date));
    setUnsavedChanges(new Set());
  };

  const handleAddManualEarlyItems = useCallback(
    (itemKeys) => {
      if (!selectedDate || !Array.isArray(itemKeys) || itemKeys.length === 0) return;
      setManualEarlyByDate((prev) => {
        const existing = prev[selectedDate] || [];
        const merged = Array.from(new Set([...existing, ...itemKeys]));
        return { ...prev, [selectedDate]: merged };
      });
    },
    [selectedDate],
  );

  const handleRemoveManualEarlyItem = useCallback(
    (itemKey) => {
      if (!selectedDate) return;
      setManualEarlyByDate((prev) => {
        const existing = prev[selectedDate] || [];
        return { ...prev, [selectedDate]: existing.filter((id) => id !== itemKey) };
      });
    },
    [selectedDate],
  );

  const handleProgressChange = (itemKey, value) => {
    let numericValue = value.replace(/[^0-9.-]/g, "");
    if (numericValue !== "" && numericValue !== "-" && Number(numericValue) > 100) {
      numericValue = "100";
    }
    setProgressInputs((prev) => ({
      ...prev,
      [itemKey]: { ...prev[itemKey], percent: numericValue },
    }));
    setUnsavedChanges((prev) => new Set(prev).add(itemKey));
  };

  const handleFileChange = (itemKey, fileList) => {
    const newFiles = Array.from(fileList || []);
    if (newFiles.length === 0) return;
    setProgressInputs((prev) => {
      const current = prev[itemKey] || {
        percent: "0",
        files: [],
        existingPhotoUrls: [],
      };
      return {
        ...prev,
        [itemKey]: {
          ...current,
          files: [...(current.files || []), ...newFiles],
        },
      };
    });
    setUnsavedChanges((prev) => new Set(prev).add(itemKey));
  };

  const handleRemovePendingFile = (itemKey, fileIndex) => {
    const current = progressInputs[itemKey];
    if (!current || !Array.isArray(current.files)) return;
    const nextFiles = current.files.filter((_, idx) => idx !== fileIndex);
    setProgressInputs((prev) => ({
      ...prev,
      [itemKey]: { ...prev[itemKey], files: nextFiles },
    }));

    if (nextFiles.length === 0) {
      const item = (data?.items || []).find((it) => it.itemKey === itemKey);
      const breakdown = (item?.dailyBreakdown || []).find(
        (day) => toInputDate(day.date) === selectedDate,
      );
      const initialPercent =
        breakdown && breakdown.hasProgress ? String(breakdown.progress ?? 0) : "0";
      if (String(current.percent ?? "0") === initialPercent) {
        setUnsavedChanges((prev) => {
          const next = new Set(prev);
          next.delete(itemKey);
          return next;
        });
      }
    }
  };

  const handleDeletePhoto = async (item, photoUrl) => {
    if (!projectId || !selectedDate || !photoUrl) return;
    if (!(await confirmDialog("Yakin ingin menghapus foto ini?"))) return;

    setBusyItems((prev) => ({ ...prev, [item.itemKey]: true }));
    try {
      const deleteReq = item.isNonSubcon
        ? joinOpnameSubconService.deleteNonSubconProgressPhoto(
            item.rabItemId,
            selectedDate,
            photoUrl,
          )
        : joinOpnameSubconService.deleteProgressPhoto(
            item.spkContractId,
            item.poJasaItemId,
            selectedDate,
            photoUrl,
          );
      await toast.promise(deleteReq, {
        loading: "Menghapus foto...",
        success: "Foto berhasil dihapus.",
        error: (err) => err.message || "Gagal menghapus foto.",
      });

      setProgressInputs((prev) => {
        const current = prev[item.itemKey];
        if (!current) return prev;
        return {
          ...prev,
          [item.itemKey]: {
            ...current,
            existingPhotoUrls: (current.existingPhotoUrls || []).filter(
              (u) => u !== photoUrl,
            ),
          },
        };
      });

      setData((prev) => {
        if (!prev?.items) return prev;
        return {
          ...prev,
          items: prev.items.map((it) => {
            if (it.itemKey !== item.itemKey) return it;
            return {
              ...it,
              dailyBreakdown: (it.dailyBreakdown || []).map((day) => {
                if (toInputDate(day.date) !== selectedDate) return day;
                return {
                  ...day,
                  photoUrls: (day.photoUrls || []).filter((u) => u !== photoUrl),
                };
              }),
            };
          }),
        };
      });
    } catch (err) {
      console.error(err);
    } finally {
      setBusyItems((prev) => ({ ...prev, [item.itemKey]: false }));
    }
  };

  const handleSaveProgress = async (item) => {
    if (!projectId) return;
    if (!selectedDate) {
      return toast.error("Pilih tanggal progress terlebih dahulu.");
    }

    const inputData = progressInputs[item.itemKey];
    const progress = Number(inputData?.percent || 0);
    if (!Number.isFinite(progress) || progress > 100) {
      return toast.error("Progress maksimal 100%.");
    }

    setBusyItems((prev) => ({ ...prev, [item.itemKey]: true }));
    const saveReq = item.isNonSubcon
      ? joinOpnameSubconService.updateNonSubconProgress(
          item.rabItemId,
          selectedDate,
          progress,
          inputData?.files,
        )
      : joinOpnameSubconService.updateProgress(
          item.spkContractId,
          item.poJasaItemId,
          selectedDate,
          progress,
          inputData?.files,
        );
    toast
      .promise(saveReq, {
        loading: "Menyimpan progress...",
        success: `Progress "${item.name}" berhasil disimpan.`,
        error: (err) => err.message || "Gagal menyimpan progress.",
      })
      .then(() => {
        setUnsavedChanges((prev) => {
          const next = new Set(prev);
          next.delete(item.itemKey);
          return next;
        });
        reloadSubconData(projectId, workCategoryId, activeSubCategoryId);
      })
      .catch((err) => {
        console.error(err);
      })
      .finally(() => {
        setBusyItems((prev) => ({ ...prev, [item.itemKey]: false }));
      });
  };

  const handleSaveAllProgress = async () => {
    if (!projectId) return;
    if (!selectedDate) {
      return toast.error("Pilih tanggal progress terlebih dahulu.");
    }
    if (unsavedChanges.size === 0) return;

    const itemsToSave = (data?.items || []).filter((i) =>
      unsavedChanges.has(i.itemKey),
    );
    if (itemsToSave.length === 0) return;

    setSavingBatch(true);
    const newBusy = {};
    itemsToSave.forEach((i) => {
      newBusy[i.itemKey] = true;
    });
    setBusyItems((prev) => ({ ...prev, ...newBusy }));

    const promises = itemsToSave.map((item) => {
      const inputData = progressInputs[item.itemKey];
      const progress = Number(inputData?.percent || 0);
      if (item.isNonSubcon) {
        return joinOpnameSubconService.updateNonSubconProgress(
          item.rabItemId,
          selectedDate,
          progress,
          inputData?.files,
        );
      }
      return joinOpnameSubconService.updateProgress(
        item.spkContractId,
        item.poJasaItemId,
        selectedDate,
        progress,
        inputData?.files,
      );
    });

    toast
      .promise(Promise.all(promises), {
        loading: "Menyimpan semua progress...",
        success: `Berhasil menyimpan ${itemsToSave.length} pekerjaan.`,
        error: "Beberapa progress gagal disimpan.",
      })
      .then(() => {
        setUnsavedChanges(new Set());
        reloadSubconData(projectId, workCategoryId, activeSubCategoryId);
      })
      .finally(() => {
        setSavingBatch(false);
        setBusyItems((prev) => {
          const next = { ...prev };
          itemsToSave.forEach((i) => {
            next[i.itemKey] = false;
          });
          return next;
        });
      });
  };

  const items = useMemo(() => data?.items || [], [data]);
  const days = useMemo(() => data?.days || [], [data]);
  const dailySummary = useMemo(() => data?.dailySummary || [], [data]);
  const isNonSubconView = Boolean(data?.isNonSubconView);
  const categories = useMemo(() => data?.categories || [], [data]);
  const subcategories = useMemo(() => data?.subcategories || [], [data]);
  const subCategoryCounts = useMemo(() => data?.subCategoryCounts || {}, [data]);
  const unlockedSpks = useMemo(() => data?.unlockedSpks || [], [data]);
  const totalDays = data?.totalDays || 0;
  const startDate = data?.startDate || null;

  const manualEarlySet = useMemo(
    () => new Set(manualEarlyByDate[selectedDate] || []),
    [manualEarlyByDate, selectedDate],
  );

  const { groupedItems, scheduleFilterCounts, earlyCandidates } = useMemo(() => {
    const counts = { ALL: 0, IN_SCHEDULE: 0, EARLY: 0, LATE: 0 };
    const candidates = [];
    const classifiedLeaves = new Map();

    items.forEach((item) => {
      const entry = item.progressEntries?.[selectedDate];
      const breakdown = (item.dailyBreakdown || []).find(
        (day) => toInputDate(day.date) === selectedDate,
      );
      const hasProgressToday = Boolean(entry) || Boolean(breakdown?.hasProgress);
      const rekap = Number(item.rekapProgress) || 0;
      const isManualEarly = manualEarlySet.has(item.itemKey);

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
      if (!matchesJoinOpnameSearch(item, searchQuery)) return;

      counts.ALL += 1;
      if (rowTimingMode === "EARLY") counts.EARLY += 1;
      else if (rowTimingMode === "LATE") counts.LATE += 1;
      else counts.IN_SCHEDULE += 1;

      const matchesFilter =
        scheduleFilter === "ALL" ||
        (scheduleFilter === "EARLY" && rowTimingMode === "EARLY") ||
        (scheduleFilter === "LATE" && rowTimingMode === "LATE") ||
        (scheduleFilter === "IN_SCHEDULE" &&
          (rowTimingMode === "IN_SCHEDULE" || rowTimingMode === "UNSCHEDULED"));

      if (matchesFilter) {
        classifiedLeaves.set(item.itemKey, {
          ...item,
          rowTimingMode,
          isManualEarly: isManualEarly && !hasProgressToday,
        });
      }
    });

    const groups = new Map();
    items.forEach((item) => {
      const enriched = classifiedLeaves.get(item.itemKey);
      if (!enriched) return;
      const groupName = item.groupName || "Tanpa Group";
      if (!groups.has(groupName)) groups.set(groupName, []);
      groups.get(groupName).push(enriched);
    });

    return {
      groupedItems: Array.from(groups.entries()),
      scheduleFilterCounts: counts,
      earlyCandidates: candidates,
    };
  }, [items, selectedDate, manualEarlySet, scheduleFilter, searchQuery]);

  const filteredBreakdownItems = useMemo(
    () => filterBreakdownItemsBySearch(items, searchQuery),
    [items, searchQuery],
  );

  const selectedDay = useMemo(
    () => days.find((day) => toInputDate(day.date) === selectedDate),
    [days, selectedDate],
  );

  const summary = useMemo(() => {
    if (!items.length) {
      return {
        totalItems: 0,
        completed: 0,
        qualityCheck: 0,
        onProgress: 0,
        notStarted: 0,
        accumulatedWeight: 0,
        unfilledDays: 0,
      };
    }
    let completed = 0;
    let qualityCheck = 0;
    let onProgress = 0;
    let notStarted = 0;
    let accumulatedWeight = 0;

    items.forEach((item) => {
      const progress = Number(item.rekapProgress) || 0;
      accumulatedWeight += (Number(item.weight) * progress) / 100;

      if (progress >= 100) completed += 1;
      else if (progress >= 95) qualityCheck += 1;
      else if (progress > 0) onProgress += 1;
      else notStarted += 1;
    });

    let unfilledDays = 0;
    if (days.length > 0) {
      const today = new Date().setHours(0, 0, 0, 0);
      days.forEach((day) => {
        const dayTime = new Date(day.date).setHours(0, 0, 0, 0);
        if (dayTime > today) return;

        let hasExpected = false;
        let missed = false;
        items.forEach((item) => {
          if (item.rekapProgress >= 100) return;
          const breakdown = item.dailyBreakdown?.find(
            (r) => r.dayNumber === day.dayNumber,
          );
          if (breakdown?.inSchedule) {
            hasExpected = true;
            if (!breakdown.hasProgress) {
              missed = true;
            }
          }
        });

        if (hasExpected && missed) {
          unfilledDays += 1;
        }
      });
    }

    return {
      totalItems: items.length,
      completed,
      qualityCheck,
      onProgress,
      notStarted,
      accumulatedWeight,
      unfilledDays,
    };
  }, [items, days]);

  return {
    projectId,
    projectList,
    loadingProjects,
    projectError,
    data,
    loading,
    error,
    selectedDate,
    progressInputs,
    busyItems,
    workCategoryId,
    activeSubCategoryId,
    categories,
    subcategories,
    subCategoryCounts,
    unlockedSpks,
    handleProjectChange,
    handleSelectCategory,
    handleSelectSubCategory,
    handleDateChange,
    handleProgressChange,
    handleFileChange,
    handleRemovePendingFile,
    handleDeletePhoto,
    handleSaveProgress,
    handleSaveAllProgress,
    items,
    days,
    dailySummary,
    isNonSubconView,
    totalDays,
    startDate,
    groupedItems,
    filteredBreakdownItems,
    selectedDay,
    summary,
    unsavedChanges,
    savingBatch,
    scheduleFilter,
    setScheduleFilter,
    scheduleFilterCounts,
    searchQuery,
    setSearchQuery,
    earlyCandidates,
    handleAddManualEarlyItems,
    handleRemoveManualEarlyItem,
  };
}
