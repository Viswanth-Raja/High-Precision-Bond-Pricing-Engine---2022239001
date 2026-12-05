import { YieldCurve } from '../engine/curve.js';
import { addMonthsISO } from '../engine/date.js';
import { createSeededRng, roundDecimal } from '../engine/precision.js';
import { priceBond, priceBondFastScalar } from '../engine/pricer.js';
import type {
  BondTermSheet,
  CouponFrequency,
  DayCountConvention,
  MarketDataSnapshot
} from '../engine/types.js';
import { INDIA_SOVEREIGN_ZERO_CURVE } from '../data/presets.js';

export interface BenchmarkReport {
  sampleCount: number;
  totalElapsedMs: number;
  throughputBondsPerSec: number;
  latencyUs: {
    p50: number;
    p95: number;
    p99: number;
    max: number;
    mean: number;
  };
  fullAnalyticsSampleCount: number;
  fullAnalyticsThroughputPerSec: number;
  maxDecimalParityDelta: number;
  meanDecimalParityDelta: number;
  environment: {
    nodeVersion: string;
    platform: string;
    arch: string;
  };
}

const DAY_COUNTS: DayCountConvention[] = [
  'ACT_360',
  'ACT_365F',
  'ACT_ACT_ISDA',
  'ACT_ACT_ICMA',
  'THIRTY_360_US',
  'THIRTY_E_360',
  'THIRTY_E_360_ISDA'
];

const FREQUENCIES: CouponFrequency[] = [1, 2, 4, 12];

/**
 * Generates a deterministic out-of-sample portfolio of diverse bonds
 * (varying maturities, day-counts, stubs, amortization, step-ups, and yields).
 */
export function generateSyntheticPortfolio(count: number, seed = 20261205): BondTermSheet[] {
  const rng = createSeededRng(seed);
  const bonds: BondTermSheet[] = [];

  for (let i = 0; i < count; i++) {
    const yearsToMat = 1 + Math.floor(rng() * 25); // 1Y .. 25Y
    const issueMonthsAgo = 1 + Math.floor(rng() * 24);
    const issueDate = addMonthsISO('2026-12-07', -issueMonthsAgo, false);
    const maturityDate = addMonthsISO(issueDate, yearsToMat * 12, rng() > 0.7);
    const freq = rng() < 0.08 ? 0 : FREQUENCIES[Math.floor(rng() * FREQUENCIES.length)]!;
    const dc = DAY_COUNTS[Math.floor(rng() * DAY_COUNTS.length)]!;
    const couponRate = freq === 0 ? 0 : 0.04 + rng() * 0.07;

    bonds.push({
      id: `SYNTH-${i + 1}`,
      name: `Synthetic Bond #${i + 1}`,
      faceValue: 1_000_000,
      issueDate,
      maturityDate,
      couponType: freq === 0 ? 'ZERO' : rng() < 0.12 ? 'FLOATING' : 'FIXED',
      couponRate,
      floatingSpreadBps: 120,
      frequency: freq,
      dayCount: dc,
      businessDayConvention: 'MODIFIED_FOLLOWING',
      calendar: 'INDIA_NSE',
      stubConvention: rng() < 0.5 ? 'SHORT_FIRST' : 'LONG_FIRST',
      amortizationType: rng() < 0.15 ? 'EQUAL_PRINCIPAL' : 'BULLET'
    });
  }

  return bonds;
}

function percentile(sorted: Float64Array, p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)));
  return sorted[idx]!;
}

/**
 * Runs deterministic throughput, latency percentile, and Decimal128 parity benchmarks.
 */
export function runPricingBenchmark(
  fastCount = 2000,
  fullCount = 250
): BenchmarkReport {
  const market: MarketDataSnapshot = {
    valuationDate: '2026-12-05',
    settlementDate: '2026-12-07',
    zeroCurve: INDIA_SOVEREIGN_ZERO_CURVE,
    interpolation: 'MONOTONIC_CUBIC',
    creditSpreadBps: 60
  };
  const prebuiltCurve = new YieldCurve(
    market.zeroCurve,
    market.interpolation,
    0,
    market.creditSpreadBps
  );

  const portfolio = generateSyntheticPortfolio(fastCount, 42);

  // Warmup V8 JIT
  for (let i = 0; i < Math.min(200, portfolio.length); i++) {
    priceBondFastScalar(portfolio[i]!, market, prebuiltCurve);
  }

  const latenciesUs = new Float64Array(fastCount);
  const startAll = process.hrtime.bigint();

  for (let i = 0; i < fastCount; i++) {
    const t0 = process.hrtime.bigint();
    priceBondFastScalar(portfolio[i]!, market, prebuiltCurve);
    const t1 = process.hrtime.bigint();
    latenciesUs[i] = Number(t1 - t0) / 1000;
  }

  const endAll = process.hrtime.bigint();
  const totalElapsedMs = Number(endAll - startAll) / 1e6;
  const sortedLat = new Float64Array(latenciesUs).sort();
  let sumUs = 0;
  for (let i = 0; i < fastCount; i++) sumUs += latenciesUs[i]!;

  // Full analytics + Decimal128 parity verification subset
  const fullStart = process.hrtime.bigint();
  let maxDelta = 0;
  let sumDelta = 0;
  const actualFull = Math.min(fullCount, portfolio.length);
  for (let i = 0; i < actualFull; i++) {
    const res = priceBond(portfolio[i]!, market);
    if (res.precisionDelta > maxDelta) maxDelta = res.precisionDelta;
    sumDelta += res.precisionDelta;
  }
  const fullEnd = process.hrtime.bigint();
  const fullElapsedSec = Number(fullEnd - fullStart) / 1e9;

  return {
    sampleCount: fastCount,
    totalElapsedMs: roundDecimal(totalElapsedMs, 3),
    throughputBondsPerSec: roundDecimal((fastCount / totalElapsedMs) * 1000, 1),
    latencyUs: {
      p50: roundDecimal(percentile(sortedLat, 0.5), 2),
      p95: roundDecimal(percentile(sortedLat, 0.95), 2),
      p99: roundDecimal(percentile(sortedLat, 0.99), 2),
      max: roundDecimal(sortedLat[sortedLat.length - 1] ?? 0, 2),
      mean: roundDecimal(sumUs / fastCount, 2)
    },
    fullAnalyticsSampleCount: actualFull,
    fullAnalyticsThroughputPerSec: roundDecimal(actualFull / Math.max(1e-9, fullElapsedSec), 1),
    maxDecimalParityDelta: maxDelta,
    meanDecimalParityDelta: sumDelta / Math.max(1, actualFull),
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch
    }
  };
}
