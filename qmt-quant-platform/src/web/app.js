let state = {
  selectedSymbol: "",
  selectedPresetId: "",
  maxPositionPercent: 30,
  bootstrap: null,
  analysis: null,
  strategy: null
};

function formatMoney(value) {
  return Number(value || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
}

async function readJson(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {})
    },
    body: options.body
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.error?.message || "request failed");
  }
  return payload;
}

function setAnalysisStatus(message, isError = false) {
  const status = document.getElementById("analysis-status");
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

function describeMarketData(marketData) {
  if (!marketData) {
    return "行情源未知";
  }

  const freshness = marketData.realtime ? "实时行情" : "日线/非实时行情";
  return `${String(marketData.source || "unknown").toUpperCase()} ${freshness}，数据日期 ${marketData.asOf || "--"}`;
}

function selectedPreset() {
  return state.bootstrap.strategyPresets.find((item) => item.id === state.selectedPresetId) ||
    state.bootstrap.strategyPresets[0];
}

function renderWatchlist() {
  const container = document.getElementById("watchlist");
  container.innerHTML = state.bootstrap.watchlist.map((item) => `
    <button class="${item.symbol === state.selectedSymbol ? "is-active" : ""}" type="button" data-symbol="${item.symbol}">
      ${item.name}
    </button>
  `).join("");
}

function renderAccount() {
  const { qmt, account } = state.bootstrap;
  document.getElementById("qmt-status-code").textContent = qmt.status.code;
  document.getElementById("qmt-status-message").textContent = qmt.status.message;
  document.getElementById("qmt-mode").textContent = qmt.mode;
  document.getElementById("qmt-install-path").textContent = qmt.installPath;
  document.getElementById("account-mode").textContent = account.mode;
  document.getElementById("account-total").textContent = `${formatMoney(account.totalAsset)} 元`;
  document.getElementById("account-cash").textContent = `${formatMoney(account.cash)} 元`;
  document.getElementById("account-market-value").textContent = `${formatMoney(account.marketValue)} 元`;
  document.getElementById("market-data-note").textContent = describeMarketData(state.bootstrap.marketData);
}

function renderAnalysis() {
  const item = state.bootstrap.watchlist.find((entry) => entry.symbol === state.selectedSymbol);
  const plan = state.analysis;
  document.getElementById("stock-query").value = state.selectedSymbol;
  document.getElementById("analysis-label").textContent = plan.technicalLabel;
  document.getElementById("analysis-name").textContent = `${item.name} (${item.symbol})`;
  document.getElementById("analysis-sector").textContent = item.sector;
  document.getElementById("technical-score").textContent = plan.technicalScore.toFixed(1);
  document.getElementById("latest-close").textContent = `${plan.latestClose.toFixed(2)} 元`;
  document.getElementById("trend-state").textContent = plan.trend.state;
  document.getElementById("rsi").textContent = plan.trend.rsi.toFixed(1);
  document.getElementById("volume-ratio").textContent = plan.trend.volumeRatio.toFixed(2);
  document.getElementById("trade-plan").innerHTML = [
    `回踩买点：${plan.buyPlan.primaryEntry.toFixed(2)} 元`,
    `突破买点：${plan.buyPlan.breakoutEntry.toFixed(2)} 元`,
    `止损位：${plan.risk.stopLoss.toFixed(2)} 元`,
    `第一目标：${plan.targets.firstTarget.toFixed(2)} 元`,
    plan.executionSummary
  ].map((line) => `<li>${line}</li>`).join("");
  document.getElementById("levels").innerHTML = [
    ...plan.levels.support.map((level) => `${level.label}：${level.price.toFixed(2)} 元`),
    ...plan.levels.resistance.map((level) => `${level.label}：${level.price.toFixed(2)} 元`),
    `失效位：${plan.levels.invalidation.toFixed(2)} 元`
  ].map((line) => `<li>${line}</li>`).join("");
}

function renderStrategy() {
  const select = document.getElementById("strategy-select");
  if (!select.options.length) {
    select.innerHTML = state.bootstrap.strategyPresets.map((item) => `
      <option value="${item.id}">${item.name}</option>
    `).join("");
  }
  select.value = state.selectedPresetId;
  const preset = selectedPreset();
  document.getElementById("strategy-action").textContent = state.strategy.action;
  document.getElementById("strategy-name").textContent = preset.name;
  document.getElementById("strategy-description").textContent = preset.description;
  document.getElementById("strategy-reasons").innerHTML = state.strategy.reasons
    .map((line) => `<li>${line}</li>`)
    .join("");
  document.getElementById("max-position-output").textContent = `${state.maxPositionPercent}%`;
}

function render() {
  renderWatchlist();
  renderAccount();
  renderAnalysis();
  renderStrategy();
}

async function loadSymbol(symbol) {
  setAnalysisStatus("正在生成技术分析...");
  const payload = await readJson(`/api/analyze?symbol=${encodeURIComponent(symbol)}`);
  state.selectedSymbol = payload.item.symbol;
  state.analysis = payload.technicalPlan;
  state.strategy = payload.strategy;
  state.bootstrap.marketData = payload.marketData;
  render();
  setAnalysisStatus(`已更新 ${payload.item.name} (${payload.item.symbol})：${describeMarketData(payload.marketData)}。`);
}

async function init() {
  const bootstrap = await readJson("/api/bootstrap");
  state = {
    ...state,
    bootstrap,
    selectedSymbol: bootstrap.selectedSymbol,
    selectedPresetId: bootstrap.strategyPresets[0].id,
    analysis: bootstrap.technicalPlan,
    strategy: bootstrap.strategy
  };
  render();
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-symbol]");
  if (button) {
    try {
      await loadSymbol(button.getAttribute("data-symbol"));
    } catch (error) {
      setAnalysisStatus(error.message, true);
    }
  }

  if (event.target.id === "preview-order") {
    const result = await readJson("/api/order/preview", {
      method: "POST",
      body: JSON.stringify({
        symbol: state.selectedSymbol,
        action: state.strategy.action,
        maxPositionPercent: state.maxPositionPercent
      })
    });
    document.getElementById("order-preview").textContent = `${result.code}：${result.message}`;
  }
});

document.getElementById("stock-search").addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = document.getElementById("stock-query").value.trim();
  if (!query) {
    setAnalysisStatus("请输入股票代码或名称。", true);
    return;
  }

  try {
    await loadSymbol(query);
  } catch (error) {
    setAnalysisStatus(error.message, true);
  }
});

document.addEventListener("input", (event) => {
  if (event.target.id === "max-position") {
    state.maxPositionPercent = Number(event.target.value);
    renderStrategy();
  }
});

document.addEventListener("change", (event) => {
  if (event.target.id === "strategy-select") {
    state.selectedPresetId = event.target.value;
    renderStrategy();
  }
});

init().catch((error) => {
  document.body.innerHTML = `<pre>平台启动失败：${error.message}</pre>`;
});
