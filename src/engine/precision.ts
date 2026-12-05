import { Decimal } from 'decimal.js';

/**
 * Configure Decimal.js to 34 significant digits (IEEE 754 decimal128 equivalent)
 * with banker's rounding (ROUND_HALF_EVEN) for deterministic financial ledger parity.
 */
Decimal.set({
  precision: 34,
  rounding: Decimal.ROUND_HALF_EVEN,
  toExpNeg: -18,
  toExpPos: 30
});

export { Decimal };

/**
 * Neumaier compensated summation for deterministic IEEE-754 float64 accumulation.
 * Eliminates catastrophic cancellation and order-dependent drift in long cash-flow schedules.
 */
export function neumaierSum(values: ArrayLike<number>): number {
  let sum = 0.0;
  let c = 0.0;
  for (let i = 0; i < values.length; i++) {
    const x = values[i] ?? 0;
    const t = sum + x;
    if (Math.abs(sum) >= Math.abs(x)) {
      c += (sum - t) + x;
    } else {
      c += (x - t) + sum;
    }
    sum = t;
  }
  return sum + c;
}

/**
 * Deterministic rounding helper matching round-half-even (banker's rounding) at fixed decimal places.
 */
export function roundDecimal(value: number | string | Decimal, dp = 12): number {
  return new Decimal(value).toDecimalPlaces(dp, Decimal.ROUND_HALF_EVEN).toNumber();
}

export function roundDecimalExact(value: number | string | Decimal, dp = 12): Decimal {
  return new Decimal(value).toDecimalPlaces(dp, Decimal.ROUND_HALF_EVEN);
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) used exclusively for synthetic
 * benchmark workloads and adversarial stress generation — never in pricing itself.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
