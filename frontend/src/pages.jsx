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
import { Formula, AltmanFormula, texNum } from "./formula";
import { ratioDefinitions, altman, ratios } from "./models.js";
import { FinHistory, TradingStats, RatioName } from "./financial";
import { Passport, History, featureName } from "./research";

const details = (db, id) => db.issues.filter((b) => b.issuer_id === id);
const ratings = (db, id) =>
  db.ratings
    .filter((r) => r.issuer_id === id)
    .sort((a, b) => b.date.localeCompare(a.date));
const reports = (db, id) =>
  db.reports
    .filter((r) => r.issuer_id === id)
    .sort((a, b) => b.published.localeCompare(a.published));
const pd = (db, id) =>
  db.defaultIds.has(id)
    ? "После дефолта"
    : db.latest(id)?.pd != null
      ? fmt(db.latest(id).pd * 100, 2) + "%"
      : "Недостаточно данных";
export function Catalog({ db }) {
  const [search, setSearch] = useState(""),
    [sector, setSector] = useState(""),
    [status, setStatus] = useState("all"),
    [order, setOrder] = useState("name"),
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
          (status === "default" && db.defaultIds.has(i.id)) ||
          (status === "board" && db.proxy(i.id)?.pd != null) ||
          (status === "unrated" && !ratings(db, i.id).some((r) => r.rating))),
    )
    .sort((a, b) =>
      order === "issues"
        ? details(db, b.id).length - details(db, a.id).length
        : order === "risk"
          ? (db.latest(b.id)?.pd ?? -1) - (db.latest(a.id)?.pd ?? -1)
          : order === "board"
            ? (db.proxy(b.id)?.pd ?? -1) - (db.proxy(a.id)?.pd ?? -1)
            : a.name.localeCompare(b.name, "ru"),
    );
  const head = [
    "Компания",
    "Отрасль",
    "Последняя запись рейтинга",
    "PD 6М",
    "Режим «Д», 6М · последний срез",
    "Изменение PD",
    "Выпуски",
    "Дата данных",
  ];
  const line = (i) => {
    const r = ratings(db, i.id)[0],
      issues = details(db, i.id),
      dates = [
        r?.date,
        reports(db, i.id)[0]?.published,
        ...issues.map((b) => db.q.get(b.isin)?.at(-1)?.date),
      ]
        .filter(Boolean)
        .sort();
    return [
      <a href={link("issuer", i.id)}>{i.name}</a>,
      i.sector,
      r?.rating || r?.status,
      pd(db, i.id),
      db.proxy(i.id)?.pd != null
        ? fmt(100 * db.proxy(i.id).pd, 2) + "% · " + date(db.proxy(i.id).date)
        : "—",
      db.latest(i.id)?.change == null
        ? "—"
        : fmt(db.latest(i.id).change * 100, 2) + " п.п.",
      issues.length,
      date(dates.at(-1)),
    ];
  };
  return (
    <>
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
            <option value="board">Есть оценка режима «Д»</option>
            <option value="unrated">Без записей рейтинга</option>
          </select>
          <select
            aria-label="Сортировка"
            value={order}
            onChange={(e) => setOrder(e.target.value)}
          >
            <option value="name">По названию</option>
            <option value="issues">По числу выпусков</option>
            <option value="risk">По PD эмитента</option>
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
  if (isin) {
    const i = db.issues.find((i) => i.isin === isin);
    if (!i) return <Empty>Выпуск отсутствует в каталоге.</Empty>;
    const q = db.q.get(isin)?.at(-1),
      e = db.events.filter((e) => e.isin === isin);
    return (
      <>
        <Panel title={i.name} sub={isin}>
          <a href={link("issuer", i.issuer_id)}>
            {db.byId.get(i.issuer_id)?.name}
          </a>
          <dl>
            {Object.entries({
              Номинал:
                fmt(i.face) +
                " " +
                (i.currency === "SUR" ? "₽" : i.currency || ""),
              "Купон, % годовых": fmt(i.coupon, 2),
              Погашение: date(i.maturity),
              "Начало торгов": date(i.first_trade),
              "Дюрация на дату среза, дней": fmt(q?.duration_days),
              "Спред к бескупонной кривой ОФЗ по данным биржи, п.п.": fmt(
                q?.zspread,
                2,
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
              "Торговый статус": i.status,
              "Риск эмитента на 6М": pd(db, i.issuer_id),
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
        <MarketChart db={db} fixed isin={isin} />
        <Panel title="Изменение рыночной цены">
          <TradingStats quotes={db.q.get(isin)} />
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
  const rs = reports(db, id),
    rt = ratings(db, id),
    ev = db.events
      .filter((e) => e.issuer_id === id)
      .sort((a, b) => b.date.localeCompare(a.date)),
    latest = rs[reportIndex],
    kind =
      latest?.kind ||
      i.altman_kind ||
      (/банк|финанс|лизинг|финтех/i.test(i.sector) ? "financial" : "unknown"),
    a = latest && altman(latest, kind),
    prediction = db.latest(id);
  return (
    <>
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
          <dt>Прогноз MARS · 6 месяцев</dt>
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
          <dt>
            Оценка Альтмана <AltmanFormula score={a} kind={kind} />
          </dt>
          <dd>
            {a?.score != null
              ? fmt(a.score, 3) + " · " + a.zone
              : "Недостаточно данных или метод неприменим"}
          </dd>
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
                  {date(r.period)} · {r.standard} · источник от{" "}
                  {date(r.published)}
                </option>
              ))}
            </select>
          </label>
        )}
        <Table
          heads={[
            "Период",
            "Доступен с",
            "Стандарт",
            "Выручка",
            "Прибыль",
            "Единица",
            "Источник",
          ]}
          rows={rs.map((r) => [
            date(r.period),
            date(r.published),
            r.standard + (r.scope === "group" ? " · группа" : " · юрлицо"),
            fmt(r.revenue),
            fmt(r.profit),
            r.unit || "—",
            <Source url={r.source} />,
          ])}
        />
        {latest && (
          <details>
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
        <FinHistory rows={rs} />
      </Panel>
      <Panel title="История рейтингов">
        <RatingPlot rows={rt} />
        <Table
          heads={["Дата", "Агентство", "Рейтинг", "Прогноз", "Основание"]}
          rows={rt.map((r) => [
            date(r.date),
            r.agency,
            r.rating || r.status,
            r.outlook,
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
