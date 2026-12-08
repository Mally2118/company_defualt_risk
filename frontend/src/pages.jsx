import {Dataset,issuerGroup} from "./dataset";
import {DiagnosisExplanation} from "./creditDiagnosis";
import { individualQuarters, flows } from "./periods";
import { moexIssue } from "./services/moex";
import React, { useState } from "react";
import { Search, ArrowUpRight } from "lucide-react";
import {
  Table,
  Panel,
  date,
  fmt,
  link,
  Chart,
  Empty,
  Source,
} from "./components";
import { MarketChart, EventTable } from "./overview";
import { Formula, texNum } from "./formula";
import { ratioDefinitions, ratios } from "./models.js";
import {
  FinancialCompare,
  FinHistory,
  TradingStats,
  RatioName,
} from "./financial";
import { Passport, History, featureName } from "./research";
import { CreditBadge, CreditDiagnosis } from "./creditDiagnosis";

const details = (db, id) => db.issues.filter((b) => b.issuer_id === id);
const ratings = (db, id) =>
  db.ratings
    .filter((r) => r.issuer_id === id)
    .sort((a, b) => b.date.localeCompare(a.date));
const reports = (db, id) =>
  db.reports
    .filter((r) => r.issuer_id === id)
    .sort(
      (a, b) =>
        b.period.localeCompare(a.period) ||
        b.published.localeCompare(a.published),
    );
const pd = (db, id) =>
  db.defaultIds.has(id)
    ? "Подтверждённый дефолт в истории; новый прогноз не рассчитан"
    : db.latest(id)?.pd != null
      ? fmt(db.latest(id).pd * 100, 2) + "%"
      : Object.keys(db.research.models || {}).length === 0
        ? "Юридическая PD не рассчитана: недостаточно данных для обучения и проверки модели"
        : !details(db, id).some((b) => db.q.get(b.isin)?.length)
          ? "Нет доступных котировок на дату"
          : !reports(db, id).length && !ratings(db, id).some((r) => r.rating)
            ? "Отсутствуют финансовые признаки и рейтинг"
            : "Нет пригодной независимой оценки";
export function Catalog({ db }) {
  const [search, setSearch] = useState(""),
    [sector, setSector] = useState(""),
    [status, setStatus] = useState("all"),
    [order, setOrder] = useState("risk"),
    [selected, setSelected] = useState([]),
    [limit, setLimit] = useState(25);
  const companies = db.issuers
    .filter(
      (i) =>
        (i.name + " " + (i.aliases || "") + " " + i.inn)
          .toLowerCase()
          .replaceAll("ё", "е")
          .includes(search.toLowerCase().replaceAll("ё", "е")) &&
        (!sector || sector === i.sector) &&
        (status === "all" ||
          (status === issuerGroup(db,i.id)) ||
          (status === "altman" && !!db.diagnostics.get(i.id)?.altman) ||
          (status === "default" && db.defaultIds.has(i.id)) ||
          (status === "board" && db.proxy(i.id)?.pd != null) ||
          (status === "unrated" && !ratings(db, i.id).some((r) => r.rating))),
    )
    .sort((a, b) =>
      order === "issues"
        ? details(db, b.id).length - details(db, a.id).length
        : order === "risk"
          ? db.diagnostics.get(b.id).tier - db.diagnostics.get(a.id).tier
            || (db.diagnostics.get(b.id).score ?? -1) - (db.diagnostics.get(a.id).score ?? -1)
            || a.name.localeCompare(b.name, "ru")
          : order === "board"
            ? (db.proxy(b.id)?.pd ?? -1) - (db.proxy(a.id)?.pd ?? -1)
            : a.name.localeCompare(b.name, "ru"),
    );
  const head = [
    "Компания",
    "Отрасль",
    "Кредитное состояние",
    "Баллы / 100",
    "Ключевые признаки",
    "Покрытие",
    "Юридическая PD 6М",
    "Режим «Д», 6М · MARS",
    "Альтман",
    "Дата анализа",
    "Объяснение",
  ];
  const line = (i) => {
    const diagnosis = db.diagnostics.get(i.id);
    const altman = diagnosis.altman;
    const signals = diagnosis.negatives.length ? diagnosis.negatives : diagnosis.positives;
    return [
      <a href={link("issuer", i.id)}>{i.name}</a>,
      i.sector,
      <CreditBadge diagnosis={diagnosis} />,
      diagnosis.score,
      <small>{signals.slice(0,2).map((f) => f.text).join(" · ") || (diagnosis.score === null ? diagnosis.gaps[0] : "—")}</small>,
      diagnosis.coverage,
      db.latest(i.id) && !db.defaultIds.has(i.id) ? (
        <>{pd(db, i.id)} · {date(db.latest(i.id).date)} <Passport db={db} row={db.latest(i.id)} /></>
      ) : pd(db, i.id),
      db.proxy(i.id)?.pd != null
        ? fmt(100 * db.proxy(i.id).pd, 2) + "% · " + date(db.proxy(i.id).date)
        : "—",
      altman ? fmt(altman.score,3)+" · "+altman.version+" · "+altman.zone : "—",
      date(diagnosis.t),
      <><DiagnosisExplanation diagnosis={diagnosis} issuer={i}/>{db.proxy(i.id) && <Passport db={db} row={db.proxy(i.id)}/>}</>,
    ];
  };
  return (
    <>
      <Dataset db={db} onFilter={v=>{setStatus(v);setLimit(25)}}/>
      <Panel title="Компании" sub={"Найдено компаний · " + companies.length}>
        <div className="filters">
          <label className="search">
            <Search size={16} />
            <input
              placeholder="Название или ИНН"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(25);
              }}
            />
          </label>
          <select
            aria-label="Отрасль"
            value={sector}
            onChange={(e) => setSector(e.target.value)}
          >
            <option value="">Все отрасли</option>
            {[...new Set(db.issuers.map((i) => i.sector))].sort().map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select
            aria-label="Фильтр данных"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">Все статусы</option>
            <option value="default">Есть дефолт в реестре</option>
            <option value="risk">Под повышенным риском</option><option value="stable">Относительно стабильные</option><option value="unknown">Недостаточно данных</option><option value="altman">Есть Альтман</option><option value="board">Есть оценка режима «Д»</option>
            <option value="unrated">Без записей рейтинга</option>
          </select>
          <select
            aria-label="Сортировка"
            value={order}
            onChange={(e) => setOrder(e.target.value)}
          >
            <option value="name">По названию</option>
            <option value="issues">По числу выпусков</option>
            <option value="risk">По кредитному состоянию</option>
            <option value="board">По вероятности режима «Д»</option>
          </select>
        </div>
        <Table
          heads={["Сравнить", ...head]}
          rows={companies
            .slice(0, limit)
            .map((i) => [
              <input
                type="checkbox"
                aria-label={"Сравнить " + i.name}
                checked={selected.includes(i.id)}
                onChange={() =>
                  setSelected(
                    selected.includes(i.id)
                      ? selected.filter((k) => k !== i.id)
                      : [...selected, i.id],
                  )
                }
              />,
              ...line(i),
            ])}
        />
        {limit < companies.length && (
          <button onClick={() => setLimit(limit + 25)}>Ещё 25 компаний</button>
        )}
      </Panel>
      {selected.length > 0 && (
        <Panel title="Сравнение компаний">
          {selected.length > 1 && <FinancialCompare db={db} ids={selected} />}
          <Table
            heads={head}
            rows={selected.map((id) => line(db.byId.get(id)))}
          />
        </Panel>
      )}
    </>
  );
}
function IssueTable({ db, rows }) {
  return (
    <Table
      heads={["Выпуск", "ISIN", "Эмитент", "Погашение", "Купон, %", "Цена, %"]}
      rows={rows.map((i) => [
        <a href={link("issue", i.isin)}>{i.name}</a>,
        i.isin,
        <a href={link("issuer", i.issuer_id)}>
          {db.byId.get(i.issuer_id)?.name}
        </a>,
        date(i.maturity),
        fmt(i.coupon, 2),
        fmt(db.q.get(i.isin)?.at(-1)?.price, 2),
      ])}
    />
  );
}
export function Bonds({ db, isin }) {
  const [s, setS] = useState(""),
    [n, setN] = useState(50);
  const [live, setLive] = useState(null),
    [marketStatus, setMarketStatus] = useState("");
  async function refreshMarket() {
    setMarketStatus("Загрузка данных ISS…");
    try {
      const data = await moexIssue(isin);
      setLive(data);
      setMarketStatus(
        data.quotes.length
          ? "Ответ ISS получен"
          : "ISS не вернула закрытий за последний год",
      );
    } catch (error) {
      setMarketStatus(
        "ISS недоступна · показан сохранённый снимок. Возможна ошибка сети или доверия к сертификату ISS. " +
          (error.message || "Сетевая ошибка"),
      );
    }
  }
  if (isin) {
    const i = db.issues.find((i) => i.isin === isin);
    if (!i) return <Empty>Выпуск отсутствует в каталоге.</Empty>;
    const combined = new Map((db.q.get(isin) || []).map((q) => [q.date, q]));
    for (const observed of live?.quotes || []) {
      const previous = combined.get(observed.date);
      if (
        !previous?.source ||
        ["TQRD", "TQCB", "EQDB", "EQOB"].indexOf(observed.board) <=
          ["TQRD", "TQCB", "EQDB", "EQOB"].indexOf(previous.board)
      )
        combined.set(observed.date, observed);
    }
    const quotes = [...combined.values()].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const q = quotes.at(-1),
      e = db.events.filter((e) => e.isin === isin);
    const annualCoupon =
      Number.isFinite(q?.coupon) && q.face > 0
        ? (q.face * q.coupon) / 100
        : null;
    const cleanPrice =
      q?.price > 0 && q.face > 0 ? (q.price * q.face) / 100 : null;
    const runningYield =
      annualCoupon != null && cleanPrice > 0
        ? (100 * annualCoupon) / cleanPrice
        : null;
    return (
      <>
        <CreditDiagnosis diagnosis={db.diagnostics.get(i.issuer_id)} issuerName={db.byId.get(i.issuer_id)?.name} />
        <Panel
          title={i.name}
          sub={isin}
          action={
            <button
              onClick={refreshMarket}
              disabled={marketStatus.startsWith("Загрузка")}
            >
              Обновить из MOEX ISS
            </button>
          }
        >
          <p role="status">
            {marketStatus ||
              "Подготовленная выгрузка от " +
                date(db.marketRetrieved || db.retrieved)}{" "}
            {live && " · " + new Date(live.retrieved).toLocaleString("ru-RU")}
          </p>
          {live && <p>Котировки выпуска обновлены отдельно. Диагноз эмитента рассчитан по общему срезу выпусков.</p>}
          {live && (
            <details>
              <summary>Торговые режимы ISS</summary>
              <Table
                heads={["Режим", "Код", "Последняя сессия", "Допуск сейчас"]}
                rows={live.boards.map((b) => [
                  b.title,
                  b.boardid,
                  date(b.history_till),
                  b.is_traded ? "Да" : "Нет",
                ])}
              />
              <Source url={live.source}>Карточка ISS</Source>
            </details>
          )}
          <a href={link("issuer", i.issuer_id)}>
            {db.byId.get(i.issuer_id)?.name}
          </a>
          <dl>
            {Object.entries({
              Номинал:
                fmt(q?.face ?? i.face) +
                " " +
                (i.currency === "SUR" ? "₽" : i.currency || ""),
              "Купонная ставка, % годовых": fmt(q?.coupon ?? i.coupon, 2),
              "Купонная ставка (метод)": (
                <Formula
                  title="Номинальная купонная ставка"
                  source={q?.source || i.source}
                  tex={"C_{ann}=N\\cdot c/100"}
                  variables={[
                    ["N", "Номинал на дату котировки", q?.face],
                    ["c", "Ставка ISS, % годовых", q?.coupon],
                  ]}
                  substitution={
                    annualCoupon == null
                      ? null
                      : "C_{ann}=" +
                        texNum(q.face) +
                        "\\cdot" +
                        texNum(q.coupon) +
                        "/100=" +
                        texNum(annualCoupon)
                  }
                  result={
                    annualCoupon == null
                      ? null
                      : fmt(annualCoupon, 2) + " в валюте номинала в год"
                  }
                  meaning="Годовой эквивалент по опубликованной ставке. Фактические купоны определяются условиями выпуска."
                />
              ),
              "Текущая купонная доходность": (
                <>
                  {runningYield == null ? "—" : fmt(runningYield, 2) + "%"}{" "}
                  <Formula
                    title="Текущая купонная доходность"
                    source={q?.source}
                    tex={"CY=100\\cdot C_{ann}/P_{clean}"}
                    variables={[
                      ["Cₐₙₙ", "Годовой эквивалент купона", annualCoupon],
                      [
                        "Pclean",
                        "Чистая цена за бумагу на дату торгов",
                        cleanPrice == null ? null : fmt(cleanPrice, 4),
                      ],
                    ]}
                    substitution={
                      runningYield == null
                        ? null
                        : "CY=100\\cdot" +
                          texNum(annualCoupon) +
                          "/" +
                          texNum(cleanPrice) +
                          "\\approx" +
                          texNum(runningYield)
                    }
                    result={
                      runningYield == null
                        ? null
                        : fmt(runningYield, 2) + "% годовых"
                    }
                    meaning="Купонный доход при сохранении ставки относительно чистой цены. Изменение цены, НКД, амортизация и реинвестирование в этот показатель не входят."
                  />
                </>
              ),
              "Купонный период, дней": fmt(i.coupon_period_days),
              "Режим наблюдения": q?.board || i.board,
              "Тип биржевой доходности": q?.yield_basis || "Не указан в снимке",
              "Дано по котировке": (
                <Source url={q?.source || i.market_source}>
                  {q?.source && !q.prepared
                    ? "Ответ API · история сессии"
                    : "Подготовленная выгрузка"}
                </Source>
              ),
              Погашение: date(i.maturity),
              "До погашения на дату наблюдения, дней":
                q?.date && i.maturity
                  ? fmt(
                      (Date.parse(i.maturity) - Date.parse(q.date)) / 86400000,
                      0,
                    )
                  : "—",
              "Начало торгов": date(i.first_trade),
              "Дюрация на дату среза, дней": fmt(q?.duration_days),
              "Спред к бескупонной кривой ОФЗ, п.п.": (
                <>
                  {fmt(q?.zspread, 2)}{" "}
                  <Formula
                    title="Z-спред к ОФЗ"
                    source={q?.source || i.market_source}
                    tex={"P_{dirty}=\\sum_k CF_k/(1+r_k+s)^{t_k}"}
                    variables={[
                      ["rₖ", "Точка бескупонной кривой ОФЗ на срок tₖ"],
                      ["CFₖ", "Денежный поток облигации"],
                      [
                        "s",
                        "Спред ISS",
                        q?.zspread == null ? null : fmt(q.zspread, 2) + " п.п.",
                      ],
                    ]}
                    result={
                      q?.zspread == null
                        ? null
                        : fmt(q.zspread, 2) + " п.п. по данным ISS"
                    }
                    meaning="Постоянная надбавка к кривой ОФЗ. Формула раскрывает принцип расчёта. Значение взято из ISS, для независимой подстановки необходимы кривая, НКД и полный график денежных потоков на дату котировки."
                  />
                </>
              ),
              "Число сделок за сессию": fmt(q?.numtrades),
              "Объём за сессию, облигаций": fmt(q?.volume),
              "Оборот за сессию, в валюте торгов": fmt(q?.turnover, 2),
              "Рыночное наблюдение": date(q?.date),
              "Цена, % от номинала": fmt(q?.price, 2),
              "Доходность по данным биржи, %": (
                <>
                  {fmt(q?.yield, 2)} <YieldFormula issue={i} quote={q} />
                </>
              ),
              "Доходность к оферте, %": (
                <>
                  {fmt(q?.offer_yield, 2)}{" "}
                  <YieldFormula issue={i} quote={q} offer />
                </>
              ),
              Оферта: date(i.offer),
              "Следующий купон": date(i.next_coupon),
              "Торговый статус": live
                ? live.boards.some((b) => b.is_traded)
                  ? "Допущен · " +
                    live.boards
                      .filter((b) => b.is_traded)
                      .map((b) => b.boardid)
                      .join(", ")
                  : "Нет действующего допуска в проверенных режимах"
                : i.status,
              "Юридическая PD эмитента на 6М": (
                <>
                  {pd(db, i.issuer_id)}
                  {!db.defaultIds.has(i.issuer_id) && db.latest(i.issuer_id) && <>
                    {" · " + date(db.latest(i.issuer_id).date)}{" "}
                    <Passport db={db} row={db.latest(i.issuer_id)} />
                  </>}
                </>
              ),
              "Оценка входа эмитента в режим «Д»": db.proxy(i.issuer_id)?.pd != null
                ? fmt(100 * db.proxy(i.issuer_id).pd, 2) + "% · " + date(db.proxy(i.issuer_id).date)
                : "—",
              "Последнее событие выпуска": e.length
                ? db.eventLabel(
                    [...e].sort((a, b) => b.date.localeCompare(a.date))[0],
                  )
                : "Нет записи",
              "Обеспечение и поручители": i.security || "Нет данных",
            }).map(([k, v]) => (
              <React.Fragment key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </React.Fragment>
            ))}
          </dl>
          <Source url={i.source} />
        </Panel>
        <MarketChart db={db} fixed isin={isin} issueQuotes={quotes} />
        <Panel title="Изменение рыночной цены">
          <TradingStats quotes={quotes} />
          <Source url={i.market_source}>История торгов</Source>
        </Panel>
        <Panel
          title="Плановый календарь выплат"
          sub="Расписание само по себе не подтверждает фактическую выплату"
        >
          <Source url={i.schedule_source} />
          <Table
            heads={[
              "Дата",
              "Тип",
              "На облигацию",
              "Валюта",
              "Ставка / доля, %",
            ]}
            rows={(i.schedule || []).map((c) => [
              date(c.date),
              c.kind,
              fmt(c.value, 2),
              c.currency,
              fmt(c.percent, 2),
            ])}
          />
        </Panel>
      </>
    );
  }
  const rows = db.issues.filter((i) =>
    (i.name + " " + i.isin + " " + db.byId.get(i.issuer_id)?.name)
      .toLowerCase()
      .includes(s.toLowerCase()),
  );
  return (
    <Panel title="Биржевые выпуски" sub={fmt(rows.length) + " выпусков"}>
      <input
        placeholder="Компания, выпуск или ISIN"
        value={s}
        onChange={(e) => {
          setS(e.target.value);
          setN(50);
        }}
      />
      <IssueTable db={db} rows={rows.slice(0, n)} />
      {rows.length > n && (
        <button onClick={() => setN(n + 50)}>Показать ещё</button>
      )}
    </Panel>
  );
}
export function Issuer({ db, id }) {
  const [reportIndex, setReportIndex] = useState(0);
  const i = db.byId.get(id);
  if (!i) return <Empty>Эмитент отсутствует в каталоге.</Empty>;
  const originals = reports(db, id);
  const rs = [...originals, ...individualQuarters(originals)],
    rt = ratings(db, id),
    ev = db.events
      .filter((e) => e.issuer_id === id)
      .sort((a, b) => b.date.localeCompare(a.date)),
    latest = rs[reportIndex],
    prediction = db.latest(id);
  const comparable = rs.filter((r) =>
    ["frequency", "standard", "scope", "unit"].every(
      (k) => r[k] === latest?.[k],
    ),
  );
  return (
    <>
      <CreditDiagnosis diagnosis={db.diagnostics.get(id)} issuerName={i.name} />
      <Panel
        title={i.name}
        sub={[
          i.sector,
          "ИНН " + (i.inn || "—"),
          "ОГРН " + (i.ogrn || "—"),
        ].join(" · ")}
      >
        {id === "etalon" && (
          <p>
            Историческое наименование АО «Эталон-Финанс» — АО «Лидер-Инвест».
          </p>
        )}
        <Source url={i.source}>Карточка источника</Source>
        <dl>
          <dt>Юридическая PD · 6 месяцев</dt>
          <dd>{pd(db, id)}</dd>
          <dt>Последнее рейтинговое действие</dt>
          <dd>
            {rt[0]
              ? [
                  rt[0].agency,
                  rt[0].rating || rt[0].status,
                  date(rt[0].date),
                ].join(" · ")
              : "Нет данных"}
          </dd>
          <dt>Режим «Д» · историческая оценка 6М</dt>
          <dd>
            {db.proxy(id) ? (
              <>
                {fmt(db.proxy(id).pd * 100, 2)}% на {date(db.proxy(id).date)}{" "}
                <Passport db={db} row={db.proxy(id)} />
              </>
            ) : (
              "Нет оценки"
            )}
          </dd>
          <dt>Публичная доступность источника</dt>
          <dd>{date(latest?.published)}</dd>
        </dl>
        {prediction?.pd != null && <Passport row={prediction} db={db} />}
      </Panel>
      <Panel title="Финансовая отчётность" sub="Данные раскрытых периодов">
        {rs.length > 0 && (
          <label>
            Отчёт для коэффициентов и Альтмана{" "}
            <select
              value={reportIndex}
              onChange={(e) => setReportIndex(+e.target.value)}
            >
              {rs.map((r, j) => (
                <option key={j} value={j}>
                  {date(r.period)} · {r.standard} ·{" "}
                  {r.scope === "group" ? "группа" : "юрлицо"} ·{" "}
                  {
                    {
                      annual: "год",
                      half: "полугодие",
                      quarter: "квартал",
                      nine_months: "9 месяцев",
                    }[r.frequency]
                  }{" "}
                  {r.derivation ? " · расчёт отдельного квартала" : ""} ·
                  источник от {date(r.published)}
                </option>
              ))}
            </select>
          </label>
        )}
        {latest && (
          <details open>
            <summary>Показатели и коэффициенты выбранного отчёта</summary>
            <p>
              {latest.verification}.{" "}
              {latest.report_published === null
                ? "Дата релиза исходного отчёта неизвестна. Использована дата публикации набора данных."
                : ""}
            </p>
            <dl>
              {Object.entries({ ...latest, ...ratios(latest) })
                .filter(
                  ([k, v]) =>
                    Number.isFinite(v) ||
                    Object.hasOwn(ratioDefinitions, k) ||
                    k === "fcf",
                )
                .map(([k, v]) => (
                  <React.Fragment key={k}>
                    <dt>
                      {latest.derivation &&
                        flows.includes(k) &&
                        Number.isFinite(latest.derivation.current[k]) &&
                        Number.isFinite(latest.derivation.prior[k]) &&
                        latest.derivation.current[k] -
                          latest.derivation.prior[k] ===
                          v && (
                          <Formula
                            title={featureName(k) + " · отдельный квартал"}
                            source={latest.source}
                            tex={"X_q=X_{YTD,q}-X_{YTD,q-1}"}
                            variables={[
                              [
                                "X YTD",
                                "Накопительный показатель",
                                fmt(latest.derivation.current[k], 3),
                              ],
                              [
                                "X prev",
                                "Предыдущее накопительное значение",
                                fmt(latest.derivation.prior[k], 3),
                              ],
                            ]}
                            substitution={
                              "X_q=" +
                              texNum(latest.derivation.current[k]) +
                              "-(" +
                              texNum(latest.derivation.prior[k]) +
                              ")\\approx" +
                              texNum(v)
                            }
                            result={fmt(v, 3) + " " + latest.unit}
                            meaning="Разность потоков за два последовательных накопительных периода. Потоки относятся к отдельному кварталу."
                          >
                            <Source url={latest.derivation.prior.source}>
                              Предыдущий отчёт
                            </Source>
                          </Formula>
                        )}
                      <RatioName
                        name={k}
                        label={featureName(k)}
                        report={latest}
                        value={v}
                      />
                    </dt>
                    <dd>{v == null ? "Недостаточно данных" : fmt(v, 3)}</dd>
                  </React.Fragment>
                ))}
            </dl>
          </details>
        )}
        <Table
          heads={[
            "Период",
            "Доступен с",
            "Стандарт",
            "Активы",
            "Обязательства",
            "Капитал",
            "Выручка",
            "Прибыль",
            "EBITDA",
            "Опер. поток",
            "Инвест. поток",
            "Фин. поток",
            "Долг / EBITDA",
            "Единица",
            "Источник",
          ]}
          rows={comparable.map((r) => [
            date(r.period),
            date(r.published),
            r.standard + (r.scope === "group" ? " · группа" : " · юрлицо"),
            fmt(r.assets),
            fmt(r.liabilities),
            fmt(r.equity),
            fmt(r.revenue),
            fmt(r.profit),
            fmt(r.ebitda),
            fmt(r.ocf),
            fmt(r.investing_cf),
            fmt(r.financing_cf),
            <>
              {fmt(ratios(r).debt_ebitda, 3)}{" "}
              <RatioName
                name="debt_ebitda"
                label=""
                report={r}
                value={ratios(r).debt_ebitda}
              />
            </>,
            r.unit || "—",
            <>
              <Source url={r.source} />
              {r.derivation && (
                <Source url={r.derivation.prior.source}>
                  Предыдущий накопительный отчёт
                </Source>
              )}
            </>,
          ])}
        />
        <FinHistory rows={rs} selected={latest} />
      </Panel>
      <Panel title="История рейтингов">
        <RatingPlot rows={rt} />
        <Table
          heads={[
            "Дата",
            "Агентство",
            "Рейтинг",
            "Прогноз",
            "Действие",
            "Основание",
          ]}
          rows={rt.map((r) => [
            date(r.date),
            r.agency,
            r.rating || r.status,
            r.outlook,
            r.status || "—",
            <Source url={r.source} />,
          ])}
        />
      </Panel>
      <Panel title="Облигации эмитента">
        <IssueTable db={db} rows={details(db, id)} />
      </Panel>
      <MarketChart db={db} issuer={id} />
      <Panel title="Исторические события">
        <EventTable db={db} events={ev} />
      </Panel>
      {["samolet", "eurotrans"].includes(id) && <History db={db} id={id} />}
    </>
  );
}
function RatingPlot({ rows }) {
  const [agency, setAgency] = useState(rows[0]?.agency || "");
  const grades = [
    "D",
    "C",
    "CC",
    "CCC",
    "B-",
    "B",
    "B+",
    "BB-",
    "BB",
    "BB+",
    "BBB-",
    "BBB",
    "BBB+",
    "A-",
    "A",
    "A+",
    "AA-",
    "AA",
    "AA+",
    "AAA",
  ];
  const clean = (s) =>
    String(s)
      .replace(/^ru/i, "")
      .replace(/\.ru$|\(RU\)$|\|ru\|$/i, "");
  const current = rows.filter((r) => r.agency === agency),
    points = current
      .map((r) => ({ d: r.date, v: grades.indexOf(clean(r.rating)) }))
      .filter((p) => p.v >= 0);
  if (!rows.length) return null;
  return (
    <>
      <select
        value={agency}
        aria-label="Агентство для графика"
        onChange={(e) => setAgency(e.target.value)}
      >
        {[...new Set(rows.map((r) => r.agency))].map((a) => (
          <option key={a}>{a}</option>
        ))}
      </select>
      {points.length > 1 && (
        <Chart
          unit="ступень"
          series={[
            {
              name: agency + " · позиция рейтинга на шкале D (0) — AAA (19)",
              points,
            },
          ]}
        />
      )}
      <small>
        {" "}
        Таблица включает отзывы. График показывает только датированные оценки
        выбранного агентства.
      </small>
    </>
  );
}
export function Method({ db }) {
  return (
    <>
      <Panel title="От наблюдения к прогнозу">
        <dl>
          <dt>Единица анализа</dt>
          <dd>
            Эмитент на историческую дату. Выпуски связаны с юридическим лицом по
            идентификатору.
          </dd>
          <dt>Горизонт</dt>
          <dd>
            Шесть календарных месяцев после даты среза. Незакрытый горизонт
            получает неизвестный исход.
          </dd>
          <dt>Доступность</dt>
          <dd>
            Дата публикации отчёта определяет первый допустимый срез. Рейтинги и
            котировки ограничиваются датой наблюдения.
          </dd>
          <dt>Техническое нарушение</dt>
          <dd>
            Учитывается отдельно от подтверждённого дефолта. Исполнение с
            задержкой сохраняется в истории.
          </dd>
          <dt>Выборка</dt>
          <dd>
            Состав витрины и охват обучающей панели различаются. Число выпусков
            одного эмитента не является числом независимых прогнозов.
          </dd>
        </dl>
      </Panel>
      <Panel
        title="Происхождение данных"
        sub={"Снимок от " + date(db.retrieved)}
      >
        <Table
          heads={["Источник", "Данные", "Условия и ограничения"]}
          rows={[
            [
              <Source url="https://iss.moex.com/iss/reference/">
                Московская биржа · ISS
              </Source>,
              "ISIN, торги, история режимов, купоны",
              "Справочные параметры отражают снимок загрузки. В модели используются только исторические значения.",
            ],
            [
              <Source url="https://www.moex.com/a23">
                Реестр Московской биржи
              </Source>,
              "Даты просрочки, статус, последующее исполнение",
              "Архив имеет пробелы. Дата присвоения статуса известна не всегда.",
            ],
            [
              <Source url="https://ratings.cbr.ru/">
                Банк России и рейтинговые агентства
              </Source>,
              "Идентификаторы и датированные рейтинговые действия",
              "Рейтинги сохраняются на шкале каждого агентства. Отзывы учитываются отдельно.",
            ],
            [
              <Source url="https://www.e-disclosure.ru/">
                Раскрытие эмитентов
              </Source>,
              "РСБУ, МСФО, даты публикаций",
              "Группа и отдельное юридическое лицо имеют разные периметры.",
            ],
            [
              <Source url="https://doi.org/10.17632/tbxkx595pv.1">
                Marakueva и Popova
              </Source>,
              "Исторические балансы из открытой научной базы",
              "Если дата раскрытия отчёта неизвестна, значения доступны лишь с даты публикации сборника.",
            ],
            [
              <Source url="https://doi.org/10.17632/h2v5cfydx5.1">
                Chayko
              </Source>,
              "Архив идентифицированных погашенных выпусков",
              "Покрытие основного исхода ограничено проверенными интервалами и определением выборки.",
            ],
          ]}
        />
      </Panel>
      <Panel title="Источники и комплект данных">
        <Table
          heads={["Набор", "Записей", "Формат"]}
          rows={[
            ["Каталог и котировки", db.quotes.length, "market"],
            [
              "События, отчётность и рейтинги",
              db.events.length + db.reports.length + db.ratings.length,
              "evidence",
            ],
            [
              "Результаты экспериментов",
              db.research.experiments.length,
              "research",
            ],
          ].map(([l, n, k]) => [
            l,
            fmt(n),
            <a download href={import.meta.env.BASE_URL + "data/" + k + ".json"}>
              Скачать JSON
            </a>,
          ])}
        />
        <p>
          Каждая карточка содержит ссылку на источник. Условия использования
          биржевых данных применяются и при размещении сайта в интернете.
        </p>
        <Source url="https://www.moex.com/a2193">Условия MOEX ISS</Source> ·{" "}
        <Source url="https://www.moex.com/a23">
          Определение дефолта Московской биржи
        </Source>
      </Panel>
    </>
  );
}
export function CalculatorPage({ db }) {
  const [capital, setCapital] = useState("1000000"),
    [lgd, setLgd] = useState("60"),
    [risk, setRisk] = useState("10"),
    [months, setMonths] = useState("6"),
    [ids, setIds] = useState([]),
    [search, setSearch] = useState(""),
    [scenario, setScenario] = useState(""),
    [allocation, setAllocation] = useState("equal");
  const options = db.issues
    .filter((b) =>
      (b.isin + " " + b.name).toLowerCase().includes(search.toLowerCase()),
    )
    .slice(0, 100);
  const selected = ids.map((k) => db.issues.find((i) => i.isin === k)),
    numIssuers = new Set(selected.map((i) => i.issuer_id)).size;
  const valid =
    capital > 0 &&
    lgd !== "" &&
    lgd >= 0 &&
    lgd <= 100 &&
    risk !== "" &&
    risk >= 0 &&
    risk <= 100 &&
    Number.isInteger(Number(months)) &&
    months > 0 &&
    months <= (9999 - Number(db.retrieved.slice(0, 4))) * 12 &&
    (scenario === "" || (scenario >= 0 && scenario <= 100));
  const endDate = new Date(db.retrieved.slice(0, 10) + "T00:00:00Z");
  const anchorDay = endDate.getUTCDate();
  endDate.setUTCDate(1);
  endDate.setUTCMonth(endDate.getUTCMonth() + (valid ? Number(months) : 0));
  const lastDay = new Date(
    Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() + 1, 0),
  ).getUTCDate();
  endDate.setUTCDate(Math.min(anchorDay, lastDay));
  const end = endDate.toISOString().slice(0, 10);
  const rows = selected.map((i) => {
    const issuerPd =
        Number(months) === 6 &&
        db.latest(i.issuer_id)?.date === db.retrieved.slice(0, 10) &&
        !db.defaultIds.has(i.issuer_id)
          ? db.latest(i.issuer_id)?.pd
          : null,
      p = issuerPd ?? (scenario !== "" ? Number(scenario) / 100 : null),
      ead =
        allocation === "equal"
          ? capital / ids.length
          : capital /
            numIssuers /
            selected.filter((b) => b.issuer_id === i.issuer_id).length,
      reason = db.defaultIds.has(i.issuer_id)
        ? "Есть подтверждённый дефолт"
        : i.status === "Архив биржи"
          ? "Архивный выпуск"
          : !i.maturity
            ? "Нет даты погашения"
            : i.maturity < end
              ? "Погашение до конца горизонта"
              : p == null
                ? "Нет PD"
                : null,
      ok = !reason && p * 100 <= Number(risk);
    return {
      i,
      p,
      ead,
      ok,
      reason,
      loss: ok ? (ead * p * lgd) / 100 : null,
      source: issuerPd != null ? "Модель" : "Сценарий",
    };
  });
  return (
    <>
      <Panel title="Параметры портфеля">
        <div className="formgrid">
          {[
            ["Капитал, ₽", capital, setCapital],
            ["Горизонт, месяцев", months, setMonths],
            ["Максимальная PD, %", risk, setRisk],
            ["Сценарная LGD, %", lgd, setLgd],
            ["Сценарная PD при отсутствии прогноза, %", scenario, setScenario],
          ].map(([l, v, fn]) => (
            <label key={l}>
              {l}
              <input
                type="number"
                min="0"
                value={v}
                onChange={(e) => fn(e.target.value)}
              />
            </label>
          ))}
          <label>
            Распределение
            <select
              value={allocation}
              onChange={(e) => setAllocation(e.target.value)}
            >
              <option value="equal">Поровну по выпускам</option>
              <option value="issuer">Поровну по эмитентам</option>
            </select>
          </label>
        </div>
        <div className="filters">
          <input
            placeholder="Найти выпуск"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Добавить облигацию"
            value=""
            onChange={(e) => setIds([...new Set([...ids, e.target.value])])}
          >
            <option value="">Добавить облигацию</option>
            {options.map((i) => (
              <option value={i.isin} key={i.isin}>
                {i.name} · {i.isin}
              </option>
            ))}
          </select>
        </div>
      </Panel>
      <Panel
        title="Распределение капитала"
        sub="Ожидаемый кредитный убыток = PD × LGD × EAD"
      >
        {!valid ? (
          <Empty>Проверьте сумму, горизонт и границы процентов.</Empty>
        ) : (
          <>
            <Table
              heads={[
                "Выпуск",
                "Экспозиция, ₽",
                "PD",
                "Основание",
                "Убыток, ₽",
                "Действие",
              ]}
              rows={rows.map((r) => [
                r.i.name,
                fmt(r.ok ? r.ead : 0),
                r.p == null ? "Нет данных" : fmt(100 * r.p, 2) + "%",
                r.ok ? r.source : r.reason || "Выше лимита PD",
                <>
                  {fmt(r.loss)}{" "}
                  <Formula
                    title={"Ожидаемый кредитный убыток · " + r.i.name}
                    tex={"EL=PD\\cdot LGD\\cdot EAD"}
                    variables={[
                      [
                        "PD",
                        "Вероятность дефолта на выбранном горизонте",
                        r.p == null ? null : fmt(r.p * 100, 2) + "%",
                      ],
                      [
                        "LGD",
                        "Сценарная доля потери при дефолте",
                        fmt(+lgd, 2) + "%",
                      ],
                      [
                        "EAD",
                        "Кредитная экспозиция",
                        r.ok ? fmt(r.ead, 2) + " ₽" : null,
                      ],
                    ]}
                    substitution={
                      r.loss == null
                        ? null
                        : "EL=" +
                          texNum(r.p) +
                          "\\cdot" +
                          texNum(lgd / 100) +
                          "\\cdot" +
                          texNum(r.ead) +
                          "\\approx" +
                          texNum(r.loss)
                    }
                    result={r.loss == null ? null : fmt(r.loss, 2) + " ₽"}
                    meaning="Средний кредитный убыток при заданных предположениях. PD для сценария задаётся на выбранный горизонт."
                  />
                </>,
                <button
                  onClick={() => setIds(ids.filter((id) => id !== r.i.isin))}
                >
                  Убрать
                </button>,
              ])}
            />
            <p className="kv">
              <span>
                Денежный остаток{" "}
                <Formula
                  title="Денежный остаток"
                  tex={"C_{cash}=C-\\sum_i EAD_i"}
                  variables={[
                    ["C", "Начальный капитал", fmt(+capital, 2) + " ₽"],
                    [
                      "Σ EAD",
                      "Размещённый капитал",
                      fmt(
                        rows.reduce((a, r) => a + (r.ok ? r.ead : 0), 0),
                        2,
                      ) + " ₽",
                    ],
                  ]}
                  substitution={
                    "C_{cash}=" +
                    texNum(+capital) +
                    "-" +
                    texNum(rows.reduce((a, r) => a + (r.ok ? r.ead : 0), 0))
                  }
                  result={
                    fmt(
                      capital -
                        rows.reduce((a, r) => a + (r.ok ? r.ead : 0), 0),
                      2,
                    ) + " ₽"
                  }
                  meaning="Капитал, оставшийся после распределения по подходящим выпускам."
                />
              </span>{" "}
              <b>
                {fmt(
                  capital - rows.reduce((a, r) => a + (r.ok ? r.ead : 0), 0),
                )}{" "}
                ₽
              </b>
            </p>
            <p className="kv">
              <span>
                Сценарный ожидаемый убыток{" "}
                <Formula
                  title="Ожидаемый убыток портфеля"
                  tex={"EL_{port}=\\sum_i PD_i\\,LGD_i\\,EAD_i"}
                  variables={[
                    [
                      "i",
                      "Выпуск, прошедший заданные ограничения",
                      rows.filter((r) => r.ok).length,
                    ],
                  ]}
                  substitution={
                    rows.some((r) => r.ok)
                      ? "EL_{port}=" +
                        rows
                          .filter((r) => r.ok)
                          .map((r) => texNum(r.loss))
                          .join("+")
                      : null
                  }
                  result={
                    fmt(
                      rows.reduce((a, r) => a + (r.loss || 0), 0),
                      2,
                    ) + " ₽"
                  }
                  meaning="Сумма ожидаемых убытков. Она не характеризует вероятность общего убытка или корреляцию между эмитентами."
                />
              </span>{" "}
              <b>{fmt(rows.reduce((a, r) => a + (r.loss || 0), 0))} ₽</b>
            </p>
          </>
        )}
        {valid && rows.length > 0 && (
          <details>
            <summary>Сравнить ограничения по риску</summary>
            <Table
              heads={[
                "Лимит PD",
                "Вложено, ₽",
                "Остаток, ₽",
                "Ожидаемый убыток, ₽",
              ]}
              rows={[...new Set([Number(risk) / 2, Number(risk), 100])].map(
                (limit) => {
                  const eligible = rows.filter(
                      (r) => !r.reason && r.p * 100 <= limit,
                    ),
                    amount = eligible.reduce((a, r) => a + r.ead, 0),
                    loss = eligible.reduce(
                      (a, r) => a + (r.ead * r.p * lgd) / 100,
                      0,
                    );
                  return [
                    fmt(limit, 2) + "%",
                    fmt(amount),
                    fmt(capital - amount),
                    fmt(loss),
                  ];
                },
              )}
            />
          </details>
        )}
        <small>
          Сценарная PD задаётся на выбранный горизонт. Суммы вне лимита или без
          оценки остаются в деньгах. Купоны, лоты и комиссии в расчёт кредитного
          убытка не входят.
        </small>
      </Panel>
    </>
  );
}
function YieldFormula({ issue, quote, offer = false }) {
  const value = offer ? quote?.offer_yield : quote?.yield;
  return (
    <Formula
      title={offer ? "Доходность к оферте" : "Биржевая доходность"}
      source={quote?.source || issue.market_source}
      wide
      tex={"P_{dirty}=\\sum_{k=1}^{N}\\frac{CF_k}{(1+y)^{\\tau_k}}"}
      variables={[
        ["Pdirty", "Цена с накопленным купонным доходом"],
        ["CFₖ", "Купоны, амортизация и оставшийся номинал или цена выкупа"],
        ["τₖ", "Время до выплаты"],
        [
          "y",
          "Годовая доходность из ISS",
          value == null ? null : fmt(value, 2) + "% · " + date(quote.date),
        ],
        ["T", "Дата события", date(offer ? issue.offer : issue.maturity)],
      ]}
      result={value == null ? null : fmt(value, 2) + "% годовых по данным ISS"}
      meaning="Формула описывает принцип дисконтирования. В карточке используется опубликованное значение биржи. Для точной подстановки нужны денежные потоки, НКД и соответствующая дата расчёта на момент котировки. Тип биржевой доходности зависит от условий выпуска."
    />
  );
}
