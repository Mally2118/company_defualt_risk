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
function Equation({ text }) {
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
}) {
  const panel = useRef(null),
    trigger = useRef(null),
    [notice, setNotice] = useState(""),
    [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dialog = panel.current;
    dialog.showModal();
    if (wide || !matchMedia("(min-width: 760px)").matches) return;
    function position() {
      const button = trigger.current.getBoundingClientRect();
      const bounds = dialog.getBoundingClientRect();
      dialog.style.left =
        Math.max(12, Math.min(button.left, innerWidth - bounds.width - 12)) +
        "px";
      dialog.style.top =
        Math.max(
          12,
          Math.min(button.bottom + 8, innerHeight - bounds.height - 12),
        ) + "px";
      dialog.style.margin = "0";
    }
    const observer = new ResizeObserver(position);
    observer.observe(dialog);
    position();
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
    };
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
        {triggerLabel || "?"}
      </button>
      {open &&
        createPortal(
          <dialog
            ref={panel}
            className={"formula-dialog " + (wide ? "formula-wide" : "")}
            aria-label={title}
            onClose={() => setOpen(false)}
            onClick={(e) => {
              if (e.target === panel.current) panel.current.close();
            }}
          >
            <div className="formula-card relative">
              <header>
                <h2>{title}</h2>
                <button
                  type="button"
                  aria-label="Закрыть формулу"
                  onClick={() => panel.current.close()}
                >
                  ×
                </button>
              </header>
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
              {children}
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      [tex, substitution, panel.current?.innerText].filter(Boolean).join("\n"),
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

export function AltmanFormula({ score, kind, source }) {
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
}) {
  return (
    <Formula
      wide
      title={title}
      triggerLabel={triggerLabel}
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
      {prediction?.pd != null && <p>f(x) = {model.intercept} + {prediction.factors.map(f=>`(${f.rawContribution})`).join(" + ")} = {prediction.rawLogit}. P = 1 / (1 + exp(−{prediction.logit})) = {prediction.pd}.</p>}
      {children}
    </Formula>
  );
}
