# Yubi Engineering Campus Challenge — Problem 1: High-Precision Bond Pricing Engine

Deterministic, high-throughput TypeScript / Node.js 22 fixed-income pricing, risk analytics, and institutional price-elasticity clearing engine with an interactive Web Dashboard UI.

## One-Command Execution Routine

Run the complete build, automated invariant/unit/edge-case test suite, sample evaluation portfolio, and latency benchmark in one command (~10 seconds, well within the 3-minute cutoff):

```bash
npm ci && npm run build && npm test && npm run evaluate
```

Or via `make` / Docker:

```bash
make run
# or
docker build -t yubi-bond-engine . && docker run --rm yubi-bond-engine
```

To start the full-stack Web Dashboard UI & REST API (`http://localhost:3000`):

```bash
npm run start
# Docker web UI mode:
docker run --rm -p 3000:3000 yubi-bond-engine node dist/server/index.js
```

## Architectural Execution Flow

```
MarketDataSnapshot (Zero/Benchmark Curves, Shifts, Spreads)
        │
        ▼
[src/engine/date.ts] ──► Pure integer Howard Hinnant epoch-day calendar + NSE/SIFMA/TARGET2 BDC
        │
        ▼
[src/engine/daycount.ts] ──► 7 Conventions (ACT/360, ACT/365F, ACT/ACT ISDA & ICMA, 30/360 variants)
        │
        ▼
[src/engine/schedule.ts] ──► Cash-flow generator (Fixed, Zero, Step-Up, FRN, Amortizing, Stubs, Ex-Div)
        │
        ├──► [Decimal128 Ledger Oracle] (34-digit ROUND_HALF_EVEN accrued & clean/dirty parity)
        └──► [Neumaier Float64 Fast Path] ──► [src/engine/pricer.ts] (Brent-Newton YTM/YTW, Duration, Convexity, KRD, Z/G-Spread)
                                                      │
                                                      ▼
                                        [src/engine/elasticity.ts] (Q(P), eps_P, eps_y, Proceeds R(P), Optimal Clearing P*)
                                                      │
                        ┌─────────────────────────────┴─────────────────────────────┐
                        ▼                                                           ▼
           [src/cli/evaluate.ts]                                       [src/server/index.ts + ui/]
     CLI Evaluation & Benchmark Runner                           Node HTTP API + React SVG Workbench
```

## Repository Layout

- `src/engine/` — Core modular pricing library (`types.ts`, `precision.ts`, `date.ts`, `daycount.ts`, `curve.ts`, `schedule.ts`, `pricer.ts`, `elasticity.ts`)
- `src/data/presets.ts` — Representative Indian sovereign, callable step-up corporate, amortizing infrastructure, floating-rate, and zero-coupon strip term sheets
- `src/bench/workload.ts` — Deterministic seeded synthetic portfolio generator & latency/parity benchmarker
- `src/cli/evaluate.ts` — One-command end-to-end portfolio evaluator, live invariant verifier, and benchmark runner
- `src/server/index.ts` — Zero-middleware Node HTTP REST server (`/api/health`, `/api/presets`, `/api/price`, `/api/elasticity`, `/api/benchmark`) serving compiled UI static assets
- `ui/` — Vite + React + TypeScript interactive fixed-income & elasticity dashboard (`dist/public/`)
- `tests/` — Automated Vitest suites: `unit.test.ts`, `edge_cases.test.ts`, and `invariants.test.ts`
- `Dockerfile` — Multi-stage pinned `node:22.17.0-alpine` reproducible container build
- `SUBMISSION.md` — Concise technical engineering write-up (<= 800 words)

## Key Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Compile TypeScript engine (`dist/`) and Vite React UI (`dist/public/`) |
| `npm test` | Execute all unit, edge-case, and mathematical invariant test suites |
| `npm run evaluate` | Run sample portfolio valuation, elasticity clearing, invariant checks, and N=2,000 benchmark |
| `npm run start` | Launch production HTTP API and Web Dashboard at `http://localhost:3000` |
| `npm run dev:server` / `npm run dev:ui` | Hot-reload development server and Vite UI |
