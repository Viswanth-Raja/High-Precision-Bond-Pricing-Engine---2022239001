import type { CurveInterpolation, YieldCurvePoint } from './types.js';

/**
 * Deterministic Yield Curve supporting Log-Linear Discount Factor, Linear Zero,
 * and Fritsch-Carlson Monotonic Cubic (PCHIP) interpolation, plus Par-to-Zero bootstrapping.
 */
export class YieldCurve {
  private readonly tenors: Float64Array;
  private readonly zeroRates: Float64Array;
  private readonly logDfs: Float64Array;
  private readonly tangents: Float64Array;
  public readonly interpolation: CurveInterpolation;

  constructor(
    points: readonly YieldCurvePoint[],
    interpolation: CurveInterpolation = 'MONOTONIC_CUBIC',
    parallelShiftBps = 0,
    creditSpreadBps = 0
  ) {
    if (points.length === 0) {
      throw new Error('YieldCurve requires at least one tenor point.');
    }

    const sorted = [...points].sort((a, b) => a.tenorYears - b.tenorYears);
    const n = sorted.length;
    this.tenors = new Float64Array(n);
    this.zeroRates = new Float64Array(n);
    this.logDfs = new Float64Array(n);
    this.tangents = new Float64Array(n);
    this.interpolation = interpolation;

    const totalShift = (parallelShiftBps + creditSpreadBps) / 10_000;
    for (let i = 0; i < n; i++) {
      const pt = sorted[i]!;
      if (pt.tenorYears < 0) {
        throw new RangeError(`Negative tenor ${pt.tenorYears} is invalid.`);
      }
      if (i > 0 && pt.tenorYears === sorted[i - 1]!.tenorYears) {
        throw new Error(`Duplicate tenor ${pt.tenorYears} in yield curve.`);
      }
      const r = pt.rate + totalShift;
      this.tenors[i] = pt.tenorYears;
      this.zeroRates[i] = r;
      this.logDfs[i] = -r * pt.tenorYears;
    }

    if (interpolation === 'MONOTONIC_CUBIC' && n >= 2) {
      this.computeFritschCarlsonTangents();
    }
  }

  private computeFritschCarlsonTangents(): void {
    const n = this.tenors.length;
    if (n === 2) {
      const slope = (this.zeroRates[1]! - this.zeroRates[0]!) / Math.max(1e-12, this.tenors[1]! - this.tenors[0]!);
      this.tangents[0] = slope;
      this.tangents[1] = slope;
      return;
    }

    const slopes = new Float64Array(n - 1);
    const dx = new Float64Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      const h = this.tenors[i + 1]! - this.tenors[i]!;
      dx[i] = h;
      slopes[i] = (this.zeroRates[i + 1]! - this.zeroRates[i]!) / h;
    }

    this.tangents[0] = slopes[0]!;
    this.tangents[n - 1] = slopes[n - 2]!;

    for (let i = 1; i < n - 1; i++) {
      const m0 = slopes[i - 1]!;
      const m1 = slopes[i]!;
      if (m0 * m1 <= 0) {
        this.tangents[i] = 0;
      } else {
        const w1 = 2 * dx[i]! + dx[i - 1]!;
        const w2 = dx[i]! + 2 * dx[i - 1]!;
        this.tangents[i] = (w1 + w2) / (w1 / m0 + w2 / m1);
      }
    }

    // Enforce monotonicity constraints
    for (let i = 0; i < n - 1; i++) {
      const m = slopes[i]!;
      if (Math.abs(m) < 1e-15) {
        this.tangents[i] = 0;
        this.tangents[i + 1] = 0;
      } else {
        const a = this.tangents[i]! / m;
        const b = this.tangents[i + 1]! / m;
        const sq = a * a + b * b;
        if (sq > 9) {
          const tau = 3 / Math.sqrt(sq);
          this.tangents[i] = tau * a * m;
          this.tangents[i + 1] = tau * b * m;
        }
      }
    }
  }

  private findBracket(t: number): number {
    let lo = 0;
    let hi = this.tenors.length - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (t < this.tenors[mid]!) {
        hi = mid - 1;
      } else if (t > this.tenors[mid + 1]!) {
        lo = mid + 1;
      } else {
        return mid;
      }
    }
    return Math.max(0, Math.min(this.tenors.length - 2, lo));
  }

  /**
   * Returns continuously compounded zero rate r(t) at tenor `t` years.
   */
  public zeroRate(t: number): number {
    const n = this.tenors.length;
    if (n === 1 || t <= this.tenors[0]!) return this.zeroRates[0]!;
    if (t >= this.tenors[n - 1]!) return this.zeroRates[n - 1]!;

    const i = this.findBracket(t);
    const t0 = this.tenors[i]!;
    const t1 = this.tenors[i + 1]!;
    const h = t1 - t0;

    if (this.interpolation === 'LOG_LINEAR_DF') {
      if (t <= 1e-12) return this.zeroRates[0]!;
      const w = (t - t0) / h;
      const logDf = this.logDfs[i]! + w * (this.logDfs[i + 1]! - this.logDfs[i]!);
      return -logDf / t;
    }

    if (this.interpolation === 'LINEAR_ZERO') {
      const w = (t - t0) / h;
      return this.zeroRates[i]! + w * (this.zeroRates[i + 1]! - this.zeroRates[i]!);
    }

    // MONOTONIC_CUBIC (Hermite spline)
    const u = (t - t0) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    return (
      h00 * this.zeroRates[i]! +
      h10 * h * this.tangents[i]! +
      h01 * this.zeroRates[i + 1]! +
      h11 * h * this.tangents[i + 1]!
    );
  }

  /**
   * Discount factor DF(t) = exp(-r(t) * t).
   */
  public discountFactor(t: number): number {
    if (t <= 0) return 1.0;
    if (this.interpolation === 'LOG_LINEAR_DF') {
      const n = this.tenors.length;
      if (t <= this.tenors[0]!) return Math.exp(-this.zeroRates[0]! * t);
      if (t >= this.tenors[n - 1]!) return Math.exp(-this.zeroRates[n - 1]! * t);
      const i = this.findBracket(t);
      const w = (t - this.tenors[i]!) / (this.tenors[i + 1]! - this.tenors[i]!);
      const logDf = this.logDfs[i]! + w * (this.logDfs[i + 1]! - this.logDfs[i]!);
      return Math.exp(logDf);
    }
    return Math.exp(-this.zeroRate(t) * t);
  }

  /**
   * Simply-compounded forward rate between t1 and t2 (t2 > t1).
   */
  public forwardRateSimple(t1: number, t2: number): number {
    const dt = t2 - t1;
    if (dt <= 1e-12) return this.zeroRate(Math.max(0, t1));
    const df1 = this.discountFactor(Math.max(0, t1));
    const df2 = this.discountFactor(Math.max(0, t2));
    return (df1 / df2 - 1) / dt;
  }

  public getPoints(): YieldCurvePoint[] {
    const out: YieldCurvePoint[] = [];
    for (let i = 0; i < this.tenors.length; i++) {
      out.push({ tenorYears: this.tenors[i]!, rate: this.zeroRates[i]! });
    }
    return out;
  }

  /**
   * Creates a new curve with a tent-shaped key-rate bump centered at `keyTenor`
   * across `pillarTenors` (used for Key-Rate Duration computation).
   */
  public withKeyRateBump(
    keyTenor: number,
    bumpBps: number,
    pillarTenors: readonly number[]
  ): YieldCurve {
    const sortedPillars = [...pillarTenors].sort((a, b) => a - b);
    const idx = sortedPillars.indexOf(keyTenor);
    const prevTenor = idx > 0 ? sortedPillars[idx - 1]! : -Infinity;
    const nextTenor = idx >= 0 && idx < sortedPillars.length - 1 ? sortedPillars[idx + 1]! : Infinity;

    const sampleTenors = new Set<number>([...sortedPillars]);
    for (let i = 0; i < this.tenors.length; i++) {
      sampleTenors.add(this.tenors[i]!);
    }

    const bumpedPoints: YieldCurvePoint[] = [...sampleTenors]
      .sort((a, b) => a - b)
      .map((t) => {
        let weight = 0;
        if (Math.abs(t - keyTenor) < 1e-12) {
          weight = 1;
        } else if (t > prevTenor && t < keyTenor && Number.isFinite(prevTenor)) {
          weight = (t - prevTenor) / (keyTenor - prevTenor);
        } else if (t < keyTenor && !Number.isFinite(prevTenor)) {
          weight = 1;
        } else if (t > keyTenor && t < nextTenor && Number.isFinite(nextTenor)) {
          weight = (nextTenor - t) / (nextTenor - keyTenor);
        } else if (t > keyTenor && !Number.isFinite(nextTenor)) {
          weight = 1;
        }
        return {
          tenorYears: t,
          rate: this.zeroRate(t) + (weight * bumpBps) / 10_000
        };
      });

    return new YieldCurve(bumpedPoints, this.interpolation, 0, 0);
  }
}

/**
 * Bootstraps a continuously compounded zero curve from par bond yields at regular maturities.
 */
export function bootstrapZeroCurveFromPar(
  parPoints: readonly YieldCurvePoint[],
  frequency: 1 | 2 | 4 = 2
): YieldCurvePoint[] {
  const sorted = [...parPoints].sort((a, b) => a.tenorYears - b.tenorYears);
  if (sorted.length === 0) return [];

  const dt = 1 / frequency;
  const maxT = sorted[sorted.length - 1]!.tenorYears;
  const numGrid = Math.max(1, Math.round(maxT * frequency));
  const dfGrid = new Float64Array(numGrid + 1);
  dfGrid[0] = 1.0;

  // Helper linear interpolation of par rate at arbitrary t
  const interpPar = (t: number): number => {
    if (t <= sorted[0]!.tenorYears) return sorted[0]!.rate;
    if (t >= sorted[sorted.length - 1]!.tenorYears) return sorted[sorted.length - 1]!.rate;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i]!;
      const b = sorted[i + 1]!;
      if (t >= a.tenorYears && t <= b.tenorYears) {
        const w = (t - a.tenorYears) / (b.tenorYears - a.tenorYears);
        return a.rate + w * (b.rate - a.rate);
      }
    }
    return sorted[0]!.rate;
  };

  for (let k = 1; k <= numGrid; k++) {
    const t = k * dt;
    const parRate = interpPar(t);
    const coupon = parRate * dt;
    let pvCoupons = 0;
    for (let j = 1; j < k; j++) {
      pvCoupons += coupon * dfGrid[j]!;
    }
    dfGrid[k] = (1 - pvCoupons) / (1 + coupon);
  }

  return sorted.map((pt) => {
    const t = pt.tenorYears;
    if (t <= 0) return { tenorYears: 0, rate: pt.rate };
    const k = Math.min(numGrid, Math.max(1, Math.round(t * frequency)));
    const df = Math.max(1e-12, dfGrid[k]!);
    return {
      tenorYears: t,
      rate: -Math.log(df) / (k * dt)
    };
  });
}
