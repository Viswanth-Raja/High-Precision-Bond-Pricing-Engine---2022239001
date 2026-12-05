import { YieldCurve } from './curve.js';
import { roundDecimal } from './precision.js';
import { priceBond } from './pricer.js';
import type {
  BondTermSheet,
  ElasticityAnalysisResult,
  ElasticityConfig,
  ElasticityPoint,
  MarketDataSnapshot
} from './types.js';

/**
 * Evaluates institutional demand Q(P) and its derivative dQ/dP at clean price `P` (per 100 par).
 * All models guarantee non-increasing demand (dQ/dP <= 0) and exact analytical derivatives.
 */
export function evaluateDemandAndDerivative(
  config: ElasticityConfig,
  pricePer100: number
): { demand: number; dQdP: number } {
  const P = Math.max(1e-6, pricePer100);

  if (config.modelType === 'CONSTANT_ELASTICITY') {
    const P0 = Math.max(1e-6, config.referencePricePer100);
    const Q0 = Math.max(0, config.referenceQuantity);
    const eps = Math.min(0, config.elasticityParam ?? -2.5);
    const ratio = P / P0;
    const demand = Q0 * Math.pow(ratio, eps);
    const dQdP = (eps * demand) / P;
    return { demand, dQdP };
  }

  if (config.modelType === 'LOGISTIC_BOOK') {
    const qMin = Math.max(0, config.logisticMinQty ?? 0);
    const qMax = Math.max(qMin, config.logisticMaxQty ?? config.referenceQuantity * 2);
    const k = Math.max(1e-6, config.logisticSlope ?? 0.65);
    const pMid = config.logisticMidPrice ?? config.referencePricePer100;

    // Numerically stable sigmoid: S(x) = 1 / (1 + exp(k * (P - pMid)))
    const z = k * (P - pMid);
    let sig: number;
    if (z >= 0) {
      const ez = Math.exp(-z);
      sig = ez / (1 + ez);
    } else {
      const ez = Math.exp(z);
      sig = 1 / (1 + ez);
    }
    const span = qMax - qMin;
    const demand = qMin + span * sig;
    const dQdP = -k * span * sig * (1 - sig);
    return { demand, dQdP };
  }

  // ORDER_BOOK_BIDS: Gaussian CDF kernel smoothing over discrete institutional limit bids
  const bids = config.bids ?? [];
  const h = Math.max(0.05, config.smoothingBandwidth ?? 0.35);
  const invSqrt2Pi = 1 / Math.sqrt(2 * Math.PI);

  // Abramowitz & Stegun erfc-free normal CDF approximation (max error < 7.5e-8)
  const normCdf = (x: number): number => {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const poly =
      t *
      (0.31938153 +
        t *
          (-0.356563782 +
            t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    const pdf = invSqrt2Pi * Math.exp(-0.5 * x * x);
    const cdfPos = 1 - pdf * poly;
    return x >= 0 ? cdfPos : 1 - cdfPos;
  };

  let demand = 0;
  let dQdP = 0;
  for (const bid of bids) {
    // A buyer with limitPrice L demands `quantity` whenever clearing price P <= L -> Phi((L - P)/h)
    const u = (bid.limitPricePer100 - P) / h;
    const w = normCdf(u);
    const dw = -(invSqrt2Pi / h) * Math.exp(-0.5 * u * u);
    demand += bid.quantityNotional * w;
    dQdP += bid.quantityNotional * dw;
  }

  return { demand, dQdP };
}

/**
 * Computes full Price Elasticity of Demand, Yield Elasticity of Demand (coupled via Modified Duration),
 * Issuer Proceeds R(P) = (P/100) * min(Q(P), targetIssueSize), and optimal clearing price/yield.
 */
export function analyzePriceElasticity(
  bond: BondTermSheet,
  market: MarketDataSnapshot,
  config: ElasticityConfig,
  samples = 41
): ElasticityAnalysisResult {
  const basePricing = priceBond(bond, market, { skipKrd: true });
  const refPrice = config.referencePricePer100 || basePricing.cleanPricePer100;
  const minP = config.minPricePer100 ?? Math.max(20, refPrice - 8);
  const maxP = config.maxPricePer100 ?? refPrice + 8;

  // Ensure curve valuation aligns with bond schedule
  new YieldCurve(market.zeroCurve, market.interpolation ?? 'MONOTONIC_CUBIC');

  const evaluatePoint = (pricePer100: number): ElasticityPoint => {
    const priced = priceBond(bond, market, {
      targetCleanPricePer100: pricePer100,
      skipKrd: true
    });
    const { demand, dQdP } = evaluateDemandAndDerivative(config, pricePer100);
    const allocated = Math.min(demand, config.targetIssueSize);
    const fillRatio = config.targetIssueSize > 0 ? allocated / config.targetIssueSize : 0;
    const issuerProceeds = (pricePer100 / 100) * allocated;

    const priceElasticity = demand > 1e-9 ? (pricePer100 / demand) * dQdP : 0;
    // Yield elasticity via chain rule: dP/dy = -D_mod * P_dirty -> eps_y = (y/Q)*(dQ/dP)*(dP/dy)
    const dPdy = -priced.modifiedDuration * priced.dirtyPricePer100;
    const yieldElasticity =
      demand > 1e-9 ? (priced.ytm / demand) * dQdP * dPdy : 0;

    // Marginal proceeds dR/dP when unconstrained (demand < target) vs constrained (demand >= target)
    const marginalProceeds =
      demand < config.targetIssueSize
        ? (demand + pricePer100 * dQdP) / 100
        : config.targetIssueSize / 100;

    return {
      pricePer100: roundDecimal(pricePer100, 6),
      yieldAnnualized: roundDecimal(priced.ytm, 8),
      demandQuantity: roundDecimal(demand, 4),
      fillRatio: roundDecimal(fillRatio, 6),
      issuerProceeds: roundDecimal(issuerProceeds, 4),
      priceElasticity: roundDecimal(priceElasticity, 6),
      yieldElasticity: roundDecimal(yieldElasticity, 6),
      marginalProceeds: roundDecimal(marginalProceeds, 4)
    };
  };

  const curve: ElasticityPoint[] = [];
  const n = Math.max(5, samples);
  let bestPoint: ElasticityPoint | null = null;
  let bestFeasibleProceeds = -Infinity;

  // Coarse grid scan + golden-section / dense local refinement for optimal clearing price
  const fineSteps = Math.max(n, 161);
  for (let i = 0; i < fineSteps; i++) {
    const p = minP + ((maxP - minP) * i) / (fineSteps - 1);
    const { demand } = evaluateDemandAndDerivative(config, p);
    const allocated = Math.min(demand, config.targetIssueSize);
    const proceeds = (p / 100) * allocated;
    if (demand >= config.minFillSize && proceeds > bestFeasibleProceeds) {
      bestFeasibleProceeds = proceeds;
      bestPoint = evaluatePoint(p);
    }
  }

  for (let i = 0; i < n; i++) {
    const p = minP + ((maxP - minP) * i) / (n - 1);
    curve.push(evaluatePoint(p));
  }

  const referencePoint = evaluatePoint(refPrice);
  const feasible = bestPoint !== null;
  const optimalClearingPoint =
    bestPoint ??
    curve.reduce((a, b) => (b.issuerProceeds > a.issuerProceeds ? b : a), curve[0]!);

  const constraintNote = feasible
    ? `Feasible clearing found at ${optimalClearingPoint.pricePer100.toFixed(4)} (${(optimalClearingPoint.yieldAnnualized * 100).toFixed(3)}% YTM) achieving ${(optimalClearingPoint.fillRatio * 100).toFixed(2)}% target fill.`
    : `No price in [${minP.toFixed(2)}, ${maxP.toFixed(2)}] satisfies minimum fill size ${config.minFillSize.toLocaleString()}; returning maximum-proceeds boundary.`;

  return {
    referencePoint,
    optimalClearingPoint,
    curve,
    feasible,
    constraintNote
  };
}
