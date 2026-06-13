export function filterQmtPositions(positions, filter = "all") {
  const list = Array.isArray(positions) ? positions : [];

  if (filter === "high-risk") {
    return list.filter((item) => (item.advice?.priorityScore || 0) >= 80);
  }

  if (filter === "profitable") {
    return list.filter((item) => Number(item.profitPercent || 0) > 0);
  }

  if (filter === "pending") {
    return list.filter((item) => (item.advice?.priorityScore || 0) >= 50);
  }

  return list;
}

export function countHighPriorityPositions(positions) {
  return filterQmtPositions(positions, "high-risk").length;
}
