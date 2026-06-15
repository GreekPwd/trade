function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function formatTradeCode(rawCode = "") {
  const code = String(rawCode || "").trim();

  if (!code) {
    return "";
  }

  if (code.includes(".")) {
    return code;
  }

  if (code.length <= 5) {
    return `${code}.HK`;
  }

  if (/^(5|6)/.test(code)) {
    return `${code}.SH`;
  }

  if (/^(0|1|3)/.test(code)) {
    return `${code}.SZ`;
  }

  return code;
}

export function normalizeTradeSide(value = "") {
  const side = String(value || "").trim().toLowerCase();

  if (side.includes("买") || side === "buy") {
    return "buy";
  }

  if (side.includes("卖") || side === "sell") {
    return "sell";
  }

  return side;
}

export function loadTradeRecordsFromLiveState(state = {}) {
  const orders = Array.isArray(state.orders) ? state.orders : [];
  const validStatuses = new Set(["submitted", "dry_run", "filled", "approved"]);

  return orders
    .filter((order) => validStatuses.has(String(order.status || "")))
    .map((order) => {
      const timestamp = String(order.timestamp || order.ts || "");
      const tradeDate = timestamp.includes("T")
        ? timestamp.slice(0, 10)
        : new Date().toISOString().slice(0, 10);
      const price = toNumber(order.price);
      const quantity = toNumber(order.quantity);
      const amount = toNumber(order.amount, price * quantity);

      return {
        tradeDate,
        timestamp,
        code: formatTradeCode(order.symbol || order.code),
        name: String(order.name || ""),
        side: normalizeTradeSide(order.side),
        quantity,
        price,
        amount,
        status: String(order.status || ""),
        strategy: String(order.strategy || ""),
        orderId: String(order.orderId || order.order_id || "")
      };
    });
}

function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let inQuotes = false;

  for (const char of line) {
    if (char === "\"") {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  cells.push(current.trim());
  return cells;
}

function readCsvRows(text = "") {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseCsvLine);
}

export function loadTradeRecordsFromCsv(text = "") {
  const rows = readCsvRows(text);

  if (rows.length < 2) {
    return [];
  }

  const headers = rows[0];
  const indexOf = (name) => headers.findIndex((header) => header.includes(name));

  const dateIndex = indexOf("成交日期");
  const timeIndex = indexOf("成交时间");
  const codeIndex = indexOf("证券代码");
  const nameIndex = indexOf("证券名称");
  const sideIndex = indexOf("买卖方向");
  const quantityIndex = indexOf("成交数量");
  const priceIndex = indexOf("成交价格");
  const amountIndex = indexOf("成交金额");
  const commissionIndex = indexOf("佣金");
  const stampIndex = indexOf("印花税");
  const orderIdIndex = indexOf("成交编号");

  return rows.slice(1).map((cells) => {
    const readCell = (index, fallback = "") => (index >= 0 ? String(cells[index] || fallback).replace(/\t/g, "").trim() : fallback);
    const readNumber = (index) => toNumber(readCell(index).replace(/,/g, ""));
    const tradeDate = readCell(dateIndex);
    const tradeTime = readCell(timeIndex, "00:00:00");
    const commission = readNumber(commissionIndex);
    const stampDuty = readNumber(stampIndex);

    return {
      tradeDate,
      timestamp: tradeDate ? `${tradeDate}T${tradeTime}` : tradeTime,
      code: formatTradeCode(readCell(codeIndex)),
      name: readCell(nameIndex),
      side: normalizeTradeSide(readCell(sideIndex)),
      quantity: readNumber(quantityIndex),
      price: readNumber(priceIndex),
      amount: readNumber(amountIndex),
      commission,
      stampDuty,
      totalCost: commission + stampDuty,
      status: "filled",
      orderId: readCell(orderIdIndex)
    };
  }).sort((left, right) => `${left.tradeDate}${left.timestamp}`.localeCompare(`${right.tradeDate}${right.timestamp}`));
}

export function summarizeTradeRecords(records = []) {
  const items = Array.isArray(records) ? records : [];
  const buyCount = items.filter((item) => item.side === "buy").length;
  const sellCount = items.filter((item) => item.side === "sell").length;
  const turnover = items.reduce((sum, item) => sum + toNumber(item.amount), 0);

  return {
    count: items.length,
    buyCount,
    sellCount,
    turnover: Number(turnover.toFixed(2)),
    symbols: [...new Set(items.map((item) => item.code).filter(Boolean))]
  };
}
