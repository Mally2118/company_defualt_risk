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
      {(
        <select aria-label="Показатель графика" value={metric} onChange={(e) => setMetric(e.target.value)}>
          <option value="price">Цена</option>
          <option value="yield">Доходность</option>
        </select>
      )}
      {last && (
        <div className="readout">
          {fmt(last[metric], 2)}
          <b>{metric==="price"?"% номинала":"% годовых"}</b> <small>на {date(last.date)}</small>
        </div>
      )}
      <Chart unit={metric==="price"?"% номинала":"% годовых"} series={[{ name: issue?.name || "Цена", points }]} />
      <Source url={last?.source || issue?.market_source || issue?.source}>Источник котировок</Source>
    </Panel>
  );
}
function AnalysisSearch({db}) {
 const [query,setQuery]=useState("");
 const norm=s=>String(s||"").toLowerCase().replaceAll("ё","е");
 const term=norm(query).trim();
 const companies=term?db.issuers.filter(i=>norm([i.name,i.inn,i.aliases].join(" ")).includes(term)).slice(0,8):[];
 const issues=term?db.issues.filter(i=>norm([i.name,i.isin,db.byId.get(i.issuer_id)?.name,db.byId.get(i.issuer_id)?.inn].join(" ")).includes(term)).slice(0,8):[];
 return <Panel title="Анализ кредитного риска" sub="Выберите компанию или облигационный выпуск для оценки кредитного состояния эмитента">
 <input className="analysis-search" aria-label="Поиск компании или облигации" placeholder="Компания, ИНН, выпуск или ISIN" value={query} onChange={e=>setQuery(e.target.value)}/>
 {term && <div className="search-results"><ul>{companies.map(i=><li key={i.id}><a href={link("issuer",i.id)}>{i.name} · ИНН {i.inn}</a></li>)}{issues.map(i=><li key={i.isin}><a href={link("issue",i.isin)}>{i.name} · {i.isin} · {db.byId.get(i.issuer_id)?.name}</a></li>)}</ul>{!companies.length&&!issues.length&&<p role="status">Совпадений нет</p>}</div>}
 </Panel>;
}
export function Overview({db}) {
 const issuers=[...new Map(db.issuers.map(i=>[i.id,i])).values()];
 const risk=issuers.filter(i=>!db.defaultIds.has(i.id)&&db.diagnostics.get(i.id)?.tier>=2).length;
 const defaults=issuers.filter(i=>db.defaultIds.has(i.id)).length;
 const latest=[...db.events].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3);
 return <><AnalysisSearch db={db}/><div className="stats">
 <Stat icon={Building2} title="Эмитенты" value={issuers.length} note="Уникальные компании каталога"/>
 <Stat icon={Layers3} title="Выпуски облигаций" value={db.issues.length} note="В каталоге"/>
 <Stat icon={ChartNoAxesCombined} title="Под повышенным риском" value={risk} note="Повышенный, высокий или критический риск"/>
 <Stat icon={ShieldAlert} title="Дефолт в истории" value={defaults} note="Уникальные эмитенты с подтверждённым событием"/>
 </div><p className="data-note">Рыночный снимок: {date(db.marketRetrieved)} · База: {date(db.metadata?.updated.evidence)} · Обучение: {date(db.research.generated_at)}. Прогнозы исторические; обновление котировок не пересчитывает MARS.</p>
 <MarketChart db={db}/><Panel title="Кредитные события" sub="Три последние записи исторической базы" action={<a className="btn" href={link("events")}>Полная история</a>}><EventTable db={db} events={latest}/></Panel></>;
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
