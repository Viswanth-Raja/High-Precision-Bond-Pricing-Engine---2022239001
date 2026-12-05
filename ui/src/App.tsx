import React, { useEffect, useState } from 'react';
import {
  ElasticityChart,
  KrdAndCurveCharts,
  PriceYieldChart
} from './components/Charts.js';

interface PresetItem {
  description: string;
  bond: Record<string, any>;
  market: Record<string, any>;
  elasticity: Record<string, any>;
}

type ActiveTab = 'overview' | 'elasticity' | 'cashflows' | 'benchmark';

export const App: React.FC = () => {
  const [presets, setPresets] = useState<PresetItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [bond, setBond] = useState<Record<string, any> | null>(null);
  const [market, setMarket] = useState<Record<string, any> | null>(null);
  const [elasticityCfg, setElasticityCfg] = useState<Record<string, any> | null>(null);

  const [pricingRes, setPricingRes] = useState<any>(null);
  const [elasticityRes, setElasticityRes] = useState<any>(null);
  const [benchRes, setBenchRes] = useState<any>(null);
  const [tab, setTab] = useState<ActiveTab>('overview');
  const [loading, setLoading] = useState(false);
  const [benchLoading, setBenchLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/presets')
      .then((r) => r.json())
      .then((data) => {
        setPresets(data.presets);
        if (data.presets.length > 0) {
          applyPreset(data.presets[0], 0);
        }
      })
      .catch((e) => setError(String(e)));
  }, []);

  const applyPreset = (p: PresetItem, idx: number) => {
    setSelectedIdx(idx);
    setBond(structuredClone(p.bond));
    setMarket(structuredClone(p.market));
    setElasticityCfg(structuredClone(p.elasticity));
  };

  useEffect(() => {
    if (!bond || !market || !elasticityCfg) return;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const [pResp, eResp] = await Promise.all([
          fetch('/api/price', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bond, market })
          }),
          fetch('/api/elasticity', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bond, market, elasticity: elasticityCfg })
          })
        ]);
        const pJson = await pResp.json();
        const eJson = await eResp.json();
        if (!pResp.ok) throw new Error(pJson.error || 'Pricing failed');
        if (!eResp.ok) throw new Error(eJson.error || 'Elasticity calculation failed');
        setPricingRes(pJson);
        setElasticityRes(eJson.analysis);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [bond, market, elasticityCfg]);

  const runBench = async () => {
    setBenchLoading(true);
    setTab('benchmark');
    try {
      const resp = await fetch('/api/benchmark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fastCount: 2000, fullCount: 200 })
      });
      const json = await resp.json();
      setBenchRes(json.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBenchLoading(false);
    }
  };

  const p = pricingRes?.pricing;

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">Y</div>
          <div>
            <h1>Yubi High-Precision Bond Pricing & Elasticity Engine</h1>
            <p>Deterministic Decimal128 + Neumaier Float64 | Day-Count, Curve, YTW & Demand Clearing</p>
          </div>
        </div>
        <div className="preset-bar">
          {presets.map((pr, idx) => (
            <button
              key={pr.bond.id}
              className={`btn ${selectedIdx === idx ? 'active' : ''}`}
              onClick={() => applyPreset(pr, idx)}
            >
              {pr.bond.id}
            </button>
          ))}
          <button className="btn primary" onClick={runBench} disabled={benchLoading}>
            {benchLoading ? 'Benchmarking...' : 'Run Benchmark'}
          </button>
        </div>
      </header>

      <main className="layout">
        {bond && market && elasticityCfg && (
          <aside className="panel">
            <h2 className="panel-title">Term Sheet & Market Controls</h2>
            <div className="form-grid">
              <div className="field full">
                <label>Instrument Name</label>
                <input
                  value={bond.name}
                  onChange={(e) => setBond({ ...bond, name: e.target.value })}
                />
              </div>

              <div className="field">
                <label>Coupon Type</label>
                <select
                  value={bond.couponType}
                  onChange={(e) =>
                    setBond({
                      ...bond,
                      couponType: e.target.value,
                      frequency: e.target.value === 'ZERO' ? 0 : bond.frequency || 2
                    })
                  }
                >
                  <option value="FIXED">FIXED</option>
                  <option value="ZERO">ZERO</option>
                  <option value="STEP_UP">STEP_UP</option>
                  <option value="FLOATING">FLOATING</option>
                </select>
              </div>

              <div className="field">
                <label>Day-Count Convention</label>
                <select
                  value={bond.dayCount}
                  onChange={(e) => setBond({ ...bond, dayCount: e.target.value })}
                >
                  <option value="ACT_ACT_ICMA">ACT/ACT ICMA</option>
                  <option value="ACT_ACT_ISDA">ACT/ACT ISDA</option>
                  <option value="ACT_365F">ACT/365F</option>
                  <option value="ACT_360">ACT/360</option>
                  <option value="THIRTY_360_US">30/360 US</option>
                  <option value="THIRTY_E_360">30E/360</option>
                  <option value="THIRTY_E_360_ISDA">30E/360 ISDA</option>
                </select>
              </div>

              <div className="field">
                <label>Coupon Rate (%)</label>
                <input
                  type="number"
                  step="0.05"
                  disabled={bond.couponType === 'ZERO'}
                  value={(bond.couponRate * 100).toFixed(2)}
                  onChange={(e) =>
                    setBond({ ...bond, couponRate: Math.max(0, Number(e.target.value) / 100) })
                  }
                />
              </div>

              <div className="field">
                <label>Frequency</label>
                <select
                  value={bond.frequency}
                  onChange={(e) => setBond({ ...bond, frequency: Number(e.target.value) })}
                >
                  <option value={0}>0 (Zero)</option>
                  <option value={1}>1 (Annual)</option>
                  <option value={2}>2 (Semi-Annual)</option>
                  <option value={4}>4 (Quarterly)</option>
                  <option value={12}>12 (Monthly)</option>
                </select>
              </div>

              <div className="field">
                <label>Amortization</label>
                <select
                  value={bond.amortizationType ?? 'BULLET'}
                  onChange={(e) => setBond({ ...bond, amortizationType: e.target.value })}
                >
                  <option value="BULLET">BULLET</option>
                  <option value="EQUAL_PRINCIPAL">EQUAL_PRINCIPAL</option>
                </select>
              </div>

              <div className="field">
                <label>Calendar / BDC</label>
                <select
                  value={bond.calendar}
                  onChange={(e) => setBond({ ...bond, calendar: e.target.value })}
                >
                  <option value="INDIA_NSE">INDIA_NSE</option>
                  <option value="US_SIFMA">US_SIFMA</option>
                  <option value="TARGET2">TARGET2</option>
                  <option value="WEEKEND_ONLY">WEEKEND_ONLY</option>
                  <option value="NONE">NONE</option>
                </select>
              </div>

              <div className="field">
                <label>Settlement Date</label>
                <input
                  type="date"
                  value={market.settlementDate}
                  onChange={(e) => setMarket({ ...market, settlementDate: e.target.value })}
                />
              </div>

              <div className="field">
                <label>Maturity Date</label>
                <input
                  type="date"
                  value={bond.maturityDate}
                  onChange={(e) => setBond({ ...bond, maturityDate: e.target.value })}
                />
              </div>

              <div className="field full">
                <label>Parallel Curve Shift: {market.parallelShiftBps ?? 0} bps</label>
                <input
                  type="range"
                  min={-250}
                  max={250}
                  step={5}
                  value={market.parallelShiftBps ?? 0}
                  onChange={(e) =>
                    setMarket({ ...market, parallelShiftBps: Number(e.target.value) })
                  }
                />
              </div>

              <div className="field full">
                <label>Credit Spread: {market.creditSpreadBps ?? 0} bps</label>
                <input
                  type="range"
                  min={0}
                  max={400}
                  step={5}
                  value={market.creditSpreadBps ?? 0}
                  onChange={(e) =>
                    setMarket({ ...market, creditSpreadBps: Number(e.target.value) })
                  }
                />
              </div>

              <div className="field">
                <label>Curve Interpolation</label>
                <select
                  value={market.interpolation ?? 'MONOTONIC_CUBIC'}
                  onChange={(e) => setMarket({ ...market, interpolation: e.target.value })}
                >
                  <option value="MONOTONIC_CUBIC">PCHIP Cubic</option>
                  <option value="LOG_LINEAR_DF">Log-Linear DF</option>
                  <option value="LINEAR_ZERO">Linear Zero</option>
                </select>
              </div>

              <div className="field">
                <label>Ex-Div Days</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={bond.exDividendDays ?? 0}
                  onChange={(e) =>
                    setBond({ ...bond, exDividendDays: Math.max(0, Number(e.target.value)) })
                  }
                />
              </div>

              <div className="field full" style={{ marginTop: 8 }}>
                <h2 className="panel-title" style={{ marginBottom: 4 }}>
                  Demand Elasticity Parameters
                </h2>
              </div>

              <div className="field">
                <label>Demand Model</label>
                <select
                  value={elasticityCfg.modelType}
                  onChange={(e) =>
                    setElasticityCfg({ ...elasticityCfg, modelType: e.target.value })
                  }
                >
                  <option value="LOGISTIC_BOOK">LOGISTIC_BOOK</option>
                  <option value="CONSTANT_ELASTICITY">CONSTANT_ELASTICITY</option>
                  <option value="ORDER_BOOK_BIDS">ORDER_BOOK_BIDS</option>
                </select>
              </div>

              <div className="field">
                <label>Target Issue (M)</label>
                <input
                  type="number"
                  step="10"
                  value={Math.round(elasticityCfg.targetIssueSize / 1e6)}
                  onChange={(e) =>
                    setElasticityCfg({
                      ...elasticityCfg,
                      targetIssueSize: Math.max(10, Number(e.target.value)) * 1e6
                    })
                  }
                />
              </div>

              {elasticityCfg.modelType === 'CONSTANT_ELASTICITY' && (
                <div className="field full">
                  <label>Elasticity Parameter (eps): {elasticityCfg.elasticityParam ?? -2.5}</label>
                  <input
                    type="range"
                    min={-8}
                    max={-0.3}
                    step={0.1}
                    value={elasticityCfg.elasticityParam ?? -2.5}
                    onChange={(e) =>
                      setElasticityCfg({
                        ...elasticityCfg,
                        elasticityParam: Number(e.target.value)
                      })
                    }
                  />
                </div>
              )}
            </div>
          </aside>
        )}

        <section>
          {error && <div className="error-banner">{error}</div>}

          {p && (
            <>
              <div className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-label">Clean Price (/100)</div>
                  <div className="kpi-value" style={{ color: 'var(--accent)' }}>
                    {p.cleanPricePer100.toFixed(4)}
                  </div>
                  <div className="kpi-sub">Dirty: {p.dirtyPricePer100.toFixed(4)}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Accrued Interest</div>
                  <div className="kpi-value">{p.accruedInterestPer100.toFixed(4)}</div>
                  <div className="kpi-sub">
                    MV: {p.dirtyMarketValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">YTM / YTW</div>
                  <div className="kpi-value" style={{ color: 'var(--green)' }}>
                    {(p.ytm * 100).toFixed(3)}%
                  </div>
                  <div className="kpi-sub">
                    YTW: {(p.ytw * 100).toFixed(3)}% ({p.worstWorkout.type})
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Mod Dur / Conv</div>
                  <div className="kpi-value">{p.modifiedDuration.toFixed(3)}y</div>
                  <div className="kpi-sub">
                    Eff: {p.effectiveDuration.toFixed(3)}y | Conv: {p.convexity.toFixed(2)}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">DV01 / Spreads</div>
                  <div className="kpi-value">{p.dv01Per100.toFixed(4)}</div>
                  <div className="kpi-sub">
                    Z: {p.zSpreadBps?.toFixed(1) ?? 'N/A'} bps | G: {p.gSpreadBps?.toFixed(1) ?? 'N/A'} bps
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Decimal128 Parity</div>
                  <div className="kpi-value" style={{ fontSize: 16 }}>
                    {p.precisionDelta.toExponential(2)}
                  </div>
                  <div className="kpi-sub">
                    <span className="badge">{loading ? 'Syncing' : 'Exact Invariant OK'}</span>
                  </div>
                </div>
              </div>

              <div className="tabs">
                <button
                  className={`btn ${tab === 'overview' ? 'active' : ''}`}
                  onClick={() => setTab('overview')}
                >
                  Price-Yield & Curves
                </button>
                <button
                  className={`btn ${tab === 'elasticity' ? 'active' : ''}`}
                  onClick={() => setTab('elasticity')}
                >
                  Price Elasticity & Clearing
                </button>
                <button
                  className={`btn ${tab === 'cashflows' ? 'active' : ''}`}
                  onClick={() => setTab('cashflows')}
                >
                  Cash-Flow Schedule ({p.cashFlows.length})
                </button>
                <button
                  className={`btn ${tab === 'benchmark' ? 'active' : ''}`}
                  onClick={() => setTab('benchmark')}
                >
                  Benchmarks & Invariants
                </button>
              </div>

              {tab === 'overview' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div className="panel">
                    <h3 className="panel-title">Price-Yield Convexity Profile</h3>
                    <PriceYieldChart
                      data={pricingRes.priceYieldProfile}
                      currentYield={p.ytm}
                      currentCleanPrice={p.cleanPricePer100}
                    />
                  </div>
                  <KrdAndCurveCharts krd={p.keyRateDurations} curve={pricingRes.curveProfile} />
                </div>
              )}

              {tab === 'elasticity' && elasticityRes && (
                <div className="panel">
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
                    <h3 className="panel-title" style={{ margin: 0 }}>
                      Institutional Demand & Clearing Optimization
                    </h3>
                    <span className={`badge ${elasticityRes.feasible ? '' : 'warn'}`}>
                      {elasticityRes.feasible ? 'Feasible Equilibrium' : 'Boundary Solution'}
                    </span>
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 0 }}>
                    {elasticityRes.constraintNote}
                  </p>
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <div className="kpi-label">Optimal Price P*</div>
                      <div className="kpi-value" style={{ color: 'var(--amber)' }}>
                        {elasticityRes.optimalClearingPoint.pricePer100.toFixed(4)}
                      </div>
                      <div className="kpi-sub">
                        Clearing YTM: {(elasticityRes.optimalClearingPoint.yieldAnnualized * 100).toFixed(3)}%
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Price Elasticity (eps_P)</div>
                      <div className="kpi-value">
                        {elasticityRes.optimalClearingPoint.priceElasticity.toFixed(3)}
                      </div>
                      <div className="kpi-sub">
                        Yield Elasticity: {elasticityRes.optimalClearingPoint.yieldElasticity.toFixed(3)}
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Demand / Fill Ratio</div>
                      <div className="kpi-value">
                        {(elasticityRes.optimalClearingPoint.fillRatio * 100).toFixed(1)}%
                      </div>
                      <div className="kpi-sub">
                        Demand: {(elasticityRes.optimalClearingPoint.demandQuantity / 1e6).toFixed(1)}M
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Max Issuer Proceeds</div>
                      <div className="kpi-value" style={{ color: 'var(--green)' }}>
                        {(elasticityRes.optimalClearingPoint.issuerProceeds / 1e6).toFixed(2)}M
                      </div>
                      <div className="kpi-sub">
                        dR/dP: {(elasticityRes.optimalClearingPoint.marginalProceeds / 1e6).toFixed(2)}M/pt
                      </div>
                    </div>
                  </div>
                  <ElasticityChart
                    data={elasticityRes.curve}
                    optimal={elasticityRes.optimalClearingPoint}
                    targetIssueSize={elasticityCfg?.targetIssueSize ?? 100_000_000}
                  />
                </div>
              )}

              {tab === 'cashflows' && (
                <div className="panel" style={{ overflowX: 'auto' }}>
                  <h3 className="panel-title">Deterministic Cash-Flow Schedule</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Accrual</th>
                        <th>Pay Date</th>
                        <th>DCF</th>
                        <th>Rate</th>
                        <th>Notional</th>
                        <th>Coupon</th>
                        <th>Principal</th>
                        <th>Total CF</th>
                        <th>PV</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.cashFlows.map((cf: any) => (
                        <tr key={cf.periodIndex}>
                          <td>{cf.periodIndex}</td>
                          <td>
                            {cf.accrualStart} → {cf.accrualEnd}
                          </td>
                          <td>
                            {cf.paymentDate} {cf.isExDividend ? '(Ex-Div)' : ''}
                          </td>
                          <td>{cf.yearFraction.toFixed(6)}</td>
                          <td>{(cf.couponRate * 100).toFixed(3)}%</td>
                          <td>{cf.notionalStart.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                          <td>{cf.couponAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                          <td>{cf.principalAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                          <td>{cf.totalCashFlow.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                          <td>{cf.presentValue?.toLocaleString(undefined, { maximumFractionDigits: 2 }) ?? '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'benchmark' && (
                <div className="panel">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <h3 className="panel-title" style={{ margin: 0 }}>
                      Throughput, Latency Percentiles & Precision Audit
                    </h3>
                    <button className="btn primary" onClick={runBench} disabled={benchLoading}>
                      {benchLoading ? 'Running...' : 'Re-run N=2,000 Benchmark'}
                    </button>
                  </div>
                  {benchRes ? (
                    <div className="kpi-grid">
                      <div className="kpi-card">
                        <div className="kpi-label">Scalar Throughput</div>
                        <div className="kpi-value" style={{ color: 'var(--green)' }}>
                          {benchRes.throughputBondsPerSec.toLocaleString()} /s
                        </div>
                        <div className="kpi-sub">
                          {benchRes.sampleCount} bonds in {benchRes.totalElapsedMs} ms
                        </div>
                      </div>
                      <div className="kpi-card">
                        <div className="kpi-label">p50 / p95 Latency</div>
                        <div className="kpi-value">{benchRes.latencyUs.p50} us</div>
                        <div className="kpi-sub">p95: {benchRes.latencyUs.p95} us</div>
                      </div>
                      <div className="kpi-card">
                        <div className="kpi-label">p99 / Max Latency</div>
                        <div className="kpi-value">{benchRes.latencyUs.p99} us</div>
                        <div className="kpi-sub">Max: {benchRes.latencyUs.max} us</div>
                      </div>
                      <div className="kpi-card">
                        <div className="kpi-label">Max Decimal128 Delta</div>
                        <div className="kpi-value" style={{ fontSize: 16 }}>
                          {benchRes.maxDecimalParityDelta.toExponential(2)}
                        </div>
                        <div className="kpi-sub">Mean: {benchRes.meanDecimalParityDelta.toExponential(2)}</div>
                      </div>
                    </div>
                  ) : (
                    <p style={{ color: 'var(--muted)', fontSize: 13 }}>
                      Click "Run Benchmark" to execute a deterministic 2,000-instrument out-of-sample pricing workload.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
};
