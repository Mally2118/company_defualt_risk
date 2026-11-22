import React, { useState } from "react";
import { Chart, Table, fmt, date, Empty } from "./components";
import { ratios } from "./models.js";

export const formulas = {
  current_ratio: "Оборотные активы / краткосрочные обязательства",
  quick_ratio:
    "(Денежные средства + краткосрочные финансовые вложения + дебиторская задолженность) / краткосрочные обязательства",
  absolute_ratio:
    "(Денежные средства + краткосрочные финансовые вложения) / краткосрочные обязательства",
  cash_short_debt: "Денежные средства / краткосрочный долг",
  debt_ebitda: "Долг / EBITDA за год или последние 12 месяцев",
  net_debt_ebitda:
    "(Долг − денежные средства) / EBITDA за год или последние 12 месяцев",
  debt_equity: "Долг / собственный капитал",
  equity_assets: "Собственный капитал / активы",
  liabilities_assets: "Обязательства / активы",
  interest_cover: "EBIT / процентные расходы",
  roa_end: "Чистая прибыль за год / активы на конец периода",
  roe_end: "Чистая прибыль за год / собственный капитал на конец периода",
  profit_margin: "Чистая прибыль / выручка",
  ebitda_margin: "EBITDA / выручка",
  ocf_debt: "Годовой операционный денежный поток / долг",
  fcf: "Операционный денежный поток − капитальные затраты",
};
export function RatioName({ name, label }) {
  return (
    <span
      tabIndex={0}
      title={formulas[name]}
      className={formulas[name] ? "defined" : ""}
    >
      {label}
    </span>
  );
}
const frequency = {
  annual: "год",
  half: "полугодие",
  quarter: "квартал",
  nine_months: "9 месяцев",
  ttm: "12 месяцев",
};
export function FinHistory({ rows }) {
  const group = (r) =>
    [
      r.standard,
      r.scope === "group" ? "группа" : "юрлицо",
      frequency[r.frequency] || r.frequency,
      r.unit,
    ].join(" · ");
  const keys = [...new Set(rows.map(group))],
    [basis, setBasis] = useState(
      keys.find((k) => k.includes(" · год · ")) || keys[0],
    ),
    [field, setField] = useState("revenue");
  if (!rows.length) return null;
  const metrics = {
    revenue: "Выручка",
    profit: "Чистая прибыль",
    debt: "Долг",
    net_debt_ebitda: "Чистый долг / EBITDA",
    equity: "Собственный капитал",
  };
  const matching = rows.filter((r) => group(r) === basis),
    points = matching
      .map((r) => ({ d: r.period, v: r[field] ?? ratios(r)[field] }))
      .filter((r) => r.v != null);
  return (
    <>
      <div className="filters">
        <select
          aria-label="Показатель динамики"
          value={field}
          onChange={(e) => setField(e.target.value)}
        >
          {Object.entries(metrics).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select
          aria-label="Сопоставимые периоды"
          value={basis}
          onChange={(e) => setBasis(e.target.value)}
        >
          {keys.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      <Chart
        unit={field === "net_debt_ebitda" ? "×" : matching[0]?.unit}
        series={[{ name: metrics[field], points }]}
      />
    </>
  );
}
export function TradingStats({ quotes = [] }) {
  const valid = quotes.filter((q) => Number.isFinite(q.price) && q.price > 0),
    last = valid.at(-1);
  if (!last) return <Empty>Нет закрытий для расчёта изменений.</Empty>;
  const end = Date.parse(last.date),
    day = 86400000;
  function change(days) {
    const t = end - days * day;
    const prev = valid
      .filter(
        (q) => Date.parse(q.date) <= t && Date.parse(q.date) >= t - 7 * day,
      )
      .at(-1);
    return prev ? (last.price / prev.price - 1) * 100 : null;
  }
  const recent = valid.filter((q) => Date.parse(q.date) >= end - 90 * day),
    returns = [];
  for (let i = 1; i < recent.length; i++)
    if (Date.parse(recent[i].date) - Date.parse(recent[i - 1].date) <= 4 * day)
      returns.push(Math.log(recent[i].price / recent[i - 1].price));
  const mean = returns.reduce((a, b) => a + b, 0) / (returns.length || 1),
    vol =
      returns.length >= 40
        ? 100 *
          Math.sqrt(
            (252 * returns.reduce((s, x) => s + (x - mean) ** 2, 0)) /
              (returns.length - 1),
          )
        : null;
  return (
    <>
      <Table
        heads={[
          "Срез",
          "30 дней",
          "90 дней",
          "180 дней",
          "Волатильность за 90 дней¹",
        ]}
        rows={[
          [
            date(last.date),
            ...[30, 90, 180].map((n) =>
              change(n) == null ? "—" : fmt(change(n), 2) + "%",
            ),
            vol == null ? "—" : fmt(vol, 2) + "%",
          ],
        ]}
      />
      <small>
        Изменение цены без купонов. ¹ Годовое стандартное отклонение
        логарифмических изменений по соседним сессиям, минимум 40 пар, множитель
        √252. Перерывы более четырёх календарных дней исключены.
      </small>
    </>
  );
}
