import test from 'node:test';
import assert from 'node:assert/strict';
import {
  numberValue,
  rebalanceOnTermPercentChange,
  rebalanceOnDpChange,
  rebalanceOnRetentionChange,
  rebalanceOnRemoveTerm,
} from './spkPaymentBalance.js';

const sumTermsPct = (terms) =>
  Math.round(terms.reduce((s, t) => s + numberValue(t.percent), 0) * 100) / 100;

test('single term + DP + retention: raising term lowers DP and lowering term raises DP to stay 100%', () => {
  const contractValue = 100_000_000;
  const initialTerms = [{ id: 't1', label: 'Termin 1', percent: 65, amount: 65_000_000 }];

  const raised = rebalanceOnTermPercentChange({
    terms: initialTerms,
    index: 0,
    rawValue: 80,
    dpPercent: 30,
    retentionPercent: 5,
    contractValue,
    allowDp: true,
  });

  assert.equal(raised.terms[0].percent, 80);
  assert.equal(raised.dpPercent, 15);
  assert.equal(raised.dpChanged, true);
  assert.equal(raised.retentionPercent, 5);
  assert.equal(sumTermsPct(raised.terms) + raised.dpPercent + raised.retentionPercent, 100);

  const lowered = rebalanceOnTermPercentChange({
    terms: initialTerms,
    index: 0,
    rawValue: 50,
    dpPercent: 30,
    retentionPercent: 5,
    contractValue,
    allowDp: true,
  });

  assert.equal(lowered.terms[0].percent, 50);
  assert.equal(lowered.dpPercent, 45);
  assert.equal(lowered.dpChanged, true);
  assert.equal(lowered.retentionPercent, 5);
  assert.equal(sumTermsPct(lowered.terms) + lowered.dpPercent + lowered.retentionPercent, 100);
});

test('multiple terms + DP + retention: cascades overflow cleanly and never exceeds 100%', () => {
  const contractValue = 100_000_000;
  const terms = [
    { id: 't1', label: 'Termin 1', percent: 40, amount: 40_000_000 },
    { id: 't2', label: 'Termin 2', percent: 25, amount: 25_000_000 },
  ];

  // Raising T1 to 50 reduces T2 to 15, keeps DP=30 & Ret=5
  const step1 = rebalanceOnTermPercentChange({
    terms,
    index: 0,
    rawValue: 50,
    dpPercent: 30,
    retentionPercent: 5,
    contractValue,
    allowDp: true,
  });
  assert.equal(step1.terms[0].percent, 50);
  assert.equal(step1.terms[1].percent, 15);
  assert.equal(step1.dpPercent, 30);
  assert.equal(step1.retentionPercent, 5);
  assert.equal(sumTermsPct(step1.terms) + step1.dpPercent + step1.retentionPercent, 100);

  // Raising T1 to 75 zeros T2, lowers DP to 20, keeps Ret=5
  const step2 = rebalanceOnTermPercentChange({
    terms,
    index: 0,
    rawValue: 75,
    dpPercent: 30,
    retentionPercent: 5,
    contractValue,
    allowDp: true,
  });
  assert.equal(step2.terms[0].percent, 75);
  assert.equal(step2.terms[1].percent, 0);
  assert.equal(step2.dpPercent, 20);
  assert.equal(step2.dpChanged, true);
  assert.equal(step2.retentionPercent, 5);
  assert.equal(sumTermsPct(step2.terms) + step2.dpPercent + step2.retentionPercent, 100);

  // Raising T1 to 98 zeros T2 & DP, lowers Ret to 2
  const step3 = rebalanceOnTermPercentChange({
    terms,
    index: 0,
    rawValue: 98,
    dpPercent: 30,
    retentionPercent: 5,
    contractValue,
    allowDp: true,
  });
  assert.equal(step3.terms[0].percent, 98);
  assert.equal(step3.terms[1].percent, 0);
  assert.equal(step3.dpPercent, 0);
  assert.equal(step3.retentionPercent, 2);
  assert.equal(step3.retentionChanged, true);
  assert.equal(sumTermsPct(step3.terms) + step3.dpPercent + step3.retentionPercent, 100);

  // Typing 120 clamps T1 to 100 and zeros everything else
  const clamped = rebalanceOnTermPercentChange({
    terms,
    index: 0,
    rawValue: 120,
    dpPercent: 30,
    retentionPercent: 5,
    contractValue,
    allowDp: true,
  });
  assert.equal(clamped.terms[0].percent, 100);
  assert.equal(clamped.terms[1].percent, 0);
  assert.equal(clamped.dpPercent, 0);
  assert.equal(clamped.retentionPercent, 0);
  assert.equal(sumTermsPct(clamped.terms) + clamped.dpPercent + clamped.retentionPercent, 100);
});

test('editing DP or retention over remaining 100% clamps the other and zeros terms cleanly', () => {
  const contractValue = 100_000_000;
  const terms = [{ id: 't1', label: 'Termin 1', percent: 65, amount: 65_000_000 }];

  const dpOver = rebalanceOnDpChange({
    terms,
    nextDpPercent: 98,
    retentionPercent: 5,
    contractValue,
  });
  assert.equal(dpOver.dpPercent, 98);
  assert.equal(dpOver.retentionPercent, 2);
  assert.equal(dpOver.retentionChanged, true);
  assert.equal(dpOver.terms[0].percent, 0);
  assert.equal(sumTermsPct(dpOver.terms) + dpOver.dpPercent + dpOver.retentionPercent, 100);

  const retOver = rebalanceOnRetentionChange({
    terms: [{ id: 't1', label: 'Termin 1', percent: 50, amount: 50_000_000 }],
    nextRetentionPercent: 70,
    dpPercent: 40,
    contractValue,
    allowDp: true,
  });
  assert.equal(retOver.retentionPercent, 70);
  assert.equal(retOver.dpPercent, 30);
  assert.equal(retOver.dpChanged, true);
  assert.equal(retOver.terms[0].percent, 0);
  assert.equal(sumTermsPct(retOver.terms) + retOver.dpPercent + retOver.retentionPercent, 100);
});

test('removing a term rebalances remaining terms to 100 - DP - retention', () => {
  const remaining = rebalanceOnRemoveTerm({
    terms: [
      { id: 't1', percent: 35 },
      { id: 't2', percent: 30 },
    ],
    index: 1,
    dpPercent: 30,
    retentionPercent: 5,
    contractValue: 100_000_000,
    allowDp: true,
  });

  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].percent, 65);
  assert.equal(remaining[0].amount, 65_000_000);
});

test('CLIENT mode (allowDp=false) adjusts retention on single term edit and keeps DP 0', () => {
  const res = rebalanceOnTermPercentChange({
    terms: [{ id: 't1', percent: 95 }],
    index: 0,
    rawValue: 98,
    dpPercent: 0,
    retentionPercent: 5,
    contractValue: 100_000_000,
    allowDp: false,
  });

  assert.equal(res.dpPercent, 0);
  assert.equal(res.dpChanged, false);
  assert.equal(res.retentionPercent, 2);
  assert.equal(res.retentionChanged, true);
  assert.equal(res.terms[0].percent, 98);
});

test('clearing term input preserves empty string while balancing total to 100%', () => {
  const res = rebalanceOnTermPercentChange({
    terms: [
      { id: 't1', percent: 40 },
      { id: 't2', percent: 25 },
    ],
    index: 0,
    rawValue: '',
    dpPercent: 30,
    retentionPercent: 5,
    contractValue: 100_000_000,
    allowDp: true,
  });

  assert.equal(res.terms[0].percent, '');
  assert.equal(res.terms[1].percent, 65);
  assert.equal(sumTermsPct(res.terms) + res.dpPercent + res.retentionPercent, 100);
});
