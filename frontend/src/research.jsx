import React, { useState } from "react";
import { Panel, Table, Empty, Source, Chart, date, fmt } from "./components";
import { predict } from "./models.js";
import { labels } from "./labels";
const targets = {
  confirmed: "Подтверждённый дефолт",
  expanded: "Дефолт или техническое нарушение",
  board: "Вход в режим «Д»",
};
const names = {
  income_total: "Доходы по данным ФНС",
  expense_total: "Расходы по данным ФНС",
  adjusted_ebitda: "Скорректированная EBITDA",
  net_debt: "Чистый долг",
  nkr_rank: "Позиция на шкале НКР",
  nkr_change_3: "Изменение НКР за 3 месяца",
  nkr_change_6: "Изменение НКР за 6 месяцев",
  nkr_change_12: "Изменение НКР за год",
  operating_profit: "Операционная прибыль",
  operating_cashflow: "Операционный денежный поток",
  market_price: "Медианная цена, % номинала",
  market_yield: "Медианная биржевая доходность, %",
  market_volume: "Медианный объём, шт.",
  market_return_1m: "Изменение цены за месяц",
  market_return_3m: "Изменение цены за три месяца",
  market_return_6m: "Изменение цены за полгода",
  market_maturity_days: "Дни до погашения",
  ra_rank: "Позиция на шкале Эксперт РА",
  ra_change_3: "Изменение рейтинга за 3 месяца",
  ra_change_6: "Изменение рейтинга за 6 месяцев",
  ra_change_12: "Изменение рейтинга за год",
};
export function featureName(k) {
  return labels[k] || names[k] || k;
}
export function Passport({ db, row }) {
  const group =
      row.target === "board" ? db.research.proxyModels : db.research.models,
    model = group?.B || group?.A;
  const p = predict(model, row.features, row.date);
  const used = model?.preprocess || [];
  const factors = p.factors.filter((x) => x.contribution !== 0).slice(0, 5);
  return (
    <details>
      <summary>Паспорт оценки</summary>
      <dl>
        {Object.entries({
          Исход: targets[row.target],
          Модель: row.model,
          "Дата прогноза": date(row.date),
          "Конец горизонта": date(row.horizon),
          "Финансовый источник доступен с": date(row.report_date),
          "Конец финансового периода":date(row.report_period),
          "Возраст отчётности":row.report_age_days==null?'—':fmt(row.report_age_days)+' дней'+(row.report_age_days>730?' · старше двух лет':''),
          Статус: row.validation,
          "Полнота признаков":
            used.filter((f) => row.features[f.name] != null).length +
            " из " +
            used.length,
        }).map(([k, v]) => (
          <React.Fragment key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      <Table
        heads={["Признак модели", "Значение"]}
        rows={used.map((f) => [
          featureName(f.name),
          row.features[f.name] == null
            ? "Пропуск"
            : fmt(row.features[f.name], 4),
        ])}
      />
      {factors.length > 0 && (
        <Table
          heads={["Базисный член", "Вклад в логарифм шансов"]}
          rows={factors.map((f) => [
            f.name.split(" × ").map(featureName).join(" × "),
            (f.contribution > 0 ? "+" : "") + fmt(f.contribution, 4),
          ])}
        />
      )}
      <div className="legend">
        {row.sources?.map((s, i) => (
          <Source key={s} url={s}>
            Источник {i + 1}
          </Source>
        ))}
      </div>
    </details>
  );
}
export function History({ db, id }) {
  const rows = (db.research.stress || []).filter((r) => r.issuer_id === id);
  const [target, setTarget] = useState("board"),
    filtered = rows
      .filter((r) => r.target === target)
      .sort((a, b) => a.date.localeCompare(b.date));
  const all = db.events.filter((e) => e.issuer_id === id);
  return (
    <Panel
      title={"Ретроспектива · " + (db.byId.get(id)?.name || id)}
      sub={
        "Исключён из обучения и настройки: " +
        (db.research.excluded?.includes(id) ? "да" : "нет")
      }
    >
      <select value={target} onChange={(e) => setTarget(e.target.value)}>
        {["board", "confirmed"].map((k) => (
          <option key={k} value={k}>
            {targets[k]}
          </option>
        ))}
      </select>
      <Chart
        series={[
          {
            name: targets[target] + " за 6М, %",
            points: filtered.map((r) => ({
              d: r.date,
              v: r.pd == null ? null : r.pd * 100,
            })),
          },
        ]}
      />
      <details>
        <summary>
          Срезы, фактические исходы и признаки ({filtered.length})
        </summary>
        <Table
          heads={[
            "Дата",
            "Оценка 6М",
            "Исход к концу горизонта",
            "Кредитные события в окне",
            "Расчёт",
          ]}
          rows={filtered.map((r) => [
            date(r.date),
            r.pd == null ? "Нет оценки" : fmt(r.pd * 100, 2) + "%",
            r.outcome == null
              ? "Не установлен"
              : r.outcome
                ? "Наступил"
                : "Не наступил",
            all
              .filter((e) => r.date < e.date && e.date <= r.horizon)
              .slice(0, 2)
              .map((e) => date(e.date) + " · " + db.eventLabel(e))
              .join(", ") || "Нет записей",
            <Passport db={db} row={r} />,
          ])}
        />
      </details>
    </Panel>
  );
}
function Curve({ points, title, xTitle, yTitle, diag = false }) {
  if (!points?.length) return null;
  const left = 50,
    right = 394,
    top = 14,
    bottom = 172;
  const x = (v) => left + (right - left) * v,
    y = (v) => bottom - (bottom - top) * v;
  return (
    <Panel title={title} sub={yTitle + " / " + xTitle}>
      <svg
        className="curve"
        viewBox="0 0 420 204"
        role="img"
        aria-label={title}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={left} x2={right} y1={y(t)} y2={y(t)} stroke="#33414c" />
            <text x={left - 7} y={y(t) + 4} textAnchor="end">
              {fmt(t, 2)}
            </text>
            <text x={x(t)} y="193" textAnchor="middle">
              {fmt(t, 2)}
            </text>
          </g>
        ))}
        {diag && (
          <path
            d={`M${left} ${bottom} L${right} ${top}`}
            stroke="#748790"
            strokeDasharray="4 4"
          />
        )}
        <polyline
          fill="none"
          stroke="#53d7b3"
          strokeWidth="2.4"
          points={points.map(([a, b]) => x(a) + "," + y(b)).join(" ")}
        />
        {points.length < 10 &&
          points.map(([a, b], i) => (
            <circle key={i} cx={x(a)} cy={y(b)} r="3" fill="#53d7b3" />
          ))}
      </svg>
    </Panel>
  );
}
export function Results({ db }) {
  const r = db.research,
    exps = r.experiments || [];
  const [which, setWhich] = useState(
    Math.max(
      0,
      exps.findIndex((e) => e.metrics),
    ),
  );
  const exp = exps[which],
    m = exp?.metrics;
  const title = (e) => "MARS " + e.variant + " · " + targets[e.target];
  return (
    <>
      <Panel title="Временная проверка" sub={r.version}>
        <p>{r.reason}</p>
        <p>
          Вариант A использует финансовые и рейтинговые признаки, вариант B
          дополнительно учитывает рынок. Вход в специальный режим биржи «Д»
          анализируется как отдельный наблюдаемый исход.
        </p>
        <Table
          heads={[
            "Модель и исход",
            "Тестовых строк",
            "Положительных",
            "ROC-AUC",
            "PR-AUC (AP)",
            "Точность",
            "Полнота",
            "F1",
            "Brier",
          ]}
          rows={[
            ...exps.map((e) => [
              title(e),
              e.counts?.test?.n,
              e.counts?.test?.positive,
              ...[
                "roc_auc",
                "pr_auc",
                "precision",
                "recall",
                "f1",
                "brier",
              ].map((k) => fmt(e.metrics?.[k], 3)),
            ]),
            ...(r.altman || []).map((a) => [
              "Альтман " + a.version,
              a.n,
              "—",
              fmt(a.roc_auc, 3),
              "—",
              "—",
              "—",
              "—",
              "—",
            ]),
          ]}
        />
      </Panel>
      <Panel
        title="Сравнение на одних и тех же срезах"
        sub="Ранжирование для биржевого исхода. Чем ниже балл Альтмана, тем выше риск."
      >
        <Table
          heads={[
            "Версия",
            "Строк",
            "Эмитентов",
            "Положительных",
            "ROC-AUC Альтмана",
            "ROC-AUC MARS",
          ]}
          rows={(r.pairedAltman || []).map((a) => [
            a.version,
            a.n,
            a.issuers,
            a.positive,
            fmt(a.z_auc, 3),
            fmt(a.mars_auc, 3),
          ])}
        />
        <p>
          Повторные срезы одного эмитента зависимы. Малое число разных компаний
          с событием ограничивает сравнение.
        </p>
      </Panel>
      {r.pairedMars?.length>0&&<Panel title="Вклад рыночных признаков" sub="Оценки A и B на одинаковых строках теста"><Table heads={['Исход','Строк','Эмитентов','ROC-AUC A','ROC-AUC B','AP A','AP B','Brier A','Brier B']} rows={r.pairedMars.map(v=>[targets[v.target],v.n,v.issuers,...['roc_auc','pr_auc','brier'].flatMap(k=>[fmt(v.A[k],3),fmt(v.B[k],3)])])}/></Panel>}
      <Panel title="Диагностика эксперимента">
        <select
          aria-label="Выберите эксперимент"
          value={which}
          onChange={(e) => setWhich(+e.target.value)}
        >
          {exps.map((e, i) => (
            <option key={i} value={i}>
              {title(e)}
            </option>
          ))}
        </select>
        {exp && (
          <Table
            heads={[
              "Часть выборки",
              "Наблюдений",
              "Эмитентов",
              "Событийных строк",
              "Эмитентов с событием",
            ]}
            rows={Object.entries(exp.counts || {}).map(([k, c]) => [
              {
                train: "Обучение",
                validation: "Настройка",
                calibration: "Калибровка",
                test: "Тест",
              }[k],
              c.n,
              c.issuers,
              c.positive,
              c.default_issuers,
            ])}
          />
        )}
        <p>{exp?.reason}</p>
        {exp?.basis_importance?.length > 0 && (
          <details>
            <summary>Важность факторов на тесте</summary>
            <Table
              heads={[
                "Базисная функция",
                "Признаки",
                "Средний абсолютный вклад в логарифм шансов",
              ]}
              rows={exp.basis_importance.map((b) => [
                b.index + 1,
                b.features.map(featureName).join(" × "),
                fmt(b.mean_abs_logit, 4),
              ])}
            />
          </details>
        )}
        {m && (
          <>
            <p>
              Порог для матрицы ошибок · {fmt(m.threshold * 100, 2)}%. Тест на
              новых эмитентах · {exp.unseen?.n ?? 0} наблюдений, ROC-AUC{" "}
              {fmt(exp.unseen?.metrics?.roc_auc, 3)}.
            </p>
            <Table
              heads={["Фактический исход", "Прогноз 0", "Прогноз 1"]}
              rows={m.confusion.map((a, i) => [String(i), ...a])}
            />
          </>
        )}
      </Panel>
      {m && (
        <div className="split">
          <Curve
            points={m.roc}
            title="ROC-кривая"
            xTitle="Доля ложных тревог"
            yTitle="Полнота"
            diag
          />
          <Curve
            points={m.pr}
            title="Точность и полнота"
            xTitle="Полнота"
            yTitle="Точность"
          />
          <Curve
            points={m.calibration}
            title="Калибровка на тесте"
            xTitle="Средняя оценка"
            yTitle="Частота события"
            diag
          />
        </div>
      )}
      <div className="split">
        <Panel title="MARS">
          <p>
            Прямой проход выбирает пары адаптивных сплайнов. Обратное удаление
            сокращает базис. Логистическая модель и отдельная калибровка
            переводят вклады в оценку вероятности.
          </p>
        </Panel>
        <Panel title="Альтман">
          <p>
            Z, Z′ и Z″ дают балл финансового состояния. Для сравнения
            вероятностей и Brier нужна калибровка на исходах того же вида.
            Сравнение с биржевым режимом по разным целям не определяет
            победителя.
          </p>
        </Panel>
      </div>
      <History db={db} id="samolet" />
      <History db={db} id="eurotrans" />
    </>
  );
}
