**Submission Header:** Problem 1 – High-Precision Bond Pricing Engine  
**Candidate Name:** Viswanth R 
**Institution & Roll Identifier:** College of Engineering, Guindy | 2022239001  
**GitHub Repository Link:** https://github.com/Viswanth-Raja/High-Precision-Bond-Pricing-Engine---2022239001.git 
**Target Commit Hash:** ca452aac88f653768d3f18ffa711209b5498e7a7  

## 1. Problem Definition
Institutional fixed-income platforms require a deterministic, sub-millisecond bond pricing engine eliminating timezone drift, floating-point accumulation errors, and day-count ambiguities across sovereign, corporate, amortizing, floating-rate, and callable instruments, while coupling valuation to primary issuance price elasticity of demand.

## 2. Solution Approach with Usecase
From a treasury or debt-capital-markets desk perspective:
1. **Configure Term Sheet:** Select fixed, zero, step-up, FRN, bullet/amortizing principal, call/put schedules, day-count, business-day calendar, stub rule, and ex-dividend window.
2. **Apply Market Data:** Supply zero/benchmark curves, interpolation rule, parallel shifts, and credit spreads.
3. **Compute Analytics:** Evaluate clean/dirty price, accrued interest, YTM, YTW, Macaulay/Modified/Effective duration, convexity, DV01, KRD, Z/G-spreads, and cash flows.
4. **Optimize Issuance Clearing:** Model institutional demand $Q(P)$, price elasticity $\varepsilon_P$, yield elasticity $\varepsilon_y$, and proceeds $R(P)$ to solve optimal clearing price $P^*$.

**Decision Trade-Off:** Built in TypeScript / Node.js 22 with a dual-path core (34-digit `Decimal128` oracle + Neumaier-compensated `Float64Array` fast path) and minimal pinned dependencies (`decimal.js`), trading C++ SIMD peak speed for full-stack reproducibility.

## 3. User Interface Design
The Vite + React workbench (`ui/`) provides a dark-mode terminal with a term-sheet & curve-shock sidebar, real-time KPI cards (with live Decimal128 parity delta), and interactive SVG visualizations: Price-Yield Convexity curve, Dual-Axis Demand Elasticity & Proceeds Clearing optimizer, Zero vs. Forward Curve & Key-Rate Duration bars, Cash-Flow Ledger, and an on-demand benchmark panel.

## 4. System Architecture & Technical Approach
- **Calendar (`src/engine/date.ts`):** Pure integer proleptic Gregorian math via Howard Hinnant's `daysFromCivil`/`civilFromDays`, eliminating JS `Date` DST/timezone drift, with deterministic `INDIA_NSE`, `US_SIFMA`, and `TARGET2` calendars.
- **Day-Count (`src/engine/daycount.ts`):** Dual `Decimal128` (`ROUND_HALF_EVEN`) and `float64` implementations of `ACT/360`, `ACT/365F`, `ACT/ACT ISDA`, `ACT/ACT ICMA` (multi-quasi-period stubs), `30/360 US`, `30E/360`, and `30E/360 ISDA`.
- **Curves (`src/engine/curve.ts`):** Fritsch-Carlson monotonic cubic (PCHIP), log-linear discount factor, linear zero interpolation, par-to-zero bootstrapping, and tent-bumped KRDs.
- **Pricer (`src/engine/pricer.ts`):** Contiguous `Float64Array` cash flows summed via Neumaier compensated summation (`neumaierSum`), paired with a bracketed safeguarded Newton-Raphson + bisection solver supporting `-50%` to `+500%` yields and callable workout truncation.
- **Elasticity (`src/engine/elasticity.ts`):** Analytical demand and derivatives for constant-elasticity, logistic book-building, and Gaussian-kernel smoothed order-book bids, coupling yield elasticity via $\varepsilon_y = \varepsilon_P \cdot (-D_{\text{mod}} \cdot y \cdot P_{\text{dirty}} / P_{\text{clean}})$ and maximizing constrained issuer proceeds.

## 5. Invariants, Concurrency & Edge Conditions
Verified automatically in `tests/invariants.test.ts` and `src/cli/evaluate.ts`:
- `dirty === clean + accrued` across all 7 day-count conventions (`< 1e-9`).
- `Decimal128` vs. `Float64` parity (`precisionDelta < 1e-10`).
- Par-bond identity (`coupon === YTM` on coupon date $\implies P_{\text{clean}} = 100.0$).
- Yield-price round-trip (`< 1e-9`), strict monotonicity ($\partial P/\partial y < 0$), positive convexity, and 2nd-order Taylor bound.
- Principal conservation across bullet, equal-principal, and custom amortization.
- $\text{YTW} \le \text{YTM}$, $\sum \text{KRD}_j \approx D_{\text{eff}}$, $\varepsilon_P \le 0$, and batch order-independence.
- **Edge Cases (`tests/edge_cases.test.ts`):** Leap years, negative/extreme yields, 1-day and 50-year bonds, ex-dividend negative accrued, seasoned amortizers, and ITM calls.

## 6. Empirical Benchmarks & Performance Metrics
Measured on Windows x64, Node `v22.17.0`, seeded N=2,000 out-of-sample portfolio (1Y–25Y across all 7 conventions, stubs, FRNs, zeros, amortizers):
- **Fast Scalar Throughput:** `2,273.3 bonds/sec` (`879.77 ms` total).
- **Latency Percentiles:** `p50 = 212.7 us`, `p95 = 1,615.1 us`, `p99 = 2,731.6 us`, `max = 5,298.2 us`.
- **Full Analytics + KRD:** `124 bonds/sec` (`n = 250`).
- **Decimal128 Max Parity Delta:** `2.842e-14` (mean `4.349e-15`).
- **Tests:** 27/27 passing (`3.44 s`).

## 7. Trade-Off Analysis & Scalability Limits
- **Precision vs. Speed:** Computing `Decimal128` inside schedule loops initially capped throughput at `474.5 bonds/sec` (`p50 = 916 us`). Extracting a zero-`Decimal`-allocation float64 fast path boosted throughput 5.5x while retaining `1e-14` parity via `Decimal128` auditing.
- **10x Scale Bottlenecks:** At 20k+ bonds/request, single-threaded JS execution and repeated KRD curve shocks dominate. **Remediation:** shard batches across `node:worker_threads` with `SharedArrayBuffer` curve tables and cache pre-shocked curves per market snapshot.

## 8. AI Assistance Audit Log (Mandatory)
- **Tools Utilized:** Google Antigravity IDE assistant (Gemini 4 Hydrogen).
- **Flawed AI Output & Diagnosis:** In `computeAccruedInterestPer100` (`src/engine/schedule.ts`), initial AI logic checked `diffDays(settlementDate, cf.paymentDate) < 0` and `diffDays(settlementDate, p.accrualEnd) < 0`. Because `diffDays(a, b)` returns `b - a`, `< 0` matched expired period `0` instead of the active period, inflating accrued interest on `GOI-718-2033` to `23.79` instead of `2.25`.
- **Fix:** Corrected both guards to `> 0` (`paymentDate - settlementDate > 0`) and added seasoned-bond, coupon-date, and ex-dividend tests.
