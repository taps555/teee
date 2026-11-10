"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { computeNextAhspReference } = require("./hspkCodeService");

test("computeNextAhspReference increments the deepest segment of the existing branch", () => {
  const references = [
    "1.1.1.1",
    "1.1.1.2",
    "1.1.1.6",
  ];
  const next = computeNextAhspReference(references, "1.1.1");
  assert.equal(next, "1.1.1.7");
});

test("computeNextAhspReference handles 5-segment codes (e.g. galian tanah)", () => {
  const references = [
    "1.2.1.1.1",
    "1.2.1.1.8",
  ];
  const next = computeNextAhspReference(references, "1.2.1.1");
  assert.equal(next, "1.2.1.1.9");
});

test("computeNextAhspReference falls back to .1 when no references exist", () => {
  const next = computeNextAhspReference([], "2.3.1");
  assert.equal(next, "2.3.1.1");
});
