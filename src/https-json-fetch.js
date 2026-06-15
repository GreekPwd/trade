import https from "node:https";

function createResponse(statusCode, headers, body) {
  return {
    ok: statusCode >= 200 && statusCode < 300,
    status: statusCode,
    headers,
    async json() {
      return JSON.parse(body);
    }
  };
}

function requestJson(url, { requestImpl = https.request, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const request = requestImpl(
      url,
      {
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "application/json,text/plain,*/*",
          Referer: "https://quote.eastmoney.com/",
          Connection: "close"
        }
      },
      (response) => {
        let body = "";
        response.setEncoding?.("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          resolve(createResponse(response.statusCode || 0, response.headers || {}, body));
        });
      }
    );

    request.on("error", reject);
    request.setTimeout?.(timeoutMs, () => {
      request.destroy?.(new Error("HTTPS request timed out"));
    });
    request.end();
  });
}

export function createHttpsJsonFetch({
  fetchImpl = globalThis.fetch,
  requestImpl = https.request,
  timeoutMs = 15000
} = {}) {
  return async function httpsJsonFetch(url, options = {}) {
    try {
      return await fetchImpl(url, options);
    } catch (error) {
      if (!String(url).startsWith("https://")) {
        throw error;
      }

      return requestJson(url, { requestImpl, timeoutMs });
    }
  };
}
