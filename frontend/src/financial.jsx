import React, { useState } from "react";
import { Chart, Table, fmt, date, Empty } from "./components";
import { Formula, RatioFormula, texNum } from "./formula";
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
export function RatioName({ name, label, report, value }) {
  return (
    <RatioFormula
      name={name}
      label={label}
      report={report}
      value={value}
      meaning={formulas[name]}
    />
  );
}
const frequency = {
  annual: "год",
  half: "полугодие",
  quarter: "квартал",
  nine_months: "9 месяцев",
  ttm: "12 месяцев",
};
export function FinHistory({ rows, selected }) {
  const group = (r) =>
    [
      r.standard,
      r.scope === "group" ? "группа" : "юрлицо",
      frequency[r.frequency] || r.frequency,
      r.unit,
    ].join(" · ");
  const [field, setField] = useState("assets");
  if (!rows.length) return null;
  const metrics = {
    assets: "Активы",
    liabilities: "Обязательства",
    ocf: "Операционный денежный поток",
    fcf: "Свободный денежный поток",
    ebitda: "EBITDA",
    debt_ebitda: "Долг / EBITDA",
    current_ratio: "Текущая ликвидность",
    revenue: "Выручка",
    profit: "Чистая прибыль",
    debt: "Долг",
    net_debt_ebitda: "Чистый долг / EBITDA",
    equity: "Собственный капитал",
  };
  const matching = [
      ...new Map(
        rows
          .filter((r) => group(r) === group(selected || rows[0]))
          .map((r) => [r.period, r])
          .reverse(),
      ).values(),
    ],
    points = matching
      .map((r) => ({ d: r.period, v: r[field] ?? ratios(r)[field] }))
      .filter((r) => r.v != null)
      .sort((a, b) => a.d.localeCompare(b.d));
  const current = points.find((p) => p.d === selected?.period),
    previous =
      current &&
      points.find(
        (p) =>
          Number(p.d.slice(0, 4)) === Number(current.d.slice(0, 4)) - 1 &&
          p.d.slice(4) === current.d.slice(4),
      );
  const yoy = previous?.v
    ? ((current.v - previous.v) / Math.abs(previous.v)) * 100
    : null;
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
      </div>
      <p className="kv">
        <span>
          Изменение за год{" "}
          <Formula
            source={selected?.source}
            title={"Изменение за год · " + metrics[field]}
            tex={"R=100\\frac{X_t-X_{t-12}}{|X_{t-12}|}"}
            variables={[
              [
                "Xₜ",
                "Последний отчётный период",
                current ? fmt(current.v, 3) + " · " + date(current.d) : null,
              ],
              [
                "Xₜ₋₁₂",
                "Сопоставимый период год назад",
                previous ? fmt(previous.v, 3) + " · " + date(previous.d) : null,
              ],
            ]}
            substitution={
              yoy == null
                ? null
                : "R=100\\frac{" +
                  texNum(current.v) +
                  "-(" +
                  texNum(previous.v) +
                  ")}{|" +
                  texNum(previous.v) +
                  "|}\\approx" +
                  texNum(yoy)
            }
            result={yoy == null ? null : fmt(yoy, 2) + "%"}
            meaning="Изменение относительно модуля значения за год до среза. Сопоставляются только одинаковые стандарт, периметр и длительность периода."
          />
        </span>
        <b>{yoy == null ? "—" : fmt(yoy, 2) + "%"}</b>
      </p>
      <Chart
        unit={
          ["net_debt_ebitda", "debt_ebitda", "current_ratio"].includes(field)
            ? "×"
            : matching[0]?.unit
        }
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
    return prev ? { prev, result: (last.price / prev.price - 1) * 100 } : {};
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
            ...[30, 90, 180].map((n) => (
              <PriceChange key={n} days={n} value={change(n)} last={last} />
            )),
            <>
              {vol == null ? "—" : fmt(vol, 2) + "%"}{" "}
              <Formula
                title="Волатильность цены"
                tex={
                  "\\sigma=100\\sqrt{252\\frac{\\sum_i(r_i-\\bar r)^2}{n-1}},\\quad r_i=\\ln(P_i/P_{i-1})"
                }
                variables={[
                  ["P", "Цена закрытия"],
                  ["n", "Число допустимых пар", returns.length],
                  [
                    "r̄",
                    "Среднее изменение",
                    returns.length ? fmt(mean, 6) : null,
                  ],
                ]}
                substitution={
                  vol == null
                    ? null
                    : "\\sigma=100\\sqrt{252\\cdot\\frac{" +
                      texNum(
                        returns.reduce((sum, r) => sum + (r - mean) ** 2, 0),
                      ) +
                      "}{" +
                      (returns.length - 1) +
                      "}}\\approx" +
                      texNum(vol)
                }
                result={vol == null ? null : fmt(vol, 2) + "% годовых"}
                meaning="Мера разброса изменений цены. Для расчёта нужны минимум 40 пар закрытий за 90 дней."
              />
            </>,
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
function PriceChange({ days, value: { prev, result }, last }) {
  return (
    <>
      {result == null ? "—" : fmt(result, 2) + "%"}{" "}
      <Formula
        title={"Изменение цены за " + days + " дней"}
        tex={"R=100\\left(\\frac{P_t}{P_0}-1\\right)"}
        variables={[
          [
            "Pₜ",
            "Цена последнего закрытия",
            fmt(last.price, 2) + "% · " + date(last.date),
          ],
          [
            "P₀",
            "Цена закрытия в начале окна",
            prev ? fmt(prev.price, 2) + "% · " + date(prev.date) : null,
          ],
        ]}
        substitution={
          prev
            ? "R=100\\left(\\frac{" +
              texNum(last.price) +
              "}{" +
              texNum(prev.price) +
              "}-1\\right)\\approx" +
              texNum(result)
            : null
        }
        result={result == null ? null : fmt(result, 2) + "%"}
        meaning="Процентное изменение цены без купонных выплат. Начальная цена берётся на границе окна или не более чем на семь дней раньше."
      />
    </>
  );
}
export function FinancialCompare({ db, ids }) {
  const [metric, setMetric] = useState("assets"),
    [basis, setBasis] = useState("МСФО / group");
  const [standard, scope] = basis.split(" / ");
  const choices = {
    assets: "Активы",
    liabilities: "Обязательства",
    equity: "Капитал",
    revenue: "Выручка",
    profit: "Чистая прибыль",
    ocf: "Операционный денежный поток",
  };
  const series = ids.slice(0, 6).map((id) => {
    const reports = db.reports.filter(
      (r) =>
        r.issuer_id === id &&
        r.standard === standard &&
        r.scope === scope &&
        r.frequency === "annual" &&
        r.unit === "млн ₽" &&
        Number.isFinite(r[metric]),
    );
    reports.sort((a, b) => a.published.localeCompare(b.published));
    const unique = [...new Map(reports.map((r) => [r.period, r])).values()];
    return {
      name: db.byId.get(id).name,
      points: unique.map((r) => ({ d: r.period, v: r[metric] })),
    };
  });
  return (
    <>
      <div className="filters">
        <select
          aria-label="Стандарт сравнения"
          value={basis}
          onChange={(e) => setBasis(e.target.value)}
        >
          <option value="МСФО / group">Год · МСФО группы</option>
          <option value="РСБУ / entity">Год · РСБУ юрлица</option>
        </select>
        <select
          aria-label="Метрика сравнения"
          value={metric}
          onChange={(e) => setMetric(e.target.value)}
        >
          {Object.entries(choices).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <Chart series={series} unit="млн ₽" />
      {ids.length > 6 && (
        <p>График показывает первые шесть выбранных компаний.</p>
      )}
      {series.some((s) => !s.points.length) && (
        <small>
          Нет сопоставимых данных:{" "}
          {series
            .filter((s) => !s.points.length)
            .map((s) => s.name)
            .join(", ")}
          .
        </small>
      )}
    </>
  );
}
