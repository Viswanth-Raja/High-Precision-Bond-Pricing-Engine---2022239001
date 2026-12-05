import type { BusinessDayConvention, CalendarId, ISODate } from './types.js';

export interface CivilDate {
  year: number;
  month: number; // 1..12
  day: number;   // 1..31
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isLeapYear(year) ? 29 : 28;
    default:
      throw new RangeError(`Invalid month: ${month}`);
  }
}

export function parseISODate(iso: ISODate): CivilDate {
  const m = DATE_RE.exec(iso.trim());
  if (!m) {
    throw new Error(`Invalid ISO date format "${iso}". Expected YYYY-MM-DD.`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) {
    throw new RangeError(`Invalid month in ISO date "${iso}".`);
  }
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    throw new RangeError(`Invalid day ${day} for ${year}-${month} in "${iso}".`);
  }
  return { year, month, day };
}

export function formatCivilDate(c: CivilDate): ISODate {
  const y = String(c.year).padStart(4, '0');
  const m = String(c.month).padStart(2, '0');
  const d = String(c.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Howard Hinnant's civil-to-days algorithm.
 * Maps proleptic Gregorian (year, month, day) to integer days since 1970-01-01.
 * Completely immune to JS Date local timezone and DST discontinuities.
 */
export function daysFromCivil(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400; // [0, 399]
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1; // [0, 365]
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy; // [0, 146096]
  return era * 146097 + doe - 719468;
}

export function isoToEpochDays(iso: ISODate): number {
  const { year, month, day } = parseISODate(iso);
  return daysFromCivil(year, month, day);
}

/**
 * Inverse of daysFromCivil: maps epoch days (since 1970-01-01) back to CivilDate.
 */
export function civilFromDays(epochDays: number): CivilDate {
  const z = epochDays + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097; // [0, 146096]
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365
  ); // [0, 399]
  let year = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)); // [0, 365]
  const mp = Math.floor((5 * doy + 2) / 153); // [0, 11]
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1; // [1, 31]
  const month = mp + (mp < 10 ? 3 : -9); // [1, 12]
  year += month <= 2 ? 1 : 0;
  return { year, month, day };
}

export function epochDaysToISO(epochDays: number): ISODate {
  return formatCivilDate(civilFromDays(epochDays));
}

export function diffDays(start: ISODate, end: ISODate): number {
  return isoToEpochDays(end) - isoToEpochDays(start);
}

export function addDays(iso: ISODate, days: number): ISODate {
  return epochDaysToISO(isoToEpochDays(iso) + days);
}

/** 0 = Sunday, 1 = Monday, ..., 6 = Saturday */
export function weekdayFromEpochDays(epochDays: number): number {
  return ((epochDays + 4) % 7 + 7) % 7;
}

export function isEndOfMonth(c: CivilDate): boolean {
  return c.day === daysInMonth(c.year, c.month);
}

/**
 * Adds `months` (positive or negative) to a CivilDate.
 * If `preserveEom` is true and the anchor date is end-of-month, the target date snaps to EOM.
 */
export function addMonthsCivil(c: CivilDate, months: number, preserveEom = false): CivilDate {
  const totalMonths = c.year * 12 + (c.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const maxDay = daysInMonth(targetYear, targetMonth);
  const targetDay = preserveEom && isEndOfMonth(c) ? maxDay : Math.min(c.day, maxDay);
  return { year: targetYear, month: targetMonth, day: targetDay };
}

export function addMonthsISO(iso: ISODate, months: number, preserveEom = false): ISODate {
  return formatCivilDate(addMonthsCivil(parseISODate(iso), months, preserveEom));
}

/**
 * Fixed annual holiday rules (month-day) + key observed rules per calendar.
 * Deterministic and self-contained without external network lookups.
 */
function easterSundayEpochDays(year: number): number {
  // Anonymous Gregorian algorithm
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return daysFromCivil(year, month, day);
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): number {
  const firstDay = daysFromCivil(year, month, 1);
  const firstWd = weekdayFromEpochDays(firstDay);
  const offset = (weekday - firstWd + 7) % 7;
  return firstDay + offset + (nth - 1) * 7;
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number): number {
  const lastDay = daysFromCivil(year, month, daysInMonth(year, month));
  const lastWd = weekdayFromEpochDays(lastDay);
  const offset = (lastWd - weekday + 7) % 7;
  return lastDay - offset;
}

function observedUSHoliday(year: number, month: number, day: number): number {
  const d = daysFromCivil(year, month, day);
  const wd = weekdayFromEpochDays(d);
  if (wd === 6) return d - 1; // Saturday -> Friday
  if (wd === 0) return d + 1; // Sunday -> Monday
  return d;
}

export function isBusinessDayEpoch(
  epochDays: number,
  calendar: CalendarId,
  extraHolidays?: Set<number>
): boolean {
  if (calendar === 'NONE') {
    return extraHolidays ? !extraHolidays.has(epochDays) : true;
  }
  const wd = weekdayFromEpochDays(epochDays);
  if (wd === 0 || wd === 6) return false;
  if (extraHolidays?.has(epochDays)) return false;
  if (calendar === 'WEEKEND_ONLY') return true;

  const { year, month, day } = civilFromDays(epochDays);

  if (calendar === 'INDIA_NSE') {
    // Major fixed Indian market holidays: Republic Day (Jan 26), Maharashtra Day (May 1),
    // Independence Day (Aug 15), Gandhi Jayanti (Oct 2), Christmas (Dec 25), Good Friday.
    if (
      (month === 1 && day === 26) ||
      (month === 5 && day === 1) ||
      (month === 8 && day === 15) ||
      (month === 10 && day === 2) ||
      (month === 12 && day === 25)
    ) {
      return false;
    }
    const easter = easterSundayEpochDays(year);
    if (epochDays === easter - 2) return false; // Good Friday
    return true;
  }

  if (calendar === 'TARGET2') {
    // New Year's Day, Good Friday, Easter Monday, Labour Day (May 1), Christmas, Boxing Day
    if (
      (month === 1 && day === 1) ||
      (month === 5 && day === 1) ||
      (month === 12 && (day === 25 || day === 26))
    ) {
      return false;
    }
    const easter = easterSundayEpochDays(year);
    if (epochDays === easter - 2 || epochDays === easter + 1) return false;
    return true;
  }

  if (calendar === 'US_SIFMA') {
    const easter = easterSundayEpochDays(year);
    if (epochDays === easter - 2) return false; // Good Friday
    if (epochDays === observedUSHoliday(year, 1, 1)) return false; // New Year
    if (epochDays === nthWeekdayOfMonth(year, 1, 1, 3)) return false; // MLK Day
    if (epochDays === nthWeekdayOfMonth(year, 2, 1, 3)) return false; // Presidents Day
    if (epochDays === lastWeekdayOfMonth(year, 5, 1)) return false; // Memorial Day
    if (year >= 2021 && epochDays === observedUSHoliday(year, 6, 19)) return false; // Juneteenth
    if (epochDays === observedUSHoliday(year, 7, 4)) return false; // Independence Day
    if (epochDays === nthWeekdayOfMonth(year, 9, 1, 1)) return false; // Labor Day
    if (epochDays === nthWeekdayOfMonth(year, 10, 1, 2)) return false; // Columbus Day
    if (epochDays === observedUSHoliday(year, 11, 11)) return false; // Veterans Day
    if (epochDays === nthWeekdayOfMonth(year, 11, 4, 4)) return false; // Thanksgiving
    if (epochDays === observedUSHoliday(year, 12, 25)) return false; // Christmas
    return true;
  }

  return true;
}

export function adjustBusinessDay(
  iso: ISODate,
  bdc: BusinessDayConvention,
  calendar: CalendarId,
  extraHolidays?: Set<number>
): ISODate {
  if (bdc === 'UNADJUSTED' || calendar === 'NONE') return iso;
  const origDays = isoToEpochDays(iso);
  if (isBusinessDayEpoch(origDays, calendar, extraHolidays)) return iso;

  const orig = civilFromDays(origDays);

  if (bdc === 'FOLLOWING' || bdc === 'MODIFIED_FOLLOWING') {
    let d = origDays + 1;
    while (!isBusinessDayEpoch(d, calendar, extraHolidays)) d++;
    if (bdc === 'MODIFIED_FOLLOWING') {
      const shifted = civilFromDays(d);
      if (shifted.month !== orig.month) {
        d = origDays - 1;
        while (!isBusinessDayEpoch(d, calendar, extraHolidays)) d--;
      }
    }
    return epochDaysToISO(d);
  }

  // PRECEDING or MODIFIED_PRECEDING
  let d = origDays - 1;
  while (!isBusinessDayEpoch(d, calendar, extraHolidays)) d--;
  if (bdc === 'MODIFIED_PRECEDING') {
    const shifted = civilFromDays(d);
    if (shifted.month !== orig.month) {
      d = origDays + 1;
      while (!isBusinessDayEpoch(d, calendar, extraHolidays)) d++;
    }
  }
  return epochDaysToISO(d);
}

/**
 * Shifts backward by `businessDays` business days (used for ex-dividend record windows).
 */
export function subtractBusinessDays(
  iso: ISODate,
  businessDays: number,
  calendar: CalendarId
): ISODate {
  let d = isoToEpochDays(iso);
  let remaining = Math.max(0, Math.floor(businessDays));
  while (remaining > 0) {
    d--;
    if (isBusinessDayEpoch(d, calendar)) {
      remaining--;
    }
  }
  return epochDaysToISO(d);
}
