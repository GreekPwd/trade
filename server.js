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
  marketDataService: createMarketDataService(),
  qmtService: createQmtService(),
  feishuService: createFeishuService(),
  readStaticFile: readStaticFileResponse
});

const server = http.createServer(async (req, res) => {
  try {
    if (!req.url) {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    const response = await appHandler({ url: req.url });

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

async function start() {
  for (let port = START_PORT; port <= MAX_PORT; port += 1) {
    if (await probePort(port)) {
      server.listen(port, HOST, () => {
        // eslint-disable-next-line no-console
        console.log(`Server running at http://${HOST}:${port}`);
      });
      return;
    }
  }

  throw new Error(`No free port found between ${START_PORT} and ${MAX_PORT}`);
}

start().catch((error) => {
  setImmediate(() => {
    throw error;
  });
});
