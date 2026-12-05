import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPricingBenchmark } from '../bench/workload.js';
import { BOND_PRESETS, INDIA_SOVEREIGN_ZERO_CURVE } from '../data/presets.js';
import { YieldCurve } from '../engine/curve.js';
import { analyzePriceElasticity } from '../engine/elasticity.js';
import { generatePriceYieldProfile, priceBond } from '../engine/pricer.js';
import type {
  BondTermSheet,
  ElasticityConfig,
  MarketDataSnapshot
} from '../engine/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (chunks.reduce((acc, b) => acc + b.length, 0) > 1_048_576) {
      throw new Error('Request payload exceeds 1MB limit.');
    }
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) {
    throw new Error('Empty JSON request body.');
  }
  return JSON.parse(text) as T;
}

function serveStatic(reqPath: string, res: http.ServerResponse): void {
  if (!fs.existsSync(PUBLIC_DIR)) {
    sendJson(res, 404, {
      error: 'UI bundle not built yet. Run `npm run build` first or use /api/* endpoints.'
    });
    return;
  }

  const safeRel = path.normalize(reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, ''));
  let fullPath = path.join(PUBLIC_DIR, safeRel);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    fullPath = path.join(PUBLIC_DIR, 'index.html');
  }
  const ext = path.extname(fullPath);
  const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime });
  fs.createReadStream(fullPath).pipe(res);
}

export function createAppServer(): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end();
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        sendJson(res, 200, {
          status: 'ok',
          engine: 'yubi-bond-pricing-engine',
          nodeVersion: process.version
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/presets') {
        sendJson(res, 200, {
          presets: BOND_PRESETS,
          defaultCurve: INDIA_SOVEREIGN_ZERO_CURVE
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/price') {
        const body = await readJsonBody<{
          bond: BondTermSheet;
          market: MarketDataSnapshot;
          flatYield?: number;
          targetCleanPricePer100?: number;
        }>(req);

        const pricing = priceBond(body.bond, body.market, {
          flatYield: body.flatYield,
          targetCleanPricePer100: body.targetCleanPricePer100
        });

        const baseY = Math.max(0.005, pricing.ytm);
        const priceYieldProfile = generatePriceYieldProfile(
          body.bond,
          body.market,
          Math.max(-0.02, baseY - 0.04),
          baseY + 0.04,
          41
        );

        const curveObj = new YieldCurve(
          body.market.zeroCurve,
          body.market.interpolation ?? 'MONOTONIC_CUBIC',
          body.market.parallelShiftBps ?? 0,
          body.market.creditSpreadBps ?? 0
        );
        const curveProfile = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30].map((t) => ({
          tenorYears: t,
          zeroRate: curveObj.zeroRate(t),
          forwardRate: curveObj.forwardRateSimple(Math.max(0, t - 0.25), t),
          discountFactor: curveObj.discountFactor(t)
        }));

        sendJson(res, 200, { pricing, priceYieldProfile, curveProfile });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/elasticity') {
        const body = await readJsonBody<{
          bond: BondTermSheet;
          market: MarketDataSnapshot;
          elasticity: ElasticityConfig;
        }>(req);
        const analysis = analyzePriceElasticity(body.bond, body.market, body.elasticity, 41);
        sendJson(res, 200, { analysis });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/benchmark') {
        const body = await readJsonBody<{ fastCount?: number; fullCount?: number }>(req).catch(
          () => ({ fastCount: 2000, fullCount: 200 })
        );
        const fastCount = Math.min(10_000, Math.max(100, body.fastCount ?? 2000));
        const fullCount = Math.min(1000, Math.max(25, body.fullCount ?? 200));
        const report = runPricingBenchmark(fastCount, fullCount);
        sendJson(res, 200, { report });
        return;
      }

      if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
        serveStatic(url.pathname, res);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected server error';
      sendJson(res, 400, { error: message });
    }
  });
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`Yubi Bond Pricing Workbench listening on http://localhost:${port}`);
  });
}
