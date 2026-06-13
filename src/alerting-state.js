function severityRank(level) {
  return level === "high" ? 2 : level === "medium" ? 1 : 0;
}

export function buildAlertFingerprint(alert) {
  return [
    alert.symbol || "",
    alert.adviceLabel || "",
    alert.reason || ""
  ].join("::");
}

export function filterAlertsForDelivery({
  alerts,
  sentState,
  now,
  cooldownMs,
  minimumSeverity = "medium"
}) {
  const deliverable = [];
  const suppressed = [];
  const threshold = severityRank(minimumSeverity);

  for (const alert of alerts || []) {
    const fingerprint = buildAlertFingerprint(alert);
    const lastSentAt = sentState.get(fingerprint);
    const withinCooldown = typeof lastSentAt === "number" && now - lastSentAt < cooldownMs;
    const belowThreshold = severityRank(alert.severity) < threshold;

    if (withinCooldown || belowThreshold) {
      suppressed.push({ ...alert, fingerprint });
      continue;
    }

    deliverable.push({ ...alert, fingerprint });
  }

  return {
    deliverable,
    suppressed
  };
}

export function summarizeAlertLog(entries) {
  const items = [...(entries || [])]
    .sort((left, right) => right.time - left.time)
    .slice(0, 10)
    .map((item) => {
      const date = new Date(item.time).toLocaleString("zh-CN", { hour12: false });
      return `${date}｜${item.name || item.symbol}｜${item.adviceLabel}｜${item.reason}`;
    });

  return {
    summary: items.length ? `最近 ${items.length} 条提醒` : "暂无提醒日志",
    items
  };
}
