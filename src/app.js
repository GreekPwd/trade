import {
  ANALYSIS_POOL_SOURCES,
  buildPortfolioAnalysisSummary,
  collectAnalysisPool,
  renderPortfolioSummaryRows
} from "./analysis-portfolio.js";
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
  evaluateStrategySignal,
  evaluateLivePipeline,
  fetchBrinsonAttribution,
  approveRiskOrder,
  fetchDailyStock,
  fetchFeishuConfig,
  fetchHealth,
  fetchLiveState,
  fetchMorningBrief,
  fetchQmtConfig,
  fetchQmtPositions,
  fetchReviewLifecycle,
  fetchStrategies,
  fetchTradeRecords,
  fetchTrendCandidates,
  fetchWalkForwardReport,
  evaluateReviewLifecycle as postReviewLifecycleEvaluate,
  importStockListFromFile,
  saveFeishuConfig,
  saveLiveControl,
  saveQmtConfig,
  sendFeishuMessage,
  searchStocks
} from "./market-data.js";
import {
  buildLiveConsoleView,
  selectDefaultStrategy
} from "./live-console-view.js";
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
import {
  getCandidateQuoteQuery,
  listCandidateQuoteQueries
} from "./candidate-refresh.js";

let analysisChart;
let candleSeries;
let ema10Series;
let ema20Series;
let analysisPriceLines = [];
let qmtRefreshTimer = null;
let analyzeDebounceTimer = null;
let lastStrategyOptionKey = "";
const SCREENER_MARKET_CAP_THRESHOLD = 10_000_000_000;
const SCREENER_SEED_LIMIT = 40;
const SCREENER_RESULT_LIMIT = 30;
const SCREENER_MIN_TECH_SCORE = 60;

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
  liveState: null,
  liveStrategies: { items: [], groups: [] },
  liveSelectedStrategy: "",
  liveSignal: null,
  liveRisk: null,
  liveMessage: "Live 控制台等待加载。",
  liveLoading: false,
  liveOrderAmount: 80000,
  morningBrief: null,
  morningMessage: "晨会简报等待生成。",
  reviewLifecycle: null,
  reviewBrinson: null,
  reviewTrades: null,
  reviewWalkForward: null,
  reviewMessage: "复盘归因等待加载。",
  analysisViewMode: "single",
  analysisPoolSource: "combined",
  portfolioSummary: null,
  liveViewMode: "single",
  livePortfolioResults: [],
  lastRankedCandidates: [],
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
  state.analysisViewMode = "single";
}

function getCandidateRecordsForPool(rankedCandidates = []) {
  return rankedCandidates.map((item) => ({
    symbol: item.symbol,
    name: item.name,
    sector: item.sector,
    market: item.market || item.sector,
    price: item.price,
    candles: item.candles,
    asOfDate: item.asOfDate,
    technicalPlan: item.technicalPlan
  }));
}

function getAnalysisPool(rankedCandidates = []) {
  return collectAnalysisPool({
    researchStocks: state.researchStocks,
    marketScreenerStocks: state.marketScreenerStocks,
    qmtPositions: state.qmtPositions,
    candidateRecords: getCandidateRecordsForPool(rankedCandidates),
    source: state.analysisPoolSource
  });
}

function refreshPortfolioSummary(rankedCandidates = []) {
  state.portfolioSummary = buildPortfolioAnalysisSummary(getAnalysisPool(rankedCandidates));
}

async function batchAnalyzePool(source = state.analysisPoolSource, rankedCandidates = []) {
  const pool = collectAnalysisPool({
    researchStocks: state.researchStocks,
    marketScreenerStocks: state.marketScreenerStocks,
    qmtPositions: state.qmtPositions,
    candidateRecords: getCandidateRecordsForPool(rankedCandidates),
    source
  });
  const pending = pool.filter((item) => !item.analysis || item.score <= 0 || !item.candles?.length);

  if (!pending.length) {
    state.analysisViewMode = "portfolio";
    state.analysisPoolSource = source;
    refreshPortfolioSummary(rankedCandidates);
    state.researchMessage = `${ANALYSIS_POOL_SOURCES[source] || "当前池"} 已全部有分析结果，已切换为组合汇总视图。`;
    render();
    return;
  }

  state.isResearchLoading = true;
  state.researchMessage = `正在批量分析 ${ANALYSIS_POOL_SOURCES[source] || "当前池"} 中的 ${pending.length} 只标的...`;
  render();

  let loaded = 0;

  for (const item of pending) {
    try {
      const payload = await fetchDailyStock(item.symbol || item.name, 160, { forceRefresh: true });
      const analysis = buildTechnicalTradePlan({
        name: payload.name,
        sector: payload.market || "A股个股",
        candles: payload.candles
      });
      const record = buildResearchRecord(payload, analysis);

      state.researchStocks = [
        ...state.researchStocks.filter((entry) => entry.symbol !== record.symbol),
        record
      ];

      if (item.source.includes("screener")) {
        state.marketScreenerStocks = state.marketScreenerStocks.map((entry) =>
          entry.symbol === record.symbol
            ? { ...entry, ...record, analysis, technicalScore: analysis.technicalScore, technicalLabel: analysis.technicalLabel }
            : entry
        );
      }

      loaded += 1;
    } catch {
      // Keep going so one bad symbol does not block the batch.
    }
  }

  state.analysisViewMode = "portfolio";
  state.analysisPoolSource = source;
  refreshPortfolioSummary(rankedCandidates);
  state.researchMessage = loaded > 0
    ? `已完成 ${loaded}/${pending.length} 只批量分析，当前为组合汇总视图。点击列表中的个股可切回单股图谱。`
    : "批量分析未成功，请检查网络或稍后重试。";
  state.isResearchLoading = false;
  render();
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

  if (section === "live" && !(state.liveStrategies.items || []).length) {
    loadLiveConsole({ silent: true });
  }

  if (section === "morning" && !state.morningBrief) {
    loadMorningBrief();
  }

  if (section === "review" && !state.reviewLifecycle) {
    loadReviewPanel();
  }
}

function renderServerStatusBanner(message = "", tone = "warn") {
  const banner = document.getElementById("server-status-banner");

  if (!banner) {
    return;
  }

  if (!message) {
    banner.textContent = "";
    banner.classList.add("is-hidden");
    banner.removeAttribute("data-tone");
    return;
  }

  banner.textContent = message;
  banner.dataset.tone = tone;
  banner.classList.remove("is-hidden");
}

async function ensureServerCapabilities() {
  try {
    const health = await fetchHealth();
    const features = new Set(health.features || []);
    const missing = ["morning-brief", "review", "strategies"].filter((name) => !features.has(name));

    if (missing.length > 0) {
      const hint =
        "当前页面连到旧版 node 服务（缺少晨会/复盘/策略接口）。请关闭所有 node server.js 进程，重新 npm run dev，并用终端打印的端口打开页面。";
      state.researchMessage = hint;
      state.liveMessage = hint;
      state.morningMessage = hint;
      state.reviewMessage = hint;
      renderServerStatusBanner(hint, "error");
      render();
      return;
    }

    renderServerStatusBanner("", "ok");
  } catch (error) {
    const hint = `无法连接本地 API：${error.message}。请运行 npm run dev 后访问终端显示的 http://127.0.0.1:端口，不要直接打开 index.html。`;
    state.researchMessage = hint;
    renderServerStatusBanner(hint, "error");
    render();
  }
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
    ? `${state.marketScreenerStocks.length} 只 / 技术分≥${SCREENER_MIN_TECH_SCORE} / ${screenerRefresh}`
    : "成交量前100 / 多头趋势 / 市值>150亿";
  marketScreenerMarketSummary.textContent = state.marketScreenerStocks.length
    ? `成交额前100 / 技术分≥${SCREENER_MIN_TECH_SCORE} / 市值>100亿 / ${state.marketScreenerStocks.length} 只 / ${screenerRefresh}`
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

function renderLiveConsole() {
  const controls = [
    "live-status-label",
    "live-capital-label",
    "live-pnl-label",
    "live-max-loss-label",
    "live-control-badges",
    "live-dry-run-toggle",
    "live-pause-buying-toggle",
    "live-max-daily-loss",
    "live-message",
    "live-strategy-select",
    "live-strategy-meta",
    "live-order-amount",
    "live-evaluate-button",
    "live-selected-symbol",
    "live-signal-badge",
    "live-signal-reason",
    "live-signal-score",
    "live-risk-card",
    "live-risk-decision",
    "live-risk-reason",
    "live-risk-rules",
    "live-last-event",
    "live-last-order",
    "nav-live-meta"
  ];

  if (!controls.every((id) => document.getElementById(id))) {
    return;
  }

  const liveState = state.liveState || {
    tradingStatus: "UNKNOWN",
    capital: 0,
    todayPnlPercent: 0,
    control: { dryRun: true, pauseBuying: false, maxDailyLoss: -0.02 },
    events: [],
    orders: []
  };
  const view = buildLiveConsoleView({
    liveState,
    strategies: state.liveStrategies,
    selectedStrategy: state.liveSelectedStrategy,
    signal: state.liveSignal,
    risk: state.liveRisk
  });
  const stock = getLiveStockPayload();
  const strategySelect = document.getElementById("live-strategy-select");

  document.getElementById("live-status-label").textContent = view.statusLabel;
  document.getElementById("live-capital-label").textContent = view.capitalLabel;
  document.getElementById("live-pnl-label").textContent = view.pnlLabel;
  document.getElementById("live-max-loss-label").textContent = view.maxDailyLossLabel;
  document.getElementById("live-control-badges").innerHTML = view.controlBadges
    .map((badge) => `<span class="live-badge ${badge.active ? "is-active" : ""}">${badge.label}</span>`)
    .join("");
  document.getElementById("live-dry-run-toggle").checked = liveState.control?.dryRun !== false;
  document.getElementById("live-pause-buying-toggle").checked = Boolean(liveState.control?.pauseBuying);
  document.getElementById("live-max-daily-loss").value = String(liveState.control?.maxDailyLoss ?? -0.02);
  document.getElementById("live-message").textContent = state.liveMessage;
  const optionKey = view.strategyOptions.map((item) => item.name).join("|");

  if (optionKey !== lastStrategyOptionKey) {
    strategySelect.innerHTML = view.strategyOptions.length
      ? view.strategyOptions
        .map((item) => `<option value="${item.name}">${item.label} / ${item.group}</option>`)
        .join("")
      : "<option value=\"\">策略加载失败，请刷新状态</option>";
    lastStrategyOptionKey = optionKey;
  }

  if (view.selectedStrategy) {
    strategySelect.value = view.selectedStrategy;
  }

  document.getElementById("live-strategy-meta").textContent = view.strategyOptions.length
    ? `已注册 ${view.strategyOptions.length} 个策略`
    : "策略未加载";
  document.getElementById("live-order-amount").value = String(state.liveOrderAmount);
  document.getElementById("live-evaluate-button").disabled = state.liveLoading || !view.selectedStrategy;
  document.getElementById("live-selected-symbol").textContent = state.liveViewMode === "portfolio"
    ? `组合模式 / ${state.portfolioSummary?.total || 0} 只`
    : `${stock.name || stock.symbol} / ${stock.symbol}`;
  document.getElementById("live-signal-badge").textContent = view.signalBadge;
  document.getElementById("live-signal-reason").textContent = view.signalReason;
  document.getElementById("live-signal-score").textContent = `score ${view.signalScore}`;
  document.getElementById("live-risk-card").setAttribute("data-risk-tone", view.riskTone);
  document.getElementById("live-risk-decision").textContent = view.riskDecision;
  document.getElementById("live-risk-reason").textContent = view.riskReason;
  document.getElementById("live-risk-rules").textContent =
    view.ruleCount > 0
      ? `${view.passedRuleCount}/${view.ruleCount} rules passed${view.failedRules.length ? `; failed: ${view.failedRules.join(", ")}` : ""}`
      : "--";
  document.getElementById("live-last-event").textContent = view.lastEvent;
  document.getElementById("live-last-order").textContent = view.lastOrder;
  document.getElementById("nav-live-meta").textContent =
    liveState.control?.pauseBuying ? "PAUSED" : liveState.control?.dryRun === false ? "LIVE" : "DRY RUN";

  const livePortfolioPanel = document.getElementById("live-portfolio-results");

  if (livePortfolioPanel) {
    livePortfolioPanel.hidden = state.liveViewMode !== "portfolio";
    livePortfolioPanel.innerHTML = state.livePortfolioResults.length
      ? `<div class="table-head"><strong>组合评估结果</strong><span>${state.livePortfolioResults.length} 只</span></div>
        <div class="portfolio-table-head"><span>标的</span><span>信号</span><span>风控</span><span>来源</span></div>
        ${state.livePortfolioResults.map((item) => `
          <div class="portfolio-row portfolio-row-static">
            <span class="portfolio-name"><strong>${item.name}</strong><small>${item.symbol}</small></span>
            <span>${String(item.signal?.side || "wait").toUpperCase()}</span>
            <span>${item.risk?.decision || "pending"}</span>
            <span>${item.source || "--"}</span>
          </div>`).join("")}`
      : "<p class=\"candidate-guidance\">切换到组合模式并点击「批量评估」查看汇总结果。</p>";
  }

  const liveScopeToolbar = document.getElementById("live-scope-toolbar");

  if (liveScopeToolbar) {
    liveScopeToolbar.innerHTML = `
      <button class="scope-chip ${state.liveViewMode === "single" ? "is-active" : ""}" type="button" data-live-view="single">单股评估</button>
      <button class="scope-chip ${state.liveViewMode === "portfolio" ? "is-active" : ""}" type="button" data-live-view="portfolio">组合评估</button>
    `;
  }
}

function renderMorningBrief() {
  const ids = ["morning-message", "morning-sectors", "morning-picks", "morning-risk", "morning-meta"];

  if (!ids.every((id) => document.getElementById(id))) {
    return;
  }

  const brief = state.morningBrief;

  document.getElementById("morning-message").textContent = state.morningMessage;
  document.getElementById("morning-meta").textContent = brief?.generatedAt
    ? `生成时间 ${new Date(brief.generatedAt).toLocaleString("zh-CN")}`
    : "尚未生成";

  document.getElementById("morning-sectors").innerHTML = brief?.topSectors?.length
    ? brief.topSectors.slice(0, 5).map((item) =>
      `<li><strong>${item.name}</strong> / ${item.phase || item.rotationPhase || "neutral"} / 分数 ${Number(item.score || 0).toFixed(1)}</li>`
    ).join("")
    : "<li>暂无板块数据，请先在技术分析页加载筛选池或候选股。</li>";

  document.getElementById("morning-picks").innerHTML = brief?.picks?.length
    ? brief.picks.slice(0, 12).map((item) =>
      `<li><strong>${item.name || item.symbol}</strong> / ${item.sector || "A股"} / alpha ${Number(item.alphaScore || 0).toFixed(2)} / ${item.action || "watch"}</li>`
    ).join("")
    : "<li>暂无候选池输出。</li>";

  document.getElementById("morning-risk").textContent = brief?.riskBudget
    ? `总风险 ${(Number(brief.riskBudget.totalRiskBudget || 0) * 100).toFixed(1)}% / 单票 ${(Number(brief.riskBudget.singlePositionRisk || 0) * 100).toFixed(1)}% / 单行业 ${(Number(brief.riskBudget.sectorConcentrationCap || 0) * 100).toFixed(1)}%`
    : "风险预算等待生成。";
}

function renderReviewPanel() {
  const ids = [
    "review-message",
    "review-trades",
    "review-brinson",
    "review-lifecycle",
    "review-walk-forward"
  ];

  if (!ids.every((id) => document.getElementById(id))) {
    return;
  }

  const trades = state.reviewTrades;
  const brinson = state.reviewBrinson;
  const lifecycle = state.reviewLifecycle;
  const walkForward = state.reviewWalkForward;

  document.getElementById("review-message").textContent = state.reviewMessage;

  document.getElementById("review-trades").innerHTML = trades?.records?.length
    ? `<p>共 ${trades.summary.count} 笔 / 买入 ${trades.summary.buyCount} / 卖出 ${trades.summary.sellCount} / 成交额 ${trades.summary.turnover}</p><ul>${trades.records.slice(-8).reverse().map((item) =>
      `<li>${item.tradeDate} ${item.code} ${item.side} ${item.quantity}@${item.price}</li>`
    ).join("")}</ul>`
    : "<p>暂无 live state 订单记录，请先在 Live 控制台完成一次 dry-run 评估。</p>";

  document.getElementById("review-brinson").innerHTML = brinson
    ? `<p>组合 ${(brinson.portfolioReturn * 100).toFixed(2)}% / 基准 ${(brinson.benchmarkReturn * 100).toFixed(2)}% / 超额 ${(brinson.excessReturn * 100).toFixed(2)}%</p><ul>${brinson.byIndustry.slice(0, 5).map((item) =>
      `<li>${item.industry}: 配置 ${(item.allocation * 100).toFixed(2)}% / 选股 ${(item.selection * 100).toFixed(2)}%</li>`
    ).join("")}</ul>`
    : "<p>Brinson 归因等待加载。</p>";

  document.getElementById("review-lifecycle").innerHTML = lifecycle?.strategies?.length
    ? `<ul>${lifecycle.strategies.map((item) =>
      `<li><strong>${item.name}</strong> / ${item.stage} / 资金 ${(item.capitalPct * 100).toFixed(0)}% / WF ${Number(item.kpi?.walkForwardIsOosRatio || 0).toFixed(2)}</li>`
    ).join("")}</ul>`
    : "<p>策略生命周期等待加载。</p>";

  document.getElementById("review-walk-forward").innerHTML = walkForward
    ? `<p>窗口 ${walkForward.windows.length} / IS Sharpe ${walkForward.avgTrainSharpe} / OOS Sharpe ${walkForward.avgTestSharpe} / OOS/IS ${walkForward.isOosRatio} / ${walkForward.verdict}</p>`
    : "<p>尚未对当前标的运行 Walk-Forward。</p>";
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

function getLiveStockPayload() {
  const selectedResearch = state.researchStocks.find((item) => item.symbol === state.selectedResearchSymbol);

  if (selectedResearch) {
    return {
      symbol: selectedResearch.symbol,
      name: selectedResearch.name,
      sector: selectedResearch.market,
      candles: selectedResearch.candles
    };
  }

  const selectedCandidate = candidates.find((item) => item.name === state.selectedCandidateName) || candidates[0];
  const liveRecord = state.liveCandidateData.get(selectedCandidate.name);
  const candles = liveRecord?.candles || candleMap[selectedCandidate.name] || [];

  return {
    symbol: liveRecord?.symbol || selectedCandidate.symbol || selectedCandidate.name,
    name: liveRecord?.name || selectedCandidate.name,
    sector: liveRecord?.market || selectedCandidate.sector,
    candles
  };
}

function getLiveOrderPayload(signal) {
  const stock = getLiveStockPayload();
  const candles = stock.candles || [];
  const latestClose = Number(candles.at(-1)?.close || 0);
  const amount = Math.max(0, Number(state.liveOrderAmount || 0));
  const price = latestClose > 0 ? latestClose : Number(candidates[0]?.price || 1);
  const quantity = Math.floor(amount / price / 100) * 100;

  return {
    symbol: stock.symbol,
    side: signal?.side === "sell" ? "sell" : "buy",
    amount,
    price,
    quantity,
    strategy: state.liveSelectedStrategy
  };
}

async function loadLiveConsole(options = {}) {
  state.liveLoading = true;
  if (!options.silent) {
    state.liveMessage = "正在读取 live state 和策略注册表...";
  }
  render();

  try {
    const [liveState, strategies] = await Promise.all([
      fetchLiveState(),
      fetchStrategies()
    ]);
    state.liveState = liveState;
    state.liveStrategies = strategies;
    state.liveSelectedStrategy = state.liveSelectedStrategy || selectDefaultStrategy(strategies.items);
    state.liveMessage = "Live 控制台已加载。";
  } catch (error) {
    state.liveMessage = `Live 控制台加载失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
}

async function saveLiveControlState() {
  state.liveLoading = true;
  state.liveMessage = "正在保存 CEO 控制参数...";
  render();

  try {
    const saved = await saveLiveControl({
      dryRun: document.getElementById("live-dry-run-toggle").checked,
      pauseBuying: document.getElementById("live-pause-buying-toggle").checked,
      maxDailyLoss: Number(document.getElementById("live-max-daily-loss").value || -0.02)
    });
    state.liveState = saved;
    state.liveMessage = "CEO 控制参数已保存。";
  } catch (error) {
    state.liveMessage = `保存 CEO 控制失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
}

async function evaluateLiveStrategyAndRisk() {
  const strategy = state.liveSelectedStrategy || selectDefaultStrategy(state.liveStrategies.items);

  if (!strategy) {
    state.liveMessage = "没有可用策略，请先刷新策略注册表。";
    render();
    return;
  }

  if (state.liveViewMode === "portfolio") {
    await evaluateLivePortfolio(strategy);
    return;
  }

  state.liveLoading = true;
  state.liveMessage = "正在执行策略评估、Kris 风控审批并写入 live state...";
  render();

  try {
    const stock = getLiveStockPayload();
    const signal = await evaluateStrategySignal(strategy, stock);
    const order = getLiveOrderPayload(signal);
    const candles = stock.candles || [];
    const close = Number(candles.at(-1)?.close || order.price);
    const result = await evaluateLivePipeline({
      strategy,
      stock,
      order,
      context: {
        capital: Number(state.liveState?.capital || state.positionInputs.capital || 0),
        entryPrice: close,
        stopLossPrice: close > 0 ? close * 0.94 : 0,
        maxSingleOrderPercent: 0.2,
        stock
      }
    });

    state.liveState = result.state;
    state.liveSignal = result.signal;
    state.liveRisk = result.risk;
    state.liveMessage = `${stock.name || stock.symbol} 已完成策略评估和风控审批，结果已写入 live state。`;
  } catch (error) {
    state.liveMessage = `策略或风控执行失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
}

async function evaluateLivePortfolio(strategy) {
  const pool = getAnalysisPool([]).filter((item) => item.candles?.length);

  if (!pool.length) {
    state.liveMessage = "当前分析范围内没有可评估标的，请先一键分析并汇总。";
    render();
    return;
  }

  state.liveLoading = true;
  state.liveMessage = `正在批量评估 ${pool.length} 只标的...`;
  render();

  const results = [];

  try {
    for (const item of pool.slice(0, 20)) {
      const stock = {
        symbol: item.symbol,
        name: item.name,
        sector: item.sector,
        candles: item.candles
      };
      const signal = await evaluateStrategySignal(strategy, stock);
      const close = Number(item.candles.at(-1)?.close || item.latestClose || 0);
      const order = {
        symbol: item.symbol,
        side: signal?.side === "sell" ? "sell" : "buy",
        amount: state.liveOrderAmount,
        price: close,
        quantity: 0,
        strategy
      };
      const risk = await approveRiskOrder(order, {
        capital: Number(state.liveState?.capital || state.positionInputs.capital || 0),
        entryPrice: close,
        stopLossPrice: close > 0 ? close * 0.94 : 0,
        maxSingleOrderPercent: 0.2,
        stock
      }, state.liveState);

      results.push({
        symbol: item.symbol,
        name: item.name,
        source: item.source,
        signal,
        risk
      });
    }

    state.livePortfolioResults = results;
    const approved = results.filter((item) => item.risk?.decision === "approve").length;
    state.liveMessage = `组合评估完成：${results.length} 只，风控通过 ${approved} 只。`;
  } catch (error) {
    state.liveMessage = `组合评估失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
}

async function loadMorningBrief() {
  state.liveLoading = true;
  state.morningMessage = "正在生成晨会简报...";
  render();

  try {
    const combinedPool = collectAnalysisPool({
      researchStocks: state.researchStocks,
      marketScreenerStocks: state.marketScreenerStocks,
      qmtPositions: state.qmtPositions,
      candidateRecords: [],
      source: "combined"
    });
    const sectors = state.marketScreenerStocks.slice(0, 10).map((item) => ({
      name: item.name,
      memberCount: 1,
      candles: item.candles?.length ? item.candles : candleMap[item.name] || []
    }));
    const picks = combinedPool.slice(0, 20).map((item) => ({
      symbol: item.symbol,
      name: item.name,
      sector: item.sector || "A股",
      candles: item.candles || [],
      alphaScore: item.score,
      action: item.actionLabel
    }));

    state.morningBrief = await fetchMorningBrief({
      capital: state.positionInputs.capital,
      marketMode: classifyMarketRegime(state.marketInputs).mode,
      sectors,
      candidates: picks
    });
    state.morningMessage = `晨会简报已生成，覆盖 ${combinedPool.length} 只标的（含持仓/筛选/观察池）。`;
  } catch (error) {
    state.morningMessage = `晨会简报生成失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
}

async function loadReviewPanel() {
  state.liveLoading = true;
  state.reviewMessage = "正在加载复盘归因数据...";
  render();

  try {
    const [lifecycle, brinson, trades] = await Promise.all([
      fetchReviewLifecycle(),
      fetchBrinsonAttribution({}),
      fetchTradeRecords({ source: "live_state" })
    ]);
    state.reviewLifecycle = lifecycle;
    state.reviewBrinson = brinson;
    state.reviewTrades = trades;
    state.reviewMessage = "复盘归因面板已加载。";
  } catch (error) {
    state.reviewMessage = `复盘归因加载失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
}

async function runReviewWalkForward() {
  const stock = getLiveStockPayload();
  const candles = stock.candles || [];

  if (candles.length < 80) {
    state.reviewMessage = "当前标的 K 线不足，无法运行 Walk-Forward。";
    render();
    return;
  }

  state.liveLoading = true;
  state.reviewMessage = "正在运行 Walk-Forward 过拟合检测...";
  render();

  try {
    state.reviewWalkForward = await fetchWalkForwardReport({ candles });
    state.reviewMessage = `${stock.name || stock.symbol} Walk-Forward 已完成：${state.reviewWalkForward.verdict}`;
  } catch (error) {
    state.reviewMessage = `Walk-Forward 失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
}

async function evaluateReviewLifecycle() {
  state.liveLoading = true;
  state.reviewMessage = "正在评估策略生命周期迁移...";
  render();

  try {
    const result = await postReviewLifecycleEvaluate({});
    state.reviewLifecycle = result.registry;
    state.reviewMessage = result.migrations.length
      ? `生命周期已更新：${result.migrations.map((item) => `${item.name} ${item.from}->${item.to}`).join("；")}`
      : "生命周期评估完成，暂无阶段迁移。";
  } catch (error) {
    state.reviewMessage = `生命周期评估失败：${error.message}`;
  } finally {
    state.liveLoading = false;
    render();
  }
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

function renderAnalysisScopeToolbar(rankedCandidates) {
  const toolbar = document.getElementById("analysis-scope-toolbar");

  if (!toolbar) {
    return;
  }

  refreshPortfolioSummary(rankedCandidates);
  const summary = state.portfolioSummary;
  const poolLabel = ANALYSIS_POOL_SOURCES[state.analysisPoolSource] || "全部";

  toolbar.innerHTML = `
    <div class="scope-toolbar-row">
      <div class="scope-chip-group">
        <span class="scope-label">视图</span>
        <button class="scope-chip ${state.analysisViewMode === "single" ? "is-active" : ""}" type="button" data-analysis-view="single">单股图谱</button>
        <button class="scope-chip ${state.analysisViewMode === "portfolio" ? "is-active" : ""}" type="button" data-analysis-view="portfolio">组合汇总</button>
      </div>
      <div class="scope-chip-group">
        <span class="scope-label">分析范围</span>
        ${Object.entries(ANALYSIS_POOL_SOURCES).map(([key, label]) =>
    `<button class="scope-chip ${state.analysisPoolSource === key ? "is-active" : ""}" type="button" data-analysis-pool="${key}">${label}</button>`
  ).join("")}
      </div>
    </div>
    <div class="scope-toolbar-actions">
      <button type="button" data-batch-analyze="${state.analysisPoolSource}">一键分析并汇总（${poolLabel}）</button>
      <button type="button" data-batch-analyze="combined">分析全部来源</button>
    </div>
    <p class="scope-summary">${summary?.headline || "选择分析范围后，可一键批量分析并查看组合汇总。"}</p>
  `;
}

function renderPortfolioAnalysisPanel(summary) {
  const panel = document.getElementById("analysis-portfolio-panel");
  const chartPanel = document.querySelector(".analysis-chart-panel");
  const detailPanel = document.querySelector(".analysis-decision-panel");

  if (!panel) {
    return;
  }

  const visible = state.analysisViewMode === "portfolio";

  panel.hidden = !visible;
  if (chartPanel) {
    chartPanel.hidden = visible;
  }
  if (detailPanel) {
    detailPanel.hidden = visible;
  }

  if (!visible || !summary) {
    panel.innerHTML = "";
    return;
  }

  panel.innerHTML = `
    <div class="table-head">
      <strong>组合分析汇总</strong>
      <span>${summary.analyzedCount}/${summary.total} 已分析</span>
    </div>
    <div class="portfolio-summary-grid">
      <div class="mini-metric-card"><span>均分</span><strong>${summary.avgScore.toFixed(1)}</strong></div>
      <div class="mini-metric-card"><span>强势</span><strong>${summary.buckets.strong.length}</strong></div>
      <div class="mini-metric-card"><span>观察</span><strong>${summary.buckets.watch.length}</strong></div>
      <div class="mini-metric-card"><span>偏弱</span><strong>${summary.buckets.weak.length}</strong></div>
    </div>
    <ul class="portfolio-action-list">${summary.actions.map((item) => `<li>${item}</li>`).join("")}</ul>
    <div class="portfolio-table-head">
      <span>标的</span><span>技术分</span><span>趋势</span><span>动作</span>
    </div>
    <div class="portfolio-table">${renderPortfolioSummaryRows(summary)}</div>
  `;
}

function renderAnalysisPanel(selectedCandidate, rankedCandidates = []) {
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

  renderAnalysisScopeToolbar(rankedCandidates);
  renderPortfolioAnalysisPanel(state.portfolioSummary);

  if (state.analysisViewMode === "portfolio") {
    document.getElementById("analysis-stock-name").textContent = "组合分析汇总";
    document.getElementById("analysis-asof").textContent =
      `${ANALYSIS_POOL_SOURCES[state.analysisPoolSource] || "全部"} / ${state.portfolioSummary?.total || 0} 只`;
    return;
  }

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
  state.lastRankedCandidates = rankedCandidates;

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
  renderLiveConsole();
  renderMorningBrief();
  renderReviewPanel();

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
  renderLiveConsole();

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

  const riskPortfolioSummary = document.getElementById("risk-portfolio-summary");

  if (riskPortfolioSummary) {
    refreshPortfolioSummary(rankedCandidates);
    const summary = state.portfolioSummary;

    if (state.analysisViewMode === "portfolio" && summary?.total) {
      riskPortfolioSummary.hidden = false;
      riskPortfolioSummary.textContent =
        `组合视角：${summary.headline} 当前单股仓位参数仍基于 ${selectedCandidate.name} 作为参考模板。`;
    } else {
      riskPortfolioSummary.hidden = true;
      riskPortfolioSummary.textContent = "";
    }
  }

  const protectionNode = document.getElementById("risk-protection");
  document.getElementById("risk-max-loss").textContent = formatNumber(positionPlan.maxLoss);
  document.getElementById("risk-position-value").textContent = formatWan(positionPlan.positionValue);
  document.getElementById("risk-position-shares").textContent = formatNumber(positionPlan.positionShares);
  document.getElementById("risk-expected-loss").textContent = formatNumber(positionPlan.expectedLoss);
  document.getElementById("risk-add-rule").textContent = positionPlan.addOnRule;
  document.getElementById("risk-reduce-rule").textContent = positionPlan.reduceRule;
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

  renderAnalysisPanel(selectedCandidate, rankedCandidates);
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
      .slice(0, SCREENER_SEED_LIMIT)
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
      .filter((item) => !item.analysis || item.analysis.technicalScore >= SCREENER_MIN_TECH_SCORE)
      .sort((left, right) => {
        const rightScore = right.analysis?.technicalScore ?? right.technicalScore ?? 0;
        const leftScore = left.analysis?.technicalScore ?? left.technicalScore ?? 0;

        if (rightScore !== leftScore) {
          return rightScore - leftScore;
        }

        return left.turnoverRank - right.turnoverRank;
      })
      .slice(0, SCREENER_RESULT_LIMIT);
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
  const query = getCandidateQuoteQuery(safeName, candidates);

  if (!safeName || (!forceRefresh && state.liveCandidateData.has(safeName))) {
    return;
  }

  try {
    if (!silent && !state.selectedResearchSymbol) {
      state.researchMessage = `正在刷新 ${safeName} 最新行情...`;
      render();
    }

    const payload = await fetchDailyStock(query, 260, { forceRefresh });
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

async function refreshDefaultCandidatePool(options = {}) {
  const forceRefresh = options.forceRefresh !== false;
  const queries = listCandidateQuoteQueries(candidates);

  for (const item of queries) {
    await refreshCandidateLiveData(item.name, {
      silent: true,
      forceRefresh
    });
  }

  render();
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

  document.getElementById("live-refresh-button").addEventListener("click", () => {
    loadLiveConsole();
  });

  document.getElementById("live-save-control-button").addEventListener("click", () => {
    saveLiveControlState();
  });

  document.getElementById("live-evaluate-button").addEventListener("click", () => {
    evaluateLiveStrategyAndRisk();
  });

  document.getElementById("morning-generate-button")?.addEventListener("click", () => {
    loadMorningBrief();
  });

  document.getElementById("review-refresh-button")?.addEventListener("click", () => {
    loadReviewPanel();
  });

  document.getElementById("review-wf-button")?.addEventListener("click", () => {
    runReviewWalkForward();
  });

  document.getElementById("review-lifecycle-button")?.addEventListener("click", () => {
    evaluateReviewLifecycle();
  });

  document.getElementById("live-strategy-select").addEventListener("change", (event) => {
    const nextStrategy = event.target.value;

    if (!nextStrategy) {
      return;
    }

    state.liveSelectedStrategy = nextStrategy;
    state.liveSignal = null;
    state.liveRisk = null;
    const label = (state.liveStrategies.items || []).find((item) => item.name === nextStrategy)?.label || nextStrategy;
    state.liveMessage = `已切换策略：${label}。点击「评估并审批」生成信号。`;
    render();
  });

  document.getElementById("live-order-amount").addEventListener("input", (event) => {
    state.liveOrderAmount = Number(event.target.value || 0);
    render();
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
    const analysisViewButton = event.target.closest("[data-analysis-view]");
    const analysisPoolButton = event.target.closest("[data-analysis-pool]");
    const batchAnalyzeButton = event.target.closest("[data-batch-analyze]");
    const portfolioSymbolButton = event.target.closest("[data-portfolio-symbol]");
    const liveViewButton = event.target.closest("[data-live-view]");
    const marketBatchButton = event.target.closest("[data-market-batch]");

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

    if (analysisViewButton) {
      state.analysisViewMode = analysisViewButton.getAttribute("data-analysis-view");
      render();
    }

    if (analysisPoolButton) {
      state.analysisPoolSource = analysisPoolButton.getAttribute("data-analysis-pool");
      refreshPortfolioSummary([]);
      render();
    }

    if (batchAnalyzeButton) {
      batchAnalyzePool(batchAnalyzeButton.getAttribute("data-batch-analyze"), state.lastRankedCandidates);
    }

    if (portfolioSymbolButton) {
      selectResearchSymbol(portfolioSymbolButton.getAttribute("data-portfolio-symbol"));
      state.analysisViewMode = "single";
      setActiveSection("technical");
      render();
    }

    if (liveViewButton) {
      state.liveViewMode = liveViewButton.getAttribute("data-live-view");
      const evaluateButton = document.getElementById("live-evaluate-button");
      if (evaluateButton) {
        evaluateButton.textContent = state.liveViewMode === "portfolio" ? "批量评估" : "评估并审批";
      }
      render();
    }

    if (marketBatchButton) {
      state.analysisPoolSource = marketBatchButton.getAttribute("data-market-batch") || "screener";
      batchAnalyzePool(state.analysisPoolSource, state.lastRankedCandidates);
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
ensureServerCapabilities();
loadLiveConsole({ silent: true });
loadReviewPanel();
refreshDefaultCandidatePool({ forceRefresh: true });
setTimeout(() => {
  loadTrendCandidates();
}, 0);
