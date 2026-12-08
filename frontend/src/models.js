// Deterministic browser implementation of ml/features.py and ml/mars.py.
export const ratioDefinitions = {
  current_ratio: ["current_assets", "current_liabilities"],
  quick_ratio: ["cash+short_investments+receivables", "current_liabilities"],
  absolute_ratio: ["cash+short_investments", "current_liabilities"],
  cash_short_debt: ["cash", "short_debt"],
  debt_ebitda: ["debt", "ebitda"],
  net_debt_ebitda: ["debt-cash", "ebitda"],
  debt_equity: ["debt", "equity"],
  equity_assets: ["equity", "assets"],
  liabilities_assets: ["liabilities", "assets"],
  interest_cover: ["ebit", "interest"],
  roa_end: ["profit", "assets"],
  roe_end: ["profit", "equity"],
  profit_margin: ["profit", "revenue"],
  ebitda_margin: ["ebitda", "revenue"],
  ocf_debt: ["ocf", "debt"],
};
function expression(r, key) {
  const terms = key.split(/[+-]/).map((k) => r[k]);
  if (!terms.every(Number.isFinite)) return null;
  return key.includes("-")
    ? terms[0] - terms[1]
    : terms.reduce((a, b) => a + b, 0);
}
export function ratios(r = {}) {
  const result = {};
  for (const [name, [a, b]] of Object.entries(ratioDefinitions)) {
    const financial =
      r.kind === "financial" &&
      ![
        "cash_short_debt",
        "debt_equity",
        "equity_assets",
        "liabilities_assets",
        "roa_end",
        "roe_end",
      ].includes(name);
    const annual =
      [
        "debt_ebitda",
        "net_debt_ebitda",
        "roa_end",
        "roe_end",
        "ocf_debt",
      ].includes(name) && !["annual", "ttm"].includes(r.frequency);
    const x = expression(r, a),
      y = r[b];
    result[name] =
      !financial && !annual && Number.isFinite(x) && Number.isFinite(y) && y > 0
        ? x / y
        : null;
  }
  result.fcf = expression(r, "ocf-capex");
  return result;
}
export const altmanVersions = {
  public_manufacturing: ["Z", [1.2, 1.4, 3.3, 0.6, 1], [1.81, 2.99]],
  private_manufacturing: [
    "Z′",
    [0.717, 0.847, 3.107, 0.42, 0.998],
    [1.23, 2.9],
  ],
  non_manufacturing: ["Z″", [6.56, 3.26, 6.72, 1.05], [1.1, 2.6]],
};
export function altman(r, kind) {
  if (!Object.hasOwn(altmanVersions, kind))
    return {
      score: null,
      version: null,
      zone: "Вне области применения",
      missing: [],
    };
  const [version, weights, [low, high]] = altmanVersions[kind],
    capital = kind === "public_manufacturing" ? "market_cap" : "equity";
  const fields = [
    "current_assets",
    "current_liabilities",
    "retained_earnings",
    "ebit",
    "assets",
    "liabilities",
    capital,
  ];
  if (weights.length === 5) fields.push("revenue");
  const missing = fields.filter(
    (k) =>
      !Number.isFinite(r[k]) ||
      (["assets", "liabilities"].includes(k) && r[k] <= 0),
  );
  if (!["annual", "ttm"].includes(r.frequency)) missing.push("annual_or_ttm");
  if (missing.length)
    return { score: null, version, zone: "Недостаточно данных", missing };
  const a = r.assets,
    x = [
      (r.current_assets - r.current_liabilities) / a,
      r.retained_earnings / a,
      r.ebit / a,
      r[capital] / r.liabilities,
      r.revenue / a,
    ];
  const score = weights.reduce((acc, w, j) => acc + w * x[j], 0);
  return {
    score,
    version,
    inputs: x.slice(0, weights.length),
    zone:
      score < low
        ? "Зона риска"
        : score > high
          ? "Устойчивая зона"
          : "Серая зона",
    missing,
  };
}
export function predict(model, features = {}, asOf = null) {
  if (!model?.terms)
    return { pd: null, factors: [], reason: "Калиброванная модель недоступна" };
  if (asOf && model.usable_from && asOf < model.usable_from)
    return {
      pd: null,
      factors: [],
      reason: "Модель ещё не была доступна на дату прогноза",
    };
  const data = model.preprocess;
  const observed = data.filter((p) => Number.isFinite(features[p.name]));
  if (!observed.length)
    return { pd: null, factors: [], reason: "Недостаточно данных" };
  if (model.require_both_groups &&
      new Set(observed.map((p) => p.name.startsWith("market_"))).size < 2)
    return { pd: null, factors: [], reason: "Для MARS-C нужны финансовые и рыночные признаки" };
  const x = data.map((p) => {
    const value = Number.isFinite(features[p.name])
      ? features[p.name]
      : p.median;
    return (Math.max(p.low, Math.min(value, p.high)) - p.median) / p.scale;
  });
  x.push(...data.map((p) => (Number.isFinite(features[p.name]) ? 0 : 1)));
  const factors = model.terms.map((term, i) => {
    const basis = term.reduce(
      (prod, [j, k, s]) => prod * Math.max(0, s * (x[j] - k)),
      1,
    );
    const names = term.map(
      ([j]) =>
        (j >= data.length ? "Пропуск · " : "") + data[j % data.length].name,
    );
    return {
      name: names.join(" × "),
      basis, coefficient:model.coefficients[i], term, transformed:x,
      rawContribution: basis * model.coefficients[i],
      contribution: basis * model.coefficients[i] * model.calibration[0],
    };
  });
  const rawLogit =
    model.intercept + factors.reduce((sum, f) => sum + f.rawContribution, 0);
  const logit = model.calibration[1] + model.calibration[0] * rawLogit;
  return {
    logit,
    rawLogit,
    pd: 1 / (1 + Math.exp(-logit)),
    factors: factors.sort(
      (a, b) => Math.abs(b.contribution) - Math.abs(a.contribution),
    ),
    reason: null,
  };
}
