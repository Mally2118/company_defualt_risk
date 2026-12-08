import {ResearchStudy} from "./study";
import React, { useState } from "react";
import { Panel, Table, Empty, Source, Chart, date, fmt } from "./components";
import { MarsFormula } from "./formula";
import { predict } from "./models.js";
import { labels } from "./labels";
const targets = {
  confirmed: "Подтверждённый дефолт",
  expanded: "Дефолт или техническое нарушение",
  board: "Вход в режим «Д»",
};
const names = {
  noncurrent_assets: "Внеоборотные активы",
  long_liabilities: "Долгосрочные обязательства",
  cost_of_sales: "Себестоимость",
  investing_cf: "Инвестиционный денежный поток",
  financing_cf: "Финансовый денежный поток",
  payables: "Кредиторская задолженность",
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
  market_min_price: "Минимальная цена, % номинала",
  market_worst_return_90d: "Худшее изменение цены за 90 дней, %",
  market_trades: "Медиана числа сделок за сессию",
  market_zspread: "Z-спред по данным ISS, б. п.",
  market_quote_age_days: "Дней от последней сделки",
  market_volatility_daily_30d: "Годовая волатильность по дневным ценам за 30 дней",
  market_large_down_sessions_30d: "Сессии с падением от 3% за 30 дней",
  market_discount_to_par: "Дисконт минимальной цены к номиналу, п. п.",
  market_trades_weighted_price: "Цена, взвешенная по числу сделок, % номинала",
  market_yield: "Медианная биржевая доходность, %",
  market_volatility_6m: "Годовая волатильность по месячным ценам",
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
  const movement = k.match(/^market_(return|drawdown|below_peak|yield_change|spread_change)_(\d+)d$/);
  if (movement) {
    const [_, metric, days] = movement;
    return {
      return: "Изменение цены, %",
      drawdown: "Наибольшая просадка, %",
      below_peak: "Отклонение от максимума, %",
      yield_change: "Изменение доходности, п. п.",
      spread_change: "Изменение Z-спреда, б. п.",
    }[metric] + " · " + days + " дней";
  }
  return labels[k] || names[k] || k;
}
export function Passport({ db, row }) {
  const group =
      row.target === "board" ? db.research.proxyModels : db.research.models,
    model = row.selected_variant ? group?.[row.selected_variant] : null;
  const p = predict(model, row.features, row.date);
  const used = model?.preprocess || [];
  const factors = p.factors;
  return (
    <MarsFormula
      model={model}
      prediction={p}
      title={row.target==="board" ? "Вероятность перехода в биржевой режим «Д» за 6 месяцев" : row.target==="expanded" ? "Вероятность дефолта или технического нарушения за 6 месяцев" : "Вероятность подтверждённого дефолта за 6 месяцев"}
      triggerLabel="Как получен результат?"
      overview={<div className="explanation-overview"><section className="explanation-result"><h3>Что мы выяснили о компании?</h3><h4>{db.byId.get(row.issuer_id)?.name||row.issuer_id}</h4><small>Историческая дата прогноза: {date(row.date)} · горизонт до {date(row.horizon)}</small><p className="explanation-value">{p.pd==null?"Прогноз не рассчитан":fmt(p.pd*100,3)+"%"}</p><p>{row.target==="board"?"Это вероятность первого входа в биржевой режим «Д» в следующие шесть месяцев. Такой режим и подтверждённый юридический дефолт — разные события.":row.target==="confirmed"?"Это прогноз подтверждённого юридического дефолта в следующие шесть месяцев, а не утверждение, что дефолт уже произошёл.":"Это прогноз дефолта или технического нарушения в следующие шесть месяцев, а не только юридического дефолта."}</p><p>Модель изучает исторические закономерности и оценивает вероятность заданного события на основании характеристик компании. Это исторический прогноз; обновление котировок само по себе его не пересчитывает.</p>{p.reason&&<p>{p.reason}</p>}</section>
      <section><h3>Что сильнее повлияло на прогноз?</h3><p>Ниже — наиболее заметные вклады обученной модели. Они показывают изменение относительно её базового уровня, а не долю вероятности и не доказательство причинной связи.</p>{factors.filter(f=>f.contribution!==0).slice(0,3).map((f,i)=><div className="explanation-factor" key={i}><strong>{f.name.split(" × ").map(featureName).join(" · ")}</strong><p>{f.contribution>0?"Повышает":"Снижает"} оценку модели относительно базового уровня.</p>{[...new Set(f.term.map(([j])=>used[j%used.length]?.name).filter(Boolean))].map(name=><p key={name}>{featureName(name)}: {row.features[name]==null?"пропуск, используется обученное заполнение":fmt(row.features[name],6)}</p>)}<details><summary>Как понимать этот вклад?</summary><p>Модель проверяет значения относительно обученных порогов и сочетает признаки. Направление вклада не следует переносить на отдельный показатель вне этого расчёта. Коэффициенты и единицы преобразованных признаков доступны в математическом разделе.</p></details></div>)}</section>
      <section><h3>Насколько полны данные?</h3><p>Наблюдаемых признаков: {used.filter(f=>Number.isFinite(row.features[f.name])).length} из {used.length}. Это полнота входных данных, а не достоверность прогноза.</p><p>Возраст отчётности: {row.report_age_days==null?"не указан":row.report_age_days+" дней"}. Модель не гарантирует исход для отдельной компании; качество зависит от состава выборки, целевого события и исторической проверки.</p></section></div>}
      sourceSummary={<section className="explanation-sources"><h3>Откуда взялись данные?</h3><p>Источники исторического среза {date(row.date)}. Финансовый период: {date(row.report_period)}; финансовый источник доступен с {date(row.report_date)}.</p>{row.sources?.map((url,i)=><p key={url}><Source url={url}>Источник среза {i+1}</Source></p>)}<p>Исходные значения каждого признака сохранены в математическом расчёте. Привязка ссылок доступна на уровне среза; отдельные даты публикации и источники каждого рыночного признака в артефакте не сохранены.</p></section>}

    >
      <dl>
        {Object.entries({
          Эмитент: db.byId.get(row.issuer_id)?.name || row.issuer_id,
          ИНН: db.byId.get(row.issuer_id)?.inn || "—",
          Версия: db.research.version,
          "Артефакт обучения": db.research.run_hash,
          Исход: targets[row.target],
          Модель: row.model,
          "Дата прогноза": date(row.date),
          "Конец горизонта": date(row.horizon),
          "Финансовый источник доступен с": date(row.report_date),
          "Конец финансового периода": date(row.report_period),
          "Возраст отчётности":
            row.report_age_days == null
              ? "—"
              : fmt(row.report_age_days) +
                " дней" +
                (row.report_age_days > 730 ? " · старше двух лет" : ""),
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
      <p>Преобразование: z = (clip(x, low, high) − median) / scale; пропуск заменяется медианой и получает отдельную маску 1. Для наблюдаемого значения маска 0. Все параметры взяты из артефакта обучения.</p><Table
        heads={[
          "Признак модели",
          "Исходное значение",
          "Медиана",
          "Границы отсечения",
          "Масштаб",
        ]}
        rows={used.map((f) => [
          featureName(f.name),
          row.features[f.name] == null
            ? "Пропуск"
            : fmt(row.features[f.name], 4),
          fmt(f.median, 4),
          fmt(f.low, 4) + " … " + fmt(f.high, 4),
          fmt(f.scale, 4),
        ])}
      />
      {used.length === 0 && (
        <Table
          heads={["Наблюдаемый признак", "Значение на дату среза"]}
          rows={Object.entries(row.features).map(([k, v]) => [featureName(k), fmt(v, 4)])}
        />
      )}
      {Object.keys(row.daily_features || {}).length > 0 && (
        <details>
          <summary>Показатели по дневным котировкам</summary>
          <Table
            heads={["Показатель", "Значение на дату среза"]}
            rows={Object.entries(row.daily_features).map(([k, v]) => [featureName(k), fmt(v, 4)])}
          />
        </details>
      )}
      {factors.length > 0 && (
        <Table
          heads={["Базисный член", "Подстановка: max(0, s(z−k))", "Bₘ", "βₘ", "βₘBₘ", "Вклад после калибровки"]}
          rows={factors.map((f) => [
            f.name.split(" × ").map(featureName).join(" × "),
            f.term.map(([j,k,s])=>`max(0, ${s} × (${f.transformed[j]} − ${k}))`).join(" × "),fmt(f.basis,8),fmt(f.coefficient,8),fmt(f.rawContribution,8),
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
    </MarsFormula>
  );
}
export function History({ db, id }) {
  const rows = (db.research.stress || []).filter((r) => r.issuer_id === id);
  const [target, setTarget] = useState("board"),
    filtered = rows
      .filter((r) => r.target === target)
      .sort((a, b) => a.date.localeCompare(b.date));
  const all = db.events.filter((e) => e.issuer_id === id);
  const series = (name, value) => ({ name, points: filtered.map((r) => ({ d: r.date, v: value(r) })) });
  const probability = (value) => value == null ? null : value * 100;
  const score = (value) => value == null ? "—" : fmt(value * 100, 2) + "%";
  const zVersions = [...new Set(filtered.filter((r) => r.z != null).map((r) => r.z_version))];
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
      {target === "board" || filtered.some((r) => r.pd != null) ? (
        <Chart series={target === "confirmed"
          ? ["A", "B", "C"].map((k) => series("MARS-" + k, (r) => probability(r.variants?.[k])))
          : [series(targets[target] + " за 6М", (r) => probability(r.pd))]} />
      ) : <Empty>Модель юридической PD не обучена. Ниже доступны наблюдавшиеся показатели.</Empty>}
      {target === "confirmed" && <>
        <Chart unit="% номинала" series={[
          series("Минимальная цена", (r) => r.features.market_min_price),
          series("Медианная цена", (r) => r.features.market_price),
        ]} />
        {zVersions.length > 0 && <Chart unit="баллы" series={zVersions.map((v) =>
          series("Альтман " + v, (r) => r.z_version === v ? r.z : null))} />}
      </>}
      {id === "samolet" && (
        <p>
          В 2026 году в реестре отражены технические нарушения и отдельные даты
          исполнения. Рост оценки режима «Д» осенью наблюдается после майского
          эпизода. Шестимесячные окна осенних прогнозов ещё открыты на дату
          снимка.
        </p>
      )}
      {id === "eurotrans" && (
        <p>
          На зрелых срезах перед первым входом в режим «Д» оценки модели
          остались ниже порога тревоги. Разверните таблицу, чтобы сопоставить
          прогнозы с датами кредитных событий.
        </p>
      )}
      <details>
        <summary>
          Срезы, фактические исходы и признаки ({filtered.length})
        </summary>
        <Table
          heads={[
            "Дата",
            ...(target === "confirmed" ? ["MARS-A", "MARS-B", "MARS-C", "Альтман", "Мин. цена / доходность ISS", "Рейтинг"] : ["Оценка 6М"]),
            "Исход к концу горизонта",
            "Кредитные события в окне",
            "Расчёт",
          ]}
          rows={filtered.map((r) => [
            date(r.date),
            ...(target === "confirmed" ? [
              ...["A", "B", "C"].map((k) => score(r.variants?.[k])),
              r.z == null ? "—" : r.z_version + " = " + fmt(r.z, 3),
              fmt(r.features.market_min_price, 2) + " / " + fmt(r.features.market_yield, 2),
              r.ratings?.map((q) => [q.agency, q.rating, date(q.date)].filter(Boolean).join(" ")).join(", ") || "—",
            ] : [score(r.pd)]),
            r.outcome == null
              ? "Не установлен"
              : r.outcome
                ? "Наступил"
                : "Не наступил",
            all
              .filter((e) => r.date < (e.confirmed_on || e.date) && (e.confirmed_on || e.date) <= r.horizon)
              .slice(0, 2)
              .map((e) => date(e.confirmed_on || e.date) + " · " + db.eventLabel(e))
              .join(", ") || "Нет записей",
            <Passport db={db} row={r} />,
          ])}
        />
      </details>
    </Panel>
  );
}
const Curve = React.lazy(() => import("./curve"));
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
      <Panel title="Что показывают модели"><Table heads={["Метод","Данные и подход","Результат и ограничения"]} rows={[
 ["MARS","Адаптивная регрессия исторических признаков, нелинейные зависимости; требует обучения и калибровки","Вероятность конкретного события. Текущая модель — первый вход в режим «Д» за 6 месяцев."],
 ["Альтман","Формула финансовой устойчивости по отчётности","Z-score и зона устойчивости; не шестимесячная вероятность дефолта без калибровки."],
 ["Кредитная диагностика","Прозрачный скоринг рыночных, финансовых и кредитных признаков","Статус и балл 0–100; не юридическая PD."]
 ]}/></Panel>
      <ResearchStudy db={db}/>
      <Panel title="Временная проверка" sub={r.version}>
        <p>{r.reason}</p>
        <p>
          Для юридической цели A использует отчётность и рейтинги, B — котировки,
          C — оба набора. Биржевая модель B сохраняет комбинированный набор признаков.
        </p>
        <Table heads={["Метод / целевое событие","ROC-AUC","PR-AUC","Precision","Recall","Brier Score"]}
        rows={[
          ...exps.filter(e=>e.metrics).map(e=>[title(e),...["roc_auc","pr_auc","precision","recall","brier"].map(k=>fmt(e.metrics[k],3))]),
          ...(r.altman||[]).map(a=>["Альтман "+a.version+" · подтверждённый дефолт",fmt(a.roc_auc,3),"—","—","—","—"])
        ]}/>
        <p>Прочерк означает отсутствие валидной оценки соответствующей метрики. Для некалиброванного Z-score Brier Score не рассчитывается.</p>
        {!Object.keys(r.models||{}).length && <p>Юридическая PD не прошла независимую проверку: {exps.find(e=>e.target==="confirmed")?.reason || r.reason || "недостаточно размеченных эмитентов и подтверждённых отрицательных исходов"}</p>}

      </Panel>
      <details className="analysis-details"><summary>Подробные эксперименты, параметры и графики</summary><Panel title="Все эксперименты"><Table heads={["Модель","Статус / причина","Тестовых наблюдений","ROC-AUC","PR-AUC","Precision","Recall","F1","Brier"]} rows={exps.map(e=>[title(e),e.reason||e.status||"Рассчитано",e.counts?.test?.n,...["roc_auc","pr_auc","precision","recall","f1","brier"].map(k=>fmt(e.metrics?.[k],3))])}/></Panel>
      <Panel
        title="Сравнение на одних и тех же срезах"
        sub="Чем ниже балл Альтмана, тем выше риск."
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
            a.version + " · " + targets[a.target] + " · MARS " + (a.variant || "B"),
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
      {r.pairedMars?.length > 0 && (
        <Panel
          title="Вклад рыночных признаков"
          sub="Оценки моделей на одинаковых строках теста"
        >
          <Table
            heads={[
              "Исход",
              "Строк",
              "Эмитентов",
              "ROC-AUC A",
              "ROC-AUC B",
              "ROC-AUC C",
              "AP A",
              "AP B",
              "AP C",
              "Brier A",
              "Brier B",
              "Brier C",
            ]}
            rows={r.pairedMars.map((v) => [
              targets[v.target],
              v.n,
              v.issuers,
              ...["roc_auc", "pr_auc", "brier"].flatMap((k) =>
                ["A", "B", "C"].map((variant) => fmt(v[variant]?.[k], 3))),
            ])}
          />
        </Panel>
      )}
      {r.priceExperiment?.rules?.length > 0 && (
        <Panel title="Рыночные сигналы перед подтверждённым дефолтом">
          <Table
            heads={["Сигнал", "Эмитентов с дефолтом", "Обнаружено окон", "Пропущено окон", "Ложных тревог", "Без тревоги"]}
            rows={r.priceExperiment.rules.map((rule) => {
              const { default_issuers, tp, fn, fp, tn } = rule.groups["Все размеченные окна"];
              return [rule.name, default_issuers, tp, fn, fp, tn];
            })}
          />
          <p>Окна одного эмитента пересекаются. Частоты описывают размеченную выборку.</p>
        </Panel>
      )}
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
        <React.Suspense fallback={<p>Загрузка графиков…</p>}>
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
        </React.Suspense>
      )}
      </details>
      <div className="split">
        <Panel title="MARS" action={<MarsFormula />}>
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
