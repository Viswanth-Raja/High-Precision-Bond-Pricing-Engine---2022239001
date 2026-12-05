import React from 'react';

interface PriceYieldPt {
  yieldAnnualized: number;
  cleanPrice: number;
  dirtyPrice: number;
}

interface ElasticityPt {
  pricePer100: number;
  yieldAnnualized: number;
  demandQuantity: number;
  fillRatio: number;
  issuerProceeds: number;
  priceElasticity: number;
  yieldElasticity: number;
}

interface KrdPt {
  tenorYears: number;
  krd: number;
}

interface CurvePt {
  tenorYears: number;
  zeroRate: number;
  forwardRate: number;
}

export const PriceYieldChart: React.FC<{
  data: PriceYieldPt[];
  currentYield: number;
  currentCleanPrice: number;
}> = ({ data, currentYield, currentCleanPrice }) => {
  if (data.length < 2) return null;
  const W = 720;
  const H = 290;
  const pad = { l: 56, r: 24, t: 20, b: 42 };

  const minY = Math.min(...data.map((d) => d.yieldAnnualized));
  const maxY = Math.max(...data.map((d) => d.yieldAnnualized));
  const prices = data.flatMap((d) => [d.cleanPrice, d.dirtyPrice]);
  const minP = Math.min(...prices) * 0.99;
  const maxP = Math.max(...prices) * 1.01;

  const sx = (y: number) =>
    pad.l + ((y - minY) / Math.max(1e-9, maxY - minY)) * (W - pad.l - pad.r);
  const sy = (p: number) =>
    H - pad.b - ((p - minP) / Math.max(1e-9, maxP - minP)) * (H - pad.t - pad.b);

  const cleanPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${sx(d.yieldAnnualized).toFixed(1)} ${sy(d.cleanPrice).toFixed(1)}`)
    .join(' ');
  const dirtyPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${sx(d.yieldAnnualized).toFixed(1)} ${sy(d.dirtyPrice).toFixed(1)}`)
    .join(' ');

  const cx = sx(currentYield);
  const cy = sy(currentCleanPrice);

  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const yVal = minP + t * (maxP - minP);
          const yPos = sy(yVal);
          return (
            <g key={t}>
              <line x1={pad.l} y1={yPos} x2={W - pad.r} y2={yPos} stroke="#23314b" strokeDasharray="3 3" />
              <text x={pad.l - 8} y={yPos + 4} textAnchor="end" fontSize="10" fill="#8fa3c4">
                {yVal.toFixed(1)}
              </text>
            </g>
          );
        })}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const xVal = minY + t * (maxY - minY);
          const xPos = sx(xVal);
          return (
            <text key={t} x={xPos} y={H - 14} textAnchor="middle" fontSize="10" fill="#8fa3c4">
              {(xVal * 100).toFixed(2)}%
            </text>
          );
        })}
        <path d={dirtyPath} fill="none" stroke="#818cf8" strokeWidth="2" strokeDasharray="5 4" />
        <path d={cleanPath} fill="none" stroke="#38bdf8" strokeWidth="2.8" />
        <circle cx={cx} cy={cy} r="5.5" fill="#34d399" stroke="#0b101b" strokeWidth="2" />
        <text x={Math.min(W - 140, cx + 10)} y={Math.max(24, cy - 8)} fontSize="11" fill="#34d399" fontWeight="700">
          Spot ({(currentYield * 100).toFixed(2)}%, {currentCleanPrice.toFixed(2)})
        </text>
        <text x={W - pad.r} y={pad.t + 8} textAnchor="end" fontSize="11" fill="#38bdf8">
          Clean Price
        </text>
        <text x={W - pad.r} y={pad.t + 24} textAnchor="end" fontSize="11" fill="#818cf8">
          Dirty Price (dashed)
        </text>
      </svg>
    </div>
  );
};

export const ElasticityChart: React.FC<{
  data: ElasticityPt[];
  optimal: ElasticityPt;
  targetIssueSize: number;
}> = ({ data, optimal, targetIssueSize }) => {
  if (data.length < 2) return null;
  const W = 720;
  const H = 300;
  const pad = { l: 64, r: 64, t: 24, b: 42 };

  const minP = Math.min(...data.map((d) => d.pricePer100));
  const maxP = Math.max(...data.map((d) => d.pricePer100));
  const maxQ = Math.max(targetIssueSize * 1.15, ...data.map((d) => d.demandQuantity));
  const maxR = Math.max(...data.map((d) => d.issuerProceeds)) * 1.05;

  const sx = (p: number) =>
    pad.l + ((p - minP) / Math.max(1e-9, maxP - minP)) * (W - pad.l - pad.r);
  const syQ = (q: number) =>
    H - pad.b - (q / Math.max(1e-9, maxQ)) * (H - pad.t - pad.b);
  const syR = (r: number) =>
    H - pad.b - (r / Math.max(1e-9, maxR)) * (H - pad.t - pad.b);

  const qPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${sx(d.pricePer100).toFixed(1)} ${syQ(d.demandQuantity).toFixed(1)}`)
    .join(' ');
  const rPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${sx(d.pricePer100).toFixed(1)} ${syR(d.issuerProceeds).toFixed(1)}`)
    .join(' ');

  const targetY = syQ(targetIssueSize);
  const optX = sx(optimal.pricePer100);
  const optYR = syR(optimal.issuerProceeds);

  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const qVal = t * maxQ;
          const yPos = syQ(qVal);
          return (
            <g key={t}>
              <line x1={pad.l} y1={yPos} x2={W - pad.r} y2={yPos} stroke="#23314b" strokeDasharray="3 3" />
              <text x={pad.l - 8} y={yPos + 4} textAnchor="end" fontSize="10" fill="#38bdf8">
                {(qVal / 1e6).toFixed(0)}M
              </text>
              <text x={W - pad.r + 8} y={yPos + 4} textAnchor="start" fontSize="10" fill="#fbbf24">
                {((t * maxR) / 1e6).toFixed(0)}M
              </text>
            </g>
          );
        })}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const pVal = minP + t * (maxP - minP);
          return (
            <text key={t} x={sx(pVal)} y={H - 14} textAnchor="middle" fontSize="10" fill="#8fa3c4">
              {pVal.toFixed(2)}
            </text>
          );
        })}
        <line x1={pad.l} y1={targetY} x2={W - pad.r} y2={targetY} stroke="#34d399" strokeDasharray="4 4" />
        <text x={pad.l + 6} y={targetY - 5} fontSize="10" fill="#34d399">
          Target Issue ({(targetIssueSize / 1e6).toFixed(0)}M)
        </text>
        <path d={qPath} fill="none" stroke="#38bdf8" strokeWidth="2.8" />
        <path d={rPath} fill="none" stroke="#fbbf24" strokeWidth="2.4" />
        <line x1={optX} y1={pad.t} x2={optX} y2={H - pad.b} stroke="#34d399" strokeWidth="1.5" strokeDasharray="3 3" />
        <circle cx={optX} cy={optYR} r="5.5" fill="#fbbf24" stroke="#0b101b" strokeWidth="2" />
        <text x={Math.min(W - 180, optX + 8)} y={pad.t + 14} fontSize="11" fill="#34d399" fontWeight="700">
          Optimal P* = {optimal.pricePer100.toFixed(3)} (eps_P = {optimal.priceElasticity.toFixed(2)})
        </text>
      </svg>
    </div>
  );
};

export const KrdAndCurveCharts: React.FC<{
  krd: KrdPt[];
  curve: CurvePt[];
}> = ({ krd, curve }) => {
  const W = 360;
  const H = 240;
  const pad = { l: 44, r: 16, t: 20, b: 36 };

  const maxKrd = Math.max(0.5, ...krd.map((k) => Math.abs(k.krd))) * 1.15;
  const barW = (W - pad.l - pad.r) / Math.max(1, krd.length);

  const rates = curve.flatMap((c) => [c.zeroRate, c.forwardRate]);
  const minR = Math.min(...rates) * 0.95;
  const maxR = Math.max(...rates) * 1.05;
  const maxT = Math.max(1, ...curve.map((c) => c.tenorYears));

  const sxC = (t: number) => pad.l + (t / maxT) * (W - pad.l - pad.r);
  const syC = (r: number) => H - pad.b - ((r - minR) / Math.max(1e-9, maxR - minR)) * (H - pad.t - pad.b);

  const zeroPath = curve
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${sxC(c.tenorYears).toFixed(1)} ${syC(c.zeroRate).toFixed(1)}`)
    .join(' ');
  const fwdPath = curve
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${sxC(c.tenorYears).toFixed(1)} ${syC(c.forwardRate).toFixed(1)}`)
    .join(' ');

  return (
    <div className="split-2">
      <div className="panel" style={{ padding: 12 }}>
        <h4 className="panel-title">Zero vs Forward Curve (%)</h4>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H}>
          {[0, 0.5, 1].map((t) => {
            const rv = minR + t * (maxR - minR);
            const yp = syC(rv);
            return (
              <g key={t}>
                <line x1={pad.l} y1={yp} x2={W - pad.r} y2={yp} stroke="#23314b" strokeDasharray="3 3" />
                <text x={pad.l - 6} y={yp + 4} textAnchor="end" fontSize="10" fill="#8fa3c4">
                  {(rv * 100).toFixed(2)}
                </text>
              </g>
            );
          })}
          {[0, 5, 10, 20, 30].map((ten) => (
            <text key={ten} x={sxC(ten)} y={H - 12} textAnchor="middle" fontSize="10" fill="#8fa3c4">
              {ten}Y
            </text>
          ))}
          <path d={fwdPath} fill="none" stroke="#818cf8" strokeWidth="2" strokeDasharray="4 3" />
          <path d={zeroPath} fill="none" stroke="#38bdf8" strokeWidth="2.5" />
        </svg>
      </div>

      <div className="panel" style={{ padding: 12 }}>
        <h4 className="panel-title">Key-Rate Duration Profile</h4>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H}>
          {krd.map((pt, idx) => {
            const hBar = (Math.max(0, pt.krd) / maxKrd) * (H - pad.t - pad.b);
            const x = pad.l + idx * barW + 4;
            const y = H - pad.b - hBar;
            return (
              <g key={pt.tenorYears}>
                <rect
                  x={x}
                  y={y}
                  width={Math.max(8, barW - 8)}
                  height={Math.max(1, hBar)}
                  rx="3"
                  fill="#34d399"
                />
                <text x={x + (barW - 8) / 2} y={H - 14} textAnchor="middle" fontSize="9" fill="#8fa3c4">
                  {pt.tenorYears}Y
                </text>
                {pt.krd > 0.05 && (
                  <text x={x + (barW - 8) / 2} y={y - 4} textAnchor="middle" fontSize="9" fill="#e6edf7">
                    {pt.krd.toFixed(2)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
