import {
  addMonthsISO,
  adjustBusinessDay,
  diffDays,
  isEndOfMonth,
  isoToEpochDays,
  parseISODate,
  subtractBusinessDays
} from './date.js';
import { yearFraction, yearFractionDecimal } from './daycount.js';
import { Decimal, roundDecimal } from './precision.js';
import type { YieldCurve } from './curve.js';
import type {
  BondTermSheet,
  ISODate,
  ScheduledCashFlow
} from './types.js';

export interface GeneratedPeriod {
  periodIndex: number;
  accrualStart: ISODate;
  accrualEnd: ISODate;
  paymentDate: ISODate;
  refStart: ISODate;
  refEnd: ISODate;
}

/**
 * Generates deterministic unadjusted accrual boundaries and business-day-adjusted
 * payment dates for all standard & stub bond structures.
 */
export function generateCouponPeriods(bond: BondTermSheet): GeneratedPeriod[] {
  const datedDate = bond.datedDate ?? bond.issueDate;
  const maturityDate = bond.maturityDate;

  if (diffDays(datedDate, maturityDate) <= 0) {
    throw new Error(`Maturity date (${maturityDate}) must be strictly after dated/issue date (${datedDate}).`);
  }

  if (bond.couponType === 'ZERO' || bond.frequency === 0) {
    const payDate = adjustBusinessDay(
      maturityDate,
      bond.businessDayConvention,
      bond.calendar
    );
    return [
      {
        periodIndex: 1,
        accrualStart: datedDate,
        accrualEnd: maturityDate,
        paymentDate: payDate,
        refStart: datedDate,
        refEnd: maturityDate
      }
    ];
  }

  const stepMonths = Math.round(12 / bond.frequency);
  const preserveEom = bond.endOfMonth ?? isEndOfMonth(parseISODate(maturityDate));

  const forward =
    bond.stubConvention === 'SHORT_LAST' || bond.stubConvention === 'LONG_LAST';

  const unadjustedDates: ISODate[] = [];

  if (!forward) {
    // Backward generation from maturityDate (or penultimateCouponDate)
    const datesDesc: ISODate[] = [maturityDate];
    let anchor = maturityDate;
    let k = 1;

    if (bond.penultimateCouponDate && diffDays(datedDate, bond.penultimateCouponDate) > 0 && diffDays(bond.penultimateCouponDate, maturityDate) > 0) {
      datesDesc.push(bond.penultimateCouponDate);
      anchor = bond.penultimateCouponDate;
      k = 1;
    }

    while (true) {
      const candidate = addMonthsISO(anchor, -k * stepMonths, preserveEom);
      if (diffDays(datedDate, candidate) <= 0) {
        break;
      }
      if (
        bond.firstCouponDate &&
        diffDays(candidate, bond.firstCouponDate) > 0
      ) {
        // Explicit firstCouponDate stops regular backward roll
        datesDesc.push(bond.firstCouponDate);
        break;
      }
      datesDesc.push(candidate);
      k++;
    }

    // Handle LONG_FIRST: merge short initial stub with next regular date if >= 2 intervals exist
    if (
      bond.stubConvention === 'LONG_FIRST' &&
      !bond.firstCouponDate &&
      datesDesc.length >= 2
    ) {
      const firstRegular = datesDesc[datesDesc.length - 1]!;
      const idealPrev = addMonthsISO(firstRegular, -stepMonths, preserveEom);
      if (diffDays(idealPrev, datedDate) > 0) {
        // Initial stub is strictly shorter than one full period -> merge
        datesDesc.pop();
      }
    }

    datesDesc.push(datedDate);
    unadjustedDates.push(...datesDesc.reverse());
  } else {
    // Forward generation from datedDate (or firstCouponDate)
    unadjustedDates.push(datedDate);
    let anchor = datedDate;
    let k = 1;

    if (
      bond.firstCouponDate &&
      diffDays(datedDate, bond.firstCouponDate) > 0 &&
      diffDays(bond.firstCouponDate, maturityDate) > 0
    ) {
      unadjustedDates.push(bond.firstCouponDate);
      anchor = bond.firstCouponDate;
      k = 1;
    }

    while (true) {
      const candidate = addMonthsISO(anchor, k * stepMonths, preserveEom);
      if (diffDays(candidate, maturityDate) <= 0) {
        break;
      }
      if (
        bond.penultimateCouponDate &&
        diffDays(bond.penultimateCouponDate, candidate) > 0
      ) {
        unadjustedDates.push(bond.penultimateCouponDate);
        break;
      }
      unadjustedDates.push(candidate);
      k++;
    }

    if (
      bond.stubConvention === 'LONG_LAST' &&
      !bond.penultimateCouponDate &&
      unadjustedDates.length >= 2
    ) {
      const lastRegular = unadjustedDates[unadjustedDates.length - 1]!;
      const idealNext = addMonthsISO(lastRegular, stepMonths, preserveEom);
      if (diffDays(maturityDate, idealNext) > 0) {
        unadjustedDates.pop();
      }
    }

    unadjustedDates.push(maturityDate);
  }

  const periods: GeneratedPeriod[] = [];
  for (let i = 0; i < unadjustedDates.length - 1; i++) {
    const rawStart = unadjustedDates[i]!;
    const rawEnd = unadjustedDates[i + 1]!;

    // For FRNs, accrual dates typically adjust with BDC; for fixed/step bonds, accrual stays unadjusted while paymentDate adjusts.
    const adjustAccrual = bond.couponType === 'FLOATING';
    const accrualStart = adjustAccrual
      ? adjustBusinessDay(rawStart, bond.businessDayConvention, bond.calendar)
      : rawStart;
    const accrualEnd = adjustAccrual
      ? adjustBusinessDay(rawEnd, bond.businessDayConvention, bond.calendar)
      : rawEnd;
    const paymentDate = adjustBusinessDay(
      rawEnd,
      bond.businessDayConvention,
      bond.calendar
    );

    // Reference period for ACT/ACT ICMA
    let refStart = rawStart;
    let refEnd = rawEnd;
    if (i === 0 && !forward) {
      refStart = addMonthsISO(rawEnd, -stepMonths, preserveEom);
      refEnd = rawEnd;
    } else if (i === unadjustedDates.length - 2 && forward) {
      refStart = rawStart;
      refEnd = addMonthsISO(rawStart, stepMonths, preserveEom);
    }

    periods.push({
      periodIndex: i + 1,
      accrualStart,
      accrualEnd,
      paymentDate,
      refStart,
      refEnd
    });
  }

  return periods;
}

function resolvePeriodCouponRate(
  bond: BondTermSheet,
  period: GeneratedPeriod,
  valuationDate: ISODate,
  curve?: YieldCurve
): number {
  if (bond.couponType === 'ZERO' || bond.frequency === 0) {
    return 0;
  }

  if (bond.couponType === 'FIXED') {
    return bond.couponRate;
  }

  if (bond.couponType === 'STEP_UP') {
    const steps = [...(bond.stepSchedule ?? [])].sort((a, b) =>
      a.effectiveDate.localeCompare(b.effectiveDate)
    );
    let activeRate = bond.couponRate;
    for (const s of steps) {
      if (diffDays(s.effectiveDate, period.accrualStart) >= 0) {
        activeRate = s.rate;
      }
    }
    return activeRate;
  }

  // FLOATING (FRN)
  const spread = (bond.floatingSpreadBps ?? 0) / 10_000;
  const leverage = bond.floatingLeverage ?? 1.0;
  let indexRate = bond.couponRate;

  if (curve) {
    const t1 = Math.max(0, diffDays(valuationDate, period.accrualStart) / 365);
    const t2 = Math.max(t1 + 1 / 365, diffDays(valuationDate, period.accrualEnd) / 365);
    indexRate = curve.forwardRateSimple(t1, t2);
  }

  let effective = leverage * indexRate + spread;
  if (bond.floatingFloor !== undefined) {
    effective = Math.max(bond.floatingFloor, effective);
  }
  if (bond.floatingCap !== undefined) {
    effective = Math.min(bond.floatingCap, effective);
  }
  return effective;
}

function resolvePrincipalAmortization(
  bond: BondTermSheet,
  periods: GeneratedPeriod[]
): Decimal[] {
  const n = periods.length;
  const face = new Decimal(bond.faceValue);
  const redemptionFactor = new Decimal(bond.redemptionPer100 ?? 100).div(100);
  const totalPrincipalOut = face.mul(redemptionFactor);
  const type = bond.amortizationType ?? 'BULLET';

  if (type === 'BULLET' || n === 1) {
    return periods.map((_, idx) => (idx === n - 1 ? totalPrincipalOut : new Decimal(0)));
  }

  if (type === 'EQUAL_PRINCIPAL') {
    const each = totalPrincipalOut.div(n).toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN);
    const result: Decimal[] = [];
    let paid = new Decimal(0);
    for (let i = 0; i < n - 1; i++) {
      result.push(each);
      paid = paid.plus(each);
    }
    // Conservation of principal: final period absorbs exact residual
    result.push(totalPrincipalOut.minus(paid));
    return result;
  }

  // CUSTOM_SCHEDULE
  const entries = bond.amortizationSchedule ?? [];
  const result = periods.map(() => new Decimal(0));
  let totalFrac = new Decimal(0);

  for (const entry of entries) {
    if (entry.principalFraction < 0) {
      throw new RangeError('Amortization principalFraction cannot be negative.');
    }
    if (entry.date) {
      // Match closest period paymentDate or accrualEnd
      let matchedIdx = periods.findIndex(
        (p) => p.accrualEnd === entry.date || p.paymentDate === entry.date
      );
      if (matchedIdx < 0) {
        const targetEpoch = isoToEpochDays(entry.date);
        let bestDist = Infinity;
        for (let i = 0; i < n; i++) {
          const dist = Math.abs(isoToEpochDays(periods[i]!.accrualEnd) - targetEpoch);
          if (dist < bestDist) {
            bestDist = dist;
            matchedIdx = i;
          }
        }
      }
      if (matchedIdx >= 0) {
        const amt = face.mul(entry.principalFraction);
        result[matchedIdx] = result[matchedIdx]!.plus(amt);
        totalFrac = totalFrac.plus(entry.principalFraction);
      }
    }
  }

  if (totalFrac.gt(new Decimal('1.000001'))) {
    throw new RangeError(
      `Total custom amortization fraction (${totalFrac.toFixed(6)}) exceeds 1.0.`
    );
  }

  // Remaining unamortized principal settles at maturity
  const sumScheduled = result.reduce((a, b) => a.plus(b), new Decimal(0));
  const remaining = totalPrincipalOut.minus(sumScheduled);
  if (remaining.gt(0)) {
    result[n - 1] = result[n - 1]!.plus(remaining);
  }
  return result;
}

/**
 * Builds the full deterministic cash-flow schedule using Decimal128 precision.
 */
export function buildCashFlowSchedule(
  bond: BondTermSheet,
  settlementDate: ISODate,
  valuationDate: ISODate = settlementDate,
  curve?: YieldCurve
): ScheduledCashFlow[] {
  const periods = generateCouponPeriods(bond);
  const principals = resolvePrincipalAmortization(bond, periods);
  const face = new Decimal(bond.faceValue);
  const redemptionFactor = new Decimal(bond.redemptionPer100 ?? 100).div(100);
  // Track outstanding face notional (scales linearly prior to redemption premium)
  let outstandingNotional = face;
  const totalPrincipalTarget = face.mul(redemptionFactor);
  const exDivDays = bond.exDividendDays ?? 0;

  const schedule: ScheduledCashFlow[] = [];

  for (let i = 0; i < periods.length; i++) {
    const p = periods[i]!;
    const dcfDec = yearFractionDecimal(p.accrualStart, p.accrualEnd, bond.dayCount, {
      frequency: bond.frequency,
      refStart: p.refStart,
      refEnd: p.refEnd,
      maturityDate: bond.maturityDate
    });

    const rate = resolvePeriodCouponRate(bond, p, valuationDate, curve);
    const couponDec = outstandingNotional.mul(rate).mul(dcfDec);
    const principalDec = principals[i]!;
    // Reduce notional proportionally to principal repaid relative to redemption-adjusted par
    const notionalDrop = principalDec.div(redemptionFactor);
    const notionalEndDec = Decimal.max(0, outstandingNotional.minus(notionalDrop));

    // Ex-dividend check: if settlementDate >= exDivDate and settlementDate < paymentDate
    let isExDividend = false;
    if (exDivDays > 0 && diffDays(settlementDate, p.paymentDate) > 0) {
      const exDivDate = subtractBusinessDays(p.paymentDate, exDivDays, bond.calendar);
      if (diffDays(exDivDate, settlementDate) >= 0) {
        isExDividend = true;
      }
    }

    const totalDec = couponDec.plus(principalDec);
    const df = curve
      ? curve.discountFactor(Math.max(0, diffDays(settlementDate, p.paymentDate) / 365))
      : undefined;

    schedule.push({
      periodIndex: p.periodIndex,
      accrualStart: p.accrualStart,
      accrualEnd: p.accrualEnd,
      paymentDate: p.paymentDate,
      yearFraction: roundDecimal(dcfDec, 12),
      couponRate: rate,
      notionalStart: roundDecimal(outstandingNotional, 8),
      couponAmount: roundDecimal(couponDec, 10),
      principalAmount: roundDecimal(principalDec, 10),
      totalCashFlow: roundDecimal(totalDec, 10),
      notionalEnd: roundDecimal(notionalEndDec, 8),
      isExDividend,
      discountFactor: df,
      presentValue: df !== undefined ? roundDecimal(totalDec.mul(df), 10) : undefined
    });

    outstandingNotional = notionalEndDec;
  }

  // Verify exact principal conservation against redemption target
  const totalScheduledPrincipal = principals.reduce((a, b) => a.plus(b), new Decimal(0));
  if (totalScheduledPrincipal.minus(totalPrincipalTarget).abs().gt('1e-6')) {
    throw new Error('Invariant violation: scheduled principal does not conserve total redemption.');
  }

  return schedule;
}

/**
 * Exact Decimal128 and fast float64 accrued interest per 100 face value at `settlementDate`.
 */
export function computeAccruedInterestPer100(
  bond: BondTermSheet,
  schedule: readonly ScheduledCashFlow[],
  settlementDate: ISODate,
  precomputedPeriods?: readonly GeneratedPeriod[]
): { decimal: Decimal; fast: number; activePeriodIndex: number } {
  if (bond.couponType === 'ZERO' || bond.frequency === 0) {
    return { decimal: new Decimal(0), fast: 0, activePeriodIndex: -1 };
  }

  const periods = precomputedPeriods ?? generateCouponPeriods(bond);
  const scaleTo100 = new Decimal(100).div(bond.faceValue);

  for (let i = 0; i < schedule.length; i++) {
    const cf = schedule[i]!;
    const p = periods[i]!;
    // Active accrual period satisfies accrualStart <= settlementDate < paymentDate
    if (
      diffDays(p.accrualStart, settlementDate) >= 0 &&
      diffDays(settlementDate, cf.paymentDate) > 0
    ) {
      if (cf.isExDividend) {
        // Ex-dividend negative accrued: buyer forfeits upcoming coupon
        const remDcfDec = yearFractionDecimal(settlementDate, p.accrualEnd, bond.dayCount, {
          frequency: bond.frequency,
          refStart: p.refStart,
          refEnd: p.refEnd,
          maturityDate: bond.maturityDate
        });
        const remDcfFast = yearFraction(settlementDate, p.accrualEnd, bond.dayCount, {
          frequency: bond.frequency,
          refStart: p.refStart,
          refEnd: p.refEnd,
          maturityDate: bond.maturityDate
        });
        const notionalPer100 = new Decimal(cf.notionalStart).mul(scaleTo100);
        const dec = notionalPer100.mul(cf.couponRate).mul(remDcfDec).neg();
        const fast = -(cf.notionalStart * (100 / bond.faceValue)) * cf.couponRate * remDcfFast;
        return { decimal: dec, fast, activePeriodIndex: i };
      }

      // Standard positive accrued: clamp end at accrualEnd if settlement falls between accrualEnd and adjusted paymentDate
      const effectiveEnd =
        diffDays(settlementDate, p.accrualEnd) > 0 ? settlementDate : p.accrualEnd;

      const accruedDcfDec = yearFractionDecimal(p.accrualStart, effectiveEnd, bond.dayCount, {
        frequency: bond.frequency,
        refStart: p.refStart,
        refEnd: p.refEnd,
        maturityDate: bond.maturityDate
      });
      const accruedDcfFast = yearFraction(p.accrualStart, effectiveEnd, bond.dayCount, {
        frequency: bond.frequency,
        refStart: p.refStart,
        refEnd: p.refEnd,
        maturityDate: bond.maturityDate
      });

      const notionalPer100 = new Decimal(cf.notionalStart).mul(scaleTo100);
      const dec = notionalPer100.mul(cf.couponRate).mul(accruedDcfDec);
      const fast = (cf.notionalStart * (100 / bond.faceValue)) * cf.couponRate * accruedDcfFast;
      return { decimal: dec, fast, activePeriodIndex: i };
    }
  }

  return { decimal: new Decimal(0), fast: 0, activePeriodIndex: -1 };
}

/**
 * Zero-Decimal-allocation float64 schedule builder for ultra-high-throughput batch pricing.
 */
export function buildFastScheduleAndAccrued(
  bond: BondTermSheet,
  settlementDate: ISODate,
  valuationDate: ISODate,
  curve?: YieldCurve
): { schedule: ScheduledCashFlow[]; accruedFast: number } {
  const periods = generateCouponPeriods(bond);
  const n = periods.length;
  const face = bond.faceValue;
  const redemptionFactor = (bond.redemptionPer100 ?? 100) / 100;
  const totalPrincipalOut = face * redemptionFactor;
  const amortType = bond.amortizationType ?? 'BULLET';
  const exDivDays = bond.exDividendDays ?? 0;

  let outstandingNotional = face;
  let accruedFast = 0;
  let foundAccrued = false;
  const schedule: ScheduledCashFlow[] = new Array(n);

  let equalPrincipalEach = 0;
  let equalPaid = 0;
  if (amortType === 'EQUAL_PRINCIPAL' && n > 1) {
    equalPrincipalEach = Math.round((totalPrincipalOut / n) * 1e8) / 1e8;
  }

  for (let i = 0; i < n; i++) {
    const p = periods[i]!;
    const yf = yearFraction(p.accrualStart, p.accrualEnd, bond.dayCount, {
      frequency: bond.frequency,
      refStart: p.refStart,
      refEnd: p.refEnd,
      maturityDate: bond.maturityDate
    });
    const rate = resolvePeriodCouponRate(bond, p, valuationDate, curve);
    const couponAmt = outstandingNotional * rate * yf;

    let principalAmt = 0;
    if (amortType === 'BULLET' || n === 1) {
      principalAmt = i === n - 1 ? totalPrincipalOut : 0;
    } else if (amortType === 'EQUAL_PRINCIPAL') {
      if (i < n - 1) {
        principalAmt = equalPrincipalEach;
        equalPaid += equalPrincipalEach;
      } else {
        principalAmt = totalPrincipalOut - equalPaid;
      }
    } else {
      principalAmt = i === n - 1 ? totalPrincipalOut : 0;
    }

    const notionalEnd = Math.max(0, outstandingNotional - principalAmt / redemptionFactor);

    let isExDividend = false;
    if (exDivDays > 0 && diffDays(settlementDate, p.paymentDate) > 0) {
      const exDivDate = subtractBusinessDays(p.paymentDate, exDivDays, bond.calendar);
      if (diffDays(exDivDate, settlementDate) >= 0) {
        isExDividend = true;
      }
    }

    if (
      !foundAccrued &&
      bond.couponType !== 'ZERO' &&
      bond.frequency !== 0 &&
      diffDays(p.accrualStart, settlementDate) >= 0 &&
      diffDays(settlementDate, p.paymentDate) > 0
    ) {
      foundAccrued = true;
      const scaleTo100 = 100 / face;
      if (isExDividend) {
        const remYf = yearFraction(settlementDate, p.accrualEnd, bond.dayCount, {
          frequency: bond.frequency,
          refStart: p.refStart,
          refEnd: p.refEnd,
          maturityDate: bond.maturityDate
        });
        accruedFast = -(outstandingNotional * scaleTo100) * rate * remYf;
      } else {
        const effEnd = diffDays(settlementDate, p.accrualEnd) > 0 ? settlementDate : p.accrualEnd;
        const accYf = yearFraction(p.accrualStart, effEnd, bond.dayCount, {
          frequency: bond.frequency,
          refStart: p.refStart,
          refEnd: p.refEnd,
          maturityDate: bond.maturityDate
        });
        accruedFast = outstandingNotional * scaleTo100 * rate * accYf;
      }
    }

    schedule[i] = {
      periodIndex: p.periodIndex,
      accrualStart: p.accrualStart,
      accrualEnd: p.accrualEnd,
      paymentDate: p.paymentDate,
      yearFraction: yf,
      couponRate: rate,
      notionalStart: outstandingNotional,
      couponAmount: couponAmt,
      principalAmount: principalAmt,
      totalCashFlow: couponAmt + principalAmt,
      notionalEnd,
      isExDividend
    };

    outstandingNotional = notionalEnd;
  }

  return { schedule, accruedFast };
}
