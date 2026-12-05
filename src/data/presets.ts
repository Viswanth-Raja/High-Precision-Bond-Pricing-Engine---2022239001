import type {
  BondTermSheet,
  ElasticityConfig,
  MarketDataSnapshot,
  YieldCurvePoint
} from '../engine/types.js';

export const INDIA_SOVEREIGN_ZERO_CURVE: YieldCurvePoint[] = [
  { tenorYears: 0.25, rate: 0.0645 },
  { tenorYears: 0.5, rate: 0.0658 },
  { tenorYears: 1.0, rate: 0.0672 },
  { tenorYears: 2.0, rate: 0.0684 },
  { tenorYears: 3.0, rate: 0.0691 },
  { tenorYears: 5.0, rate: 0.0702 },
  { tenorYears: 7.0, rate: 0.0709 },
  { tenorYears: 10.0, rate: 0.0714 },
  { tenorYears: 15.0, rate: 0.0721 },
  { tenorYears: 30.0, rate: 0.0726 }
];

export const DEFAULT_MARKET_SNAPSHOT: MarketDataSnapshot = {
  valuationDate: '2026-12-05',
  settlementDate: '2026-12-07',
  zeroCurve: INDIA_SOVEREIGN_ZERO_CURVE,
  benchmarkCurve: INDIA_SOVEREIGN_ZERO_CURVE,
  interpolation: 'MONOTONIC_CUBIC',
  parallelShiftBps: 0,
  creditSpreadBps: 45
};

export interface BondPreset {
  bond: BondTermSheet;
  market: MarketDataSnapshot;
  elasticity: ElasticityConfig;
  description: string;
}

export const BOND_PRESETS: BondPreset[] = [
  {
    description: '10Y Indian Sovereign Benchmark (Semi-Annual, 30E/360 ISDA, Bullet)',
    bond: {
      id: 'GOI-718-2033',
      name: '7.18% GOI 2033 Sovereign',
      currency: 'INR',
      faceValue: 10_000_000,
      issueDate: '2023-08-14',
      datedDate: '2023-08-14',
      maturityDate: '2033-08-14',
      couponType: 'FIXED',
      couponRate: 0.0718,
      frequency: 2,
      dayCount: 'THIRTY_E_360',
      businessDayConvention: 'MODIFIED_FOLLOWING',
      calendar: 'INDIA_NSE',
      stubConvention: 'SHORT_FIRST',
      redemptionPer100: 100
    },
    market: {
      ...DEFAULT_MARKET_SNAPSHOT,
      creditSpreadBps: 0
    },
    elasticity: {
      modelType: 'LOGISTIC_BOOK',
      referencePricePer100: 100.25,
      referenceQuantity: 500_000_000,
      targetIssueSize: 400_000_000,
      minFillSize: 300_000_000,
      logisticMinQty: 50_000_000,
      logisticMaxQty: 950_000_000,
      logisticSlope: 0.85,
      logisticMidPrice: 100.35,
      minPricePer100: 95,
      maxPricePer100: 105
    }
  },
  {
    description: 'AAA Corporate Callable Tier-2 Bond with Step-Up & Ex-Dividend Window',
    bond: {
      id: 'YUBI-CORP-CALL-2031',
      name: '8.15% NBFC Callable 2031',
      currency: 'INR',
      faceValue: 5_000_000,
      issueDate: '2024-03-15',
      datedDate: '2024-03-15',
      maturityDate: '2031-03-15',
      couponType: 'STEP_UP',
      couponRate: 0.0815,
      stepSchedule: [
        { effectiveDate: '2024-03-15', rate: 0.0815 },
        { effectiveDate: '2028-03-15', rate: 0.0865 }
      ],
      frequency: 2,
      dayCount: 'ACT_ACT_ICMA',
      businessDayConvention: 'MODIFIED_FOLLOWING',
      calendar: 'INDIA_NSE',
      stubConvention: 'SHORT_FIRST',
      exDividendDays: 5,
      callPutSchedule: [
        { type: 'CALL', date: '2028-03-15', pricePer100: 101.0 },
        { type: 'CALL', date: '2029-03-15', pricePer100: 100.5 }
      ]
    },
    market: {
      ...DEFAULT_MARKET_SNAPSHOT,
      creditSpreadBps: 115
    },
    elasticity: {
      modelType: 'ORDER_BOOK_BIDS',
      referencePricePer100: 101.2,
      referenceQuantity: 250_000_000,
      targetIssueSize: 200_000_000,
      minFillSize: 150_000_000,
      smoothingBandwidth: 0.4,
      bids: [
        { bidderId: 'MutualFund-A', limitPricePer100: 102.6, quantityNotional: 45_000_000 },
        { bidderId: 'Insurer-B', limitPricePer100: 101.9, quantityNotional: 75_000_000 },
        { bidderId: 'Treasury-C', limitPricePer100: 101.2, quantityNotional: 85_000_000 },
        { bidderId: 'Pension-D', limitPricePer100: 100.4, quantityNotional: 65_000_000 },
        { bidderId: 'CreditFund-E', limitPricePer100: 99.5, quantityNotional: 90_000_000 }
      ],
      minPricePer100: 97,
      maxPricePer100: 105
    }
  },
  {
    description: 'Amortizing Infrastructure Bond (Quarterly Equal Principal, ACT/365F)',
    bond: {
      id: 'INFRA-AMORT-2031',
      name: '8.40% Infra Amortizing 2031',
      currency: 'INR',
      faceValue: 20_000_000,
      issueDate: '2026-10-31',
      datedDate: '2026-10-31',
      maturityDate: '2031-10-31',
      couponType: 'FIXED',
      couponRate: 0.084,
      frequency: 4,
      dayCount: 'ACT_365F',
      businessDayConvention: 'FOLLOWING',
      calendar: 'INDIA_NSE',
      stubConvention: 'SHORT_FIRST',
      endOfMonth: true,
      amortizationType: 'EQUAL_PRINCIPAL'
    },
    market: {
      ...DEFAULT_MARKET_SNAPSHOT,
      creditSpreadBps: 95
    },
    elasticity: {
      modelType: 'CONSTANT_ELASTICITY',
      referencePricePer100: 101.0,
      referenceQuantity: 265_000_000,
      targetIssueSize: 250_000_000,
      minFillSize: 180_000_000,
      elasticityParam: -4.2,
      minPricePer100: 96,
      maxPricePer100: 106
    }
  },
  {
    description: 'Senior Secured Floating-Rate Note (Curve Forward + 145 bps, Floor 6.50%, Cap 10.50%)',
    bond: {
      id: 'FRN-SOFR-2029',
      name: 'MIBOR + 145bps FRN 2029',
      currency: 'INR',
      faceValue: 10_000_000,
      issueDate: '2025-06-30',
      datedDate: '2025-06-30',
      maturityDate: '2029-06-30',
      couponType: 'FLOATING',
      couponRate: 0.075,
      floatingSpreadBps: 145,
      floatingFloor: 0.065,
      floatingCap: 0.105,
      frequency: 4,
      dayCount: 'ACT_360',
      businessDayConvention: 'MODIFIED_FOLLOWING',
      calendar: 'US_SIFMA',
      stubConvention: 'SHORT_FIRST'
    },
    market: {
      ...DEFAULT_MARKET_SNAPSHOT,
      creditSpreadBps: 145
    },
    elasticity: {
      modelType: 'CONSTANT_ELASTICITY',
      referencePricePer100: 100.0,
      referenceQuantity: 135_000_000,
      targetIssueSize: 120_000_000,
      minFillSize: 90_000_000,
      elasticityParam: -5.0,
      minPricePer100: 97,
      maxPricePer100: 106
    }
  },
  {
    description: '10Y Zero-Coupon Sovereign Strip (ACT/ACT ISDA)',
    bond: {
      id: 'STRIP-ZERO-2036',
      name: 'Zero-Coupon Strip 2036',
      currency: 'INR',
      faceValue: 10_000_000,
      issueDate: '2026-12-07',
      datedDate: '2026-12-07',
      maturityDate: '2036-12-07',
      couponType: 'ZERO',
      couponRate: 0,
      frequency: 0,
      dayCount: 'ACT_ACT_ISDA',
      businessDayConvention: 'UNADJUSTED',
      calendar: 'NONE',
      stubConvention: 'SHORT_FIRST'
    },
    market: {
      ...DEFAULT_MARKET_SNAPSHOT,
      creditSpreadBps: 0
    },
    elasticity: {
      modelType: 'LOGISTIC_BOOK',
      referencePricePer100: 49.0,
      referenceQuantity: 220_000_000,
      targetIssueSize: 200_000_000,
      minFillSize: 140_000_000,
      logisticMinQty: 30_000_000,
      logisticMaxQty: 450_000_000,
      logisticSlope: 0.6,
      logisticMidPrice: 49.5,
      minPricePer100: 42,
      maxPricePer100: 56
    }
  }
];
