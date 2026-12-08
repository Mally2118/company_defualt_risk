import {RatioFormula} from "./formula";
import {ratios} from "./models";
import {Passport} from "./research";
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
export function MarketChart({ db, issuer, isin, fixed = false, issueQuotes, hero=false }) {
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
        hero ? "Котировки и кредитный риск" : metric === "price" ? "Динамика цены облигации" : "Динамика доходности"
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
      <div className={hero?"market-summary":"market-values"}>
      {hero && <div className="market-forecast"><small>MARS · первый вход в режим «Д», 6М</small>{db.proxy(issue?.issuer_id)?.pd!=null?<><strong>{fmt(100*db.proxy(issue.issuer_id).pd,2)}%</strong><small>Исторический прогноз на {date(db.proxy(issue.issuer_id).date)}</small><Passport db={db} row={db.proxy(issue.issuer_id)}/></>:<p>Нет доступного прогноза</p>}</div>}
      {last && (
        <div className="readout">
          {hero && <small className="market-value-label">{metric==="price"?"Цена, % номинала":"Доходность, % годовых"}</small>}
          {fmt(last[metric], 2)}
          <b>{metric==="price"?"% номинала":"% годовых"}</b> <small>на {date(last.date)}</small>
        </div>
      )}
      </div>
      <Chart height={hero?300:230} unit={metric==="price"?"% номинала":"% годовых"} series={[{ name: issue?.name || "Цена", points }]} />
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
 return <Panel className="overview-search" title="Анализ кредитного риска">
 <input className="analysis-search" aria-label="Поиск компании или облигации" placeholder="Компания, ИНН, выпуск или ISIN" value={query} onChange={e=>setQuery(e.target.value)}/>
 {term && <div className="search-results"><ul>{companies.map(i=><li key={i.id}><a href={link("issuer",i.id)}>{i.name} · ИНН {i.inn}</a></li>)}{issues.map(i=><li key={i.isin}><a href={link("issue",i.isin)}>{i.name} · {i.isin} · {db.byId.get(i.issuer_id)?.name}</a></li>)}</ul>{!companies.length&&!issues.length&&<p role="status">Совпадений нет</p>}</div>}
 </Panel>;
}
export function Overview({db}) {
 const issuers=[...new Map(db.issuers.map(i=>[i.id,i])).values()];
 const risk=issuers.filter(i=>!db.defaultIds.has(i.id)&&db.diagnostics.get(i.id)?.tier>=2).length;
 const sectors=Object.entries(issuers.reduce((acc,i)=>({...acc,[i.sector||"Не определена"]:(acc[i.sector||"Не определена"]||0)+1}),{})).sort((a,b)=>b[1]-a[1]);
 const groups=sectors.slice(0,5);if(sectors.length>5)groups.push(["Остальные",sectors.slice(5).reduce((sum,[,n])=>sum+n,0)]);
 // Largest remainder rounding ensures displayed sector shares sum to 100.0%.
 const units=groups.map(([,n])=>Math.floor(1000*n/issuers.length));
 groups.map(([,n],i)=>({i,f:1000*n/issuers.length-units[i]})).sort((a,b)=>b.f-a.f).slice(0,1000-units.reduce((a,b)=>a+b,0)).forEach(({i})=>units[i]++);
 let pct=0;const slices=groups.map(([,n],i)=>{const start=pct;pct+=100*n/issuers.length;return `${colors[i]} ${start}% ${pct}%`}).join(",");
 const latest=[...db.events].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
 const quality=db.research.experiments?.find(e=>e.target==="board"&&e.variant==="B")?.metrics;
 const bands=["Низкий риск","Умеренный риск","Повышенный риск","Высокий риск","Критический риск","Подтверждённое неисполненное событие","Недостаточно данных"];
 const counts=bands.map((_,tier)=>issuers.filter(i=>db.diagnostics.get(i.id)?.tier===(tier===6?-1:tier)).length);
 return <>
 <section className="overview-hero"><div className="overview-intro"><h1>Кредитный риск облигаций</h1><p>Сравнивайте российских эмитентов по котировкам, отчётности и шестимесячному прогнозу кредитного события.</p><div className="hero-actions"><a className="btn primary" href={link("catalog")}>Открыть каталог →</a><button onClick={()=>exportCsv("Эмитенты.csv",[["Эмитент","ИНН","Отрасль"],...issuers.map(i=>[i.name,i.inn,i.sector])])}>Скачать CSV</button></div></div><MarketChart db={db} hero/></section>
 <div className="stats">
 <Stat icon={Building2} title="Эмитенты" value={issuers.length} note={sectors.length+" отраслевых групп"}/>
 <Stat icon={Layers3} title="Выпуски облигаций" value={db.issues.length} note="В каталоге исследования"/>
 <Stat icon={ShieldAlert} title="Записи о дефолте" value={db.events.filter(db.confirmed).length} note="Подтверждённые записи; не число компаний"/>
 <Stat icon={ChartNoAxesCombined} title="Под повышенным риском" value={risk} note="Эмитенты без дефолта в истории"/>
 </div>
 <p className="data-note">Рыночный снимок: {date(db.marketRetrieved)} · База: {date(db.metadata?.updated.evidence)} · Обучение: {date(db.research.generated_at)}. Прогнозы исторические, юридическая PD не рассчитана.</p>
 <AnalysisSearch db={db}/>
 <div className="dashgrid"><FinancialPreview db={db}/><Panel title="Структура выборки" sub="Распределение эмитентов по отраслям"><div className="donut" role="img" aria-label="Распределение эмитентов по отраслям" style={{background:`conic-gradient(${slices})`}}><div><strong>{issuers.length}</strong><small>эмитентов</small></div></div><div className="sectors">{groups.map(([name,n],i)=><div key={name}><i style={{background:colors[i]}}/><span>{name}</span><small>{n}</small><b>{fmt(units[i]/10,1)}%</b></div>)}</div></Panel></div>
 <Panel title="Кредитные события" sub="Последние записи в исторической базе" action={<a className="btn" href={link("events")}>Все события →</a>}><EventTable db={db} events={latest}/></Panel>
 <div className="split"><Panel title="Распределение риска" sub="Действующая кредитная диагностика; доли эмитентов каталога">{bands.map((name,i)=><p className="kv" key={name}><span>{name}</span><b>{fmt(100*counts[i]/issuers.length,1)}% · {counts[i]}</b></p>)}</Panel>
 <Panel title="Проверка прогноза" sub="MARS B · первый вход в режим «Д» за 6 месяцев">{quality?<><p className="kv">ROC-AUC<b>{fmt(quality.roc_auc,3)}</b></p><p className="kv">PR-AUC (AP)<b>{fmt(quality.pr_auc,3)}</b></p><p className="kv">Brier Score<b>{fmt(quality.brier,3)}</b></p></>:<p>Нет независимой оценки качества</p>}<p>{db.research.reason||db.research.status}</p><p>Метрики относятся к биржевому событию, а не юридическому дефолту.</p><details><summary>Почему юридическая PD не показана?</summary><p>{db.study?.legal_pd_reason||"Нет независимо проверенной юридической модели"}</p></details><a href={link("models")}>Результаты проверки →</a></Panel></div>
 </>;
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
      className="financial-preview" title="Финансовые показатели и формулы"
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
