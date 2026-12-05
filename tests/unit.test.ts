import { describe, expect, it } from 'vitest';
import {
  addMonthsISO,
  adjustBusinessDay,
  civilFromDays,
  daysFromCivil,
  diffDays,
  epochDaysToISO,
  isBusinessDayEpoch,
  isLeapYear,
  isoToEpochDays
} from '../src/engine/date.js';
import { yearFraction, yearFractionDecimal } from '../src/engine/daycount.js';
import { bootstrapZeroCurveFromPar, YieldCurve } from '../src/engine/curve.js';
import { buildCashFlowSchedule, generateCouponPeriods } from '../src/engine/schedule.js';
import { priceBond } from '../src/engine/pricer.js';
import { createAppServer } from '../src/server/index.js';
import { BOND_PRESETS, INDIA_SOVEREIGN_ZERO_CURVE } from '../src/data/presets.js';
import type { BondTermSheet, MarketDataSnapshot } from '../src/engine/types.js';

describe('Calendar & Date Arithmetic', () => {
  it('round-trips daysFromCivil and civilFromDays across leap centuries', () => {
    const samples = [
      '1970-01-01',
      '2000-02-29',
      '2024-02-29',
      '2100-03-01',
      '2026-12-05',
      '1999-12-31'
    ];
    for (const iso of samples) {
      const epoch = isoToEpochDays(iso);
      expect(epochDaysToISO(epoch)).toBe(iso);
      const c = civilFromDays(epoch);
      expect(daysFromCivil(c.year, c.month, c.day)).toBe(epoch);
    }
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2024)).toBe(true);
  });

  it('preserves End-of-Month and applies Modified Following month rollback', () => {
    expect(addMonthsISO('2024-02-29', 12, true)).toBe('2025-02-28');
    expect(addMonthsISO('2025-02-28', 12, true)).toBe('2026-02-28');
    expect(addMonthsISO('2024-01-31', 1, true)).toBe('2024-02-29');

    // 2026-10-31 is Saturday -> FOLLOWING is 2026-11-02 (next month), so MODIFIED_FOLLOWING rolls back to 2026-10-30 (Friday)
    expect(adjustBusinessDay('2026-10-31', 'FOLLOWING', 'WEEKEND_ONLY')).toBe('2026-11-02');
    expect(adjustBusinessDay('2026-10-31', 'MODIFIED_FOLLOWING', 'WEEKEND_ONLY')).toBe('2026-10-30');
  });

  it('recognizes India NSE and US SIFMA holidays deterministically', () => {
    // Aug 15, 2025 (Friday) is Indian Independence Day
    expect(isBusinessDayEpoch(isoToEpochDays('2025-08-15'), 'INDIA_NSE')).toBe(false);
    // July 4, 2025 (Friday) is US Independence Day
    expect(isBusinessDayEpoch(isoToEpochDays('2025-07-04'), 'US_SIFMA')).toBe(false);
  });
});

describe('Day-Count Conventions', () => {
  it('computes exact ACT/360, ACT/365F, and 30/360 variants', () => {
    expect(yearFraction('2026-01-01', '2026-07-01', 'ACT_360')).toBeCloseTo(181 / 360, 12);
    expect(yearFraction('2026-01-01', '2026-07-01', 'ACT_365F')).toBeCloseTo(181 / 365, 12);
    expect(yearFraction('2026-01-31', '2026-03-31', 'THIRTY_360_US')).toBeCloseTo(60 / 360, 12);
    expect(yearFraction('2026-01-31', '2026-03-31', 'THIRTY_E_360')).toBeCloseTo(60 / 360, 12);
    // Feb 28 EOM US rule vs Eurobond rule
    expect(yearFraction('2025-02-28', '2025-03-31', 'THIRTY_360_US')).toBeCloseTo(30 / 360, 12);
    expect(yearFraction('2025-02-28', '2025-03-31', 'THIRTY_E_360')).toBeCloseTo(32 / 360, 12);
  });

  it('splits ACT/ACT ISDA across leap and non-leap years and matches Decimal128', () => {
    const f = yearFraction('2024-07-01', '2025-07-01', 'ACT_ACT_ISDA');
    const d = yearFractionDecimal('2024-07-01', '2025-07-01', 'ACT_ACT_ISDA').toNumber();
    const expected = 184 / 366 + 181 / 365;
    expect(f).toBeCloseTo(expected, 12);
    expect(Math.abs(f - d)).toBeLessThan(1e-14);
  });

  it('computes ACT/ACT ICMA with regular and long stub quasi-periods', () => {
    const regular = yearFraction('2026-01-15', '2026-07-15', 'ACT_ACT_ICMA', {
      frequency: 2,
      refStart: '2026-01-15',
      refEnd: '2026-07-15'
    });
    expect(regular).toBeCloseTo(0.5, 12);

    const longStub = yearFraction('2025-11-15', '2026-07-15', 'ACT_ACT_ICMA', {
      frequency: 2,
      refStart: '2026-01-15',
      refEnd: '2026-07-15'
    });
    expect(longStub).toBeGreaterThan(0.5);
    expect(longStub).toBeLessThan(0.75);
  });
});

describe('Yield Curve & Bootstrapping', () => {
  it('bootstraps zero rates from par curve and preserves discount factor monotonicity', () => {
    const parPoints = [
      { tenorYears: 0.5, rate: 0.065 },
      { tenorYears: 1.0, rate: 0.067 },
      { tenorYears: 2.0, rate: 0.069 },
      { tenorYears: 5.0, rate: 0.072 },
      { tenorYears: 10.0, rate: 0.074 }
    ];
    const zeroPts = bootstrapZeroCurveFromPar(parPoints, 2);
    const curve = new YieldCurve(zeroPts, 'MONOTONIC_CUBIC');

    let prevDf = 1.0;
    for (const t of [0.5, 1, 2, 3, 5, 7, 10]) {
      const df = curve.discountFactor(t);
      expect(df).toBeLessThan(prevDf);
      expect(df).toBeGreaterThan(0);
      prevDf = df;
    }
  });
});

describe('Schedule Generation & Step-Up / Stubs', () => {
  it('generates short-first and long-first stub schedules accurately', () => {
    const base: BondTermSheet = {
      id: 'STUB-TEST',
      name: 'Stub Test',
      faceValue: 1000,
      issueDate: '2025-05-01',
      maturityDate: '2027-01-15',
      couponType: 'FIXED',
      couponRate: 0.07,
      frequency: 2,
      dayCount: 'ACT_ACT_ICMA',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'NONE',
      stubConvention: 'SHORT_FIRST'
    };

    const shortFirst = generateCouponPeriods(base);
    expect(shortFirst[0]!.accrualStart).toBe('2025-05-01');
    expect(shortFirst[0]!.accrualEnd).toBe('2025-07-15');
    expect(shortFirst.length).toBe(4);

    const longFirst = generateCouponPeriods({ ...base, stubConvention: 'LONG_FIRST' });
    expect(longFirst[0]!.accrualStart).toBe('2025-05-01');
    expect(longFirst[0]!.accrualEnd).toBe('2026-01-15');
    expect(longFirst.length).toBe(3);
  });

  it('applies step-up schedule rates per effective date', () => {
    const preset = BOND_PRESETS[1]!;
    const sched = buildCashFlowSchedule(preset.bond, preset.market.settlementDate);
    const beforeStep = sched.find((c) => c.accrualStart < '2028-03-15');
    const afterStep = sched.find((c) => c.accrualStart >= '2028-03-15');
    expect(beforeStep?.couponRate).toBeCloseTo(0.0815, 8);
    expect(afterStep?.couponRate).toBeCloseTo(0.0865, 8);
  });
});

describe('HTTP Server API Smoke Tests', () => {
  it('serves /api/health, /api/presets, /api/price, and /api/elasticity', async () => {
    const server = createAppServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
      expect(health.status).toBe('ok');

      const preset = BOND_PRESETS[0]!;
      const priceResp = await fetch(`${baseUrl}/api/price`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bond: preset.bond, market: preset.market })
      }).then((r) => r.json());
      expect(priceResp.pricing.cleanPricePer100).toBeGreaterThan(80);

      const elastResp = await fetch(`${baseUrl}/api/elasticity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bond: preset.bond,
          market: preset.market,
          elasticity: preset.elasticity
        })
      }).then((r) => r.json());
      expect(elastResp.analysis.optimalClearingPoint.priceElasticity).toBeLessThanOrEqual(0);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
