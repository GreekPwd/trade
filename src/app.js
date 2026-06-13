import { buildTechnicalTradePlan } from "./analysis-browser.js";
import {
  buildAlertFingerprint,
  filterAlertsForDelivery,
  summarizeAlertLog
} from "./alerting-state.js";
import { derivePositionAdvice } from "./qmt-analysis.js";
import {
  buildAlertMessagePayload,
  detectImportantPositionAlerts
} from "./qmt-alerts.js";
import { buildQmtReviewReport } from "./qmt-report.js";
import {
  countHighPriorityPositions,
  filterQmtPositions
} from "./qmt-terminal.js";
import {
  fetchDailyStock,
  fetchFeishuConfig,
  fetchQmtConfig,
  fetchQmtPositions,
  fetchTrendCandidates,
  importStockListFromFile,
  saveFeishuConfig,
  saveQmtConfig,
  sendFeishuMessage,
  searchStocks
} from "./market-data.js";
import {
  blendCandidateScore,
  buildPositionPlan,
  classifyMarketRegime,
  rankCandidateSelections,
  rankCandidates
} from "./model.js";
import {
  candleMap,
  candidates,
  checklistItems,
  marketInputs,
  playbooks,
  styleProfiles
} from "./data.js";

let analysisChart;
let candleSeries;
let ema10Series;
let ema20Series;
let analysisPriceLines = [];
let qmtRefreshTimer = null;
let analyzeDebounceTimer = null;
const SCREENER_MARKET_CAP_THRESHOLD = 15_000_000_000;

function chartApi() {
  if (!globalThis.LightweightCharts) {
    throw new Error("LightweightCharts is not available on window");
  }

  return globalThis.LightweightCharts;
}

const state = {
  marketInputs: { ...marketInputs },
  activeStyle: "trend",
  weights: { ...styleProfiles.trend.weights },
  positionInputs: {
    capital: 500000,
    riskPercent: 1,
    stopLossPercent: 5.8,
    conviction: styleProfiles.trend.conviction
  },
  selectedCandidateName: candidates[0].name,
  activeSection: "technical",
  qmtTerminalFilter: "all",
  sidebarOpen: false,
  selectedResearchSymbol: "",
  researchQuery: "",
  researchSuggestions: [],
  researchStocks: [],
  marketScreenerStocks: [],
  liveCandidateData: new Map(),
  qmtPositions: [],
  qmtConfig: {
    accountId: "",
    accountType: "stock",
    userdataDir: "",
    pythonPath: ""
  },
  feishuConfig: {
    webhookUrl: "",
    secret: "",
    keyword: "",
    enabled: false,
    autoAlertEnabled: false,
    minimumSeverity: "high",
    cooldownMinutes: 30
  },
  qmtAutoRefresh: false,
  qmtRefreshIntervalSec: 60,
  sentAlertState: new Map(),
  alertLog: [],
  isResearchLoading: false,
  researchMessage: "当前技术分析面板默认展示候选池中的已选个股。",
  checklist: new Set()
};

function formatNumber(value) {
  return new Intl.NumberFormat("zh-CN").format(Math.round(value));
}

function formatWan(value) {
  return `${(value / 10000).toFixed(1)}万`;
}

function formatSigned(value, digits = 2) {
  const number = Number(value || 0);
  const sign = number > 0 ? "+" : "";
  return `${sign}${number.toFixed(digits)}`;
}

function buildQmtSummary() {
  if (!state.qmtPositions.length) {
    return {
      title: "持仓诊断",
      text: "加载 QMT 持仓后，这里会汇总浮盈浮亏、技术动作和风险提示。"
    };
  }

  const enriched = state.qmtPositions.map((position) => {
    const stock = state.researchStocks.find((item) => item.symbol === position.symbol);
    const advice = derivePositionAdvice({
      ...position,
      analysis: stock?.analysis || null
    });
    return {
      ...position,
      analysis: stock?.analysis || null,
      advice
    };
  });
  const weakCount = enriched.filter((item) => item.analysis?.actionPlan.actionLabel === "等待修复" || item.riskTag === "弱势持仓").length;
  const breakCount = enriched.filter((item) => item.analysis?.actionPlan.actionLabel === "可突破跟随").length;
  const lowAbsorbCount = enriched.filter((item) => item.analysis?.actionPlan.actionLabel === "可低吸").length;
  const totalFloatProfit = enriched.reduce((sum, item) => sum + Number(item.floatProfit || 0), 0);
  const urgentCount = enriched.filter((item) => item.advice.priorityScore >= 80).length;

  return {
    title: `持仓诊断：${enriched.length} 只`,
    text: `当前浮盈浮亏合计 ${formatSigned(totalFloatProfit, 0)} 元；其中 ${urgentCount} 只需要优先处理，${weakCount} 只偏弱需防守，${breakCount} 只处于可突破跟随，${lowAbsorbCount} 只接近可低吸区域。`
  };
}

function buildEnrichedQmtPositions() {
  return state.qmtPositions.map((position) => {
    const stock = state.researchStocks.find((item) => item.symbol === position.symbol);
    const analysis = stock?.analysis || null;
    const advice = derivePositionAdvice({
      ...position,
      analysis
    });

    return {
      ...position,
      analysis,
      advice
    };
  });
}

function getFocusedQmtPosition(enrichedPositions) {
  if (!enrichedPositions.length) {
    return null;
  }

  return (
    enrichedPositions.find((item) => item.symbol === state.selectedResearchSymbol) ||
    enrichedPositions[0]
  );
}

function findExistingStockRecord(query) {
  const safeQuery = String(query || "").trim().toUpperCase();

  const researchMatch = state.researchStocks.find((item) =>
    item.symbol.toUpperCase() === safeQuery || item.name.toUpperCase() === safeQuery
  );

  if (researchMatch) {
    return {
      symbol: researchMatch.symbol,
      name: researchMatch.name,
      market: researchMatch.market,
      latestClose: researchMatch.latestClose,
      asOfDate: researchMatch.asOfDate,
      quoteTime: researchMatch.quoteTime,
      fetchedAt: researchMatch.fetchedAt,
      candles: researchMatch.candles,
      analysis: researchMatch.analysis
    };
  }

  const screenerMatch = state.marketScreenerStocks.find((item) =>
    item.symbol.toUpperCase() === safeQuery || item.name.toUpperCase() === safeQuery
  );

  if (screenerMatch?.analysis && screenerMatch?.candles?.length) {
    return {
      symbol: screenerMatch.symbol,
      name: screenerMatch.name,
      market: screenerMatch.market,
      latestClose: screenerMatch.latestClose,
      asOfDate: screenerMatch.asOfDate,
      quoteTime: screenerMatch.quoteTime,
      fetchedAt: screenerMatch.fetchedAt,
      candles: screenerMatch.candles,
      analysis: screenerMatch.analysis
    };
  }

  return null;
}

async function maybeSendFeishuAutoAlerts(previousPositions, currentPositions) {
  if (!state.feishuConfig.enabled || !state.feishuConfig.autoAlertEnabled) {
    return;
  }

  const alerts = detectImportantPositionAlerts(previousPositions, currentPositions);
  const now = Date.now();
  const filtered = filterAlertsForDelivery({
    alerts,
    sentState: state.sentAlertState,
    now,
    cooldownMs: state.feishuConfig.cooldownMinutes * 60 * 1000,
    minimumSeverity: state.feishuConfig.minimumSeverity
  });

  if (!filtered.deliverable.length) {
    return;
  }

  const payload = buildAlertMessagePayload(filtered.deliverable);
  await sendFeishuMessage(payload);

  for (const alert of filtered.deliverable) {
    const fingerprint = alert.fingerprint || buildAlertFingerprint(alert);
    state.sentAlertState.set(fingerprint, now);
    state.alertLog.unshift({
      time: now,
      symbol: alert.symbol,
      name: alert.name,
      severity: alert.severity,
      adviceLabel: alert.adviceLabel,
      reason: alert.reason
    });
  }

  state.alertLog = state.alertLog.slice(0, 50);
}

function selectCandidate(name) {
  state.selectedCandidateName = name;
  state.selectedResearchSymbol = "";
  refreshCandidateLiveData(name, { silent: true, forceRefresh: true });
}

function selectResearchSymbol(symbol) {
  state.selectedResearchSymbol = symbol;
}

function scheduleAutoAnalyze(query) {
  if (analyzeDebounceTimer) {
    clearTimeout(analyzeDebounceTimer);
    analyzeDebounceTimer = null;
  }

  const safeQuery = String(query || "").trim();

  if (!safeQuery) {
    return;
  }

  analyzeDebounceTimer = setTimeout(() => {
    analyzeSingleStock(safeQuery, { forceRefresh: true });
  }, 600);
}

function formatRefreshTime(value) {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function buildRefreshMeta(source) {
  const refreshTime = formatRefreshTime(source?.fetchedAt || source?.quoteTime);

  return refreshTime ? `本次刷新 ${refreshTime}` : "本地样例数据";
}

function setActiveSection(section) {
  state.activeSection = section;
}

function setSidebarOpen(open) {
  state.sidebarOpen = open;
}

function getSelectedCandidate(rankedCandidates) {
  return (
    rankedCandidates.find((candidate) => candidate.name === state.selectedCandidateName) ||
    rankedCandidates[0]
  );
}

function renderStyleSwitch() {
  const container = document.getElementById("style-switch");

  container.innerHTML = Object.entries(styleProfiles)
    .map(([key, profile]) => {
      const active = key === state.activeStyle ? "is-active" : "";

      return `
        <button class="style-pill ${active}" type="button" data-style="${key}">
          <strong>${profile.label}</strong>
          <span>${profile.headline}</span>
        </button>
      `;
    })
    .join("");
}

function renderWeightControls() {
  const container = document.getElementById("weight-controls");
  const labels = {
    theme: "主线强度",
    volumePrice: "量价结构",
    earnings: "业绩质量",
    chips: "筹码状态",
    catalyst: "催化剂"
  };

  container.innerHTML = Object.entries(labels)
    .map(([key, label]) => {
      const value = state.weights[key];

      return `
        <div class="control-block">
          <label for="weight-${key}">${label}</label>
          <output id="weight-${key}-output">${value}</output>
          <input id="weight-${key}" data-weight="${key}" type="range" min="5" max="40" step="1" value="${value}">
        </div>
      `;
    })
    .join("");
}

function renderCandidateTable(rankedCandidates, selectedCandidate) {
  const container = document.getElementById("candidate-table");

  container.innerHTML = rankedCandidates
    .map((candidate, index) => {
      const selected = candidate.name === selectedCandidate.name ? "is-selected" : "";

      return `
        <button class="candidate-row ${selected}" type="button" data-candidate="${candidate.name}">
          <span class="candidate-rank">#${index + 1}</span>
          <span class="candidate-name">
            <strong>${candidate.name}</strong>
            <small>${candidate.sector} / ${candidate.technicalLabel}</small>
          </span>
          <span>${candidate.combinedScore.toFixed(1)}</span>
          <span class="candidate-score-stack">
            <small>模型 ${candidate.score.toFixed(1)}</small>
            <small>技术 ${candidate.technicalScore.toFixed(1)}</small>
          </span>
          <span>${candidate.price.toFixed(2)} 元</span>
        </button>
      `;
    })
    .join("");
}

function renderChecklist() {
  const container = document.getElementById("checklist-list");

  container.innerHTML = checklistItems
    .map((item, index) => {
      const checked = state.checklist.has(index) ? "checked" : "";

      return `
        <label class="check-item">
          <input type="checkbox" data-check="${index}" ${checked}>
          <span>${item}</span>
        </label>
      `;
    })
    .join("");

  document.getElementById("checklist-score").textContent =
    `完成度 ${state.checklist.size} / ${checklistItems.length}`;
}

function getScreenTechnicalScore(item) {
  return item.analysis?.technicalScore ?? item.technicalScore ?? 0;
}

function getScreenTrendState(item) {
  return item.analysis?.trend?.state || item.technicalLabel;
}

function renderCompactScreenItem(item) {
  const score = getScreenTechnicalScore(item);
  const trendState = getScreenTrendState(item);

  return `
    <div class="screen-compact-item">
      <button class="screen-compact-card" type="button" data-screen-symbol="${item.symbol}">
        <span>
          <strong>${item.name}</strong>
          <small>${item.symbol} / ${trendState}</small>
        </span>
        <span class="screen-score">${score.toFixed(1)}</span>
      </button>
      <button class="screen-compact-add" type="button" data-add-watch="${item.symbol}">+</button>
    </div>
  `;
}

function renderDetailedScreenItem(item) {
  const score = getScreenTechnicalScore(item);
  const trendState = getScreenTrendState(item);

  return `
    <div class="screen-item">
      <button class="watchlist-item screen-card" type="button" data-screen-symbol="${item.symbol}">
        <strong>${item.name} (${item.symbol})</strong>
        <small>技术分 ${score.toFixed(1)} / 成交额排名 ${item.turnoverRank} / 市值 ${(item.marketCap / 100000000).toFixed(0)} 亿 / ${buildRefreshMeta(item)}</small>
        <small>${trendState}</small>
        <div class="screen-metrics">
          <span>RSI ${item.analysis?.trend?.rsi?.toFixed?.(1) || "--"}</span>
          <span>量能比 ${item.analysis?.trend?.volumeRatio?.toFixed?.(2) || "--"}</span>
          <span>买点 ${item.analysis?.buyPlan?.primaryEntry?.toFixed?.(2) || "--"}</span>
        </div>
        <div class="screen-evidence">
          ${(item.analysis?.trendEvidence?.slice(0, 2) || ["多头趋势补充中。"])
            .map((evidence) => `<span>${evidence}</span>`)
            .join("")}
        </div>
      </button>
      <button class="screen-add-button" type="button" data-add-watch="${item.symbol}">加入观察池</button>
    </div>
  `;
}

function renderResearchPanel() {
  const status = document.getElementById("research-status");
  const feedback = document.getElementById("research-feedback");
  const suggestions = document.getElementById("stock-suggestions");
  const watchlist = document.getElementById("stock-watchlist");
  const watchlistCount = document.getElementById("watchlist-count");
  const marketScreenerList = document.getElementById("market-screener-list");
  const marketScreenerSummary = document.getElementById("market-screener-summary");
  const marketScreenerMarketList = document.getElementById("market-screener-market-list");
  const marketScreenerMarketSummary = document.getElementById("market-screener-market-summary");
  const qmtCount = document.getElementById("qmt-position-count");
  const qmtList = document.getElementById("qmt-position-list");
  const qmtSummary = buildQmtSummary();
  const report = buildQmtReviewReport(buildEnrichedQmtPositions());
  const queryInput = document.getElementById("stock-query");
  const analyzeButton = document.getElementById("stock-analyze-button");
  const accountIdInput = document.getElementById("qmt-account-id");
  const accountTypeInput = document.getElementById("qmt-account-type");
  const userdataDirInput = document.getElementById("qmt-userdata-dir");
  const pythonPathInput = document.getElementById("qmt-python-path");
  const autoRefreshInput = document.getElementById("qmt-auto-refresh");
  const refreshIntervalInput = document.getElementById("qmt-refresh-interval");
  const feishuWebhookInput = document.getElementById("feishu-webhook-url");
  const feishuSecretInput = document.getElementById("feishu-secret");
  const feishuKeywordInput = document.getElementById("feishu-keyword");
  const feishuEnabledInput = document.getElementById("feishu-enabled");
  const feishuAutoAlertInput = document.getElementById("feishu-auto-alert-enabled");
  const feishuMinimumSeverityInput = document.getElementById("feishu-minimum-severity");
  const feishuCooldownInput = document.getElementById("feishu-cooldown-minutes");
  const alertLog = summarizeAlertLog(state.alertLog);
  const focusedQmt = getFocusedQmtPosition(buildEnrichedQmtPositions());

  queryInput.value = state.researchQuery;
  analyzeButton.disabled = state.isResearchLoading;
  status.textContent = state.isResearchLoading ? "正在拉取日线并生成分析..." : "支持输入代码、名称或导入列表";
  feedback.textContent = state.researchMessage;
  watchlistCount.textContent = `${state.researchStocks.length} 只`;
  const screenerRefresh = buildRefreshMeta(state.marketScreenerStocks[0]);
  marketScreenerSummary.textContent = state.marketScreenerStocks.length
    ? `${state.marketScreenerStocks.length} 只 / ${screenerRefresh}`
    : "成交量前100 / 多头趋势 / 市值>150亿";
  marketScreenerMarketSummary.textContent = state.marketScreenerStocks.length
    ? `成交量前100 / 多头趋势 / 市值>150亿 / ${state.marketScreenerStocks.length} 只 / ${screenerRefresh}`
    : marketScreenerSummary.textContent;
  qmtCount.textContent = `${state.qmtPositions.length} 只`;
  accountIdInput.value = state.qmtConfig.accountId;
  accountTypeInput.value = state.qmtConfig.accountType;
  userdataDirInput.value = state.qmtConfig.userdataDir;
  pythonPathInput.value = state.qmtConfig.pythonPath;
  autoRefreshInput.checked = state.qmtAutoRefresh;
  refreshIntervalInput.value = String(state.qmtRefreshIntervalSec);
  feishuWebhookInput.value = state.feishuConfig.webhookUrl;
  feishuSecretInput.value = state.feishuConfig.secret;
  feishuKeywordInput.value = state.feishuConfig.keyword;
  feishuEnabledInput.checked = state.feishuConfig.enabled;
  feishuAutoAlertInput.checked = state.feishuConfig.autoAlertEnabled;
  feishuMinimumSeverityInput.value = state.feishuConfig.minimumSeverity;
  feishuCooldownInput.value = String(state.feishuConfig.cooldownMinutes);

  suggestions.innerHTML = state.researchSuggestions
    .map((item) => `
      <button class="suggestion-item" type="button" data-suggestion="${item.symbol}">
        <strong>${item.name}</strong>
        <small>${item.symbol} / ${item.market}</small>
      </button>
    `)
    .join("");

  watchlist.innerHTML = state.researchStocks.length
    ? state.researchStocks
      .map((item) => {
        const selected = item.symbol === state.selectedResearchSymbol ? "is-selected" : "";

        return `
          <button class="watchlist-item ${selected}" type="button" data-research="${item.symbol}">
            <strong>${item.name} (${item.symbol})</strong>
            <small>${item.analysis.trend.state} / 技术分 ${item.analysis.technicalScore.toFixed(1)} / ${item.analysis.actionPlan.actionLabel}</small>
          </button>
        `;
      })
      .join("")
    : '<p class="candidate-guidance">尚未导入或分析个股，当前仍使用样例池驱动技术分析面板。</p>';

  const compactScreenerMarkup = state.marketScreenerStocks.length
    ? state.marketScreenerStocks
      .map(renderCompactScreenItem)
      .join("")
    : '<p class="candidate-guidance">正在准备符合“成交量前100 + 多头趋势 + 市值>150亿”的股票列表。</p>';
  const detailedScreenerMarkup = state.marketScreenerStocks.length
    ? state.marketScreenerStocks
      .map(renderDetailedScreenItem)
      .join("")
    : '<p class="candidate-guidance">正在准备符合“成交量前100 + 多头趋势 + 市值>150亿”的股票列表。</p>';

  marketScreenerList.innerHTML = compactScreenerMarkup;
  marketScreenerMarketList.innerHTML = detailedScreenerMarkup;

  const enrichedPositions = buildEnrichedQmtPositions();
  const filteredQmtPositions = filterQmtPositions(enrichedPositions, state.qmtTerminalFilter);
  const highPriorityCount = countHighPriorityPositions(enrichedPositions);

  qmtList.innerHTML = enrichedPositions.length
    ? [...enrichedPositions]
      .map((item) => {
        const actionLabel = item.analysis?.actionPlan?.actionLabel || "待分析";

        return {
          html: `
        <button class="position-item" type="button" data-qmt-symbol="${item.symbol}">
          <strong>${item.name || item.symbol}</strong>
          <div class="position-meta">
            <span>${item.symbol}</span>
            <span>持仓 ${item.volume} 股</span>
            <span>可用 ${item.availableVolume} 股</span>
            <span>成本 ${item.avgPrice.toFixed(2)} 元</span>
            <span>现价 ${item.lastPrice == null ? "--" : `${item.lastPrice.toFixed(2)} 元`}</span>
            <span>浮盈 ${item.floatProfit == null ? "--" : `${formatSigned(item.floatProfit, 0)} 元`}</span>
            <span>收益率 ${item.profitPercent == null ? "--" : `${formatSigned(item.profitPercent, 2)}%`}</span>
            <span class="position-badge">${item.riskTag}</span>
            <span class="position-badge">${actionLabel}</span>
            <span class="position-badge priority-badge">${item.advice.adviceLabel}</span>
          </div>
          <small>${item.advice.note}</small>
        </button>
      `,
          priorityScore: item.advice.priorityScore
        };
      })
      .sort((left, right) => right.priorityScore - left.priorityScore)
      .map((item) => item.html)
      .join("")
    : '<p class="candidate-guidance">尚未加载 QMT 持仓，配置完成后可一键拉取。</p>';

  document.getElementById("qmt-summary-title").textContent = qmtSummary.title;
  document.getElementById("qmt-summary-text").textContent = qmtSummary.text;
  document.getElementById("qmt-report-summary").textContent = report.summary;
  document.getElementById("qmt-report-sections").innerHTML = report.sections
    .map((section) => `
      <div class="qmt-report-section">
        <h4>${section.title}</h4>
        <ul>
          ${(section.items.length ? section.items : ["- 无"])
            .map((item) => `<li>${item.replace(/^- /, "")}</li>`)
            .join("")}
        </ul>
      </div>
    `)
    .join("");
  document.getElementById("alert-log-summary").textContent = alertLog.summary;
  document.getElementById("alert-log-items").innerHTML = alertLog.items.length
    ? `<div class="qmt-report-section"><ul>${alertLog.items.map((item) => `<li>${item}</li>`).join("")}</ul></div>`
    : '<div class="qmt-report-section"><ul><li>暂无提醒日志</li></ul></div>';

  document.getElementById("qmt-position-count-secondary").textContent = `${filteredQmtPositions.length} / ${enrichedPositions.length} 只`;
  document.querySelectorAll(".qmt-filter-chip").forEach((node) => {
    node.classList.toggle("is-active", node.getAttribute("data-qmt-filter") === state.qmtTerminalFilter);
  });
  document.getElementById("qmt-terminal-list").innerHTML = filteredQmtPositions.length
    ? [...filteredQmtPositions]
      .sort((left, right) => right.advice.priorityScore - left.advice.priorityScore)
      .map((item) => `
        <button class="watchlist-item ${focusedQmt?.symbol === item.symbol ? "is-selected" : ""}" type="button" data-qmt-symbol="${item.symbol}">
          <strong>${item.name || item.symbol}</strong>
          <small>${item.advice.adviceLabel} / ${item.analysis?.actionPlan?.actionLabel || "待分析"} / 收益率 ${item.profitPercent == null ? "--" : `${formatSigned(item.profitPercent, 2)}%`}</small>
        </button>
      `)
      .join("")
    : '<p class="candidate-guidance">当前筛选条件下暂无持仓。</p>';

  document.getElementById("qmt-terminal-title").textContent = focusedQmt
    ? `${focusedQmt.name || focusedQmt.symbol} 持仓终端`
    : "持仓终端";
  document.getElementById("qmt-terminal-badge").textContent = focusedQmt
    ? focusedQmt.advice.adviceLabel
    : "等待加载";
  document.getElementById("qmt-terminal-volume").textContent = focusedQmt ? `${focusedQmt.volume} 股` : "--";
  document.getElementById("qmt-terminal-available").textContent = focusedQmt ? `${focusedQmt.availableVolume} 股` : "--";
  document.getElementById("qmt-terminal-cost").textContent = focusedQmt ? `${focusedQmt.avgPrice.toFixed(2)} 元` : "--";
  document.getElementById("qmt-terminal-profit").textContent = focusedQmt
    ? `${focusedQmt.lastPrice == null ? "--" : `${focusedQmt.lastPrice.toFixed(2)} 元`} / ${focusedQmt.profitPercent == null ? "--" : `${formatSigned(focusedQmt.profitPercent, 2)}%`}`
    : "--";
  document.getElementById("qmt-terminal-advice").textContent = focusedQmt
    ? focusedQmt.advice.adviceLabel
    : "等待加载";
  document.getElementById("qmt-terminal-notes").innerHTML = focusedQmt
    ? [
      focusedQmt.advice.note,
      `技术动作：${focusedQmt.analysis?.actionPlan?.actionLabel || "待分析"}`,
      `支撑 / 压力：${focusedQmt.analysis?.levels?.support?.[0]?.price?.toFixed?.(2) || "--"} / ${focusedQmt.analysis?.levels?.resistance?.[0]?.price?.toFixed?.(2) || "--"}`
    ].map((item) => `<li>${item}</li>`).join("")
    : "<li>加载持仓后显示终端建议。</li>";
  document.getElementById("qmt-terminal-alerts").innerHTML = focusedQmt
    ? state.alertLog
      .filter((item) => item.symbol === focusedQmt.symbol)
      .slice(0, 3)
      .map((item) => `<li>${item.reason}</li>`)
      .join("") || "<li>该持仓暂无提醒记录。</li>"
    : "<li>等待持仓数据。</li>";
}

function readQmtConfigFromForm() {
  return {
    accountId: document.getElementById("qmt-account-id").value,
    accountType: document.getElementById("qmt-account-type").value,
    userdataDir: document.getElementById("qmt-userdata-dir").value,
    pythonPath: document.getElementById("qmt-python-path").value
  };
}

function readFeishuConfigFromForm() {
  return {
    webhookUrl: document.getElementById("feishu-webhook-url").value,
    secret: document.getElementById("feishu-secret").value,
    keyword: document.getElementById("feishu-keyword").value,
    enabled: document.getElementById("feishu-enabled").checked,
    autoAlertEnabled: document.getElementById("feishu-auto-alert-enabled").checked,
    minimumSeverity: document.getElementById("feishu-minimum-severity").value,
    cooldownMinutes: Number(document.getElementById("feishu-cooldown-minutes").value || 30)
  };
}

function syncQmtAutoRefresh() {
  if (qmtRefreshTimer) {
    clearInterval(qmtRefreshTimer);
    qmtRefreshTimer = null;
  }

  if (!state.qmtAutoRefresh) {
    return;
  }

  qmtRefreshTimer = setInterval(() => {
    loadQmtPositions({ silent: true });
  }, Math.max(state.qmtRefreshIntervalSec, 10) * 1000);
}

function ensureAnalysisChart() {
  const container = document.getElementById("analysis-chart");

  if (!container || analysisChart) {
    return;
  }

  const {
    createChart,
    CandlestickSeries,
    LineSeries
  } = chartApi();

  analysisChart = createChart(container, {
    autoSize: true,
    height: 360,
    layout: {
      attributionLogo: true,
      background: { color: "#f7f1e4" },
      textColor: "#2c261f",
      fontFamily: "\"Microsoft YaHei\", \"PingFang SC\", sans-serif"
    },
    grid: {
      vertLines: { color: "rgba(19, 19, 19, 0.08)" },
      horzLines: { color: "rgba(19, 19, 19, 0.08)" }
    },
    rightPriceScale: {
      borderColor: "rgba(19, 19, 19, 0.18)"
    },
    timeScale: {
      borderColor: "rgba(19, 19, 19, 0.18)"
    }
  });

  candleSeries = analysisChart.addSeries(CandlestickSeries, {
    upColor: "#c24731",
    downColor: "#1d6f74",
    borderUpColor: "#c24731",
    borderDownColor: "#1d6f74",
    wickUpColor: "#c24731",
    wickDownColor: "#1d6f74"
  });

  ema10Series = analysisChart.addSeries(LineSeries, {
    color: "#aa7a2f",
    lineWidth: 2,
    priceLineVisible: false,
    lastValueVisible: false
  });

  ema20Series = analysisChart.addSeries(LineSeries, {
    color: "#2b4f81",
    lineWidth: 2,
    priceLineVisible: false,
    lastValueVisible: false
  });
}

function buildEmaLineData(candles, period) {
  const multiplier = 2 / (period + 1);
  let emaValue = candles[0].close;

  return candles.map((candle, index) => {
    if (index === 0) {
      return { time: candle.time, value: emaValue };
    }

    emaValue = (candle.close - emaValue) * multiplier + emaValue;
    return { time: candle.time, value: Number(emaValue.toFixed(2)) };
  });
}

function getDataAsOf(source) {
  return source?.asOfDate || source?.candles?.at(-1)?.time || "";
}

function renderAnalysisPanel(selectedCandidate) {
  const usingResearch = Boolean(state.selectedResearchSymbol);
  const selectedResearch = usingResearch
    ? state.researchStocks.find((item) => item.symbol === state.selectedResearchSymbol)
    : null;
  const analysisSource = selectedResearch || {
    name: selectedCandidate.name,
    sector: selectedCandidate.sector,
    price: selectedCandidate.price,
    candles: selectedCandidate.candles || candleMap[selectedCandidate.name],
    asOfDate: selectedCandidate.asOfDate,
    quoteTime: selectedCandidate.quoteTime,
    fetchedAt: selectedCandidate.fetchedAt
  };
  const candles = analysisSource.candles;
  const technicalPlan = selectedResearch?.analysis || selectedCandidate.technicalPlan || buildTechnicalTradePlan({
    name: analysisSource.name,
    sector: analysisSource.sector,
    candles
  });
  const asOfDate = getDataAsOf(analysisSource);

  ensureAnalysisChart();

  candleSeries.setData(candles);
  ema10Series.setData(buildEmaLineData(candles, 10));
  ema20Series.setData(buildEmaLineData(candles, 20));

  for (const line of analysisPriceLines) {
    candleSeries.removePriceLine(line);
  }

  analysisPriceLines = [
    candleSeries.createPriceLine({
      price: technicalPlan.buyPlan.primaryEntry,
      color: "#aa7a2f",
      lineWidth: 2,
      lineStyle: 2,
      axisLabelVisible: true,
      title: "回踩买点"
    }),
    candleSeries.createPriceLine({
      price: technicalPlan.risk.stopLoss,
      color: "#c24731",
      lineWidth: 2,
      lineStyle: 2,
      axisLabelVisible: true,
      title: "止损"
    }),
    candleSeries.createPriceLine({
      price: technicalPlan.targets.firstTarget,
      color: "#1d6f74",
      lineWidth: 2,
      lineStyle: 2,
      axisLabelVisible: true,
      title: "第一止盈"
    })
  ];

  analysisChart.timeScale().fitContent();

  document.getElementById("analysis-stock-name").textContent =
    `${technicalPlan.name} 技术图谱${asOfDate ? `（截至 ${asOfDate}）` : ""}`;
  document.getElementById("analysis-asof").textContent =
    asOfDate ? `行情日期 ${asOfDate} / ${buildRefreshMeta(analysisSource)}` : buildRefreshMeta(analysisSource);
  document.getElementById("analysis-trend-state").textContent = technicalPlan.trend.state;
  document.getElementById("analysis-close").textContent = `${technicalPlan.latestClose.toFixed(2)} 元`;
  document.getElementById("analysis-rsi").textContent = technicalPlan.trend.rsi.toFixed(1);
  document.getElementById("analysis-atr").textContent = technicalPlan.risk.atr.toFixed(2);
  document.getElementById("analysis-volume-ratio").textContent = technicalPlan.trend.volumeRatio.toFixed(2);

  document.getElementById("analysis-reasons").innerHTML = technicalPlan.reasons
    .map((item) => `<li>${item}</li>`)
    .join("");

  document.getElementById("analysis-levels").innerHTML = [
    asOfDate ? `行情日期：${asOfDate}，最新价 ${technicalPlan.latestClose.toFixed(2)} 元。` : "",
    `回踩买点：${technicalPlan.buyPlan.primaryEntry.toFixed(2)} 元附近，重点看承接是否稳定。`,
    `突破买点：${technicalPlan.buyPlan.breakoutEntry.toFixed(2)} 元上方放量跟随，不抢无量脉冲。`,
    `止损位：${technicalPlan.risk.stopLoss.toFixed(2)} 元，跌破且量能不修复就执行纪律。`,
    `第一止盈：${technicalPlan.targets.firstTarget.toFixed(2)} 元；第二止盈：${technicalPlan.targets.secondTarget.toFixed(2)} 元。`,
    `失效条件：跌破 ${technicalPlan.risk.invalidation.toFixed(2)} 元或动能指标继续走弱。`
  ].filter(Boolean).map((item) => `<li>${item}</li>`).join("");

  document.getElementById("analysis-zones").innerHTML = [
    `${technicalPlan.levels.support[0].label}：${technicalPlan.levels.support[0].price.toFixed(2)} 元`,
    `${technicalPlan.levels.support[1].label}：${technicalPlan.levels.support[1].price.toFixed(2)} 元`,
    `${technicalPlan.levels.resistance[0].label}：${technicalPlan.levels.resistance[0].price.toFixed(2)} 元`,
    `${technicalPlan.levels.resistance[1].label}：${technicalPlan.levels.resistance[1].price.toFixed(2)} 元`
  ].map((item) => `<li>${item}</li>`).join("");

  document.getElementById("analysis-action-label").textContent = technicalPlan.actionPlan.actionLabel;
  document.getElementById("analysis-action-steps").innerHTML = technicalPlan.actionPlan.nextSteps
    .map((item) => `<li>${item}</li>`)
    .join("");

  document.getElementById("analysis-summary").textContent = technicalPlan.executionSummary;
}

function render() {
  const regime = classifyMarketRegime(state.marketInputs);
  const activeProfile = styleProfiles[state.activeStyle];
  const weights = {
    theme: state.weights.theme,
    volumePrice: state.weights.volumePrice,
    earnings: state.weights.earnings,
    chips: state.weights.chips,
    catalyst: state.weights.catalyst
  };
  const weightedCandidates = rankCandidates(candidates, weights);
  const enrichedCandidates = weightedCandidates.map((candidate) => {
    const liveRecord = state.liveCandidateData.get(candidate.name);
    const candles = liveRecord?.candles || candleMap[candidate.name];
    const technicalPlan = buildTechnicalTradePlan({
      name: liveRecord?.name || candidate.name,
      sector: liveRecord?.market || candidate.sector,
      candles
    });

    return {
      ...candidate,
      symbol: liveRecord?.symbol || "",
      market: liveRecord?.market || candidate.sector,
      price: liveRecord?.latestClose ?? candidate.price,
      candles,
      asOfDate: liveRecord?.asOfDate || candles.at(-1)?.time || "",
      quoteTime: liveRecord?.quoteTime || "",
      technicalPlan,
      technicalScore: technicalPlan.technicalScore,
      technicalLabel: technicalPlan.technicalLabel
    };
  });
  const rankedCandidates = rankCandidateSelections(enrichedCandidates, regime.mode);

  if (!state.selectedCandidateName || !rankedCandidates.some((item) => item.name === state.selectedCandidateName)) {
    state.selectedCandidateName = rankedCandidates[0].name;
  }

  const selectedCandidate = getSelectedCandidate(rankedCandidates);
  const setupScore = selectedCandidate.technicalScore;
  const positionPlan = buildPositionPlan({
    ...state.positionInputs,
    entryPrice: selectedCandidate.price,
    marketMode: regime.mode,
    setupScore
  });
  const playbook = playbooks[regime.mode];
  const highPriorityCount = countHighPriorityPositions(buildEnrichedQmtPositions());

  renderStyleSwitch();
  renderWeightControls();
  renderCandidateTable(rankedCandidates, selectedCandidate);
  renderChecklist();
  renderResearchPanel();

  document.querySelectorAll(".workspace-tab").forEach((node) => {
    node.classList.toggle("is-active", node.getAttribute("data-section") === state.activeSection);
  });
  document.getElementById("workspace-sidebar").classList.toggle("is-open", state.sidebarOpen);

  document.querySelectorAll(".workspace-panel").forEach((node) => {
    node.classList.toggle("is-active", node.getAttribute("data-panel") === state.activeSection);
  });

  document.getElementById("hero-mode-pill").textContent = `${regime.mode}模式`;
  document.getElementById("hero-bias-pill").textContent = regime.bias;
  document.getElementById("hero-stock-pill").textContent = `聚焦: ${rankedCandidates[0].name}`;
  document.getElementById("hero-score").textContent = regime.score.toFixed(1);
  document.getElementById("hero-position").textContent = formatWan(positionPlan.positionValue);
  document.getElementById("hero-rhythm").textContent = `${activeProfile.rhythm} / ${rankedCandidates[0].technicalLabel}`;
  document.getElementById("topbar-alert-pill").textContent = state.alertLog[0]?.reason || "暂无提醒";
  document.getElementById("nav-technical-meta").textContent = selectedCandidate.technicalLabel;
  document.getElementById("nav-qmt-meta").textContent = `${state.qmtPositions.length} 只持仓`;
  document.getElementById("nav-qmt-badge").hidden = highPriorityCount <= 0;
  document.getElementById("nav-qmt-badge").textContent = String(highPriorityCount);
  document.getElementById("nav-market-meta").textContent = regime.mode;
  document.getElementById("nav-candidates-meta").textContent = `${rankedCandidates.length} 只候选`;
  document.getElementById("nav-risk-meta").textContent = positionPlan.isProtected ? "当前保护中" : "风险受控";
  document.getElementById("nav-playbook-meta").textContent = playbook.title;
  document.getElementById("nav-technical-badge").hidden = highPriorityCount <= 0;
  document.getElementById("nav-technical-badge").textContent = String(highPriorityCount);

  document.getElementById("regime-mode").textContent = regime.mode;
  document.getElementById("regime-bias").textContent = regime.bias;
  document.getElementById("regime-note").textContent = regime.note;
  document.getElementById("regime-meter").style.width = `${regime.score}%`;

  document.getElementById("table-caption").textContent = `当前模板: ${activeProfile.label}`;
  document.getElementById("candidate-guidance").textContent =
    regime.mode === "防守" && setupScore < 86
      ? `当前是防守环境，且 ${selectedCandidate.name} 的技术 setup 仅 ${setupScore.toFixed(1)} 分，优先空仓等待。`
      : `${selectedCandidate.name} 当前综合优先级 ${selectedCandidate.combinedScore.toFixed(1)}，其中技术 setup 为 ${setupScore.toFixed(1)} 分。`;

  document.getElementById("risk-stock-name").textContent = selectedCandidate.name;
  document.getElementById("risk-stock-meta").textContent =
    `${selectedCandidate.sector} / ${selectedCandidate.price.toFixed(2)} 元`;
  document.getElementById("risk-max-loss").textContent = formatNumber(positionPlan.maxLoss);
  document.getElementById("risk-position-value").textContent = formatWan(positionPlan.positionValue);
  document.getElementById("risk-position-shares").textContent = formatNumber(positionPlan.positionShares);
  document.getElementById("risk-expected-loss").textContent = formatNumber(positionPlan.expectedLoss);
  document.getElementById("risk-add-rule").textContent = positionPlan.addOnRule;
  document.getElementById("risk-reduce-rule").textContent = positionPlan.reduceRule;

  const protectionNode = document.getElementById("risk-protection");
  protectionNode.hidden = !positionPlan.isProtected;
  protectionNode.textContent = positionPlan.protectionMessage;

  document.getElementById("playbook-title").textContent = playbook.title;
  document.getElementById("playbook-rhythm").textContent = `今日节奏: ${playbook.rhythm}`;
  document.getElementById("playbook-actions").innerHTML = playbook.actions
    .map((item) => `<li>${item}</li>`)
    .join("");
  document.getElementById("playbook-avoid").innerHTML = playbook.avoid
    .map((item) => `<li>${item}</li>`)
    .join("");

  renderAnalysisPanel(selectedCandidate);
}

async function analyzeSingleStock(query, options = {}) {
  const safeQuery = String(query || "").trim();
  const forceRefresh = options.forceRefresh !== false;

  if (!safeQuery) {
    state.researchMessage = "请输入 A 股代码或名称后再发起分析。";
    render();
    return;
  }

  state.isResearchLoading = true;
  state.researchQuery = safeQuery;
  state.researchMessage = `正在分析 ${safeQuery} ...`;
  render();

  try {
    const payload = await fetchDailyStock(safeQuery, 160, { forceRefresh });
    const analysis = buildTechnicalTradePlan({
      name: payload.name,
      sector: payload.market || "A股个股",
      candles: payload.candles
    });
    const record = buildResearchRecord(payload, analysis);
    const others = state.researchStocks.filter((item) => item.symbol !== record.symbol);

    state.researchStocks = [record, ...others];
    state.selectedResearchSymbol = record.symbol;
    state.researchSuggestions = [];
    state.researchMessage =
      `${record.name} 已完成分析，行情截至 ${record.asOfDate || "最新可用交易日"}，可查看支撑压力位与操作建议。`;
  } catch (error) {
    const fallbackRecord = findExistingStockRecord(safeQuery);

    if (fallbackRecord) {
      state.researchStocks = [
        buildResearchRecord(fallbackRecord, fallbackRecord.analysis),
        ...state.researchStocks.filter((item) => item.symbol !== fallbackRecord.symbol)
      ];
      state.selectedResearchSymbol = fallbackRecord.symbol;
      state.researchSuggestions = [];
      state.researchMessage =
        `${fallbackRecord.name} 已完成分析，当前使用最近一次可用数据；远端行情暂时不可用。`;
      return;
    }

    state.researchMessage =
      error.code === "STOCK_NOT_FOUND"
        ? `未找到 ${safeQuery} 对应的 A 股标的。`
        : `分析 ${safeQuery} 失败：${error.message}`;
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function loadTrendCandidates(options = {}) {
  const forceRefresh = options.forceRefresh !== false;

  try {
    const payload = await fetchTrendCandidates({ forceRefresh });
    const seedItems = (payload.items || [])
      .filter((item) => Number(item.marketCap) >= SCREENER_MARKET_CAP_THRESHOLD)
      .slice(0, 12)
      .map((item) => ({
        ...item,
        market: "A股",
        latestClose: item.price,
        asOfDate: "",
        quoteTime: "",
        fetchedAt: payload.fetchedAt || new Date().toISOString(),
        candles: [],
        analysis: null,
        technicalScore: 0,
        technicalLabel: "技术趋势待确认"
      }));

    state.marketScreenerStocks = seedItems;
    render();

    const records = [];

    for (const item of seedItems) {
      try {
        const stockPayload = await fetchDailyStock(item.symbol, 220, { forceRefresh });
        const analysis = buildTechnicalTradePlan({
          name: stockPayload.name,
          sector: stockPayload.market || "A股个股",
          candles: stockPayload.candles
        });

        records.push({
          ...item,
          latestClose: stockPayload.latestClose,
          asOfDate: stockPayload.asOfDate || stockPayload.candles.at(-1)?.time || "",
          quoteTime: stockPayload.quoteTime || "",
          fetchedAt: stockPayload.fetchedAt || payload.fetchedAt || "",
          candles: stockPayload.candles,
          market: stockPayload.market || "A股",
          analysis,
          technicalScore: analysis.technicalScore
        });
      } catch {
        records.push(item);
      }
    }

    state.marketScreenerStocks = records
      .filter((item) => !item.analysis || item.analysis.technicalScore >= 80)
      .sort((left, right) => {
        const rightScore = right.analysis?.technicalScore ?? right.technicalScore ?? 0;
        const leftScore = left.analysis?.technicalScore ?? left.technicalScore ?? 0;

        if (rightScore !== leftScore) {
          return rightScore - leftScore;
        }

        return left.turnoverRank - right.turnoverRank;
      })
      .slice(0, 12);
  } catch {
    state.marketScreenerStocks = [];
  }

  render();
}

async function hydrateWatchlistAnalysis(symbol, options = {}) {
  const preserveMessage = Boolean(options.preserveMessage);
  const forceRefresh = options.forceRefresh !== false;

  try {
    const payload = await fetchDailyStock(symbol, 160, { forceRefresh });
    const analysis = buildTechnicalTradePlan({
      name: payload.name,
      sector: payload.market || "A股个股",
      candles: payload.candles
    });
    const record = buildResearchRecord(payload, analysis);
    const existing = state.researchStocks.find((item) => item.symbol === symbol);

    state.researchStocks = [
      record,
      ...state.researchStocks.filter((item) => item.symbol !== record.symbol)
    ];

    if (state.selectedResearchSymbol === symbol || !existing) {
      state.selectedResearchSymbol = record.symbol;
    }

    if (!preserveMessage) {
      state.researchMessage =
        `${record.name} 已完成分析，行情截至 ${record.asOfDate || "最新可用交易日"}，可查看支撑压力位与操作建议。`;
    }
  } catch (error) {
    if (!preserveMessage) {
      state.researchMessage = `分析 ${symbol} 失败：${error.message}`;
    }
  } finally {
    render();
  }
}

function addScreenedStockToWatchlist(symbol) {
  const record = state.marketScreenerStocks.find((item) => item.symbol === symbol);

  if (!record) {
    return;
  }

  if (!record.analysis || !record.candles?.length) {
    state.selectedResearchSymbol = symbol;
    state.researchMessage = `${record.name} 已加入观察池，正在补充技术分析数据。`;
    hydrateWatchlistAnalysis(symbol, { preserveMessage: true });
    render();
    return;
  }

  const normalized = buildResearchRecord({
    symbol: record.symbol,
    name: record.name,
    market: record.market,
    latestClose: record.latestClose,
    asOfDate: record.asOfDate,
    quoteTime: record.quoteTime,
    fetchedAt: record.fetchedAt,
    candles: record.candles
  }, record.analysis);

  state.researchStocks = [
    normalized,
    ...state.researchStocks.filter((item) => item.symbol !== normalized.symbol)
  ];
  state.selectedResearchSymbol = normalized.symbol;
  state.researchMessage = `${normalized.name} 已加入观察池，可继续在技术分析主屏跟踪。`;
  render();
}

async function searchSuggestions(query) {
  const safeQuery = String(query || "").trim();

  state.researchQuery = safeQuery;

  if (!safeQuery || safeQuery.length < 2) {
    state.researchSuggestions = [];
    render();
    return;
  }

  try {
    const items = await searchStocks(safeQuery);
    state.researchSuggestions = items.slice(0, 6);
  } catch {
    state.researchSuggestions = [];
  }

  render();
}

async function refreshCandidateLiveData(candidateName, options = {}) {
  const silent = Boolean(options.silent);
  const forceRefresh = Boolean(options.forceRefresh);
  const safeName = String(candidateName || "").trim();

  if (!safeName || (!forceRefresh && state.liveCandidateData.has(safeName))) {
    return;
  }

  try {
    if (!silent && !state.selectedResearchSymbol) {
      state.researchMessage = `正在刷新 ${safeName} 最新行情...`;
      render();
    }

    const payload = await fetchDailyStock(safeName, 260, { forceRefresh });
    state.liveCandidateData.set(safeName, {
      symbol: payload.symbol,
      name: payload.name || safeName,
      market: payload.market || "A股",
      latestClose: payload.latestClose,
      asOfDate: payload.asOfDate || payload.candles.at(-1)?.time || "",
      quoteTime: payload.quoteTime || "",
      fetchedAt: payload.fetchedAt || "",
      candles: payload.candles
    });

    if (!silent && !state.selectedResearchSymbol) {
      const record = state.liveCandidateData.get(safeName);
      state.researchMessage = `${record.name} 最新行情已刷新，截至 ${record.asOfDate || "最新可用交易日"}。`;
    }
  } catch (error) {
    if (!silent && !state.selectedResearchSymbol) {
      state.researchMessage = `刷新 ${safeName} 最新行情失败：${error.message}`;
    }
  } finally {
    if (!silent) {
      render();
    }
  }
}

function buildResearchRecord(payload, analysis) {
  return {
    symbol: payload.symbol,
    name: payload.name,
    market: payload.market || "A股",
    latestClose: payload.latestClose,
    asOfDate: payload.asOfDate || payload.candles.at(-1)?.time || "",
    quoteTime: payload.quoteTime || "",
    fetchedAt: payload.fetchedAt || "",
    candles: payload.candles,
    analysis
  };
}

async function importStockList(file) {
  state.isResearchLoading = true;
  state.researchMessage = "正在导入观察列表并逐只生成分析...";
  render();

  try {
    const symbols = await importStockListFromFile(file);
    let loaded = 0;

    for (const symbol of symbols) {
      try {
        const payload = await fetchDailyStock(symbol, 160, { forceRefresh: true });
        const analysis = buildTechnicalTradePlan({
          name: payload.name,
          sector: payload.market || "A股个股",
          candles: payload.candles
        });
        const record = buildResearchRecord(payload, analysis);

        state.researchStocks = [
          ...state.researchStocks.filter((item) => item.symbol !== record.symbol),
          record
        ];
        loaded += 1;
      } catch {
        // Ignore failed symbols so one bad code does not block the list.
      }
    }

    if (loaded > 0 && !state.selectedResearchSymbol) {
      state.selectedResearchSymbol = state.researchStocks[0].symbol;
    }

    state.researchMessage = loaded > 0
      ? `已导入 ${loaded} 只个股，可在观察列表中切换查看。`
      : "导入完成，但没有成功解析出可分析的 A 股标的。";
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function loadQmtPositions(options = {}) {
  const silent = Boolean(options.silent);
  const previousSnapshot = buildEnrichedQmtPositions();

  state.isResearchLoading = !silent;
  if (!silent) {
    state.researchMessage = "正在从 QMT 拉取持仓并补充技术分析...";
  }
  render();

  try {
    const payload = await fetchQmtPositions();
    state.qmtPositions = payload.positions || [];

    let loaded = 0;

    for (const position of state.qmtPositions) {
      try {
        const stock = await fetchDailyStock(position.symbol, 160, { forceRefresh: true });
        const analysis = buildTechnicalTradePlan({
          name: stock.name,
          sector: stock.market || "A股个股",
          candles: stock.candles
        });
        const record = buildResearchRecord(stock, analysis);

        state.researchStocks = [
          ...state.researchStocks.filter((item) => item.symbol !== record.symbol),
          record
        ];
        loaded += 1;
      } catch {
        // Keep positions visible even if one stock analysis fails.
      }
    }

    if (state.qmtPositions.length > 0 && !state.selectedResearchSymbol) {
      state.selectedResearchSymbol = state.qmtPositions[0].symbol;
    }

    const currentSnapshot = buildEnrichedQmtPositions();

    if (silent) {
      await maybeSendFeishuAutoAlerts(previousSnapshot, currentSnapshot);
    } else {
      state.researchMessage =
        loaded > 0
          ? `已加载 ${state.qmtPositions.length} 只 QMT 持仓，并完成其中 ${loaded} 只的技术分析。`
          : `已拉取 ${state.qmtPositions.length} 只 QMT 持仓，但尚未成功生成技术分析。`;
    }
  } catch (error) {
    if (!silent) {
      state.researchMessage = `加载 QMT 持仓失败：${error.message}`;
    }
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function loadQmtConfigState() {
  state.isResearchLoading = true;
  state.researchMessage = "正在读取 QMT 配置...";
  render();

  try {
    const config = await fetchQmtConfig();
    state.qmtConfig = {
      accountId: config.accountId || "",
      accountType: config.accountType || "stock",
      userdataDir: config.userdataDir || "",
      pythonPath: config.pythonPath || ""
    };
    state.researchMessage = "QMT 配置已加载。";
  } catch (error) {
    state.researchMessage = `读取 QMT 配置失败：${error.message}`;
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function saveQmtConfigState() {
  state.isResearchLoading = true;
  state.researchMessage = "正在保存 QMT 配置...";
  render();

  try {
    const config = readQmtConfigFromForm();
    const saved = await saveQmtConfig(config);
    state.qmtConfig = {
      accountId: saved.accountId || "",
      accountType: saved.accountType || "stock",
      userdataDir: saved.userdataDir || "",
      pythonPath: saved.pythonPath || ""
    };
    state.researchMessage = "QMT 配置已保存。";
  } catch (error) {
    state.researchMessage = `保存 QMT 配置失败：${error.message}`;
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function loadFeishuConfigState() {
  state.isResearchLoading = true;
  state.researchMessage = "正在读取飞书机器人配置...";
  render();

  try {
    const config = await fetchFeishuConfig();
    state.feishuConfig = {
      webhookUrl: config.webhookUrl || "",
      secret: config.secret || "",
      keyword: config.keyword || "",
      enabled: Boolean(config.enabled),
      autoAlertEnabled: Boolean(config.autoAlertEnabled),
      minimumSeverity: config.minimumSeverity || "high",
      cooldownMinutes: Number(config.cooldownMinutes || 30)
    };
    state.researchMessage = "飞书机器人配置已加载。";
  } catch (error) {
    state.researchMessage = `读取飞书配置失败：${error.message}`;
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function saveFeishuConfigState() {
  state.isResearchLoading = true;
  state.researchMessage = "正在保存飞书机器人配置...";
  render();

  try {
    const config = readFeishuConfigFromForm();
    const saved = await saveFeishuConfig(config);
    state.feishuConfig = {
      webhookUrl: saved.webhookUrl || "",
      secret: saved.secret || "",
      keyword: saved.keyword || "",
      enabled: Boolean(saved.enabled),
      autoAlertEnabled: Boolean(saved.autoAlertEnabled),
      minimumSeverity: saved.minimumSeverity || "high",
      cooldownMinutes: Number(saved.cooldownMinutes || 30)
    };
    state.researchMessage = "飞书机器人配置已保存。";
  } catch (error) {
    state.researchMessage = `保存飞书配置失败：${error.message}`;
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function sendFeishuHoldingReport() {
  const report = buildQmtReviewReport(buildEnrichedQmtPositions());

  state.isResearchLoading = true;
  state.researchMessage = "正在发送持仓体检报告到飞书...";
  render();

  try {
    await sendFeishuMessage({
      title: "持仓体检报告",
      lines: report.text.split("\n").filter(Boolean)
    });
    state.researchMessage = "持仓体检报告已发送到飞书。";
  } catch (error) {
    state.researchMessage = `飞书发送失败：${error.message}`;
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

async function sendFeishuTestMessage() {
  state.isResearchLoading = true;
  state.researchMessage = "正在发送飞书测试消息...";
  render();

  try {
    await sendFeishuMessage({
      title: "飞书机器人测试",
      lines: [
        "这是一条测试消息，用于验证飞书 webhook、签名和关键词配置。"
      ]
    });
    state.researchMessage = "飞书测试消息已发送。";
  } catch (error) {
    state.researchMessage = `飞书测试发送失败：${error.message}`;
  } finally {
    state.isResearchLoading = false;
    render();
  }
}

function clearAlertState() {
  state.alertLog = [];
  state.sentAlertState = new Map();
  state.researchMessage = "提醒日志和去重状态已清空。";
  render();
}

function bindRangeOutput(id, formatter = (value) => value) {
  const input = document.getElementById(id);
  const output = document.getElementById(`${id}-output`);

  if (!input || !output) {
    return;
  }

  output.textContent = formatter(input.value);
}

function setupControls() {
  const marketKeys = ["trend", "turnover", "northbound", "limitBreakout", "breadth", "policy"];

  for (const key of marketKeys) {
    const input = document.getElementById(key);
    bindRangeOutput(key);

    const handleMarketInput = (event) => {
      state.marketInputs[key] = Number(event.target.value);
      bindRangeOutput(key);
      render();
    };

    input.addEventListener("input", handleMarketInput);
    input.addEventListener("change", handleMarketInput);
  }

  const riskRanges = [
    ["riskPercent", (value) => Number(value).toFixed(1)],
    ["stopLossPercent", (value) => Number(value).toFixed(1)],
    ["conviction", (value) => Number(value).toFixed(2)]
  ];

  for (const [key, formatter] of riskRanges) {
    const input = document.getElementById(key);
    bindRangeOutput(key, formatter);

    const handleRiskInput = (event) => {
      state.positionInputs[key] = Number(event.target.value);
      bindRangeOutput(key, formatter);
      render();
    };

    input.addEventListener("input", handleRiskInput);
    input.addEventListener("change", handleRiskInput);
  }

  document.getElementById("capital").addEventListener("input", (event) => {
    state.positionInputs.capital = Number(event.target.value);
    render();
  });

  document.getElementById("stock-analyze-button").addEventListener("click", () => {
    analyzeSingleStock(document.getElementById("stock-query").value);
  });

  document.getElementById("stock-query").addEventListener("input", (event) => {
    searchSuggestions(event.target.value);
    scheduleAutoAnalyze(event.target.value);
  });

  document.getElementById("stock-query").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      analyzeSingleStock(event.target.value);
    }
  });

  document.getElementById("stock-import").addEventListener("change", (event) => {
    const file = event.target.files?.[0];

    if (file) {
      importStockList(file);
    }
  });

  document.getElementById("qmt-load-button").addEventListener("click", () => {
    loadQmtPositions();
  });

  document.getElementById("qmt-load-config-button").addEventListener("click", () => {
    loadQmtConfigState();
  });

  document.getElementById("qmt-save-config-button").addEventListener("click", () => {
    saveQmtConfigState();
  });

  document.getElementById("feishu-load-config-button").addEventListener("click", () => {
    loadFeishuConfigState();
  });

  document.getElementById("feishu-save-config-button").addEventListener("click", () => {
    saveFeishuConfigState();
  });

  document.getElementById("feishu-test-button").addEventListener("click", () => {
    sendFeishuTestMessage();
  });

  document.getElementById("feishu-send-report-button").addEventListener("click", () => {
    sendFeishuHoldingReport();
  });

  document.getElementById("clear-alert-log-button").addEventListener("click", () => {
    clearAlertState();
  });

  document.getElementById("qmt-export-button").addEventListener("click", async () => {
    const report = buildQmtReviewReport(buildEnrichedQmtPositions());

    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(report.text);
      state.researchMessage = "QMT 持仓体检报告已复制到剪贴板。";
    } else {
      state.researchMessage = "当前浏览器不支持剪贴板导出，请手动复制页面中的报告内容。";
    }

    render();
  });

  document.getElementById("stock-reset-button").addEventListener("click", () => {
    state.selectedResearchSymbol = "";
    state.researchQuery = "";
    state.researchSuggestions = [];
    state.researchMessage = "已切回样例候选池分析视图。";
    render();
  });

  document.getElementById("sidebar-toggle").addEventListener("click", () => {
    setSidebarOpen(!state.sidebarOpen);
    render();
  });

  document.getElementById("qmt-auto-refresh").addEventListener("input", (event) => {
    state.qmtAutoRefresh = event.target.checked;
    syncQmtAutoRefresh();
    render();
  });

  document.getElementById("qmt-refresh-interval").addEventListener("input", (event) => {
    state.qmtRefreshIntervalSec = Math.max(10, Number(event.target.value) || 60);
    syncQmtAutoRefresh();
    render();
  });

  document.addEventListener("click", (event) => {
    const styleButton = event.target.closest("[data-style]");
    const candidateButton = event.target.closest("[data-candidate]");
    const suggestionButton = event.target.closest("[data-suggestion]");
    const researchButton = event.target.closest("[data-research]");
    const qmtButton = event.target.closest("[data-qmt-symbol]");
    const qmtFilterButton = event.target.closest("[data-qmt-filter]");
    const screenedButton = event.target.closest("[data-screen-symbol]");
    const addWatchButton = event.target.closest("[data-add-watch]");

    if (styleButton) {
      const style = styleButton.getAttribute("data-style");
      const profile = styleProfiles[style];

      state.activeStyle = style;
      state.weights = { ...profile.weights };
      state.positionInputs.conviction = profile.conviction;
      document.getElementById("conviction").value = profile.conviction;
      bindRangeOutput("conviction", (value) => Number(value).toFixed(2));
      render();
    }

    if (candidateButton) {
      selectCandidate(candidateButton.getAttribute("data-candidate"));
      setActiveSection("technical");
      render();
    }

    if (suggestionButton) {
      const symbol = suggestionButton.getAttribute("data-suggestion");
      document.getElementById("stock-query").value = symbol;
      analyzeSingleStock(symbol);
    }

    if (researchButton) {
      selectResearchSymbol(researchButton.getAttribute("data-research"));
      setActiveSection("technical");
      render();
    }

    if (qmtButton) {
      const symbol = qmtButton.getAttribute("data-qmt-symbol");
      selectResearchSymbol(symbol);
      setActiveSection("technical");
      if (!state.researchStocks.some((item) => item.symbol === symbol)) {
        analyzeSingleStock(symbol);
        return;
      }
      render();
    }

    if (qmtFilterButton) {
      state.qmtTerminalFilter = qmtFilterButton.getAttribute("data-qmt-filter");
      render();
    }

    if (screenedButton) {
      const symbol = screenedButton.getAttribute("data-screen-symbol");
      document.getElementById("stock-query").value = symbol;
      analyzeSingleStock(symbol);
    }

    if (addWatchButton) {
      addScreenedStockToWatchlist(addWatchButton.getAttribute("data-add-watch"));
    }

    const sectionButton = event.target.closest("[data-section]");
    if (sectionButton) {
      setActiveSection(sectionButton.getAttribute("data-section"));
      setSidebarOpen(false);
      render();
    }
  });

  document.addEventListener("input", (event) => {
    const weightKey = event.target.getAttribute("data-weight");
    const checkIndex = event.target.getAttribute("data-check");

    if (weightKey) {
      state.weights[weightKey] = Number(event.target.value);
      document.getElementById(`weight-${weightKey}-output`).textContent = event.target.value;
      render();
    }

    if (checkIndex !== null) {
      if (event.target.checked) {
        state.checklist.add(Number(checkIndex));
      } else {
        state.checklist.delete(Number(checkIndex));
      }

      renderChecklist();
    }
  });
}

setupControls();
render();
refreshCandidateLiveData(state.selectedCandidateName);
setTimeout(() => {
  loadTrendCandidates();
}, 0);
