import { Decimal } from './precision.js';
import {
  addMonthsISO,
  daysFromCivil,
  daysInMonth,
  diffDays,
  isLeapYear,
  isoToEpochDays,
  parseISODate
} from './date.js';
import type { CouponFrequency, DayCountConvention, ISODate } from './types.js';

export interface DayCountContext {
  frequency?: CouponFrequency;
  refStart?: ISODate;
  refEnd?: ISODate;
  maturityDate?: ISODate;
}

function isLastDayOfFeb(year: number, month: number, day: number): boolean {
  return month === 2 && day === daysInMonth(year, 2);
}

function thirty360Numerator(
  start: ISODate,
  end: ISODate,
  convention: 'THIRTY_360_US' | 'THIRTY_E_360' | 'THIRTY_E_360_ISDA',
  maturityDate?: ISODate
): number {
  const c1 = parseISODate(start);
  const c2 = parseISODate(end);
  let d1 = c1.day;
  let d2 = c2.day;

  if (convention === 'THIRTY_360_US') {
    const feb1 = isLastDayOfFeb(c1.year, c1.month, d1);
    const feb2 = isLastDayOfFeb(c2.year, c2.month, d2);
    if (feb1 && feb2) {
      d2 = 30;
    }
    if (feb1) {
      d1 = 30;
    }
    if (d2 === 31 && (d1 === 30 || d1 === 31)) {
      d2 = 30;
    }
    if (d1 === 31) {
      d1 = 30;
    }
  } else if (convention === 'THIRTY_E_360') {
    if (d1 === 31) d1 = 30;
    if (d2 === 31) d2 = 30;
  } else {
    // THIRTY_E_360_ISDA
    if (d1 === 31 || isLastDayOfFeb(c1.year, c1.month, d1)) {
      d1 = 30;
    }
    const endIsMaturity = maturityDate !== undefined && end === maturityDate;
    if (d2 === 31 || (!endIsMaturity && isLastDayOfFeb(c2.year, c2.month, d2))) {
      d2 = 30;
    }
  }

  return 360 * (c2.year - c1.year) + 30 * (c2.month - c1.month) + (d2 - d1);
}

function actActIsdaDecimal(start: ISODate, end: ISODate): Decimal {
  const startDays = isoToEpochDays(start);
  const endDays = isoToEpochDays(end);
  if (endDays <= startDays) return new Decimal(0);

  const c1 = parseISODate(start);
  const c2 = parseISODate(end);

  if (c1.year === c2.year) {
    const basis = isLeapYear(c1.year) ? 366 : 365;
    return new Decimal(endDays - startDays).div(basis);
  }

  let acc = new Decimal(0);
  const firstYearEnd = daysFromCivil(c1.year + 1, 1, 1);
  acc = acc.plus(new Decimal(firstYearEnd - startDays).div(isLeapYear(c1.year) ? 366 : 365));

  for (let y = c1.year + 1; y < c2.year; y++) {
    acc = acc.plus(1);
  }

  const lastYearStart = daysFromCivil(c2.year, 1, 1);
  acc = acc.plus(new Decimal(endDays - lastYearStart).div(isLeapYear(c2.year) ? 366 : 365));
  return acc;
}

function actActIsdaFloat(start: ISODate, end: ISODate): number {
  const startDays = isoToEpochDays(start);
  const endDays = isoToEpochDays(end);
  if (endDays <= startDays) return 0;

  const c1 = parseISODate(start);
  const c2 = parseISODate(end);

  if (c1.year === c2.year) {
    return (endDays - startDays) / (isLeapYear(c1.year) ? 366 : 365);
  }

  let acc = 0;
  const firstYearEnd = daysFromCivil(c1.year + 1, 1, 1);
  acc += (firstYearEnd - startDays) / (isLeapYear(c1.year) ? 366 : 365);
  acc += Math.max(0, c2.year - c1.year - 1);
  const lastYearStart = daysFromCivil(c2.year, 1, 1);
  acc += (endDays - lastYearStart) / (isLeapYear(c2.year) ? 366 : 365);
  return acc;
}

function actActIcmaDecimal(
  start: ISODate,
  end: ISODate,
  ctx?: DayCountContext
): Decimal {
  const startDays = isoToEpochDays(start);
  const endDays = isoToEpochDays(end);
  if (endDays <= startDays) return new Decimal(0);

  const freq = ctx?.frequency && ctx.frequency > 0 ? ctx.frequency : 1;
  const refStart = ctx?.refStart ?? start;
  const refEnd = ctx?.refEnd ?? addMonthsISO(refStart, Math.round(12 / freq), true);

  const refStartDays = isoToEpochDays(refStart);
  const refEndDays = isoToEpochDays(refEnd);

  if (refEndDays <= refStartDays) {
    return actActIsdaDecimal(start, end);
  }

  // Fast single quasi-period path (covers standard coupon & short stub periods)
  if (startDays >= refStartDays && endDays <= refEndDays) {
    return new Decimal(endDays - startDays).div(new Decimal(freq).mul(refEndDays - refStartDays));
  }

  // General multi-quasi-period path (covers long stubs or multi-period spans)
  const stepMonths = Math.round(12 / freq);
  let total = new Decimal(0);
  let qStart = refStart;
  let qEnd = refEnd;

  // Step backward if start < refStart
  while (isoToEpochDays(qStart) > startDays) {
    const prev = addMonthsISO(qStart, -stepMonths, true);
    qEnd = qStart;
    qStart = prev;
  }

  while (isoToEpochDays(qStart) < endDays) {
    const qsDays = isoToEpochDays(qStart);
    const qeDays = isoToEpochDays(qEnd);
    const overlapStart = Math.max(startDays, qsDays);
    const overlapEnd = Math.min(endDays, qeDays);
    if (overlapEnd > overlapStart && qeDays > qsDays) {
      total = total.plus(
        new Decimal(overlapEnd - overlapStart).div(new Decimal(freq).mul(qeDays - qsDays))
      );
    }
    qStart = qEnd;
    qEnd = addMonthsISO(qEnd, stepMonths, true);
  }

  return total;
}

function actActIcmaFloat(
  start: ISODate,
  end: ISODate,
  ctx?: DayCountContext
): number {
  const startDays = isoToEpochDays(start);
  const endDays = isoToEpochDays(end);
  if (endDays <= startDays) return 0;

  const freq = ctx?.frequency && ctx.frequency > 0 ? ctx.frequency : 1;
  const refStart = ctx?.refStart ?? start;
  const refEnd = ctx?.refEnd ?? addMonthsISO(refStart, Math.round(12 / freq), true);

  const refStartDays = isoToEpochDays(refStart);
  const refEndDays = isoToEpochDays(refEnd);

  if (refEndDays <= refStartDays) {
    return actActIsdaFloat(start, end);
  }

  if (startDays >= refStartDays && endDays <= refEndDays) {
    return (endDays - startDays) / (freq * (refEndDays - refStartDays));
  }

  const stepMonths = Math.round(12 / freq);
  let total = 0;
  let qStart = refStart;
  let qEnd = refEnd;

  while (isoToEpochDays(qStart) > startDays) {
    const prev = addMonthsISO(qStart, -stepMonths, true);
    qEnd = qStart;
    qStart = prev;
  }

  while (isoToEpochDays(qStart) < endDays) {
    const qsDays = isoToEpochDays(qStart);
    const qeDays = isoToEpochDays(qEnd);
    const overlapStart = Math.max(startDays, qsDays);
    const overlapEnd = Math.min(endDays, qeDays);
    if (overlapEnd > overlapStart && qeDays > qsDays) {
      total += (overlapEnd - overlapStart) / (freq * (qeDays - qsDays));
    }
    qStart = qEnd;
    qEnd = addMonthsISO(qEnd, stepMonths, true);
  }

  return total;
}

/**
 * Exact Decimal128 (34-digit precision) year fraction between `start` and `end`.
 */
export function yearFractionDecimal(
  start: ISODate,
  end: ISODate,
  convention: DayCountConvention,
  ctx?: DayCountContext
): Decimal {
  if (start === end) return new Decimal(0);
  if (diffDays(start, end) < 0) {
    return yearFractionDecimal(end, start, convention, ctx).neg();
  }

  switch (convention) {
    case 'ACT_360':
      return new Decimal(diffDays(start, end)).div(360);
    case 'ACT_365F':
      return new Decimal(diffDays(start, end)).div(365);
    case 'ACT_ACT_ISDA':
      return actActIsdaDecimal(start, end);
    case 'ACT_ACT_ICMA':
      return actActIcmaDecimal(start, end, ctx);
    case 'THIRTY_360_US':
    case 'THIRTY_E_360':
    case 'THIRTY_E_360_ISDA':
      return new Decimal(thirty360Numerator(start, end, convention, ctx?.maturityDate)).div(360);
  }
}

/**
 * High-throughput IEEE-754 float64 year fraction between `start` and `end`.
 */
export function yearFraction(
  start: ISODate,
  end: ISODate,
  convention: DayCountConvention,
  ctx?: DayCountContext
): number {
  if (start === end) return 0;
  if (diffDays(start, end) < 0) {
    return -yearFraction(end, start, convention, ctx);
  }

  switch (convention) {
    case 'ACT_360':
      return diffDays(start, end) / 360;
    case 'ACT_365F':
      return diffDays(start, end) / 365;
    case 'ACT_ACT_ISDA':
      return actActIsdaFloat(start, end);
    case 'ACT_ACT_ICMA':
      return actActIcmaFloat(start, end, ctx);
    case 'THIRTY_360_US':
    case 'THIRTY_E_360':
    case 'THIRTY_E_360_ISDA':
      return thirty360Numerator(start, end, convention, ctx?.maturityDate) / 360;
  }
}
