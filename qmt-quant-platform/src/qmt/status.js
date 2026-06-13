export function getQmtStatus(config) {
  if (config.mode === "mock") {
    return {
      connected: false,
      code: "MOCK_MODE",
      message: "当前处于 mock 模式，未登录 QMT 也可以先完成网站和策略验证。"
    };
  }

  return {
    connected: false,
    code: "QMT_NOT_LOGGED_IN",
    message: "尚未检测到 QMT 登录连接，登录国泰君弘君智后再进行真实连接测试。"
  };
}

export function previewLiveOrder(order) {
  return {
    allowed: false,
    code: "LIVE_TRADING_DISABLED",
    order,
    message: "第一版平台禁止真实下单，只生成纸面订单预览。"
  };
}

export function buildMockAccount() {
  return {
    mode: "mock",
    totalAsset: 500000,
    cash: 312000,
    marketValue: 188000,
    positions: [
      {
        symbol: "002463",
        name: "沪电股份",
        quantity: 1000,
        available: 1000,
        cost: 96.2,
        lastPrice: 108.71
      },
      {
        symbol: "300750",
        name: "宁德时代",
        quantity: 200,
        available: 200,
        cost: 421.5,
        lastPrice: 437
      }
    ]
  };
}
