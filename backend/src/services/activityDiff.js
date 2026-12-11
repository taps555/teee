'use strict';

// Konteks per-request untuk mengumpulkan diff perubahan data (before/after).
// Dipakai Prisma extension (pencatat) dan middleware activityLogger (penulis log).
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();

function createStore() {
  return { diffs: [] };
}

function runWithStore(store, fn) {
  return als.run(store, fn);
}

function currentStore() {
  return als.getStore() || null;
}

function isActive() {
  return Boolean(als.getStore());
}

function pushDiff(diff) {
  const store = als.getStore();
  if (!store || !Array.isArray(store.diffs)) return;
  if (store.diffs.length >= 30) return;
  store.diffs.push(diff);
}

module.exports = { createStore, runWithStore, currentStore, isActive, pushDiff };
