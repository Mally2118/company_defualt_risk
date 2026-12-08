import React, { useState } from "react";
import {
  Building2,
  Layers3,
  ShieldAlert,
  ChartNoAxesCombined,
  ArrowUpRight,
  Download,
  CalendarDays,
} from "lucide-react";
import {
  fmt,
  date,
  link,
  Panel,
  Stat,
  Chart,
  Table,
  Empty,
  colors,
  Source,
} from "./components";
import { RatioFormula } from "./formula";
import { ratios } from "./models";

export function download(name, content, type) {
  const a = document.createElement("a"),
    url = URL.createObjectURL(new Blob([content], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function exportCsv(name, rows) {
  download(
    name,
    "\uFEFF" +
      rows
        .map((row) =>
          row
            .map((v) => '"' + String(v ?? "").replace(/"/g, '""') + '"')
            .join(";"),
        )
        .join("\r\n"),
    "text/csv;charset=utf-8",
  );
}
export function MarketChart({ db, issuer, isin, fixed = false, issueQuotes }) {
  const candidates = db.issues.filter(
    (i) =>
      db.q.get(i.isin)?.some((r) => r.price != null) &&
      (!issuer || issuer === i.issuer_id),
  );
  const [choice, setChoice] = useState(
      isin ||
        candidates.find((i) => i.issuer_id === "samolet")?.isin ||
        candidates[0]?.isin,
    ),
    [range, setRange] = useState(365),
    [metric, setMetric] = useState("price");
  const issue =
    candidates.find((i) => i.isin === (fixed ? isin : choice)) ||
    (!fixed && candidates[0]);
  const quotes = (issueQuotes || db.q.get(issue?.isin) || []).filter((q) =>
      Number.isFinite(q[metric]),
    ),
    last = quotes.at(-1),
    since = Date.parse(last?.date) - range * 86400000;
  const points = quotes
    .filter((r) => !range || Date.parse(r.date) >= since)
    .map((r) => ({ d: r.date, v: r[metric] }));
  return (
    <Panel
      title={
        metric === "price" ? "Динамика цены облигации" : "Динамика доходности"
      }
      sub={
        metric === "price"
          ? "Цена закрытия, % от номинала"
          : "Биржевая доходность, % годовых"
      }
      action={<span className="tag">MOEX ISS</span>}
    >
      <div className="charttools">
        {!fixed && candidates.length > 0 && (
          <select
            aria-label="Выпуск для графика"
            value={issue?.isin || ""}
            onChange={(e) => setChoice(e.target.value)}
          >
            {candidates.map((i) => (
              <option key={i.isin} value={i.isin}>
                {i.name} · {i.isin}
              </option>
            ))}
          </select>
        )}
        <div className="seg">
          {[
            [90, "3М"],
            [365, "1Г"],
            [0, "Всё"],
          ].map(([v, l]) => (
            <button
              key={v}
              className={range === v ? "sel" : ""}
              onClick={() => setRange(v)}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      {fixed && (
        <select value={metric} onChange={(e) => setMetric(e.target.value)}>
          <option value="price">Цена</option>
          <option value="yield">Доходность</option>
        </select>
      )}
      {last && (
        <div className="readout">
          {fmt(last[metric], 2)}
          <b>%</b> <small>на {date(last.date)}</small>
        </div>
      )}
      <Chart series={[{ name: issue?.name || "Цена", points }]} />
    </Panel>
  );
}
export function Overview({ db }) {
  const sectors = Object.entries(
    db.issuers.reduce(
      (a, i) => ({
        ...a,
        [i.sector || "Не определена"]:
          (a[i.sector || "Не определена"] || 0) + 1,
      }),
      {},
    ),
  ).sort((a, b) => b[1] - a[1]);
  const groups = sectors.slice(0, 5);
  if (sectors.length > 5)
    groups.push(["Остальные", sectors.slice(5).reduce((a, r) => a + r[1], 0)]);
  let pct = 0;
  const slices = groups
    .map(([n, v], i) => {
      const start = pct;
      pct += (100 * v) / db.issuers.length;
      return colors[i] + " " + start + "% " + pct + "%";
    })
    .join(",");
  const validPD = db.issuers
    .filter((i) => !db.defaultIds.has(i.id))
    .map((i) => db.latest(i.id))
    .filter((r) => r?.pd != null && r.date === db.retrieved.slice(0, 10));
  const meanPD = validPD.length
    ? (validPD.reduce((sum, r) => sum + r.pd, 0) * 100) / validPD.length
    : null;
  const quality = db.research.experiments?.find(
    (e) => e.target === "board" && e.variant === "B",
  )?.metrics;
  const defaults = db.events.filter(db.confirmed),
    latest = [...db.events]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 5);
  return (
    <>
      <div className="stats">
        <Stat
          icon={Building2}
          title="Эмитенты"
          value={fmt(db.issuers.length)}
          note={sectors.length + " отраслевых групп"}
        />
        <Stat
          icon={Layers3}
          title="Выпуски облигаций"
          value={fmt(db.issues.length)}
          note="В каталоге исследования"
          color="blue"
        />
        <Stat
          icon={ShieldAlert}
          title="События дефолта"
          value={fmt(defaults.length)}
          note="Подтверждённые записи"
          color="amber"
        />
        <Stat
          icon={ChartNoAxesCombined}
          title="Юридическая PD · 6 месяцев"
          value={meanPD == null ? "—" : fmt(meanPD, 2) + "%"}
          note={
            meanPD == null
              ? "Недостаточно данных"
              : validPD.length + " эмитентов на дату снимка"
          }
          color="purple"
        />
      </div>
      <Panel title="Даты и происхождение данных"><p>Обновление рыночного снимка: {date(db.marketRetrieved)}. Историческая база: {date(db.metadata?.updated.evidence)}. Обучение моделей: {date(db.research.generated_at)}.</p><p>Прогнозы относятся к историческим датам наблюдений. Рыночное обновление само по себе не пересчитывает MARS.</p></Panel><FinancialPreview db={db} />
      <div className="dashgrid">
        <MarketChart db={db} />
        <Panel title="Структура выборки" sub="По отраслям эмитентов">
          <div
            className="donut"
            style={{ background: "conic-gradient(" + slices + ")" }}
          >
            <div>
              <strong>{fmt(db.issuers.length)}</strong>
              <small>эмитентов</small>
            </div>
          </div>
          <div className="sectors">
            {groups.map(([n, v], i) => (
              <div key={n}>
                <i style={{ background: colors[i] }} />
                <span>{n}</span>
                <b>{fmt((v / db.issuers.length) * 100, 0)}%</b>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <Panel
        title="Кредитные события"
        sub="Последние записи в исторической базе"
        action={
          <a className="btn" href={link("events")}>
            Все события <ArrowUpRight size={15} />
          </a>
        }
      >
        <EventTable db={db} events={latest} />
      </Panel>
      <div className="split">
        <Panel title="Распределение риска" sub="Доли среди эмитентов каталога">
          {db.bands.map(([l, n]) => (
            <p className="kv" key={l}>
              {l}
              <b>
                {fmt((n / db.issuers.length) * 100, 1)}% · {n}
              </b>
            </p>
          ))}
        </Panel>
        <Panel title="Проверка прогноза">
          {quality && (
            <>
              <p className="kv">
                Режим «Д», MARS B · ROC-AUC<b>{fmt(quality.roc_auc, 3)}</b>
              </p>
              <p className="kv">
                PR-AUC (AP)<b>{fmt(quality.pr_auc, 3)}</b>
              </p>
            </>
          )}
          <p>{db.research.reason || db.research.status}</p>
          <a href={link("models")}>
            Результаты проверки <ArrowUpRight size={14} />
          </a>
        </Panel>
      </div>
    </>
  );
}
export function EventTable({ db, events }) {
  return (
    <Table
      heads={["Дата записи", "Эмитент", "Кредитное событие", "Документ"]}
      rows={events.map((e, i) => [
        date(e.date),
        db.byId.has(e.issuer_id) ? (
          <a href={link("issuer", e.issuer_id)}>
            {db.byId.get(e.issuer_id).name}
          </a>
        ) : (
          e.issuer_name || e.name || e.issuer_id
        ),
        <details className="eventdetails">
          <summary>
            <span className={"status " + (db.confirmed(e) ? "red" : "yellow")}>
              {db.eventLabel(e)}
            </span>
          </summary>
          <div>{e.description}</div>
          <small>
            {e.isin} · Начало просрочки или дата исполнения отражены в записи.{" "}
            {e.confirmed_on
              ? "Признание дефолта " + date(e.confirmed_on) + ". "
              : ""}
            {e.cured_on ? "Исполнение " + date(e.cured_on) : ""}
          </small>
        </details>,
        <a className="source" href={e.source} target="_blank" rel="noreferrer">
          Источник <ArrowUpRight size={13} />
        </a>,
      ])}
    />
  );
}
function FinancialPreview({ db }) {
  const [issuer, setIssuer] = useState("samolet");
  const featured = [
    "samolet",
    "baltic",
    "lsr",
    "jetlend",
    "etalon",
    "eurotrans",
  ];
  const reports = db.reports
    .filter((r) => r.issuer_id === issuer && Number.isFinite(r.assets))
    .sort(
      (a, b) =>
        b.period.localeCompare(a.period) ||
        b.published.localeCompare(a.published),
    );
  const report = reports[0];
  const values = ratios(report);
  const fields = [
    ["equity_assets", "Капитал / активы"],
    ["current_ratio", "Текущая ликвидность"],
    ["liabilities_assets", "Обязательства / активы"],
  ];
  return (
    <Panel
      title="Финансовые показатели и формулы"
      action={
        <a className="btn" href={link("issuer", issuer)}>
          Все показатели эмитента
        </a>
      }
    >
      <div className="filters">
        <select
          aria-label="Эмитент для финансовых показателей"
          value={issuer}
          onChange={(event) => setIssuer(event.target.value)}
        >
          {featured
            .filter((id) => db.byId.has(id))
            .map((id) => (
              <option key={id} value={id}>
                {db.byId.get(id).name}
              </option>
            ))}
        </select>
        {report && (
          <small>
            {date(report.period)} · {report.standard} ·{" "}
            {report.scope === "group" ? "группа" : "юрлицо"} · {report.unit}
          </small>
        )}
        {report && <Source url={report.source}>Отчётность</Source>}
      </div>
      {report ? (
        <Table
          heads={[
            "Активы",
            "Собственный капитал",
            ...fields.map(([name, label]) => (
              <RatioFormula
                name={name}
                label={label}
                report={report}
                value={values[name]}
              />
            )),
          ]}
          rows={[
            [
              fmt(report.assets, 2),
              fmt(report.equity, 2),
              ...fields.map(([name]) =>
                values[name] == null
                  ? "Недостаточно данных"
                  : fmt(values[name], 4),
              ),
            ],
          ]}
        />
      ) : (
        <Empty>В снимке нет раскрытого баланса эмитента.</Empty>
      )}
    </Panel>
  );
}
