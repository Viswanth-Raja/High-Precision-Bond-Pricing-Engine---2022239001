import { describe, expect, it } from 'vitest';
import { generateSyntheticPortfolio } from '../src/bench/workload.js';
import { BOND_PRESETS, INDIA_SOVEREIGN_ZERO_CURVE } from '../src/data/presets.js';
import { analyzePriceElasticity, evaluateDemandAndDerivative } from '../src/engine/elasticity.js';
import { priceBond, priceBondFastScalar } from '../src/engine/pricer.js';
import { buildCashFlowSchedule } from '../src/engine/schedule.js';
import type {
  BondTermSheet,
  DayCountConvention,
  MarketDataSnapshot
} from '../src/engine/types.js';

const market: MarketDataSnapshot = {
  valuationDate: '2026-12-05',
  settlementDate: '2026-12-07',
  zeroCurve: INDIA_SOVEREIGN_ZERO_CURVE,
  interpolation: 'MONOTONIC_CUBIC',
  creditSpreadBps: 50
};

describe('Core Mathematical & System Invariants', () => {
  it('Invariant 1: Dirty === Clean + Accrued across all 7 day-count conventions', () => {
    const conventions: DayCountConvention[] = [
      'ACT_360',
      'ACT_365F',
      'ACT_ACT_ISDA',
      'ACT_ACT_ICMA',
      'THIRTY_360_US',
      'THIRTY_E_360',
      'THIRTY_E_360_ISDA'
    ];
    for (const dc of conventions) {
      const bond: BondTermSheet = {
        ...BOND_PRESETS[0]!.bond,
        id: `DC-${dc}`,
        dayCount: dc
      };
      const out = priceBond(bond, market);
      expect(
        Math.abs(out.dirtyPricePer100 - (out.cleanPricePer100 + out.accruedInterestPer100))
      ).toBeLessThan(1e-9);
    }
  });

  it('Invariant 2: Exact Decimal128 vs. Neumaier Float64 parity (< 1e-10) on 100 synthetic bonds', () => {
    const portfolio = generateSyntheticPortfolio(100, 999);
    for (const bond of portfolio) {
      const full = priceBond(bond, market, { skipKrd: true });
      const fast = priceBondFastScalar(bond, market);
      expect(full.precisionDelta).toBeLessThan(1e-10);
      expect(Math.abs(full.dirtyPricePer100 - fast.dirtyPrice)).toBeLessThan(1e-8);
      expect(Math.abs(full.ytm - fast.ytm)).toBeLessThan(1e-8);
    }
  });

  it('Invariant 3: Par-Bond Identity — couponRate == YTM on coupon date implies cleanPrice == 100', () => {
    for (const dc of ['THIRTY_360_US', 'THIRTY_E_360', 'ACT_ACT_ICMA'] as const) {
      const bond: BondTermSheet = {
        id: `PAR-${dc}`,
        name: 'Par Bond',
        faceValue: 1_000_000,
        issueDate: '2026-12-07',
        maturityDate: '2034-12-07',
        couponType: 'FIXED',
        couponRate: 0.075,
        frequency: 2,
        dayCount: dc,
        businessDayConvention: 'UNADJUSTED',
        calendar: 'NONE',
        stubConvention: 'SHORT_FIRST'
      };
      const out = priceBond(bond, market, { flatYield: 0.075 });
      expect(out.accruedInterestPer100).toBeCloseTo(0, 12);
      expect(out.cleanPricePer100).toBeCloseTo(100, 9);
    }
  });

  it('Invariant 4: Yield-Price Round-Trip Parity across yield regimes (-4% to +40%)', () => {
    const bond = BOND_PRESETS[0]!.bond;
    for (const y of [-0.04, 0.0, 0.035, 0.0718, 0.15, 0.4]) {
      const p = priceBond(bond, market, { flatYield: y });
      const back = priceBond(bond, market, { targetCleanPricePer100: p.cleanPricePer100 });
      expect(Math.abs(back.ytm - y)).toBeLessThan(1e-9);
    }
  });

  it('Invariant 5: Strict price-yield monotonicity (dP/dy < 0) and positive convexity (d2P/dy2 > 0)', () => {
    const bond = BOND_PRESETS[0]!.bond;
    const yields = [0.01, 0.03, 0.05, 0.07, 0.09, 0.12, 0.18];
    let prevPrice = Infinity;
    for (const y of yields) {
      const p = priceBond(bond, market, { flatYield: y });
      expect(p.dirtyPricePer100).toBeLessThan(prevPrice);
      expect(p.modifiedDuration).toBeGreaterThan(0);
      expect(p.convexity).toBeGreaterThan(0);
      prevPrice = p.dirtyPricePer100;
    }
  });

  it('Invariant 6: Second-order Duration-Convexity Taylor expansion bound', () => {
    const bond = BOND_PRESETS[0]!.bond;
    const y0 = 0.072;
    const p0 = priceBond(bond, market, { flatYield: y0 });
    const dy = 0.0025; // +25 bps
    const p1 = priceBond(bond, market, { flatYield: y0 + dy });

    const actualRelDelta = (p1.dirtyPricePer100 - p0.dirtyPricePer100) / p0.dirtyPricePer100;
    const taylorRelDelta = -p0.modifiedDuration * dy + 0.5 * p0.convexity * dy * dy;
    expect(Math.abs(actualRelDelta - taylorRelDelta)).toBeLessThan(1e-5);
  });

  it('Invariant 7: Key-Rate Durations sum matches Effective Duration', () => {
    const bond = BOND_PRESETS[0]!.bond;
    const out = priceBond(bond, market);
    const krdSum = out.keyRateDurations.reduce((acc, pt) => acc + pt.krd, 0);
    expect(Math.abs(krdSum - out.effectiveDuration)).toBeLessThan(0.05);
  });

  it('Invariant 8: Conservation of Principal across Bullet, Equal-Principal, and Custom Amortization', () => {
    const bullet = BOND_PRESETS[0]!.bond;
    const equalAmort = BOND_PRESETS[2]!.bond;
    const customAmort: BondTermSheet = {
      ...bullet,
      id: 'CUSTOM-AMORT',
      amortizationType: 'CUSTOM_SCHEDULE',
      amortizationSchedule: [
        { date: '2029-08-14', principalFraction: 0.25 },
        { date: '2031-08-14', principalFraction: 0.35 }
      ]
    };

    for (const b of [bullet, equalAmort, customAmort]) {
      const sched = buildCashFlowSchedule(b, market.settlementDate);
      const sumPrincipal = sched.reduce((acc, cf) => acc + cf.principalAmount, 0);
      const expectedTotal = b.faceValue * ((b.redemptionPer100 ?? 100) / 100);
      expect(Math.abs(sumPrincipal - expectedTotal)).toBeLessThan(1e-5);
      expect(sched[sched.length - 1]!.notionalEnd).toBeCloseTo(0, 6);
    }
  });

  it('Invariant 9: YTW <= YTM and YTW <= min(YTC) for callable bonds', () => {
    const callable = BOND_PRESETS[1]!;
    const out = priceBond(callable.bond, callable.market);
    for (const w of out.workouts) {
      if (w.type !== 'PUT') {
        expect(out.ytw).toBeLessThanOrEqual(w.yieldAnnualized + 1e-10);
      }
    }
  });

  it('Invariant 10: Price Elasticity & Demand Monotonicity + Analytical Derivative Parity', () => {
    for (const preset of BOND_PRESETS) {
      const res = analyzePriceElasticity(preset.bond, preset.market, preset.elasticity, 25);

      // Demand must be non-increasing and elasticity <= 0
      for (let i = 1; i < res.curve.length; i++) {
        const prev = res.curve[i - 1]!;
        const curr = res.curve[i]!;
        expect(curr.demandQuantity).toBeLessThanOrEqual(prev.demandQuantity + 1e-6);
        expect(curr.priceElasticity).toBeLessThanOrEqual(1e-9);
      }

      // Analytical dQ/dP matches central finite difference
      const pTest = res.optimalClearingPoint.pricePer100;
      const h = 1e-4;
      const { dQdP } = evaluateDemandAndDerivative(preset.elasticity, pTest);
      const qPlus = evaluateDemandAndDerivative(preset.elasticity, pTest + h).demand;
      const qMinus = evaluateDemandAndDerivative(preset.elasticity, pTest - h).demand;
      const fd = (qPlus - qMinus) / (2 * h);
      expect(Math.abs(dQdP - fd)).toBeLessThan(Math.max(1e-3, Math.abs(dQdP) * 1e-5));

      if (res.feasible) {
        expect(res.optimalClearingPoint.demandQuantity).toBeGreaterThanOrEqual(
          preset.elasticity.minFillSize - 1e-6
        );
      }
    }
  });

  it('Invariant 11: Deterministic Batch Order-Independence', () => {
    const portfolio = generateSyntheticPortfolio(25, 1337);
    const forward = portfolio.map((b) => priceBondFastScalar(b, market));
    const reversed = [...portfolio].reverse().map((b) => priceBondFastScalar(b, market)).reverse();

    for (let i = 0; i < portfolio.length; i++) {
      expect(forward[i]!.cleanPrice).toBe(reversed[i]!.cleanPrice);
      expect(forward[i]!.ytm).toBe(reversed[i]!.ytm);
    }
  });
});
