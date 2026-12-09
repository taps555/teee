import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { joinOpnameService } from "../services/joinOpnameService";
import { workCategoryService } from "../services/workCategoryService";
import { getLocalTodayInputDate, toInputDate } from "../services/utils";
import {
  buildParentNameMap,
  matchesJoinOpnameSearch,
  filterBreakdownItemsBySearch,
} from "../utils/joinOpnameSearch";

export function useJoinOpname(initialProjectId, onProjectChange) {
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
  const [discipline, setDisciplineState] = useState("General");
  const [filterLabel, setFilterLabel] = useState("General");

  // State subkategori (hierarki 2-tier: Kategori -> Subkategori)
  const [activeSubCategoryId, setActiveSubCategoryId] = useState("");
  const [filterSubcategories, setFilterSubcategories] = useState([]);
  const [loadingFilterSubcategories, setLoadingFilterSubcategories] = useState(false);
  const [subCategoryCounts, setSubCategoryCounts] = useState({});
  const subcategoryRequestRef = useRef(0);
  const joinOpnameReqRef = useRef(0);
  const selectedDateRef = useRef(selectedDate);
  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  const [scheduleFilter, setScheduleFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const setDiscipline = useCallback((nextDiscipline) => {
    setDisciplineState(nextDiscipline);
    setActiveSubCategoryId("");
    setFilterSubcategories([]);
    setSubCategoryCounts({});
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
        existingPhotoUrls: entry?.photoUrls || breakdown?.photoUrls || [],
      };
    });
    return result;
  }, []);

  useEffect(() => {
    let cancelled = false;
    joinOpnameService
      .getProjects()
      .then((json) => {
        if (cancelled) return;
        const projects = Array.isArray(json) ? json : (json?.data || json?.projects || []);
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

  // Muat subkategori saat kategori aktif berubah (hierarki: Kategori -> Subkategori)
  useEffect(() => {
    if (!projectId || !discipline || discipline === "General") {
      subcategoryRequestRef.current += 1;
      Promise.resolve().then(() => {
        setFilterSubcategories([]);
        setLoadingFilterSubcategories(false);
      });
      return;
    }

    const reqId = subcategoryRequestRef.current + 1;
    subcategoryRequestRef.current = reqId;
    Promise.resolve().then(() => {
      if (subcategoryRequestRef.current === reqId) {
        setLoadingFilterSubcategories(true);
      }
    });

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

  useEffect(() => {
    if (!projectId) {
      Promise.resolve().then(() => setData(null));
      return;
    }

    let cancelled = false;
    const reqId = ++joinOpnameReqRef.current;
    Promise.resolve().then(() => {
      if (cancelled || joinOpnameReqRef.current !== reqId) return;
      setLoading(true);
      setError(null);
    });

    joinOpnameService
      .getJoinOpname(projectId, discipline === "General" ? "" : discipline, activeSubCategoryId)
      .then((json) => {
        if (cancelled || joinOpnameReqRef.current !== reqId) return;
        setData(json);
        if (!activeSubCategoryId) {
          const counts = {};
          (json?.items || []).forEach((it) => {
            if (it.workSubCategoryId) {
              counts[it.workSubCategoryId] = (counts[it.workSubCategoryId] || 0) + 1;
            }
          });
          setSubCategoryCounts(counts);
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
        if (!cancelled && joinOpnameReqRef.current === reqId) {
          setError(err.message);
        }
      })
      .finally(() => {
        if (!cancelled && joinOpnameReqRef.current === reqId) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, discipline, activeSubCategoryId, buildProgressInputs]);

  const handleProjectChange = (e) => {
    const nextProjectId = e.target.value;
    setSelectedProjectId(nextProjectId);
    setData(null); setError(null); setProgressInputs({}); setSelectedDate("");
    setScheduleFilter("ALL");
    setSearchQuery("");
    onProjectChange?.(nextProjectId || null);
    return true;
  };

  const handleDateChange = (e) => {
    const date = e.target.value;
    setSelectedDate(date);
    setProgressInputs(buildProgressInputs(data?.items || [], date));
  };

  const items = useMemo(() => data?.items || [], [data]);
  const days = useMemo(() => data?.days || [], [data]);
  const dailySummary = useMemo(() => data?.dailySummary || [], [data]);
  const totalDays = data?.totalDays || 0;
  const startDate = data?.startDate || null;

  const { groupedItems, scheduleFilterCounts } = useMemo(() => {
    const counts = { ALL: 0, IN_SCHEDULE: 0, EARLY: 0, LATE: 0 };
    const classifiedLeaves = new Map();
    const parentNameMap = buildParentNameMap(items);

    items.forEach((item) => {
      if (item.hasChildren) return;
      if (!matchesJoinOpnameSearch(item, searchQuery, parentNameMap)) return;

      const entry = item.progressEntries?.[selectedDate];
      const breakdown = (item.dailyBreakdown || []).find((day) => toInputDate(day.date) === selectedDate);
      const hasProgressToday = !!entry || !!breakdown?.hasProgress;
      const rekap = Number(item.rekapProgress) || 0;

      let rowTimingMode;
      let shouldInclude;

      if (!item.hasSchedule || !item.startDate || !item.endDate) {
        rowTimingMode = "UNSCHEDULED";
        shouldInclude = rekap < 100 || hasProgressToday;
      } else if (selectedDate && selectedDate < item.startDate) {
        rowTimingMode = "EARLY";
        shouldInclude = hasProgressToday;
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
    };
  }, [items, selectedDate, scheduleFilter, searchQuery]);

  const filteredBreakdownItems = useMemo(
    () => filterBreakdownItemsBySearch(items, searchQuery),
    [items, searchQuery],
  );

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
    data, loading, error,
    selectedDate, progressInputs,
    handleProjectChange, handleDateChange,
    items, days, dailySummary, totalDays, startDate, groupedItems, filteredBreakdownItems, selectedDay, summary,
    discipline, setDiscipline, filterLabel, setFilterLabel,
    activeSubCategoryId, setActiveSubCategoryId,
    filterSubcategories, loadingFilterSubcategories, subCategoryCounts,
    scheduleFilter, setScheduleFilter, scheduleFilterCounts,
    searchQuery, setSearchQuery,
  };
}