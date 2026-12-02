import React from "react";
import { AltmanFormula, Formula, texNum } from "./formula";
import { date, fmt, Panel, Source, Table } from "./components";
import { diagnosticWeights, groupNames } from "./creditAssessment.js";

export function CreditBadge({ diagnosis }) {
  const color = diagnosis.tier < 0 ? "" : diagnosis.tier < 2 ? "mint" : diagnosis.tier === 2 ? "yellow" : "red";
  return <strong className={"status credit-badge " + color}>{diagnosis.status}</strong>;
}

function Factors({ title, rows }) {
  if (!rows.length) return null;
  return <div><h3>{title}</h3><ul>{rows.map((f) =>
    <li key={f.id}>
      {f.text} {f.date && <small>· {date(f.date)}</small>} <Source url={f.source} />
      {f.previousSource && <Source url={f.previousSource}>База сравнения</Source>}
    </li>)}</ul></div>;
}

export function CreditDiagnosis({ diagnosis, issuerName }) {
  const { groups, t, score, summary, altman }=diagnosis;
  const market=groups.market;
  const contributions=Object.entries(groups).filter(([,g]) => g.factors.length).map(([key,g]) => [
    diagnosticWeights[key],g.factors.reduce((sum,f) => sum+f.points,0)/g.factors.length,
  ]);
  const sumWeights=contributions.reduce((sum,[w]) => sum+w,0);
  const showNumber=(n,unit) => n==null ? "—" : fmt(n,2)+unit;
  return <Panel className="credit-diagnosis" title="Кредитное состояние" sub={[issuerName,"Срез на " + date(t)].filter(Boolean).join(" · ")}>
    <div className="credit-heading">
      <CreditBadge diagnosis={diagnosis} />
      <strong>{score==null ? "—" : score + " / 100"} <Formula title="Диагностический риск-скоринг"
        tex={String.raw`S=\operatorname{round}\!\left(\frac{\sum_g w_g\overline{s_g}}{\sum_g w_g}\right)`}
        variables={[["w_g","Веса групп: рынок 40, отчётность 35, рейтинг и выплаты 25"],
          ["\u0305s_g","Средняя нормированная оценка наблюдаемых признаков группы"]]}
        substitution={score===null ? null : "S_{\\mathrm{base}}=\\operatorname{round}\\left(\\frac{"+
          contributions.map(([w,s]) => w+"\\cdot"+texNum(s)).join("+")+"}{"+sumWeights+"}\\right)"}
        result={score===null ? null : score+" из 100"}
        meaning="Базовый балл корректируется по правилам покрытия. При одной группе минимум 25, а без сильных сигналов от двух групп максимум 79. При техническом дефолте без сведений об исполнении минимум 60, если оценка доступна. При подтверждённом дефолте выводится статус события."
      /></strong>
      <small>{diagnosis.coverage}</small>
    </div>
    <p>{summary}</p>
    <div className="credit-factors">
      <Factors title="Факторы риска" rows={diagnosis.negatives} />
      <Factors title="Благоприятные признаки" rows={diagnosis.positives} />
    </div>
    <p>Альтман {altman
      ? <>{altman.version} = {fmt(altman.score,3)} · {altman.zone} · {date(altman.report.period)}{" "}
        <AltmanFormula score={altman} kind={altman.kind} source={altman.report.source} /></>
      : "· Нет применимого годового расчёта"}</p>
    <details>
      <summary>Показатели, источники и покрытие</summary>
      <Table heads={["Группа","Признаки в расчёте","Дата последнего наблюдения","Ограничения"]}
        rows={Object.entries(groups).map(([key,g]) => [
          groupNames[key],g.factors.length,date(g.date),g.gaps.join(". ") || "—",
        ])} />
      <Table heads={["Показатель","Наблюдение","Баллы фактора","Значения для 0 / 100","Источник"]}
        rows={Object.values(groups).flatMap((g) => g.factors.map((f) => [
          f.title, f.unit ? fmt(f.value,2)+" "+f.unit : f.text,fmt(f.points,1),
          f.unit ? fmt(f.calm,2)+" / "+fmt(f.stress,2)+" "+f.unit : "—",
          <>{date(f.date)} <Source url={f.source} />{f.published && <small> · раскрыто {date(f.published)}</small>}
            {f.previousSource && <Source url={f.previousSource}>Предыдущий период</Source>}</>,
        ]))} />
      {market.issueCount>0 && <p>
        Учтено выпусков {market.issueCount}. Медианный объём {fmt(market.volume,0)} бумаг за сессию, число сделок {fmt(market.trades,0)}.
        Биржевая доходность {showNumber(market.yield,"%")}. Изменение цены за 30 и 90 дней {showNumber(market.return30,"%")} / {showNumber(market.return90,"%")}.
        Сопоставимый спред к ОФЗ {market.ofzSpread==null ? "недоступен" : fmt(market.ofzSpread,2)+" б. п."}.
      </p>}
      {market.sources?.length>1 && <details><summary>Данные по выпускам из ISS</summary>
        {market.sources.map((s,i) => <Source key={s} url={s}>Источник {i+1}</Source>)}</details>}
      {groups.financial.standard && <p>{groups.financial.standard} · {groups.financial.scope==="group" ? "Группа" : "Юридическое лицо"}</p>}
      <p>Версия {diagnosis.version}. Баллы показывают выраженность сигналов. Покрытие характеризует доступность источников.</p>
    </details>
  </Panel>;
}
