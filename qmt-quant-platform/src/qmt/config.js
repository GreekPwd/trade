export const DEFAULT_QMT_INSTALL_PATH = "D:\\workspace\\JHJZSP\\JHJZSP";

export function normalizeQmtConfig(input = {}) {
  return {
    installPath: String(input.installPath || DEFAULT_QMT_INSTALL_PATH).trim(),
    accountType: String(input.accountType || "stock").trim(),
    mode: String(input.mode || "mock").trim(),
    liveTradingEnabled: Boolean(input.liveTradingEnabled)
  };
}
