"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  computeItemScheduleTiming,
  statusForProgress,
  formatStatusWithTiming,
  formatScheduleTimingBadge,
} = require("./scheduleStatusHelper");

test("marks item as early when work is logged before TS startDate and preserves history", () => {
  const timing = computeItemScheduleTiming({
    timeSchedule: {
      startDate: "2026-11-10T00:00:00.000Z",
      endDate: "2026-11-15T00:00:00.000Z",
    },
    dailyProgress: [
      { date: "2026-11-08T00:00:00.000Z", progressPercent: 25, photoUrls: [] },
      { date: "2026-11-12T00:00:00.000Z", progressPercent: 75, photoUrls: [] },
    ],
    referenceDateKey: "2026-11-16",
  });

  assert.equal(timing.isEarly, true);
  assert.equal(timing.isActiveLate, false);
  assert.equal(timing.isCompletedLate, false);
  assert.equal(timing.isLate, false);
  assert.deepEqual(timing.earlyDates, ["2026-11-08"]);
  assert.equal(timing.firstProgressDate, "2026-11-08");
  assert.equal(timing.lastProgressDate, "2026-11-12");
  assert.equal(formatStatusWithTiming("SELESAI", timing), "SELESAI (LEBIH AWAL)");
  assert.equal(formatScheduleTimingBadge(timing), "Lebih Awal");
});

test("marks item as active late when past endDate and progress < 100%", () => {
  const timing = computeItemScheduleTiming({
    timeSchedule: {
      startDate: "2026-11-10T00:00:00.000Z",
      endDate: "2026-11-15T00:00:00.000Z",
    },
    dailyProgress: [
      { date: "2026-11-14T00:00:00.000Z", progressPercent: 60, photoUrls: [] },
    ],
    referenceDateKey: "2026-11-16",
  });

  assert.equal(timing.isEarly, false);
  assert.equal(timing.isActiveLate, true);
  assert.equal(timing.isCompletedLate, false);
  assert.equal(timing.isLate, true);
  assert.equal(formatStatusWithTiming("ON PROGRESS", timing), "ON PROGRESS (TELAT)");
  assert.equal(formatScheduleTimingBadge(timing), "Telat");
});

test("marks item as Selesai (Telat) when finished 100% after endDate", () => {
  const timing = computeItemScheduleTiming({
    timeSchedule: {
      startDate: "2026-11-10T00:00:00.000Z",
      endDate: "2026-11-15T00:00:00.000Z",
    },
    dailyProgress: [
      { date: "2026-11-14T00:00:00.000Z", progressPercent: 60, photoUrls: [] },
      { date: "2026-11-17T00:00:00.000Z", progressPercent: 40, photoUrls: [] },
    ],
    referenceDateKey: "2026-11-18",
  });

  assert.equal(timing.rekapProgress, 100);
  assert.equal(timing.isActiveLate, false);
  assert.equal(timing.isCompletedLate, true);
  assert.equal(timing.isLate, true);
  assert.deepEqual(timing.lateDates, ["2026-11-17"]);
  assert.equal(formatStatusWithTiming("SELESAI", timing), "SELESAI (TELAT)");
  assert.equal(formatScheduleTimingBadge(timing), "Selesai (Telat)");
});

test("supports both Early and Late flags simultaneously on the same item", () => {
  const timing = computeItemScheduleTiming({
    timeSchedule: {
      startDate: "2026-11-10T00:00:00.000Z",
      endDate: "2026-11-15T00:00:00.000Z",
    },
    dailyProgress: [
      { date: "2026-11-09T00:00:00.000Z", progressPercent: 30, photoUrls: [] },
      { date: "2026-11-17T00:00:00.000Z", progressPercent: 70, photoUrls: [] },
    ],
    referenceDateKey: "2026-11-18",
  });

  assert.equal(timing.isEarly, true);
  assert.equal(timing.isCompletedLate, true);
  assert.equal(formatStatusWithTiming("SELESAI", timing), "SELESAI (LEBIH AWAL, TELAT)");
  assert.equal(formatScheduleTimingBadge(timing), "Lebih Awal | Selesai (Telat)");
});

test("ignores 0% entries without photos when computing early/late flags", () => {
  const timing = computeItemScheduleTiming({
    timeSchedule: {
      startDate: "2026-11-10T00:00:00.000Z",
      endDate: "2026-11-15T00:00:00.000Z",
    },
    dailyProgress: [
      { date: "2026-11-08T00:00:00.000Z", progressPercent: 0, photoUrls: [] },
    ],
    referenceDateKey: "2026-11-12",
  });

  assert.equal(timing.isEarly, false);
  assert.equal(timing.isLate, false);
});

test("statusForProgress applies 0% belum mulai, 1-94% on progress, 95-99% qc, 100% selesai", () => {
  assert.equal(statusForProgress(0), "BELUM MULAI");
  assert.equal(statusForProgress(0.5), "ON PROGRESS");
  assert.equal(statusForProgress(1), "ON PROGRESS");
  assert.equal(statusForProgress(50), "ON PROGRESS");
  assert.equal(statusForProgress(94), "ON PROGRESS");
  assert.equal(statusForProgress(94.99), "ON PROGRESS");
  assert.equal(statusForProgress(95), "QUALITY CHECK");
  assert.equal(statusForProgress(99), "QUALITY CHECK");
  assert.equal(statusForProgress(100), "SELESAI");
});
