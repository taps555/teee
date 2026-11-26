"use strict";

/**
 * Nama sheet Excel: maksimal 31 karakter, tanpa karakter terlarang
 * ([]:*?/\), dan unik di dalam satu workbook.
 */
const MAX_SHEET_NAME = 31;
const INVALID_CHARS = /[\[\]:*?/\\]/g;
const RESERVED = new Set(["history"]);

function sanitize(raw, fallback = "Sheet") {
  const text = String(raw || "")
    .replace(INVALID_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || fallback;
}

function uniqueSheetName(usedNames, desired, fallback = "Sheet") {
  const set = usedNames instanceof Set ? usedNames : new Set();
  const base = sanitize(desired, fallback).slice(0, MAX_SHEET_NAME);
  let name = base;
  let index = 2;
  const isTaken = (candidate) =>
    set.has(candidate.toLowerCase()) || RESERVED.has(candidate.toLowerCase());
  while (isTaken(name)) {
    const suffix = ` (${index++})`;
    name = `${base.slice(0, MAX_SHEET_NAME - suffix.length)}${suffix}`;
  }
  return name;
}

module.exports = { uniqueSheetName, sanitize, MAX_SHEET_NAME };
