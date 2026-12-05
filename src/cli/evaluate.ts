import { runPricingBenchmark } from '../bench/workload.js';
import { BOND_PRESETS } from '../data/presets.js';
import { analyzePriceElasticity } from '../engine/elasticity.js';
import { priceBond } from '../engine/pricer.js';

function assertInvariant(cond: boolean, message: string): void {
  if (!cond) {
    throw new Error(`INVARIANT FAILED: ${message}`);
  }
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const benchOnly = args.has('--bench-only');
  const startTime = performance.now();

  console.log('========================================================================');
  console.log(' YUBI ENGINEERING CAMPUS CHALLENGE - PROBLEM 1');
  console.log(' High-Precision Deterministic Bond Pricing & Price Elasticity Engine');
  console.log('========================================================================\n');

  if (!benchOnly) {
    console.log('--- 1. End-to-End Sample Evaluation Portfolio & Live Invariant Checks ---');
    for (const preset of BOND_PRESETS) {
      const out = priceBond(preset.bond, preset.market);
      const elast = analyzePriceElasticity(preset.bond, preset.market, preset.elasticity);

      // Core runtime invariants
      const cleanAccruedDiff = Math.abs(
        out.dirtyPricePer100 - (out.cleanPricePer100 + out.accruedInterestPer100)
      );
      assertInvariant(
        cleanAccruedDiff < 1e-8,
        `${preset.bond.id}: clean + accrued != dirty (diff=${cleanAccruedDiff})`
      );
      assertInvariant(
        out.precisionDelta < 1e-9,
        `${preset.bond.id}: Decimal128 vs Float64 delta exceeded 1e-9 (${out.precisionDelta})`
      );
      assertInvariant(
        out.ytw <= out.ytm + 1e-10,
        `${preset.bond.id}: YTW (${out.ytw}) > YTM (${out.ytm})`
      );
      assertInvariant(
        elast.optimalClearingPoint.priceElasticity <= 0,
        `${preset.bond.id}: Positive price elasticity (${elast.optimalClearingPoint.priceElasticity})`
      );

      console.log(
        `[${out.bondId}] ${preset.bond.name}\n` +
          `  Type=${preset.bond.couponType}, DC=${preset.bond.dayCount}, Freq=${preset.bond.frequency}, Amort=${preset.bond.amortizationType ?? 'BULLET'}\n` +
          `  Clean=${out.cleanPricePer100.toFixed(6)} | Accrued=${out.accruedInterestPer100.toFixed(6)} | Dirty=${out.dirtyPricePer100.toFixed(6)}\n` +
          `  YTM=${(out.ytm * 100).toFixed(4)}% | YTW=${(out.ytw * 100).toFixed(4)}% (${out.worstWorkout.type}) | ModDur=${out.modifiedDuration.toFixed(4)}y | Conv=${out.convexity.toFixed(2)} | DV01/100=${out.dv01Per100.toFixed(5)}\n` +
          `  Z-Spread=${out.zSpreadBps?.toFixed(2) ?? 'N/A'} bps | G-Spread=${out.gSpreadBps?.toFixed(2) ?? 'N/A'} bps | Decimal128 Delta=${out.precisionDelta.toExponential(2)}\n` +
          `  Elasticity Clearing: P*=${elast.optimalClearingPoint.pricePer100.toFixed(4)} (YTM=${(elast.optimalClearingPoint.yieldAnnualized * 100).toFixed(3)}%), ` +
          `eps_P=${elast.optimalClearingPoint.priceElasticity.toFixed(3)}, Fill=${(elast.optimalClearingPoint.fillRatio * 100).toFixed(1)}%, Proceeds=${elast.optimalClearingPoint.issuerProceeds.toLocaleString()}\n`
      );
    }
  }

  console.log('--- 2. Deterministic Throughput & Latency Percentile Benchmark (N=2,000) ---');
  const bench = runPricingBenchmark(2000, 250);
  assertInvariant(
    bench.maxDecimalParityDelta < 1e-9,
    `Benchmark maxDecimalParityDelta ${bench.maxDecimalParityDelta} >= 1e-9`
  );

  console.log(`  Runtime:               Node ${bench.environment.nodeVersion} (${bench.environment.platform}/${bench.environment.arch})`);
  console.log(`  Fast Scalar Batch:     ${bench.sampleCount} bonds in ${bench.totalElapsedMs} ms (${bench.throughputBondsPerSec.toLocaleString()} bonds/sec)`);
  console.log(`  Latency Percentiles:   p50=${bench.latencyUs.p50} us | p95=${bench.latencyUs.p95} us | p99=${bench.latencyUs.p99} us | max=${bench.latencyUs.max} us`);
  console.log(`  Full Analytics + KRD:  ${bench.fullAnalyticsThroughputPerSec.toLocaleString()} bonds/sec (n=${bench.fullAnalyticsSampleCount})`);
  console.log(`  Decimal128 Parity Max: ${bench.maxDecimalParityDelta.toExponential(3)} (mean=${bench.meanDecimalParityDelta.toExponential(3)})`);

  const totalSec = ((performance.now() - startTime) / 1000).toFixed(3);
  console.log(`\nALL INVARIANTS VERIFIED. Total evaluation elapsed: ${totalSec}s.`);
}

main();
