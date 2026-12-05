import { YieldCurve } from './curve.js';
import { diffDays } from './date.js';
import { yearFraction } from './daycount.js';
import { Decimal, neumaierSum, roundDecimal } from './precision.js';
import {
  buildCashFlowSchedule,
  buildFastScheduleAndAccrued,
  computeAccruedInterestPer100
} from './schedule.js';
import type {
  BondTermSheet,
  ISODate,
  KeyRateDurationPoint,
  MarketDataSnapshot,
  PricingOutput,
  ScheduledCashFlow,
  WorkoutResult
} from './types.js';

export const STANDARD_KRD_TENORS = [0.5, 1, 2, 3, 5, 7, 10, 20, 30] as const;

interface CompactCashFlowArrays {
  count: number;
  amountsPer100: Float64Array;
  periodsFromSettle: Float64Array; // in compounding periods (t_k * m)
  yearsFromSettle: Float64Array;   // in years
  compoundingFreq: number;
}

/**
 * Extracts future cash flows after `settlementDate` (respecting ex-dividend coupon exclusion)
 * into contiguous Float64Arrays for cache-friendly, high-throughput pricing and root-finding.
 */
function buildCompactFutureFlows(
  bond: BondTermSheet,
  schedule: readonly ScheduledCashFlow[],
  settlementDate: ISODate
): CompactCashFlowArrays {
  const m = bond.frequency > 0 ? bond.frequency : 2;
  const scaleTo100 = 100 / bond.faceValue;

  const futureIndices: number[] = [];
  for (let i = 0; i < schedule.length; i++) {
    if (diffDays(settlementDate, schedule[i]!.paymentDate) > 0) {
      futureIndices.push(i);
    }
  }

  const count = futureIndices.length;
  const amountsPer100 = new Float64Array(count);
  const periodsFromSettle = new Float64Array(count);
  const yearsFromSettle = new Float64Array(count);

  let cumulativePeriods = 0;
  let cumulativeYears = 0;

  for (let j = 0; j < count; j++) {
    const idx = futureIndices[j]!;
    const cf = schedule[idx]!;
    // Ex-dividend: buyer does not receive coupon of the current ex-div period
    const couponPart = cf.isExDividend ? 0 : cf.couponAmount;
    amountsPer100[j] = (couponPart + cf.principalAmount) * scaleTo100;

    if (j === 0) {
      const startRef =
        diffDays(cf.accrualStart, settlementDate) >= 0 ? settlementDate : cf.accrualStart;
      if (bond.frequency === 0) {
        const yf = Math.max(1e-9, yearFraction(settlementDate, cf.paymentDate, bond.dayCount));
        cumulativeYears = yf;
        cumulativePeriods = yf * m;
      } else {
        const fullPeriodYf = Math.max(
          1e-9,
          cf.yearFraction > 0
            ? cf.yearFraction
            : yearFraction(cf.accrualStart, cf.accrualEnd, bond.dayCount, {
                frequency: bond.frequency,
                maturityDate: bond.maturityDate
              })
        );
        const remYf =
          diffDays(startRef, cf.accrualEnd) > 0
            ? yearFraction(startRef, cf.accrualEnd, bond.dayCount, {
                frequency: bond.frequency,
                refStart: cf.accrualStart,
                refEnd: cf.accrualEnd,
                maturityDate: bond.maturityDate
              })
            : 0;
        // Street convention: w = remaining fraction of current period, scaled by regular step (fullPeriodYf * m)
        const periodRatio = fullPeriodYf * m;
        const w =
          diffDays(cf.accrualStart, settlementDate) >= 0
            ? Math.min(1, Math.max(0, remYf / fullPeriodYf)) * periodRatio
            : yearFraction(settlementDate, cf.paymentDate, bond.dayCount, {
                frequency: bond.frequency,
                maturityDate: bond.maturityDate
              }) * m;
        cumulativePeriods = Math.max(1e-9, w);
        cumulativeYears = cumulativePeriods / m;
      }
    } else {
      const stepYf =
        cf.yearFraction > 0
          ? cf.yearFraction
          : yearFraction(cf.accrualStart, cf.accrualEnd, bond.dayCount, {
              frequency: bond.frequency,
              maturityDate: bond.maturityDate
            });
      const stepPeriods = Math.max(1e-9, stepYf * m);
      cumulativePeriods += stepPeriods;
      cumulativeYears = cumulativePeriods / m;
    }

    periodsFromSettle[j] = cumulativePeriods;
    yearsFromSettle[j] = cumulativeYears;
  }

  return { count, amountsPer100, periodsFromSettle, yearsFromSettle, compoundingFreq: m };
}

/**
 * Evaluates dirty price, 1st derivative dP/dy, and 2nd derivative d2P/dy2
 * for a given annualized yield `y` using Neumaier compensated summation.
 */
export function evaluatePriceAndDerivativesFromFlows(
  flows: CompactCashFlowArrays,
  y: number
): { dirtyPrice: number; dPdy: number; d2Pdy2: number } {
  const { count, amountsPer100, periodsFromSettle, compoundingFreq: m } = flows;
  if (count === 0) {
    return { dirtyPrice: 0, dPdy: 0, d2Pdy2: 0 };
  }

  const base = 1 + y / m;
  if (base <= 1e-9) {
    return { dirtyPrice: Number.POSITIVE_INFINITY, dPdy: Number.NEGATIVE_INFINITY, d2Pdy2: Number.POSITIVE_INFINITY };
  }

  const pvTerms = new Float64Array(count);
  const d1Terms = new Float64Array(count);
  const d2Terms = new Float64Array(count);

  const invBase = 1 / base;
  const invBase2 = invBase * invBase;
  const invM = 1 / m;
  const invM2 = invM * invM;

  for (let i = 0; i < count; i++) {
    const cf = amountsPer100[i]!;
    const t = periodsFromSettle[i]!;
    const df = Math.pow(base, -t);
    const pv = cf * df;
    pvTerms[i] = pv;
    d1Terms[i] = -t * invM * pv * invBase;
    d2Terms[i] = t * (t + 1) * invM2 * pv * invBase2;
  }

  return {
    dirtyPrice: neumaierSum(pvTerms),
    dPdy: neumaierSum(d1Terms),
    d2Pdy2: neumaierSum(d2Terms)
  };
}

/**
 * Reference Decimal128 (34-digit) dirty price calculation for high-precision parity audit.
 */
function dirtyPriceDecimalFromFlows(flows: CompactCashFlowArrays, y: number): Decimal {
  const { count, amountsPer100, periodsFromSettle, compoundingFreq: m } = flows;
  if (count === 0) return new Decimal(0);
  const base = new Decimal(1).plus(new Decimal(y).div(m));
  let sum = new Decimal(0);
  for (let i = 0; i < count; i++) {
    const cf = new Decimal(amountsPer100[i]!);
    const t = new Decimal(periodsFromSettle[i]!);
    const df = base.pow(t.neg());
    sum = sum.plus(cf.mul(df));
  }
  return sum;
}

/**
 * Hybrid Safeguarded Newton-Raphson + Brent solver for Yield-to-Maturity / Workout Yield.
 * Handles negative yields down to -50% and distressed yields up to +500%.
 */
export function solveYieldFromFlows(
  flows: CompactCashFlowArrays,
  targetDirtyPrice: number,
  initialGuess = 0.06
): number {
  if (flows.count === 0 || targetDirtyPrice <= 0) return 0;

  // Analytical closed-form for single cash flow (zero-coupon or final period)
  if (flows.count === 1) {
    const cf = flows.amountsPer100[0]!;
    const t = flows.periodsFromSettle[0]!;
    const m = flows.compoundingFreq;
    if (cf > 0 && t > 0) {
      return m * (Math.pow(cf / targetDirtyPrice, 1 / t) - 1);
    }
  }

  const m = flows.compoundingFreq;
  let lo = -m * 0.95; // just above -100% periodic yield
  let hi = 5.0;       // +500% annualized yield

  const f = (y: number) => evaluatePriceAndDerivativesFromFlows(flows, y).dirtyPrice - targetDirtyPrice;

  // Expand upper bound if extremely distressed price
  while (f(hi) > 0 && hi < 50.0) {
    hi *= 2;
  }

  let flo = f(lo);
  let fhi = f(hi);
  if (flo * fhi > 0) {
    // Fallback to minimal residual endpoint
    return Math.abs(flo) < Math.abs(fhi) ? lo : hi;
  }

  let y = Math.min(Math.max(initialGuess, lo + 1e-6), hi - 1e-6);
  const tol = 1e-13;

  for (let iter = 0; iter < 80; iter++) {
    const { dirtyPrice, dPdy } = evaluatePriceAndDerivativesFromFlows(flows, y);
    const err = dirtyPrice - targetDirtyPrice;
    if (Math.abs(err) <= tol) {
      return y;
    }

    // Tighten bracket
    if (err > 0) {
      lo = y;
      flo = err;
    } else {
      hi = y;
      fhi = err;
    }

    let nextY = y;
    if (Math.abs(dPdy) > 1e-15 && Number.isFinite(dPdy)) {
      nextY = y - err / dPdy;
    } else {
      nextY = 0.5 * (lo + hi);
    }

    // Safeguard: reject step outside bracket or stalled step -> bisection
    if (nextY <= lo || nextY >= hi || !Number.isFinite(nextY)) {
      nextY = 0.5 * (lo + hi);
    }

    if (Math.abs(nextY - y) <= 1e-14 && Math.abs(err) <= 1e-10) {
      return nextY;
    }
    y = nextY;
  }

  return 0.5 * (lo + hi);
}

/**
 * Computes Z-spread (continuously compounded additive zero-curve spread in bps)
 * matching `targetDirtyPrice`.
 */
export function solveZSpreadBps(
  flows: CompactCashFlowArrays,
  curve: YieldCurve,
  targetDirtyPrice: number
): number | null {
  if (flows.count === 0 || targetDirtyPrice <= 0) return null;

  const evalWithSpread = (zDecimal: number): { pv: number; dpv: number } => {
    const pvTerms = new Float64Array(flows.count);
    const dTerms = new Float64Array(flows.count);
    for (let i = 0; i < flows.count; i++) {
      const t = flows.yearsFromSettle[i]!;
      const df = curve.discountFactor(t) * Math.exp(-zDecimal * t);
      const pv = flows.amountsPer100[i]! * df;
      pvTerms[i] = pv;
      dTerms[i] = -t * pv;
    }
    return { pv: neumaierSum(pvTerms), dpv: neumaierSum(dTerms) };
  };

  let lo = -0.5;
  let hi = 2.0;
  let z = 0.0;

  for (let iter = 0; iter < 60; iter++) {
    const { pv, dpv } = evalWithSpread(z);
    const err = pv - targetDirtyPrice;
    if (Math.abs(err) < 1e-12) return roundDecimal(z * 10_000, 6);

    if (err > 0) lo = z;
    else hi = z;

    let nextZ = Math.abs(dpv) > 1e-14 ? z - err / dpv : 0.5 * (lo + hi);
    if (nextZ <= lo || nextZ >= hi || !Number.isFinite(nextZ)) {
      nextZ = 0.5 * (lo + hi);
    }
    z = nextZ;
  }
  return roundDecimal(0.5 * (lo + hi) * 10_000, 6);
}

/**
 * Pure float64 Neumaier curve discounting for high-throughput batch pricing.
 */
function priceFromCurveFast(
  bond: BondTermSheet,
  schedule: readonly ScheduledCashFlow[],
  settlementDate: ISODate,
  curve: YieldCurve
): number {
  const scaleTo100 = 100 / bond.faceValue;
  const pvTerms: number[] = [];
  for (let i = 0; i < schedule.length; i++) {
    const cf = schedule[i]!;
    if (diffDays(settlementDate, cf.paymentDate) <= 0) continue;
    const tYears = Math.max(0, diffDays(settlementDate, cf.paymentDate) / 365);
    const df = curve.discountFactor(tYears);
    const amt = (cf.isExDividend ? 0 : cf.couponAmount) + cf.principalAmount;
    pvTerms.push(amt * scaleTo100 * df);
  }
  return neumaierSum(pvTerms);
}

/**
 * Evaluates dirty price directly from a YieldCurve across schedule cash flows.
 */
function priceFromCurve(
  bond: BondTermSheet,
  schedule: readonly ScheduledCashFlow[],
  settlementDate: ISODate,
  curve: YieldCurve
): { dirtyFast: number; dirtyDecimal: Decimal } {
  const scaleTo100 = 100 / bond.faceValue;
  const pvList: number[] = [];
  let decSum = new Decimal(0);

  for (let i = 0; i < schedule.length; i++) {
    const cf = schedule[i]!;
    if (diffDays(settlementDate, cf.paymentDate) <= 0) continue;
    const tYears = Math.max(0, diffDays(settlementDate, cf.paymentDate) / 365);
    const df = curve.discountFactor(tYears);
    const amt = (cf.isExDividend ? 0 : cf.couponAmount) + cf.principalAmount;
    const amtPer100 = amt * scaleTo100;
    pvList.push(amtPer100 * df);
    decSum = decSum.plus(new Decimal(amt).mul(100).div(bond.faceValue).mul(df));
  }

  return {
    dirtyFast: neumaierSum(pvList),
    dirtyDecimal: decSum
  };
}

/**
 * Truncates a schedule to a call/put workout date for YTC/YTP/YTW calculation.
 */
function buildWorkoutSchedule(
  bond: BondTermSheet,
  baseSchedule: readonly ScheduledCashFlow[],
  workoutDate: ISODate,
  redemptionPer100: number
): ScheduledCashFlow[] {
  const out: ScheduledCashFlow[] = [];
  for (let i = 0; i < baseSchedule.length; i++) {
    const cf = baseSchedule[i]!;
    if (diffDays(cf.paymentDate, workoutDate) >= 0) {
      out.push(cf);
      if (cf.paymentDate === workoutDate) {
        // Override remaining principal at call/put date
        const last = out[out.length - 1]!;
        const remRedemption = (last.notionalStart * redemptionPer100) / 100;
        out[out.length - 1] = {
          ...last,
          principalAmount: remRedemption,
          totalCashFlow: last.couponAmount + remRedemption,
          notionalEnd: 0
        };
        return out;
      }
    } else {
      // Workout occurs inside this accrual period: prorate coupon and redeem remaining notional
      if (diffDays(cf.accrualStart, workoutDate) > 0) {
        const yf = yearFraction(cf.accrualStart, workoutDate, bond.dayCount, {
          frequency: bond.frequency,
          refStart: cf.accrualStart,
          refEnd: cf.accrualEnd,
          maturityDate: workoutDate
        });
        const couponAmt = cf.notionalStart * cf.couponRate * yf;
        const principalAmt = (cf.notionalStart * redemptionPer100) / 100;
        out.push({
          ...cf,
          accrualEnd: workoutDate,
          paymentDate: workoutDate,
          yearFraction: yf,
          couponAmount: couponAmt,
          principalAmount: principalAmt,
          totalCashFlow: couponAmt + principalAmt,
          notionalEnd: 0
        });
      }
      break;
    }
  }
  return out;
}

export interface PriceBondOptions {
  /** Override pricing by supplying a flat yield (YTM) instead of discounting off the curve. */
  flatYield?: number;
  /** Override pricing by supplying a target clean price per 100 par. */
  targetCleanPricePer100?: number;
  /** Skip Key-Rate Duration calculation for ultra-fast batch pricing. */
  skipKrd?: boolean;
}

/**
 * Primary deterministic pricing entry point.
 * Prices a bond term sheet against a MarketDataSnapshot (or flat yield / target clean price),
 * returning exact clean/dirty/accrued metrics, risk sensitivities, YTW, Z/G-spreads, KRD, and precision delta.
 */
export function priceBond(
  bond: BondTermSheet,
  market: MarketDataSnapshot,
  options: PriceBondOptions = {}
): PricingOutput {
  const settlementDate = market.settlementDate;
  const valuationDate = market.valuationDate || settlementDate;
  const baseCurve = new YieldCurve(
    market.zeroCurve,
    market.interpolation ?? 'MONOTONIC_CUBIC',
    market.parallelShiftBps ?? 0,
    market.creditSpreadBps ?? 0
  );

  const schedule = buildCashFlowSchedule(bond, settlementDate, valuationDate, baseCurve);
  const accrued = computeAccruedInterestPer100(bond, schedule, settlementDate);
  const flows = buildCompactFutureFlows(bond, schedule, settlementDate);

  let dirtyFast: number;
  let dirtyDecimal: Decimal;
  let ytm: number;

  if (options.targetCleanPricePer100 !== undefined) {
    const cleanDec = new Decimal(options.targetCleanPricePer100);
    dirtyDecimal = cleanDec.plus(accrued.decimal);
    dirtyFast = options.targetCleanPricePer100 + accrued.fast;
    ytm = solveYieldFromFlows(flows, dirtyFast, bond.couponRate || 0.06);
  } else if (options.flatYield !== undefined) {
    ytm = options.flatYield;
    dirtyFast = evaluatePriceAndDerivativesFromFlows(flows, ytm).dirtyPrice;
    dirtyDecimal = dirtyPriceDecimalFromFlows(flows, ytm);
  } else {
    const res = priceFromCurve(bond, schedule, settlementDate, baseCurve);
    dirtyFast = res.dirtyFast;
    dirtyDecimal = res.dirtyDecimal;
    ytm = solveYieldFromFlows(flows, dirtyFast, bond.couponRate || 0.06);
  }

  const cleanDecimal = dirtyDecimal.minus(accrued.decimal);
  const cleanFast = dirtyFast - accrued.fast;
  const precisionDelta = Math.abs(dirtyFast - dirtyDecimal.toNumber());

  // Analytical duration & convexity at YTM
  const { dPdy, d2Pdy2 } = evaluatePriceAndDerivativesFromFlows(flows, ytm);
  const m = flows.compoundingFreq;
  const modifiedDuration = dirtyFast > 0 ? -dPdy / dirtyFast : 0;
  const macaulayDuration = modifiedDuration * (1 + ytm / m);
  const convexity = dirtyFast > 0 ? d2Pdy2 / dirtyFast : 0;
  const dv01Per100 = modifiedDuration * dirtyFast * 1e-4;
  const dv01Position = (dv01Per100 * bond.faceValue) / 100;

  // Effective duration & effective convexity via +/- 1 bps curve bump
  let effectiveDuration = modifiedDuration;
  let effectiveConvexity = convexity;
  if (options.flatYield === undefined && options.targetCleanPricePer100 === undefined) {
    const dr = 1e-4; // 1 bp
    const upCurve = new YieldCurve(
      market.zeroCurve,
      market.interpolation ?? 'MONOTONIC_CUBIC',
      (market.parallelShiftBps ?? 0) + 1,
      market.creditSpreadBps ?? 0
    );
    const dnCurve = new YieldCurve(
      market.zeroCurve,
      market.interpolation ?? 'MONOTONIC_CUBIC',
      (market.parallelShiftBps ?? 0) - 1,
      market.creditSpreadBps ?? 0
    );
    const schedUp =
      bond.couponType === 'FLOATING'
        ? buildCashFlowSchedule(bond, settlementDate, valuationDate, upCurve)
        : schedule;
    const schedDn =
      bond.couponType === 'FLOATING'
        ? buildCashFlowSchedule(bond, settlementDate, valuationDate, dnCurve)
        : schedule;

    const pUp = priceFromCurve(bond, schedUp, settlementDate, upCurve).dirtyFast;
    const pDn = priceFromCurve(bond, schedDn, settlementDate, dnCurve).dirtyFast;

    if (dirtyFast > 0) {
      effectiveDuration = (pDn - pUp) / (2 * dirtyFast * dr);
      effectiveConvexity = (pDn - 2 * dirtyFast + pUp) / (dirtyFast * dr * dr);
    }
  }

  // Weighted Average Life (WAL) in years
  let totalPrincipalRem = 0;
  let weightedPrincipalTime = 0;
  for (let i = 0; i < schedule.length; i++) {
    const cf = schedule[i]!;
    if (diffDays(settlementDate, cf.paymentDate) <= 0) continue;
    const t = Math.max(0, diffDays(settlementDate, cf.paymentDate) / 365);
    totalPrincipalRem += cf.principalAmount;
    weightedPrincipalTime += cf.principalAmount * t;
  }
  const weightedAverageLife =
    totalPrincipalRem > 0 ? weightedPrincipalTime / totalPrincipalRem : 0;

  // Callable / Puttable Workouts & YTW
  const workouts: WorkoutResult[] = [
    {
      type: 'MATURITY',
      workoutDate: bond.maturityDate,
      redemptionPer100: bond.redemptionPer100 ?? 100,
      yieldAnnualized: ytm
    }
  ];

  for (const opt of bond.callPutSchedule ?? []) {
    if (
      diffDays(settlementDate, opt.date) > 0 &&
      diffDays(opt.date, bond.maturityDate) > 0
    ) {
      const wSched = buildWorkoutSchedule(bond, schedule, opt.date, opt.pricePer100);
      const wFlows = buildCompactFutureFlows(bond, wSched, settlementDate);
      const wYield = solveYieldFromFlows(wFlows, dirtyFast, ytm);
      workouts.push({
        type: opt.type,
        workoutDate: opt.date,
        redemptionPer100: opt.pricePer100,
        yieldAnnualized: wYield
      });
    }
  }

  // Worst workout from investor perspective: lowest yield among maturity and call exercises
  let worstWorkout = workouts[0]!;
  for (const w of workouts) {
    if (w.type !== 'PUT' && w.yieldAnnualized < worstWorkout.yieldAnnualized) {
      worstWorkout = w;
    }
  }

  // Z-Spread & G-Spread
  const zSpreadBps = solveZSpreadBps(flows, baseCurve, dirtyFast);
  let gSpreadBps: number | null = null;
  if (market.benchmarkCurve && market.benchmarkCurve.length > 0) {
    const bmCurve = new YieldCurve(
      market.benchmarkCurve,
      market.interpolation ?? 'MONOTONIC_CUBIC',
      0,
      0
    );
    const bmRate = bmCurve.zeroRate(Math.max(0.01, weightedAverageLife));
    gSpreadBps = roundDecimal((ytm - bmRate) * 10_000, 6);
  }

  // Key-Rate Durations
  const keyRateDurations: KeyRateDurationPoint[] = [];
  if (!options.skipKrd && dirtyFast > 0) {
    const dr = 1e-4;
    for (const tenor of STANDARD_KRD_TENORS) {
      if (tenor > Math.max(1, weightedAverageLife * 1.5 + 1)) {
        keyRateDurations.push({ tenorYears: tenor, krd: 0, dv01Per100: 0 });
        continue;
      }
      const upKrdCurve = baseCurve.withKeyRateBump(tenor, 1, STANDARD_KRD_TENORS);
      const dnKrdCurve = baseCurve.withKeyRateBump(tenor, -1, STANDARD_KRD_TENORS);
      const pUp = priceFromCurve(bond, schedule, settlementDate, upKrdCurve).dirtyFast;
      const pDn = priceFromCurve(bond, schedule, settlementDate, dnKrdCurve).dirtyFast;
      const krd = (pDn - pUp) / (2 * dirtyFast * dr);
      keyRateDurations.push({
        tenorYears: tenor,
        krd: roundDecimal(krd, 6),
        dv01Per100: roundDecimal(krd * dirtyFast * 1e-4, 6)
      });
    }
  }

  const faceScale = new Decimal(bond.faceValue).div(100);

  return {
    bondId: bond.id,
    settlementDate,
    cleanPricePer100: roundDecimal(cleanDecimal, 10),
    dirtyPricePer100: roundDecimal(dirtyDecimal, 10),
    accruedInterestPer100: roundDecimal(accrued.decimal, 10),
    cleanMarketValue: roundDecimal(cleanDecimal.mul(faceScale), 6),
    dirtyMarketValue: roundDecimal(dirtyDecimal.mul(faceScale), 6),
    accruedMarketValue: roundDecimal(accrued.decimal.mul(faceScale), 6),
    ytm: roundDecimal(ytm, 10),
    ytw: roundDecimal(worstWorkout.yieldAnnualized, 10),
    worstWorkout: {
      ...worstWorkout,
      yieldAnnualized: roundDecimal(worstWorkout.yieldAnnualized, 10)
    },
    workouts: workouts.map((w) => ({
      ...w,
      yieldAnnualized: roundDecimal(w.yieldAnnualized, 10)
    })),
    macaulayDuration: roundDecimal(macaulayDuration, 8),
    modifiedDuration: roundDecimal(modifiedDuration, 8),
    effectiveDuration: roundDecimal(effectiveDuration, 8),
    dv01Per100: roundDecimal(dv01Per100, 8),
    dv01Position: roundDecimal(dv01Position, 6),
    convexity: roundDecimal(convexity, 8),
    effectiveConvexity: roundDecimal(effectiveConvexity, 8),
    zSpreadBps,
    gSpreadBps,
    weightedAverageLife: roundDecimal(weightedAverageLife, 6),
    keyRateDurations,
    cashFlows: schedule,
    precisionDelta
  };
}

/**
 * Fast scalar batch pricing routine using Neumaier float64 path (skipping KRD & Decimal audit)
 * for ultra-high-throughput portfolio valuation benchmarks.
 */
export function priceBondFastScalar(
  bond: BondTermSheet,
  market: MarketDataSnapshot,
  curve?: YieldCurve
): { cleanPrice: number; dirtyPrice: number; accrued: number; ytm: number; modifiedDuration: number } {
  const c =
    curve ??
    new YieldCurve(
      market.zeroCurve,
      market.interpolation ?? 'MONOTONIC_CUBIC',
      market.parallelShiftBps ?? 0,
      market.creditSpreadBps ?? 0
    );
  const { schedule, accruedFast: accrued } =
    bond.amortizationType === 'CUSTOM_SCHEDULE'
      ? {
          schedule: buildCashFlowSchedule(bond, market.settlementDate, market.valuationDate, c),
          accruedFast: 0
        }
      : buildFastScheduleAndAccrued(bond, market.settlementDate, market.valuationDate, c);
  const accruedFinal =
    bond.amortizationType === 'CUSTOM_SCHEDULE'
      ? computeAccruedInterestPer100(bond, schedule, market.settlementDate).fast
      : accrued;
  const flows = buildCompactFutureFlows(bond, schedule, market.settlementDate);
  const dirtyPrice = priceFromCurveFast(bond, schedule, market.settlementDate, c);
  const ytm = solveYieldFromFlows(flows, dirtyPrice, bond.couponRate || 0.06);
  const { dPdy } = evaluatePriceAndDerivativesFromFlows(flows, ytm);
  const modifiedDuration = dirtyPrice > 0 ? -dPdy / dirtyPrice : 0;
  return {
    cleanPrice: dirtyPrice - accruedFinal,
    dirtyPrice,
    accrued: accruedFinal,
    ytm,
    modifiedDuration
  };
}

/**
 * Generates a price-yield curve across a range of yields for visual analytics & convexity plots.
 */
export function generatePriceYieldProfile(
  bond: BondTermSheet,
  market: MarketDataSnapshot,
  minYield: number,
  maxYield: number,
  steps = 41
): Array<{ yieldAnnualized: number; cleanPrice: number; dirtyPrice: number }> {
  const curve = new YieldCurve(
    market.zeroCurve,
    market.interpolation ?? 'MONOTONIC_CUBIC',
    market.parallelShiftBps ?? 0,
    market.creditSpreadBps ?? 0
  );
  const schedule = buildCashFlowSchedule(bond, market.settlementDate, market.valuationDate, curve);
  const accrued = computeAccruedInterestPer100(bond, schedule, market.settlementDate).fast;
  const flows = buildCompactFutureFlows(bond, schedule, market.settlementDate);

  const out: Array<{ yieldAnnualized: number; cleanPrice: number; dirtyPrice: number }> = [];
  const n = Math.max(2, steps);
  for (let i = 0; i < n; i++) {
    const y = minYield + ((maxYield - minYield) * i) / (n - 1);
    const dirty = evaluatePriceAndDerivativesFromFlows(flows, y).dirtyPrice;
    out.push({
      yieldAnnualized: roundDecimal(y, 6),
      dirtyPrice: roundDecimal(dirty, 6),
      cleanPrice: roundDecimal(dirty - accrued, 6)
    });
  }
  return out;
}
