import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeQmtConfig } from "./src/qmt/config.js";
import {
  buildMockAccount,
  getQmtStatus,
  previewLiveOrder
} from "./src/qmt/status.js";
import { createMarketProvider, createMockProvider } from "./src/data/market-provider.js";
import { buildTechnicalTradePlan } from "./src/analysis/trade-plan.js";
import { strategyPresets } from "./src/strategy/presets.js";
import { evaluateStrategy } from "./src/strategy/evaluate.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HOST = process.env.HOST || "127.0.0.1";
const START_PORT = Number(process.env.PORT || 6173);
const MAX_PORT = START_PORT + 12;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function jsonResponse(status, body) {
  return {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body
  };
}

function safeResolve(requestPath) {
  const decoded = decodeURIComponent(requestPath.split("?")[0]);
  const normalized = decoded === "/" ? "/index.html" : decoded;
  const target = path.normalize(normalized).replace(/^(\.\.(\/|\\|$))+/, "");
  return path.join(__dirname, target);
}

async function readStaticFile(requestPath) {
  const resolved = safeResolve(requestPath);
  const stats = await stat(resolved);
  const filePath = stats.isDirectory() ? path.join(resolved, "index.html") : resolved;
  const ext = path.extname(filePath).toLowerCase();
  const data = await readFile(filePath);

  return {
    status: 200,
    headers: {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    },
    body: data
  };
}

function buildStrategy(qmt, technicalPlan) {
  return evaluateStrategy({
    preset: strategyPresets[0],
    technicalPlan,
    executionMode: qmt.mode,
    risk: { maxPositionPercent: 30 }
  });
}

async function buildBootstrap(marketProvider) {
  const qmt = normalizeQmtConfig({});
  const account = buildMockAccount();
  const primary = marketProvider.watchlist[0];
  const snapshot = await marketProvider.getSnapshot(primary.symbol);
  const technicalPlan = buildTechnicalTradePlan({
    name: snapshot.item.name,
    sector: snapshot.item.sector,
    candles: snapshot.candles
  });
  const strategy = buildStrategy(qmt, technicalPlan);

  return {
    qmt: {
      ...qmt,
      status: getQmtStatus(qmt)
    },
    account,
    watchlist: marketProvider.watchlist,
    marketData: snapshot.marketData,
    strategyPresets,
    selectedSymbol: snapshot.item.symbol,
    selectedItem: snapshot.item,
    technicalPlan,
    strategy
  };
}

export function createAppHandler({
  staticReader = readStaticFile,
  marketProvider = createMockProvider()
} = {}) {
  return async function handleRequest({ url, method = "GET", body = "" }) {
    const requestUrl = new URL(url, "http://127.0.0.1");

    try {
      if (requestUrl.pathname === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          service: "qmt-quant-platform",
          timestamp: new Date().toISOString()
        });
      }

      if (requestUrl.pathname === "/api/bootstrap") {
        return jsonResponse(200, await buildBootstrap(marketProvider));
      }

      if (requestUrl.pathname === "/api/analyze") {
        const symbol = requestUrl.searchParams.get("symbol") || marketProvider.watchlist[0].symbol;
        const snapshot = await marketProvider.getSnapshot(symbol);
        const technicalPlan = buildTechnicalTradePlan({
          name: snapshot.item.name,
          sector: snapshot.item.sector,
          candles: snapshot.candles
        });
        const strategy = buildStrategy(normalizeQmtConfig({}), technicalPlan);

        return jsonResponse(200, {
          item: snapshot.item,
          technicalPlan,
          strategy,
          marketData: snapshot.marketData
        });
      }

      if (requestUrl.pathname === "/api/order/preview" && method === "POST") {
        const payload = body ? JSON.parse(body) : {};
        return jsonResponse(200, previewLiveOrder(payload));
      }

      return staticReader(requestUrl.pathname);
    } catch (error) {
      if (error?.code === "STOCK_NOT_FOUND") {
        return jsonResponse(404, {
          error: {
            code: "STOCK_NOT_FOUND",
            message: error.message
          }
        });
      }

      if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
        return {
          status: 404,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
          body: "Not Found"
        };
      }

      return jsonResponse(500, {
        error: {
          code: "INTERNAL_ERROR",
          message: error?.message || "internal error"
        }
      });
    }
  };
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createServer() {
  const handler = createAppHandler({
    marketProvider: createMarketProvider()
  });

  return http.createServer(async (req, res) => {
    const response = await handler({
      url: req.url || "/",
      method: req.method || "GET",
      body: await readRequestBody(req)
    });

    res.writeHead(response.status, response.headers);
    if (typeof response.body === "string" || Buffer.isBuffer(response.body)) {
      res.end(response.body);
      return;
    }

    res.end(JSON.stringify(response.body));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createServer();
  for (let port = START_PORT; port <= MAX_PORT; port += 1) {
    server.once("error", () => {});
    try {
      server.listen(port, HOST, () => {
        console.log(`QMT quant platform running at http://${HOST}:${port}`);
      });
      break;
    } catch {
      if (port === MAX_PORT) {
        throw new Error(`No free port found between ${START_PORT} and ${MAX_PORT}`);
      }
    }
  }
}
