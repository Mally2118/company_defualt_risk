import {loadSnapshot} from "./data";
import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  LayoutDashboard,
  Building2,
  Layers3,
  FileUp,
  GitCompareArrows,
  Calculator,
  BookOpen,
  Menu,
  Database,
  CalendarDays,
  ChevronRight,
  Download,
  PanelLeftClose,
  FlaskConical,
  ShieldCheck,
  ScanLine,
} from "lucide-react";
import { Overview, exportCsv, EventTable } from "./overview";
import { Catalog, Issuer, Bonds, Method, CalculatorPage } from "./pages";
import { Results } from "./research";
import { Upload } from "./upload";
import { date, link, Panel } from "./components";
import "tailwindcss/utilities.css";
import "./style.css";

const nav = [
  ["overview", "Обзор рынка", LayoutDashboard],
  ["catalog", "Эмитенты", Building2],
  ["bonds", "Облигации", Layers3],
  ["upload", "Анализ отчётности", FileUp],
  ["models", "Сравнение моделей", GitCompareArrows],
  ["calculator", "Калькулятор", Calculator],
  ["method", "Методология", BookOpen],
];
const titles = {
  overview: [
    "Обзор рынка",
    "Российские корпоративные облигации и кредитный риск эмитентов.",
  ],
  catalog: [
    "Каталог эмитентов",
    "Отрасли, кредитные рейтинги и исторические данные компаний.",
  ],
  issuer: [
    "Анализ эмитента",
    "Финансовое состояние, выпуски и кредитные события.",
  ],
  bonds: ["Облигации", "Параметры выпусков и история биржевых торгов."],
  issue: ["Карточка выпуска", "Условия обращения и биржевые наблюдения."],
  upload: [
    "Анализ отчётности",
    "Импортируйте финансовые данные или заполните показатели вручную.",
  ],
  models: [
    "Сравнение моделей",
    "Результаты временной проверки и границы применимости оценок.",
  ],
  calculator: [
    "Инвестиционный калькулятор",
    "Сравните распределение капитала и сценарный кредитный убыток.",
  ],
  method: [
    "Методология и источники",
    "Происхождение данных, определение дефолта и ограничения исследования.",
  ],
  events: ["Кредитные события", "История нарушений обязательств по выпускам."],
};
function App() {
  const [theme,setTheme]=useState(document.documentElement.dataset.theme || "light");
  function toggleTheme(){const next=theme==="light"?"dark":"light";setTheme(next);document.documentElement.dataset.theme=next;try{localStorage.setItem("bondrisk-theme",next)}catch{}}
  const [db, setDb] = useState(null),
    [error, setError] = useState(""),
    [hash, setHash] = useState(location.hash),
    [menu, setMenu] = useState(false);
  useEffect(() => {
    const change = () => {
      setHash(location.hash);
      setMenu(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    loadSnapshot().then(setDb)
      .catch((e) =>
        setError("Не удалось загрузить набор данных. " + e.message),
      );
  }, []);
  const [route = "overview", rawId] = hash.replace(/^#\/?/, "").split("/"),
    id = rawId || "",
    page = route || "overview",
    title = titles[page] || ["Страница не найдена", ""];
  const views = db && {
    overview: <Overview db={db} />,
    catalog: <Catalog db={db} />,
    issuer: <Issuer key={id} db={db} id={id} />,
    bonds: <Bonds db={db} />,
    issue: <Bonds key={id} db={db} isin={id} />,
    upload: <Upload db={db} />,
    calculator: <CalculatorPage db={db} />,
    method: <Method db={db} />,
    models: <Results db={db} />,
    events: <Events db={db} />,
  };
  return (
    <div className="app">
      {menu && (
        <button
          className="shade"
          aria-label="Закрыть меню"
          onClick={() => setMenu(false)}
        />
      )}
      <aside className={menu ? "open" : ""}>
        <a className="brand" href="#/overview">
          <span className="mark">
            <svg viewBox="0 0 36 36">
              <path d="M5 26 14 13l6 8L31 7M21 7h10v10" />
            </svg>
          </span>
          <span>
            BondRisk<small>ANALYTICS</small>
          </span>
        </a>
        <nav>
          {nav.map(([p, l, I], i) => (
            <React.Fragment key={p}>
              {[0, 3, 6].includes(i) && (
                <label>
                  {i === 0
                    ? "Рабочая область"
                    : i === 3
                      ? "Инструменты"
                      : "Исследование"}
                </label>
              )}
              <a
                className={
                  page === p ||
                  (page === "issuer" && p === "catalog") ||
                  (page === "issue" && p === "bonds") ||
                  (page === "events" && p === "overview")
                    ? "active"
                    : ""
                }
                href={link(p)}
              >
                <I size={18} />
                {l}
              </a>
            </React.Fragment>
          ))}
        </nav>
        <div className="sidestatus">
          <Database size={19} />
          <div>
            Локальная база
            <small>{db ? "Снимок загружен" : "Загрузка данных"}</small>
          </div>
        </div>
      </aside>
      <main>
        <div className="topbar">
          <button
            className="mobile"
            aria-label="Открыть навигацию"
            onClick={() => setMenu(!menu)}
          >
            <Menu />
          </button>
          <span>Рабочая область</span>
          <ChevronRight size={14} />
          <b>{title[0]}</b>
          <button className="theme-toggle" onClick={toggleTheme} aria-label="Переключить тему">{theme==="light"?"Тёмная тема":"Светлая тема"}</button><span className="livestatus">
            <i />
            {db ? "Данные загружены" : error ? "Ошибка загрузки" : "Загрузка"}
          </span>
        </div>
        <article>
          <div className="title">
            <div>
              <div className="context">
                <span /> КРЕДИТНАЯ АНАЛИТИКА
              </div>
              <h1>{title[0]}</h1>
              <p>{title[1]}</p>
            </div>
            {db && page === "overview" && (
              <button
                className="btn"
                onClick={() =>
                  exportCsv("Каталог эмитентов.csv", [
                    ["Эмитент", "Отрасль", "ИНН", "Источник"],
                    ...db.issuers.map((i) => [
                      i.name,
                      i.sector,
                      i.inn,
                      i.source,
                    ]),
                  ])
                }
              >
                <Download size={16} /> Экспорт
              </button>
            )}
          </div>
          {db && page === "overview" && (
            <div className="dateline">
              <CalendarDays size={14} /> Снимок данных · {date(db.retrieved)}
            </div>
          )}
          {error ? (
            <div role="alert">
              {error}{" "}
              <button onClick={() => location.reload()}>Повторить</button>
            </div>
          ) : !db ? (
            <p>Загрузка исторической базы…</p>
          ) : (
            <React.Fragment key={page + id}>
              {views[page] || <a href="#/overview">На главную</a>}
            </React.Fragment>
          )}
        </article>
        <footer>
          BondRisk Analytics <span>Исследование кредитного риска</span>
        </footer>
      </main>
    </div>
  );
}
function Events({ db }) {
  const [n, setN] = useState(50),
    [term, setTerm] = useState("");
  const rows = [...db.events]
    .filter((e) =>
      (db.byId.get(e.issuer_id)?.name || e.issuer_name || e.name || e.issuer_id)
        .toLowerCase()
        .includes(term.toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Panel title="Реестр событий">
      <input
        placeholder="Поиск эмитента"
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setN(50);
        }}
      />
      <EventTable db={db} events={rows.slice(0, n)} />
      {rows.length > n && (
        <button onClick={() => setN(n + 50)}>Показать ещё</button>
      )}
    </Panel>
  );
}
createRoot(document.getElementById("root")).render(<App />);
