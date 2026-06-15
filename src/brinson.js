function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function round(value, digits = 6) {
  return Number(toNumber(value).toFixed(digits));
}

export function brinsonAttribution({
  portfolioWeights = {},
  benchmarkWeights = {},
  portfolioReturns = {},
  benchmarkReturns = {}
} = {}) {
  const industries = [
    ...new Set([
      ...Object.keys(portfolioWeights),
      ...Object.keys(benchmarkWeights)
    ])
  ].sort();

  let totalAllocation = 0;
  let totalSelection = 0;
  let totalInteraction = 0;
  const byIndustry = [];

  for (const industry of industries) {
    const wp = toNumber(portfolioWeights[industry]);
    const wb = toNumber(benchmarkWeights[industry]);
    const rp = toNumber(portfolioReturns[industry]);
    const rb = toNumber(benchmarkReturns[industry]);
    const allocation = (wp - wb) * rb;
    const selection = wb * (rp - rb);
    const interaction = (wp - wb) * (rp - rb);

    totalAllocation += allocation;
    totalSelection += selection;
    totalInteraction += interaction;

    byIndustry.push({
      industry,
      Wp: round(wp, 4),
      Wb: round(wb, 4),
      Rp: round(rp, 4),
      Rb: round(rb, 4),
      allocation: round(allocation),
      selection: round(selection),
      interaction: round(interaction),
      total: round(allocation + selection + interaction)
    });
  }

  byIndustry.sort((left, right) => right.total - left.total);

  const portfolioReturn = Object.keys(portfolioWeights).reduce(
    (sum, industry) => sum + toNumber(portfolioWeights[industry]) * toNumber(portfolioReturns[industry]),
    0
  );
  const benchmarkReturn = Object.keys(benchmarkWeights).reduce(
    (sum, industry) => sum + toNumber(benchmarkWeights[industry]) * toNumber(benchmarkReturns[industry]),
    0
  );
  const excessReturn = portfolioReturn - benchmarkReturn;

  return {
    portfolioReturn: round(portfolioReturn, 4),
    benchmarkReturn: round(benchmarkReturn, 4),
    excessReturn: round(excessReturn, 4),
    allocationEffect: round(totalAllocation),
    selectionEffect: round(totalSelection),
    interactionEffect: round(totalInteraction),
    byIndustry
  };
}

export function brinsonDemoPayload() {
  return {
    portfolioWeights: {
      通信: 0.3,
      电子: 0.25,
      电力设备: 0.2,
      国防军工: 0.1,
      有色金属: 0.1,
      银行: 0.05
    },
    benchmarkWeights: {
      通信: 0.05,
      电子: 0.1,
      电力设备: 0.08,
      国防军工: 0.05,
      有色金属: 0.06,
      银行: 0.18,
      食品饮料: 0.15,
      医药生物: 0.12,
      其他: 0.21
    },
    portfolioReturns: {
      通信: 0.115,
      电子: 0.072,
      电力设备: 0.02,
      国防军工: 0.015,
      有色金属: 0.06,
      银行: 0.005
    },
    benchmarkReturns: {
      通信: 0.097,
      电子: 0.056,
      电力设备: 0.014,
      国防军工: 0.008,
      有色金属: 0.048,
      银行: -0.012,
      食品饮料: -0.026,
      医药生物: 0.001,
      其他: -0.008
    }
  };
}
