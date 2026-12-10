import React from "react";
import { Table, Source, date, fmt } from "./components";
import { Equation, MarsFormula } from "./formula";
import { predict } from "./models.js";

const metadata = {
  market_price: ["% номинала", "Медиана цен выпусков на дату среза. Показывает, сколько рынок платил за облигации относительно номинала."],
  market_yield: ["% годовых", "Медиана биржевых доходностей выпусков на дату среза. Это доходность по рыночной цене при предусмотренных выпуском выплатах."],
  market_maturity_days: ["дни", "Медиана числа дней до погашения по выпускам с будущей датой погашения."],
  market_return_1m: ["% за месяц", "Для каждого выпуска цена делится на цену ближайшего среза к дате месяц назад (допуск 7 дней), затем вычитается 1. По выпускам берётся медиана. Модель использует долю."],
};

const number = value => String(value).replace("-", "−");
const tex = value => String(value).replace(/e([+-]?\d+)$/, (_, exponent) => "\\cdot 10^{" + Number(exponent) + "}");
const percent = value => fmt(100 * value, 3) + "%";

export function MarsForecastExplanation({ db, row, featureName }) {
  const model = db.research.proxyModels?.[row.selected_variant];
  const matches = model?.target === row.target &&
    row.model === [model.version, model.target, model.variant].join("-");
  const p = predict(matches ? model : null, row.features, row.date);
  if (!matches || p.pd == null || Math.abs(p.pd - row.pd) > 1e-12) {
    return <p>Подробный расчёт недоступен. Не удалось воспроизвести сохранённый прогноз по связанному артефакту.</p>;
  }
  const issuer = db.byId.get(row.issuer_id);
  const study = db.research.experiments?.find(e => e.target === model.target && e.variant === model.variant);
  const calibration = study?.counts?.calibration;
  const [a, b] = model.calibration;
  const inputs = p.preprocessing;
  const terms = [...p.factors].sort((first, second) => first.index - second.index);
  const marketSources = (row.sources || []).filter(url => url.startsWith("https://iss.moex.com/"));
  const label = column => (column >= inputs.length ? "Маска пропуска · " : "") + featureName(inputs[column % inputs.length].name);
  const overview = <div className="explanation-overview">
    <section className="explanation-result">
      <h3>{issuer?.name || row.issuer_id}</h3>
      <p>ИНН {issuer?.inn || "—"} · MARS {model.variant} · {model.version}</p>
      <p>Исторический прогноз от {date(row.date)}, горизонт до {date(row.horizon)}</p>
      <p>Вероятность первого входа в биржевой режим «Д»</p>
      <p className="explanation-value">{percent(row.pd)}</p>
      <p>Фактический исход по сохранённой записи — {row.outcome === 1 ? "первый вход зафиксирован" : row.outcome === 0 ? "первого входа не зафиксировано" : "не установлен"}.</p>
      <p>Эта оценка относится к историческому прогнозу перехода в биржевой режим «Д». Она не является вероятностью юридического дефолта и не пересчитывается автоматически при обновлении котировок.</p>
      <p>Юридическая PD, 6М — {db.latest(row.issuer_id)?.pd == null ? "не рассчитана" : "доступна отдельно в карточке эмитента"}.</p>
    </section>
    <section>
      <h3>Какие значения использовала модель?</h3>
      <Table heads={["Признак", "Значение", "Единицы", "Смысл и агрегация", "Источник"]} rows={inputs.map(input => {
        const [unit, meaning] = metadata[input.name] || ["Единицы артефакта", "Историческое значение из записи прогноза. Агрегация не описана в опубликованном артефакте."];
        const shown = input.name === "market_return_1m" ? input.raw * 100 : input.raw;
        return [featureName(input.name), input.raw == null ? "Пропуск" : fmt(shown, 6), unit, meaning,
          input.name.startsWith("market_") && marketSources.length ? <Source url={marketSources[0]}>ISS · {date(row.date)}</Source> : "Сохранённый срез"];
      })} />
    </section>
    <section>
      <h3>От данных до прогноза</h3>
      <ol className="mars-chain">
        <li>Входы <strong>{inputs.map(v => v.raw == null ? "пропуск" : number(v.raw)).join(" · ")}</strong></li>
        <li>Нормализованные значения <strong>{inputs.map(v => fmt(v.normalized, 6)).join(" · ")}</strong></li>
        <li>Базисы <strong>{terms.map(f => fmt(f.basis, 6)).join(" · ")}</strong></li>
        <li>Вклады βₘBₘ <strong>{terms.map(f => fmt(f.rawContribution, 6)).join(" · ")}</strong></li>
        <li>Исходный логит <strong>{fmt(p.rawLogit, 6)}</strong></li>
        <li>Откалиброванный логит <strong>{fmt(p.logit, 6)}</strong></li>
        <li>Логистическая функция <strong>{fmt(p.pd, 9)}</strong></li>
        <li>Итоговая вероятность <strong>{percent(p.pd)}</strong></li>
      </ol>
    </section>
    <section>
      <h3>Что повлияло на эту оценку?</h3>
      {p.factors.every(f => f.rawContribution === 0) && <p>Все вклады равны нулю. Исходный логит равен свободному члену.</p>}
      <ul>{[...terms].filter(f => f.rawContribution !== 0).sort((x, y) => Math.abs(y.rawContribution) - Math.abs(x.rawContribution)).slice(0, 3).map(f =>
        <li key={f.index}>B{f.index} ({f.hinges.map(h => label(h.column)).join(" × ")}) {f.rawContribution > 0 ? "повышает" : "снижает"} исходный логит. Вклад {fmt(f.rawContribution, 6)}.</li>)}</ul>
      <p>Вклад зависит от положения значений относительно порогов и от произведения факторов базиса. Он описывает расчёт модели и не устанавливает причинную связь.</p>
      {Number.isFinite(study?.metrics?.recall) && <p>На временном тесте модель обнаружила {percent(study.metrics.recall)} положительных наблюдений при пороге {percent(study.metrics.threshold)}.{study.metrics.recall < 0.5 && " При этом пороге большинство положительных наблюдений модель пропустила."}</p>}
    </section>
  </div>;
  const calculation = <div className="mars-calculation">
    <details>
      <summary>Подготовка и нормализация признаков</summary>
      <Equation text={String.raw`z_j=\frac{\operatorname{clip}(x_j,L_j,U_j)-m_j}{s_j}`} />
      <p>xⱼ — исходное значение, Lⱼ и Uⱼ — 1-й и 99-й процентили обучающих данных, mⱼ — обученная медиана, sⱼ — межквартильный размах (при нуле используется Uⱼ−Lⱼ). Clip ограничивает значение этими границами.</p>
      <p>Пропуск заменяется обученной медианой. Маска пропуска равна 1 для пропуска и 0 для наблюдаемого значения.</p>
      {inputs.map(v => <details key={v.name}>
        <summary>{featureName(v.name)} · z = {fmt(v.normalized, 6)}</summary>
        <p>Исходное значение в единицах модели {v.raw == null ? "отсутствует" : number(v.raw)}. Подставлено {number(v.input)}. Медиана {number(v.median)}. Границы [{number(v.low)}, {number(v.high)}]. Масштаб {number(v.scale)}. После отсечения {number(v.clipped)}. Маска {v.missing}.</p>
        <Equation text={`z=\\frac{${tex(v.clipped)}-(${tex(v.median)})}{${tex(v.scale)}}\\approx${tex(v.normalized)}`} />
      </details>)}
    </details>
    <details>
      <summary>Откуда модель взяла коэффициенты?</summary>
      <ol>
        <li>На исторической обучающей выборке определяются параметры нормализации.</li>
        <li>Модель пробует пары зеркальных сплайнов. Пороги — квантили 10, 25, 50, 75 и 90% в активной области родительской функции. Взаимодействия включают до двух факторов.</li>
        <li>Прямой поиск выбирает пары с наибольшим снижением остаточной суммы квадратов на обучении.</li>
        <li>При обратном удалении исключается функция, после удаления которой остаточная сумма квадратов на обучении минимальна.</li>
        <li>Для каждого набора оценивается логистическая регрессия scikit-learn с max_iter=1000 и random_state=42. Набор выбирается по минимальному LogLoss на validation, при равенстве — по меньшему числу функций.</li>
        <li>На отдельном калибровочном наборе исходные логиты используются как единственный предиктор логистической регрессии с random_state=42.</li>
      </ol>
      <p>Модель {row.model}. Артефакт <code>{model.run_hash || db.research.run_hash}</code>.</p>
      <p>β₀ задаёт исходный логит при нулевых базисах. βₘ задаёт вес базиса. Эти параметры обучены общей логистической регрессией и одинаковы для всех эмитентов и дат, использующих этот артефакт. При применении меняются входы, базисы и их вклады.</p>
      <Table heads={["Параметр", "Значение", "Этап и метод"]} rows={[["β₀", number(model.intercept), "Свободный член обученной логистической регрессии"], ...terms.map(f => ["β" + f.index, number(f.coefficient), "Коэффициент выбранного базиса в обученной логистической регрессии"])]} />
      <p>Артефакт содержит итоговые значения. Журнал всех проверенных кандидатов и итераций оптимизации в нём отсутствует.</p>
    </details>
    <details>
      <summary>Базисные функции и их вклады</summary>
      <Equation text={String.raw`B_m(x)=\prod_j\max(0,d_j(z_j-k_j)),\qquad C_m=\beta_m B_m(x)`} />
      <p>k — обученный порог, d — направление. При +1 фактор ненулевой выше порога, при −1 — ниже него. z — нормализованное значение или маска пропуска. Если один фактор равен нулю, весь базис равен нулю.</p>
      {terms.map(f => <details key={f.index}>
        <summary>B{f.index} · {f.hinges.map(h => label(h.column)).join(" × ")} · вклад {fmt(f.rawContribution, 6)}</summary>
        {f.hinges.map((h, j) => <div key={j}>
          <p>Фактор {j + 1} · {label(h.column)}. Порог {number(h.knot)}, направление {h.direction > 0 ? "+1" : "−1"}, вход {number(h.value)}.</p>
          <Equation text={`\\max(0,${h.direction}\\cdot(${tex(h.value)}-(${tex(h.knot)})))\\approx${tex(h.result)}`} />
        </div>)}
        <Equation text={`B_{${f.index}}=${f.hinges.map(h => tex(h.result)).join("\\cdot ")}\\approx${tex(f.basis)}`} />
        <Equation text={`C_{${f.index}}=${tex(f.coefficient)}\\cdot${tex(f.basis)}\\approx${tex(f.rawContribution)}`} />
      </details>)}
    </details>
    <details>
      <summary>Исходный логит · {fmt(p.rawLogit, 6)}</summary>
      <p>К свободному члену β₀ добавляются вклады всех M базисов. Результат выражен в единицах логита.</p>
      <Equation text={String.raw`f(x)=\beta_0+\sum_{m=1}^{M}\beta_m B_m(x)`} />
      <Equation text={`f(x)=${tex(model.intercept)}${terms.map(f => "+(" + tex(f.rawContribution) + ")").join("")}\\approx${tex(p.rawLogit)}`} />
    </details>
    <details>
      <summary>Как модель преобразует результат в вероятность?</summary>
      <p>Калибровка Платта подгоняет исходный логит к частоте первого входа в биржевой режим «Д». Наклон a масштабирует различия между исходными логитами. Сдвиг b задаёт откалиброванный логит при f(x)=0. Оба параметра получены на отдельной выборке и используются для всех прогнозов этой версии.</p>
      <p>{calibration ? `В опубликованном разбиении до фильтрации по сохранённым признакам: ${calibration.n} наблюдений, ${calibration.issuers} эмитентов, ${calibration.positive} положительных исходов и ${calibration.n - calibration.positive} отрицательных исходов.` : "Состав калибровочного разбиения не опубликован."} Точный размер после фильтрации для подгонки a и b в артефакте не сохранён.</p>
      <Equation text={`g(x)=a f(x)+b=${tex(a)}\\cdot(${tex(p.rawLogit)})+(${tex(b)})\\approx${tex(p.logit)}`} />
      <p>Логистическая функция переводит логит в число от 0 до 1. e — основание натурального логарифма. Для процентов результат умножается на 100.</p>
      <Equation text={`P=\\frac{1}{1+e^{-g(x)}}=\\frac{1}{1+e^{-(${tex(p.logit)})}}\\approx${tex(p.pd)}`} />
      <p><strong>{percent(row.pd)}</strong> · вероятность первого входа в биржевой режим «Д» в течение шести месяцев.</p>
    </details>
  </div>;
  return <MarsFormula model={model} prediction={p}
    title="Как MARS рассчитала прогноз?"
    triggerLabel="Как MARS рассчитала прогноз?"
    overview={overview} calculation={calculation}
    sourceSummary={<section className="explanation-sources">
      <h3>Источники и ограничения</h3>
      <p>Наблюдаемые входы · {inputs.filter(v => !v.missing).length} из {inputs.length}. Ссылки относятся к историческому срезу. Полный состав выпусков для каждого агрегата в записи прогноза отсутствует.</p>
      {marketSources.map(url => <p key={url}><Source url={url}>Исторические рыночные данные MOEX ISS</Source></p>)}
      <p><a className="source" href={import.meta.env.BASE_URL + "data/research.json"} target="_blank" rel="noreferrer">Сохранённый прогноз и параметры модели (research.json)</a></p>
      <p>Идентификатор обучения <code>{model.run_hash || db.research.run_hash}</code>.</p>
    </section>}
  />;
}
