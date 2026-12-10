import {Info} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fmt, Source } from "./components";
import { labels } from "./labels";
import { ratioDefinitions, altmanVersions } from "./models.js";

export const texNum = (v) =>
  Number.isFinite(v)
    ? Number(v.toPrecision(8)).toLocaleString("en-US", {
        useGrouping: false,
        maximumFractionDigits: 12,
      })
    : "\\text{н/д}";

const MathLine = React.lazy(() => import("./math-line"));
export function Equation({ text }) {
  return (
    <React.Suspense
      fallback={<div className="formula-math">Загрузка формулы…</div>}
    >
      <MathLine text={text} />
    </React.Suspense>
  );
}

export function Formula({
  title,
  tex,
  substitution,
  result,
  variables = [],
  meaning,
  wide = false,
  source,
  triggerLabel,
  children,
  overview,
  sourceSummary,
  calculation,
}) {
  const panel = useRef(null),
    trigger = useRef(null),
    [notice, setNotice] = useState(""),
    [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dialog = panel.current;
    dialog.showModal();

  }, [open, wide]);
  return (
    <span className="formula-wrap">
      <button
        className={triggerLabel ? "formula-explain" : "formula-trigger"}
        type="button"
        ref={trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={triggerLabel || "Формула: " + title}
        onClick={() => {
          setNotice("");
          setOpen(true);
        }}
      >
        {triggerLabel ? <><Info size={15} aria-hidden="true"/><span>{triggerLabel}</span></> : "?"}
      </button>
      {open &&
        createPortal(
          <dialog
            ref={panel}
            className={"formula-dialog " + (wide ? "formula-wide" : "")}
            aria-label={title}
            onClose={() => {setOpen(false);trigger.current?.focus();}}
            onClick={(e) => {
              if (e.target === panel.current) panel.current.close();
            }}
          >
            <div className="formula-card relative">
              <header>
                <h2>{overview && !calculation ? "Почему такая оценка?" : title}</h2>
                <button
                  type="button"
                  aria-label="Закрыть формулу"
                  onClick={() => panel.current.close()}
                >
                  ×
                </button>
              </header>
              {overview}
              <TechnicalDetails collapsed={!!overview}>
              {overview&&<h3>{title}</h3>}
              {calculation ?? <>
              <Equation text={tex} />
              {variables.length > 0 && (
                <dl>
                  {variables.map(([symbol, name, value]) => (
                    <React.Fragment key={symbol}>
                      <dt>{symbol}</dt>
                      <dd>
                        {name}
                        {value != null ? " · " + value : ""}
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
              {substitution && <Equation text={substitution} />}
              <p>
                <strong>{result ?? "Недостаточно данных"}</strong>
              </p>
              <p>{meaning}</p>
              <Source url={source}>Исходные данные</Source>
              </>}
              {children}
              </TechnicalDetails>
              {sourceSummary}
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      [tex, substitution, ...Array.from(panel.current.querySelectorAll("annotation"), node => node.textContent), panel.current?.textContent].filter(Boolean).join("\n"),
                    );
                    setNotice("Формула скопирована");
                  } catch {
                    setNotice("Буфер обмена недоступен");
                  }
                }}
              >
                Копировать LaTeX
              </button>{" "}
              <small role="status">{notice}</small>
            </div>
          </dialog>,
          document.body,
        )}
    </span>
  );
}

function TechnicalDetails({collapsed,children}) {
 return collapsed ? <details className="explanation-math"><summary>Подробный математический расчёт</summary><div>{children}</div></details> : <>{children}</>;
}

const meanings = {
  current_ratio:
    "Рублей оборотных активов на рубль краткосрочных обязательств.",
  quick_ratio:
    "Покрытие краткосрочных обязательств ликвидными оборотными активами без продажи запасов.",
  absolute_ratio:
    "Часть краткосрочных обязательств, которую могут покрыть деньги и краткосрочные вложения.",
  cash_short_debt: "Денежный запас на рубль краткосрочного долга.",
  debt_ebitda:
    "Масштаб долга относительно годовой EBITDA. EBITDA отличается от доступного денежного потока.",
  net_debt_ebitda: "Долговая нагрузка после вычета денежных средств.",
  debt_equity: "Рублей долга на рубль собственного капитала.",
  equity_assets: "Доля активов, финансируемая собственным капиталом.",
  liabilities_assets: "Доля активов, финансируемая обязательствами.",
  interest_cover: "Запас операционной прибыли для покрытия процентов.",
  roa_end: "Чистая прибыль на рубль активов на конец периода.",
  roe_end: "Чистая прибыль на рубль капитала на конец периода.",
  profit_margin: "Чистая прибыль на рубль выручки.",
  ebitda_margin: "EBITDA на рубль выручки.",
  ocf_debt: "Годовой операционный денежный поток на рубль долга.",
  fcf: "Операционный поток за вычетом капитальных затрат.",
};
export function RatioFormula({ name, label, report, value, meaning }) {
  const definition =
    ratioDefinitions[name] || (name === "fcf" ? ["ocf-capex"] : null);
  if (!definition) return label;
  const [numerator, denominator] = definition,
    fields = [
      ...numerator.split(/[+-]/),
      ...(denominator ? [denominator] : []),
    ];
  const symbols = Object.fromEntries(fields.map((f, i) => [f, "X_" + (i + 1)]));
  const expr = (map) => {
    const top = numerator
      .split(/([+-])/)
      .map((p) => map[p] ?? p)
      .join("");
    return denominator ? "\\frac{" + top + "}{" + map[denominator] + "}" : top;
  };
  const amounts = Object.fromEntries(
    fields.map((f) => [f, texNum(report?.[f])]),
  );
  return (
    <>
      {label}{" "}
      <Formula
        title={label || labels[name] || name}
        tex={"K=" + expr(symbols)}
        variables={fields.map((f, i) => [
          "X" + (i + 1),
          labels[f],
          Number.isFinite(report?.[f])
            ? fmt(report[f], 3) + " " + (report.unit || "")
            : "Недостаточно данных",
        ])}
        substitution={
          value == null
            ? null
            : "K=" + expr(amounts) + "\\approx" + texNum(value)
        }
        result={value == null ? null : fmt(value, 4)}
        source={report?.source}
        meaning={meanings[name] || meaning}
      />
    </>
  );
}

export function AltmanFormula({ score, kind, source, issuerName }) {
  const available = altmanVersions[kind];
  if (!available) return null;
  const [version, weights] = available,
    z = version === "Z″" ? "Z''" : version === "Z′" ? "Z'" : "Z";
  const names = [
    "Оборотный капитал / активы",
    "Нераспределённая прибыль / активы",
    "EBIT / активы",
    (version === "Z" ? "Рыночная стоимость капитала" : "Балансовый капитал") +
      " / обязательства",
    "Выручка / активы",
  ];
  return (
    <Formula
      wide
      source={source}
      title={"Оценка Альтмана " + version}
      overview={<div className="explanation-overview"><section className="explanation-result"><h3>Что показывает финансовая отчётность?</h3><h4>{issuerName||score?.report?.issuer_name||score?.report?.issuer_id||"Выбранная отчётность"}</h4><small>Финансовый период: {score?.report?.period||"не указан"}</small><p className="explanation-value">{score?.score==null?"Оценка не рассчитана":version+" = "+fmt(score.score,4)}</p><p>{score?.zone||"Недостаточно данных для определения зоны"}</p><p>Альтман сопоставляет запас капитала, прибыльность и обязательства компании. Результат — финансовый Z-score, а не процент вероятности дефолта и не шестимесячный прогноз.</p></section><section><h3>Из чего складывается оценка?</h3>{names.slice(0,weights.length).map((name,i)=><details key={name}><summary>{name}: {score?.inputs?fmt(score.inputs[i],5):"нет значения"}</summary><p>{["Оборотный капитал — оборотные активы за вычетом краткосрочных обязательств. Показывает запас для ближайших платежей.","Нераспределённая прибыль показывает накопленный финансовый результат относительно активов.","EBIT — прибыль до процентов и налогов. Её доля в активах характеризует операционную прибыльность.","Капитал сопоставляется с обязательствами: это один из показателей финансового запаса.","Выручка относительно активов показывает интенсивность использования активов."][i]}</p></details>)}</section><section><h3>Ограничения оценки</h3><p>Это оценка по выбранной версии {version}. Исторические пороги не гарантируют одинаковую точность для российских компаний. Отдельная проверенная калибровка юридической PD здесь не применяется.</p></section></div>}
      sourceSummary={<section className="explanation-sources"><h3>Откуда взялись данные?</h3><p>Использована финансовая отчётность{score?.report?.standard?" · "+score.report.standard:""}. Период: {score?.report?.period||"не указан"}; публикация: {score?.report?.published||"не указана"}.</p><Source url={source}>Исходная отчётность</Source></section>}

      tex={z + "=" + weights.map((w, i) => w + "X_" + (i + 1)).join("+")}
      substitution={
        score?.inputs
          ? z +
            "=" +
            weights
              .map((w, i) => w + "\\cdot(" + texNum(score.inputs[i]) + ")")
              .join("+") +
            "\\approx" +
            texNum(score.score)
          : null
      }
      result={
        score?.score == null ? null : fmt(score.score, 4) + " · " + score.zone
      }
      variables={names
        .slice(0, weights.length)
        .map((n, i) => [
          "X" + (i + 1),
          n,
          score?.inputs ? fmt(score.inputs[i], 5) : null,
        ])}
      meaning="Баллы отражают финансовое состояние по выбранной версии. Пороговые зоны Альтмана не откалиброваны как шестимесячная вероятность. Исторические границы не гарантируют одинаковую точность для российских компаний."
    />
  );
}

export function MarsFormula({
  model,
  prediction,
  title = "Вероятность события за 6 месяцев",
  children,
  triggerLabel,
  overview,
  sourceSummary,
  calculation,
}) {
  return (
    <Formula
      wide
      title={title}
      triggerLabel={triggerLabel}
      overview={overview}
      sourceSummary={sourceSummary}
      calculation={calculation}
      tex={
        "\\begin{aligned} f(x)&=\\beta_0+\\sum_m\\beta_m B_m(x)\\\\ B_m(x)&=\\prod_j\\max(0,s_j(z_j-k_j))\\\\ g(x)&=a f(x)+b\\\\ p&=(1+e^{-g(x)})^{-1}\\end{aligned}"
      }
      variables={[
        ["x", "Вектор входных признаков эмитента"], ["M", "Количество базисных функций", model?.terms?.length], ["βₘ", "Обученный коэффициент базисной функции"], ["g(x)", "Откалиброванный логит", prediction?.logit], ["P", "Вероятность указанного целевого события"], ["e", "Основание натурального логарифма ≈ 2.71828"],
        [
          "Bₘ",
          "Базисная функция. k — разрез, s — направление, z — преобразованный признак или маска пропуска.",
        ],
        ["β₀", "Свободный член", model ? fmt(model.intercept, 6) : null],
        [
          "a, b",
          "Наклон и сдвиг калибровки",
          model ? model.calibration.map((v) => fmt(v, 6)).join(" / ") : null,
        ],
        [
          "f(x)",
          "Логит до калибровки",
          prediction?.rawLogit != null ? fmt(prediction.rawLogit, 6) : null,
        ],
      ]}
      substitution={
        prediction?.pd == null
          ? null
          : "g=" +
            texNum(model.calibration[0]) +
            "\\cdot(" +
            texNum(prediction.rawLogit) +
            ")+" +
            texNum(model.calibration[1]) +
            "\\approx" +
            texNum(prediction.logit) +
            ",\\quad p\\approx" +
            texNum(prediction.pd)
      }
      result={
        prediction?.pd == null
          ? prediction?.reason
          : fmt(100 * prediction.pd, 3) + "%"
      }
      meaning="Вероятность относится к указанному исходу и срезу. Медианы, границы отсечения и масштабы рассчитаны на обучающей выборке. Калибровка выполнена на отдельном временном отрезке."
    >
      {!calculation && prediction?.pd != null && <p>f(x) = {model.intercept} + {prediction.factors.map(f=>`(${f.rawContribution})`).join(" + ")} = {prediction.rawLogit}. P = 1 / (1 + exp(−{prediction.logit})) = {prediction.pd}.</p>}
      {children}
    </Formula>
  );
}
