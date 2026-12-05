/**
 * Core domain types for the High-Precision Bond Pricing Engine.
 * All dates are represented as ISO YYYY-MM-DD strings or pure integer epoch days
 * to guarantee timezone-free, DST-free determinism across runtimes.
 */

export type ISODate = string; // 'YYYY-MM-DD'

export type DayCountConvention =
  | 'ACT_360'
  | 'ACT_365F'
  | 'ACT_ACT_ISDA'
  | 'ACT_ACT_ICMA'
  | 'THIRTY_360_US'
  | 'THIRTY_E_360'
  | 'THIRTY_E_360_ISDA';

export type BusinessDayConvention =
  | 'UNADJUSTED'
  | 'FOLLOWING'
  | 'MODIFIED_FOLLOWING'
  | 'PRECEDING'
  | 'MODIFIED_PRECEDING';

export type CalendarId =
  | 'NONE'
  | 'WEEKEND_ONLY'
  | 'INDIA_NSE'
  | 'US_SIFMA'
  | 'TARGET2';

export type CouponFrequency = 0 | 1 | 2 | 4 | 12;

export type StubConvention =
  | 'SHORT_FIRST'
  | 'LONG_FIRST'
  | 'SHORT_LAST'
  | 'LONG_LAST';

export type CouponType =
  | 'FIXED'
  | 'ZERO'
  | 'STEP_UP'
  | 'FLOATING';

export type AmortizationType =
  | 'BULLET'
  | 'EQUAL_PRINCIPAL'
  | 'CUSTOM_SCHEDULE';

export type CurveInterpolation =
  | 'LOG_LINEAR_DF'
  | 'LINEAR_ZERO'
  | 'MONOTONIC_CUBIC';

export type CompoundingConvention =
  | 'PERIODIC'
  | 'CONTINUOUS'
  | 'ANNUAL';

export interface StepCouponEntry {
  /** Effective date from which this annualized coupon rate applies (YYYY-MM-DD). */
  effectiveDate: ISODate;
  /** Annualized decimal rate, e.g. 0.075 for 7.50%. */
  rate: number;
}

export interface AmortizationEntry {
  /** Period index (1-based) or payment date (YYYY-MM-DD). */
  date?: ISODate;
  /** Fraction of original face value amortized at this payment (0..1). */
  principalFraction: number;
}

export interface CallPutScheduleEntry {
  type: 'CALL' | 'PUT';
  date: ISODate;
  /** Clean redemption price per 100 par (e.g. 102.0). */
  pricePer100: number;
}

export interface BondTermSheet {
  id: string;
  name: string;
  currency?: string;
  faceValue: number;
  issueDate: ISODate;
  datedDate?: ISODate;
  maturityDate: ISODate;
  firstCouponDate?: ISODate;
  penultimateCouponDate?: ISODate;

  couponType: CouponType;
  /** Annualized coupon rate as decimal (e.g. 0.0718 for 7.18%). Ignored for ZERO. */
  couponRate: number;
  frequency: CouponFrequency;
  dayCount: DayCountConvention;
  businessDayConvention: BusinessDayConvention;
  calendar: CalendarId;
  stubConvention: StubConvention;
  endOfMonth?: boolean;

  /** Step-up / step-down schedule when couponType === 'STEP_UP'. */
  stepSchedule?: StepCouponEntry[];

  /** Floating rate parameters when couponType === 'FLOATING'. */
  floatingSpreadBps?: number;
  floatingFloor?: number;
  floatingCap?: number;
  floatingLeverage?: number;

  /** Amortization structure. */
  amortizationType?: AmortizationType;
  amortizationSchedule?: AmortizationEntry[];

  /** Redemption price per 100 par at maturity (default 100). */
  redemptionPer100?: number;

  /** Ex-dividend calendar/business days before coupon date. */
  exDividendDays?: number;

  /** Optional embedded call/put schedule. */
  callPutSchedule?: CallPutScheduleEntry[];
}

export interface YieldCurvePoint {
  tenorYears: number;
  /** Continuously compounded zero rate (or par yield when inputType === 'PAR'). */
  rate: number;
}

export interface MarketDataSnapshot {
  valuationDate: ISODate;
  settlementDate: ISODate;
  /** Zero curve points sorted or unsorted by tenorYears. */
  zeroCurve: YieldCurvePoint[];
  interpolation?: CurveInterpolation;
  /** Optional parallel shift in basis points for scenario / sensitivity pricing. */
  parallelShiftBps?: number;
  /** Optional credit spread in basis points added to zero rates. */
  creditSpreadBps?: number;
  /** Optional benchmark government curve for G-spread calculation. */
  benchmarkCurve?: YieldCurvePoint[];
}

export interface ScheduledCashFlow {
  periodIndex: number;
  accrualStart: ISODate;
  accrualEnd: ISODate;
  paymentDate: ISODate;
  yearFraction: number;
  couponRate: number;
  notionalStart: number;
  couponAmount: number;
  principalAmount: number;
  totalCashFlow: number;
  notionalEnd: number;
  isExDividend: boolean;
  discountFactor?: number;
  presentValue?: number;
}

export interface WorkoutResult {
  type: 'MATURITY' | 'CALL' | 'PUT';
  workoutDate: ISODate;
  redemptionPer100: number;
  yieldAnnualized: number;
}

export interface KeyRateDurationPoint {
  tenorYears: number;
  krd: number;
  dv01Per100: number;
}

export interface PricingOutput {
  bondId: string;
  settlementDate: ISODate;
  cleanPricePer100: number;
  dirtyPricePer100: number;
  accruedInterestPer100: number;
  cleanMarketValue: number;
  dirtyMarketValue: number;
  accruedMarketValue: number;
  ytm: number;
  ytw: number;
  worstWorkout: WorkoutResult;
  workouts: WorkoutResult[];
  macaulayDuration: number;
  modifiedDuration: number;
  effectiveDuration: number;
  dv01Per100: number;
  dv01Position: number;
  convexity: number;
  effectiveConvexity: number;
  zSpreadBps: number | null;
  gSpreadBps: number | null;
  weightedAverageLife: number;
  keyRateDurations: KeyRateDurationPoint[];
  cashFlows: ScheduledCashFlow[];
  /** Absolute difference between Decimal128 reference path and fast compensated float64 path. */
  precisionDelta: number;
}

export type DemandModelType =
  | 'CONSTANT_ELASTICITY'
  | 'LOGISTIC_BOOK'
  | 'ORDER_BOOK_BIDS';

export interface OrderBookBid {
  bidderId: string;
  limitPricePer100: number;
  quantityNotional: number;
}

export interface ElasticityConfig {
  modelType: DemandModelType;
  /** Reference price per 100 par (P0). */
  referencePricePer100: number;
  /** Baseline notional demand at referencePricePer100 (Q0). */
  referenceQuantity: number;
  /** Target issuance or execution size. */
  targetIssueSize: number;
  /** Minimum acceptable fill notional. */
  minFillSize: number;
  /** Constant price elasticity parameter (typically negative, e.g. -2.5). */
  elasticityParam?: number;
  /** Logistic demand parameters: Q(P) = minQ + (maxQ - minQ) / (1 + exp(slope * (P - midPrice))). */
  logisticMinQty?: number;
  logisticMaxQty?: number;
  logisticSlope?: number;
  logisticMidPrice?: number;
  /** Order-book discrete bids when modelType === 'ORDER_BOOK_BIDS'. */
  bids?: OrderBookBid[];
  /** Bandwidth for smooth kernel interpolation on discrete bids. */
  smoothingBandwidth?: number;
  /** Search bounds for clearing price per 100 par. */
  minPricePer100?: number;
  maxPricePer100?: number;
}

export interface ElasticityPoint {
  pricePer100: number;
  yieldAnnualized: number;
  demandQuantity: number;
  fillRatio: number;
  issuerProceeds: number;
  priceElasticity: number;
  yieldElasticity: number;
  marginalProceeds: number;
}

export interface ElasticityAnalysisResult {
  referencePoint: ElasticityPoint;
  optimalClearingPoint: ElasticityPoint;
  curve: ElasticityPoint[];
  feasible: boolean;
  constraintNote: string;
}
