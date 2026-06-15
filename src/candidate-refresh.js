const DEFAULT_CANDIDATE_SYMBOLS = [
  ["娌數鑲′唤", "002463"],
  ["沪电股份", "002463"],
  ["涓檯鏃垱", "300308"],
  ["中际旭创", "300308"],
  ["鏂版槗鐩?", "603986"],
  ["新易盛", "300502"],
  ["璧涘姏鏂?", "601127"],
  ["赛力斯", "601127"],
  ["涓囦赴濂ュ▉", "002085"],
  ["万丰奥威", "002085"]
];

function defaultSymbolForName(name) {
  return DEFAULT_CANDIDATE_SYMBOLS.find(([candidateName]) => candidateName === name)?.[1] || "";
}

export function getCandidateQuoteQuery(candidateName, candidates = []) {
  const candidate = candidates.find((item) => item.name === candidateName);
  return candidate?.symbol || defaultSymbolForName(candidateName) || candidateName;
}

export function listCandidateQuoteQueries(candidates = []) {
  const seen = new Set();
  const result = [];

  for (const candidate of candidates) {
    const query = candidate.symbol || defaultSymbolForName(candidate.name) || candidate.name;

    if (!query || seen.has(query)) {
      continue;
    }

    seen.add(query);
    result.push({
      name: candidate.name,
      query
    });
  }

  return result;
}
