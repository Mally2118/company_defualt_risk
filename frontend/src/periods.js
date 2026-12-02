const ends = ["03-31", "06-30", "09-30", "12-31"];
export const flows = [
  "revenue",
  "cost_of_sales",
  "profit",
  "operating_profit",
  "profit_before_tax",
  "ebit",
  "ebitda",
  "interest",
  "ocf",
  "investing_cf",
  "financing_cf",
  "capex",
];

export function individualQuarters(reports) {
  const sources = reports.filter((r) => r.flow_basis === "ytd");
  const groups = new Map();
  for (const r of sources) {
    const key = [r.issuer_id, r.standard, r.scope, r.unit, r.period].join("/");
    const old = groups.get(key);
    if (!old || old.published < r.published) groups.set(key, r);
  }
  const derived = [];
  for (const r of groups.values()) {
    const quarter = ends.indexOf(r.period.slice(5));
    const key = [
      r.issuer_id,
      r.standard,
      r.scope,
      r.unit,
      r.period.slice(0, 5) + ends[quarter - 1],
    ].join("/");
    const prior = quarter > 0 ? groups.get(key) : null;
    if (!prior) continue;
    const values = {
      ...r,
      frequency: "quarter",
      flow_basis: "quarter",
      derivation: { current: r, prior },
      verification:
        "Отдельный квартал: разность двух раскрытых накопительных отчётов. Баланс на конец квартала.",
    };
    values.published = [r.published, prior.published].sort().at(-1);
    values.available_from = [
      r.available_from || r.published,
      prior.available_from || prior.published,
    ]
      .sort()
      .at(-1);
    for (const field of flows)
      values[field] =
        Number.isFinite(r[field]) && Number.isFinite(prior[field])
          ? r[field] - prior[field]
          : null;
    derived.push(values);
  }
  return derived;
}
