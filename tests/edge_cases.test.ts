import { describe, expect, it } from 'vitest';
import { INDIA_SOVEREIGN_ZERO_CURVE } from '../src/data/presets.js';
import { priceBond } from '../src/engine/pricer.js';
import type { BondTermSheet, MarketDataSnapshot } from '../src/engine/types.js';

const baseMarket: MarketDataSnapshot = {
  valuationDate: '2026-12-05',
  settlementDate: '2026-12-07',
  zeroCurve: INDIA_SOVEREIGN_ZERO_CURVE,
  interpolation: 'MONOTONIC_CUBIC',
  creditSpreadBps: 0
};

describe('Adversarial & Edge-Case Scenarios', () => {
  it('handles negative yields (-1.75%) and extreme distressed yields (+65%) without solver divergence', () => {
    const bond: BondTermSheet = {
      id: 'EDGE-YIELD',
      name: 'Edge Yield Bond',
      faceValue: 1_000_000,
      issueDate: '2024-06-15',
      maturityDate: '2032-06-15',
      couponType: 'FIXED',
      couponRate: 0.04,
      frequency: 2,
      dayCount: 'ACT_ACT_ICMA',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'NONE',
      stubConvention: 'SHORT_FIRST'
    };

    const neg = priceBond(bond, baseMarket, { flatYield: -0.0175 });
    expect(neg.cleanPricePer100).toBeGreaterThan(125);
    const negRoundTrip = priceBond(bond, baseMarket, {
      targetCleanPricePer100: neg.cleanPricePer100
    });
    expect(negRoundTrip.ytm).toBeCloseTo(-0.0175, 8);

    const distressed = priceBond(bond, baseMarket, { flatYield: 0.65 });
    expect(distressed.cleanPricePer100).toBeLessThan(20);
    const distRoundTrip = priceBond(bond, baseMarket, {
      targetCleanPricePer100: distressed.cleanPricePer100
    });
    expect(distRoundTrip.ytm).toBeCloseTo(0.65, 8);
  });

  it('prices a 1-day-to-maturity bond accurately', () => {
    const bond: BondTermSheet = {
      id: 'ONE-DAY',
      name: '1-Day Maturity Bond',
      faceValue: 1_000_000,
      issueDate: '2026-06-08',
      maturityDate: '2026-12-08',
      couponType: 'FIXED',
      couponRate: 0.08,
      frequency: 2,
      dayCount: 'ACT_365F',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'NONE',
      stubConvention: 'SHORT_FIRST'
    };

    const res = priceBond(bond, baseMarket, { flatYield: 0.07 });
    expect(res.modifiedDuration).toBeGreaterThan(0);
    expect(res.modifiedDuration).toBeLessThan(0.01);
    expect(res.dirtyPricePer100).toBeGreaterThan(103);
  });

  it('handles ultra-long 50-year bond (100 semi-annual periods) without precision drift', () => {
    const bond: BondTermSheet = {
      id: 'FIFTY-YEAR',
      name: '50Y Ultra-Long Bond',
      faceValue: 10_000_000,
      issueDate: '2026-12-07',
      maturityDate: '2076-12-07',
      couponType: 'FIXED',
      couponRate: 0.0725,
      frequency: 2,
      dayCount: 'THIRTY_E_360',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'NONE',
      stubConvention: 'SHORT_FIRST'
    };

    const res = priceBond(bond, baseMarket);
    expect(res.cashFlows.length).toBe(100);
    expect(res.precisionDelta).toBeLessThan(1e-11);
    expect(res.modifiedDuration).toBeGreaterThan(12);
  });

  it('computes zero accrued on exact coupon date and negative accrued inside ex-dividend window', () => {
    const bond: BondTermSheet = {
      id: 'EX-DIV',
      name: 'Ex-Dividend Bond',
      faceValue: 1_000_000,
      issueDate: '2025-12-15',
      maturityDate: '2030-12-15',
      couponType: 'FIXED',
      couponRate: 0.08,
      frequency: 2,
      dayCount: 'ACT_ACT_ICMA',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'WEEKEND_ONLY',
      stubConvention: 'SHORT_FIRST',
      exDividendDays: 5
    };

    // Exact coupon date: 2026-12-15 -> accrued == 0
    const onCoupon = priceBond(
      bond,
      { ...baseMarket, settlementDate: '2026-12-15' },
      { flatYield: 0.08 }
    );
    expect(onCoupon.accruedInterestPer100).toBeCloseTo(0, 10);

    // 2 business days before 2026-12-15 -> inside 5-day ex-dividend window
    const cumDiv = priceBond(
      bond,
      { ...baseMarket, settlementDate: '2026-12-07' },
      { flatYield: 0.08 }
    );
    const exDiv = priceBond(
      bond,
      { ...baseMarket, settlementDate: '2026-12-11' },
      { flatYield: 0.08 }
    );
    expect(cumDiv.accruedInterestPer100).toBeGreaterThan(0);
    expect(exDiv.accruedInterestPer100).toBeLessThan(0);
    // Clean price stays close to par (100) across the ex-dividend boundary!
    expect(exDiv.cleanPricePer100).toBeCloseTo(100, 1);
  });

  it('prices a seasoned amortizing bond whose partial principal already redeemed prior to settlement', () => {
    const bond: BondTermSheet = {
      id: 'SEASONED-AMORT',
      name: 'Seasoned Amortizing Bond',
      faceValue: 10_000_000,
      issueDate: '2025-01-31',
      maturityDate: '2029-01-31',
      couponType: 'FIXED',
      couponRate: 0.084,
      frequency: 4,
      dayCount: 'ACT_365F',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'NONE',
      stubConvention: 'SHORT_FIRST',
      amortizationType: 'EQUAL_PRINCIPAL'
    };

    const res = priceBond(bond, baseMarket);
    // 7 of 16 periods elapsed before 2026-12-07 -> 9/16 = 56.25 remaining principal
    expect(res.cleanPricePer100).toBeGreaterThan(50);
    expect(res.cleanPricePer100).toBeLessThan(62);
    expect(Math.abs(res.dirtyPricePer100 - (res.cleanPricePer100 + res.accruedInterestPer100))).toBeLessThan(1e-9);
  });

  it('identifies Yield-to-Call as YTW when bond trades above call price', () => {
    const callable: BondTermSheet = {
      id: 'CALL-ITM',
      name: 'Deeply Callable Bond',
      faceValue: 1_000_000,
      issueDate: '2024-06-07',
      maturityDate: '2034-06-07',
      couponType: 'FIXED',
      couponRate: 0.11,
      frequency: 2,
      dayCount: 'THIRTY_360_US',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'NONE',
      stubConvention: 'SHORT_FIRST',
      callPutSchedule: [{ type: 'CALL', date: '2028-06-07', pricePer100: 101.0 }]
    };

    const res = priceBond(callable, baseMarket, { targetCleanPricePer100: 112.0 });
    expect(res.worstWorkout.type).toBe('CALL');
    expect(res.ytw).toBeLessThan(res.ytm);
  });
});
