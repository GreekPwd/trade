import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAppHandler,
  createMarketDataService
} from "./src/market-data-service.js";
import { createFeishuService } from "./src/feishu-service.js";
import { createHttpsJsonFetch } from "./src/https-json-fetch.js";
import { createLiveStateStore } from "./src/live-state.js";
import { createLifecycleStore } from "./src/strategy-lifecycle.js";
import { createQmtService } from "./src/qmt-service.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HOST = process.env.HOST || "127.0.0.1";
const START_PORT = Number(process.env.PORT || 5173);
const MAX_PORT = START_PORT + 12;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml; charset=utf-8"
};

function readRequestBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;

      if (size > maxBytes) {
        reject(new Error("REQUEST_BODY_TOO_LARGE"));
        req.destroy();
        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", reject);
  });
}

function safeResolve(requestPath) {
  const decoded = decodeURIComponent(requestPath.split("?")[0]);
  const normalized = decoded === "/" ? "/index.html" : decoded;
  const target = path.normalize(normalized).replace(/^(\.\.(\/|\\|$))+/, "");
  return path.join(__dirname, target);
}

async function readStaticFileResponse(requestPath) {
  const resolved = safeResolve(requestPath);
  const stats = await stat(resolved);
  const filePath = stats.isDirectory() ? path.join(resolved, "index.html") : resolved;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const data = await readFile(filePath);

  return {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store"
    },
    body: data
  };
}

const appHandler = createAppHandler({
  marketDataService: createMarketDataService({
    fetchImpl: createHttpsJsonFetch()
  }),
  qmtService: createQmtService(),
  feishuService: createFeishuService(),
  liveStateStore: createLiveStateStore(path.join(__dirname, "temp", "live_state.json")),
  lifecycleStore: createLifecycleStore(path.join(__dirname, "temp", "strategy_registry.json")),
  readStaticFile: readStaticFileResponse
});

const server = http.createServer(async (req, res) => {
  try {
    if (!req.url) {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    const body = ["POST", "PUT", "PATCH"].includes(req.method || "")
      ? await readRequestBody(req)
      : "";
    const response = await appHandler({
      url: req.url,
      method: req.method,
      body
    });

    res.writeHead(response.status, response.headers);
    if (typeof response.body === "string" || Buffer.isBuffer(response.body)) {
      res.end(response.body);
      return;
    }

    res.end(JSON.stringify(response.body));
  } catch (error) {
    if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Internal Server Error");
  }
});

function probePort(port) {
  return new Promise((resolve, reject) => {
    const tester = net.createServer();

    tester.once("error", (error) => {
      if (error && error.code === "EADDRINUSE") {
        resolve(false);
        return;
      }

      reject(error);
    });

    tester.once("listening", () => {
      tester.close(() => resolve(true));
    });

    tester.listen(port, HOST);
  });
}

async function fetchHealthFeatures(port) {
  try {
    const response = await fetch(`http://${HOST}:${port}/api/health`);
    const payload = await response.json();
    return Array.isArray(payload.features) ? payload.features : [];
  } catch {
    return null;
  }
}

async function start() {
  for (let port = START_PORT; port <= MAX_PORT; port += 1) {
    if (await probePort(port)) {
      server.listen(port, HOST, () => {
        // eslint-disable-next-line no-console
        console.log(`Server running at http://${HOST}:${port}`);
      });
      return;
    }

    const features = await fetchHealthFeatures(port);
    const stale = features !== null && !features.includes("morning-brief");

    if (stale) {
      // eslint-disable-next-line no-console
      console.warn(
        `Port ${port} is occupied by an older server (missing morning-brief/review APIs). ` +
        `Stop that process or open http://${HOST}:${port + 1} after this server starts.`
      );
    } else if (features !== null) {
      // eslint-disable-next-line no-console
      console.warn(`Port ${port} is already in use. Trying ${port + 1}...`);
    }
  }

  throw new Error(`No free port found between ${START_PORT} and ${MAX_PORT}`);
}

start().catch((error) => {
  setImmediate(() => {
    throw error;
  });
});
