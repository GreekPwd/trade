export function parseImportedSymbols(text) {
  const tokens = String(text || "")
    .split(/[\r\n,;，；\t ]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  return [...new Set(tokens)];
}
