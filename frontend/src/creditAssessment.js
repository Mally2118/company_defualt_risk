import { altman, ratios } from "./models.js";

export const diagnosticVersion = "credit-diagnostic-v1";
export const groupNames = { market: "Рынок", financial: "Отчётность", credit: "Рейтинг и выплаты" };
export const diagnosticWeights = { market: 40, financial: 35, credit: 25 };
const age = (t,d) => (Date.parse(t)-Date.parse(d))/86_400_000;
const later = (...dates) => dates.filter(Boolean).sort().at(-1)?.slice(0,10);
const available = (r) => later(r.published,r.available_from);
const known = (r,t) => !!available(r) && available(r)<=t;
const finite = Number.isFinite;
const mean = (v) => v.reduce((sum,n) => sum+n,0)/v.length;
const median = (rows) => {
  const v=rows.filter(finite).sort((a,b) => a-b);
  const mid=Math.floor(v.length/2);
  return !v.length ? null : v.length%2 ? v[mid] : (v[mid-1]+v[mid])/2;
};
const cashReport = (r) => /^(МСФО|РСБУ)/.test(r.standard || "");
const comparable = (a,b) => ["scope","standard","frequency","unit"].every((key) => a[key]===b[key]);
const sector = (issuer,r) =>
  /лизинг/i.test(issuer?.sector) ? "leasing" : /банк/i.test(issuer?.sector) ? "bank" :
    r?.kind==="financial" || /финансов|финтех|страх/i.test(issuer?.sector) ? "financial" : null;
const annual = (r) => ["annual","ttm"].includes(r.frequency);

function factor(id, group, title, value, unit, calm, stress, context = {}) {
  if (!finite(value)) return null;
  const points=100*Math.max(0,Math.min(1,(value-calm)/(stress-calm)));
  return { id,group,points,value,unit,calm,stress,title,
    text:title+" — "+Number(value.toFixed(2)).toLocaleString("ru-RU")+(unit ? " "+unit : ""),...context };
}

function publishedReports(reports,t) {
  return reports.filter((r) => cashReport(r) && r.period<=t && known(r,t))
    .sort((a,b) => b.period.localeCompare(a.period) || Number(b.scope==="group")-Number(a.scope==="group")
      || available(b).localeCompare(available(a)));
}

const reportContext = (r) => ({ date:r.period, source:r.source, published:available(r) });

function financialSignals(issuer,reports,t) {
  const queue=publishedReports(reports,t);
  // Skip disclosures that cannot produce any diagnostic inputs, such as a partial income-only release.
  const report=queue.find((r) => r.assets>0 || r.current_liabilities>0 || (r.interest>0 && finite(r.ebit)));
  if (!report) return { factors:[],gaps:["Нет раскрытой РСБУ или МСФО с необходимыми полями"] };
  const context=reportContext(report);
  if (age(t,report.period)>550) return { ...context,factors:[],gaps:["Последний пригодный финансовый период старше 550 дней"] };
  const kind=sector(issuer,report);
  const full=queue.find((r) => annual(r) && ["scope","standard","unit"].every((k) => r[k]===report[k])
    && age(t,r.period)<=550 && finite(r.debt) && finite(r.ebitda));
  const base=ratios(report);
  const old=queue.find((r) => comparable(report,r) && Math.abs(age(report.period,r.period)-365)<=8);
  const change=(key) => finite(report[key]) && finite(old?.[key]) && old[key]!==0
    ? 100*(report[key]-old[key])/Math.abs(old[key]) : null;
  const previous=old ? { ...context,previous:old.period,previousSource:old.source } : context;
  const f=(...args) => factor(args[0],"financial",...args.slice(1));
  const factors=[
    f("equity_assets","Собственный капитал / активы",finite(base.equity_assets) ? 100*base.equity_assets : null,
      "%",kind==="bank" ? 14 : kind ? 25 : 40,kind==="bank" ? 4 : 5,context),
    f("profit_y","Изменение прибыли год к году",change("profit"),"%",15,-45,previous),
  ];
  if (!kind) {
    factors.push(
      f("current_ratio","Текущая ликвидность",base.current_ratio,"×",1.6,.65,context),
      f("interest_cover","Покрытие процентов",base.interest_cover,"×",4,.7,context),
      f("debt_y","Изменение долга год к году",change("debt"),"%",0,45,previous),
      f("ocf","Операционный поток / активы",finite(report.ocf) && report.assets>0
        ? 100*report.ocf/report.assets : null,"%",annual(report) ? 6 : 3,-4,context),
    );
    if (full?.ebitda>0) factors.push(f("debt_ebitda","Долг / EBITDA",ratios(full).debt_ebitda,"×",2,6,reportContext(full)));
    else if (full?.debt>0) factors.push(f("ebitda_loss","Неположительная EBITDA при наличии долга",full.ebitda,"",1,0,
      { ...reportContext(full),text:"Неположительная EBITDA при наличии долга" }));
  }
  const used=factors.filter(Boolean);
  return { ...context,standard:report.standard,scope:report.scope,factors:used,
    gaps:used.length>=3 ? [] : [kind ? "Мало сопоставимых финансовых показателей для финансового сектора" :
      "Отчёт не даёт трёх сопоставимых коэффициентов или показателей динамики"] };
}

const scale=["AAA","AA+","AA","AA-","A+","A","A-","BBB+","BBB","BBB-","BB+","BB","BB-","B+","B","B-","CCC","CC","C","D","RD","SD"];
function rank(r) {
  const pattern={
    "Эксперт РА": /^ru([A-Z+-]+)$/,
    "НКР": /^([A-Z+-]+)(?:\.ru)?$/,
    "АКРА": /^([A-Z+-]+)\s*\(RU\)$/,
    "НРА": /^([A-Z+-]+)\|ru\|$/,
  }[r.agency];
  if (/отозван/i.test(r.status || "")) return -1;
  return scale.indexOf(r.rating?.match(pattern || /$^/)?.[1]);
}

function creditSignals(ratings,events,t) {
  const byAgency=new Map();
  for (const r of ratings.filter((r) => known(r,t) && r.date<=t)
    .sort((a,b) => b.date.localeCompare(a.date) || available(b).localeCompare(available(a)))) {
    if (!byAgency.has(r.agency)) byAgency.set(r.agency,[]);
    byAgency.get(r.agency).push(r);
  }
  const levels=[], trends=[];
  for (const [r,...older] of byAgency.values()) {
    const level=rank(r);
    if (level<0 || age(t,r.date)>550) continue;
    const context={ date:r.date,source:r.source,published:available(r) };
    levels.push(factor("rating","credit","Рейтинг",Math.min(level,19),"",3,16,
      { ...context,text:"Рейтинг "+r.rating+" ("+r.agency+")" }));
    const before=older.find((p) => rank(p)!==level);
    if (before && rank(before)>=0 && age(t,r.date)<=365 && age(r.date,before.date)<=550) {
      const delta=level-rank(before);
      trends.push(factor("rating_change","credit","Изменение рейтинга",delta,"", -2,4,{
        ...context,previous:before.date,previousSource:before.source,
        text:(delta>0 ? "Понижение" : "Повышение")+" рейтинга "+r.agency+" с "+before.rating+" до "+r.rating,
      }));
    }
  }
  const dated=events.filter((e) => e.source && e.verification && e.date<=t && known(e,t))
    .sort((a,b) => b.date.localeCompare(a.date));
  const confirmed=dated.filter((e) => e.type==="confirmed" &&
    (e.confirmed_on ? later(e.confirmed_on,e.confirmed_published)<=t : !!e.available_from));
  const resolved=(e) => !!e.cured_on && e.cured_on<=t &&
    !!(e.cured_published || e.retrieved) && (e.cured_published || e.retrieved)<=t;
  const defaultEvent=confirmed.find((e) => !resolved(e));
  const openDelay=dated.find((e) => e.type==="technical" && age(t,e.date)<=365 && !resolved(e));
  const cured=dated.find((e) => ["technical","confirmed"].includes(e.type) && resolved(e) && age(t,e.cured_on)<=365);
  const payment=openDelay || cured;
  const worst=(signals) => signals.sort((a,b) => b.points-a.points)[0];
  const factors=[worst(levels),worst(trends)];
  if (payment) {
    const text=openDelay ? "Зафиксирован технический дефолт, исполнение в источнике не указано"
      : "Зафиксирована просрочка с последующим исполнением "+payment.cured_on;
    factors.push(factor("payment","credit","Платёжная дисциплина",openDelay ? 100 : 55,"",0,100,{
      date:payment.date,source:payment.confirmation_source || payment.source,published:available(payment),
      text:text+" · "+payment.isin,
    }));
  }
  if (defaultEvent) factors.push(factor("confirmed","credit","Подтверждённый дефолт",100,"",0,100,{
    date:defaultEvent.confirmed_on || available(defaultEvent),
    published:later(defaultEvent.confirmed_published,available(defaultEvent)),
    source:defaultEvent.confirmation_source || defaultEvent.source,
    text:"Подтверждённый дефолт по выпуску "+defaultEvent.isin,
  }));
  const used=factors.filter(Boolean);
  return { factors:used,defaultEvent,openDelay,date:later(...used.map((r) => r.date)),
    gaps:levels.length ? [] : ["Нет действующего рейтинга с опубликованной оценкой за последние 550 дней"] };
}

function marketSignals(market) {
  const context={ date:market.date,source:market.source };
  const f=(...args) => factor(args[0],"market",...args.slice(1),context);
  const factors=[
    f("price","Медианная цена закрытия",market.price,"% номинала",99,66),
    ...[[30,market.return30,-20],[90,market.return90,-35]].map(([days,value,low]) =>
      f("return"+days,"Изменение цены за "+days+" дней",value,"%",2,low))
      .filter(Boolean).sort((a,b) => b.points-a.points).slice(0,1),
    f("yield_change","Изменение биржевой доходности за 30 дней",market.yieldChange,"п. п.",0,8),
    f("volatility","Годовая волатильность цены",market.volatility,"%",5,32),
    factor("ofz_spread","market","Спред к сопоставимой точке кривой ОФЗ",market.ofzSpread,"б. п.",100,750,
      { date:market.spreadDate,source:market.spreadSource }),
  ].filter(Boolean);
  return { ...market,factors,gaps:market.gaps || (factors.length<2
    ? ["Недостаточно сопоставимых котировок для оценки рыночной динамики"] : []) };
}

export function creditAssessment({ issuer,reports=[],ratings=[],events=[],market={},t }) {
  const groups={ market:marketSignals(market),financial:financialSignals(issuer,reports,t),
    credit:creditSignals(ratings,events,t) };
  const used=Object.entries(groups).filter(([,g]) => g.factors.length);
  const total=used.reduce((sum,[key]) => sum+diagnosticWeights[key],0);
  const factors=used.flatMap(([key,g]) => g.factors.map((f) =>
    ({ ...f,contribution:(f.points-50)*diagnosticWeights[key]/total/g.factors.length })));
  const enough=used.length>=2 ||
    (groups.market.factors.some((f) => f.id.startsWith("return")) && groups.market.factors.some((f) => f.id==="price")) ||
    groups.financial.factors.length>=3;
  const defaulted=Boolean(groups.credit.defaultEvent);
  const critical=used.filter(([,g]) => mean(g.factors.map((f) => f.points))>=65).length>=2;
  let score=enough && !defaulted ? Math.round(50+factors.reduce((sum,f) => sum+f.contribution,0)) : null;
  if (score!==null) {
    score=Math.max(used.length===1 ? 25 : 0,Math.min(critical ? 100 : 79,score));
    if (groups.credit.openDelay) score=Math.max(60,score);
  }
  const tier=defaulted ? 5 : score===null ? -1 : score<20 ? 0 : score<40 ? 1 :
    score<60 ? 2 : score<80 ? 3 : 4;
  const status=["Низкий риск","Умеренный риск","Повышенный риск","Высокий риск","Критический риск","Подтверждённый дефолт"][tier]
    || "Недостаточно информации для обоснованного заключения";
  const positives=factors.filter((f) => f.points<=35 && !["payment","confirmed"].includes(f.id))
    .sort((a,b) => a.contribution-b.contribution).slice(0,2);
  const negatives=factors.filter((f) => f.points>=60).sort((a,b) =>
    Number(b.id==="confirmed")-Number(a.id==="confirmed") || b.contribution-a.contribution).slice(0,3);
  const gaps=Object.values(groups).flatMap((g) => g.gaps || []);
  if (!enough && !defaulted && !gaps.length) gaps.push("Для заключения нужны независимые признаки из двух групп или сопоставимая динамика цен");
  const coverage=!enough ? (defaulted ? "Ограниченное покрытие" : "Недостаточно данных") :
    used.length===3 && groups.market.factors.length>=2 && groups.financial.factors.length>=3
    && groups.credit.factors.some((f) => f.id==="rating") && factors.length>=7 ? "Высокое покрытие" :
    used.length>=2 && factors.length>=4 ? "Среднее покрытие" : "Ограниченное покрытие";
  const summary=defaulted
    ? negatives[0].text+". Для этого события в доступном источнике нет подтверждения полного исполнения."
    : !enough ? gaps.slice(0,3).join(". ")+"."
    : [...negatives,...(negatives.length ? [] : positives)].slice(0,3).map((f) => f.text).join(". ") ||
      "Доступные показатели лежат между порогами благоприятного и выраженного стрессового сигнала.";
  return { version:diagnosticVersion,t,status,tier,score,coverage,groups,negatives,positives,gaps,summary };
}

export function issuerAltman(issuer,reports,t) {
  for (const report of publishedReports(reports,t).filter(annual)) {
    const kind=report.kind || issuer.altman_kind;
    if (!sector(issuer,report)) {
      const result=altman(report,kind);
      if (result.score!==null) return { ...result,report,kind };
    }
  }
  return null;
}

const liquid=(q) => finite(q.numtrades) ? q.numtrades>=3 : q.volume>=10;
const principalChanged=(issue,p,q) => (finite(p.face) && finite(q.face) && p.face!==q.face)
  || issue.schedule?.some((v) => v.kind==="Номинал" && p.date<v.date && v.date<=q.date);

export function issuerMarket(issues,index,t) {
  const measures=[];
  let old=0, thin=0;
  for (const issue of issues) {
    if (issue.maturity && issue.maturity<t) continue;
    const trades=(index.get(issue.isin) || []).filter((q) => q.date<=t && q.price>0 &&
      (q.numtrades>0 || q.volume>0) && !["EQDB","TQRD"].includes(q.board));
    const q=trades.at(-1);
    if (!q) continue;
    if (age(t,q.date)>35) { old++; continue; }
    if (!liquid(q)) { thin++; continue; }
    const moves={};
    for (const period of [30,90]) {
      const p=trades.findLast((v) => age(q.date,v.date)>=period && age(q.date,v.date)<=period+12 && liquid(v));
      if (!p || principalChanged(issue,p,q)) continue;
      moves["return"+period]=100*(q.price/p.price-1);
      if (period===30 && q.yield_basis && q.yield_basis===p.yield_basis && q.board===p.board &&
          finite(q.yield) && finite(p.yield) && q.yield>0 && p.yield>0) moves.yieldChange=q.yield-p.yield;
    }
    const series=trades.filter((v) => age(q.date,v.date)<=30);
    const changes=series.slice(1).map((v,i) => age(v.date,series[i].date)<=5
      && liquid(v) && liquid(series[i]) && !principalChanged(issue,series[i],v)
      ? Math.log(v.price/series[i].price) : null).filter(finite);
    const avg=mean(changes);
    const volatility=changes.length>=10 ? Math.sqrt(252*changes.reduce((s,n) =>
      s+(n-avg)**2,0)/(changes.length-1))*100 : null;
    measures.push({ ...moves,volatility,date:q.date,price:q.price,yield:q.yield,
      ofzSpread:q.ofz_spread_bp,spreadSource:q.spread_source,trades:q.numtrades,volume:q.volume,source:q.source || issue.market_source });
  }
  const latest=measures.sort((a,b) => b.date.localeCompare(a.date))[0];
  const gaps=[];
  if (!latest) gaps.push(old || thin ? "Свежих ликвидных закрытий нет" : "Нет подтверждённых рыночных закрытий");
  if (thin) gaps.push("Исключены выпуски с низкой торговой активностью ("+thin+")");
  if (old) gaps.push("Исключены выпуски с котировками старше 35 дней ("+old+")");
  const metrics=Object.fromEntries(["price","return30","return90","yield","yieldChange","volatility","ofzSpread","trades","volume"]
    .map((key) => [key,median(measures.map((m) => m[key]))]));
  if (latest && !finite(metrics.return30) && !finite(metrics.return90)) gaps.push("Нет сопоставимых пар цен за 30 и 90 дней");
  const spread=measures.find((m) => finite(m.ofzSpread));
  return { ...metrics,date:latest?.date,source:latest?.source,issueCount:measures.length,
    spreadDate:spread?.date,spreadSource:spread?.spreadSource,stale:old,thin,gaps,
    sources:[...new Set(measures.flatMap((m) => [m.source,m.spreadSource]).filter(Boolean))] };
}

export function indexIssuerData(records) {
  const index=new Map();
  for (const row of records) {
    if (!index.has(row.issuer_id)) index.set(row.issuer_id,[]);
    index.get(row.issuer_id).push(row);
  }
  return index;
}

export function catalogDiagnostics(issuers,issues,q,evidence,t) {
  const [byIssue,byReport,byRating,byEvent]=[issues,evidence.reports,evidence.ratings,evidence.events].map(indexIssuerData);
  return new Map(issuers.map((issuer) => {
    const id=issuer.id;
    const reports=byReport.get(id) || [];
    const result=creditAssessment({ issuer,reports,ratings:byRating.get(id),events:byEvent.get(id),
      market:issuerMarket(byIssue.get(id) || [],q,t),t });
    return [id,{ ...result,altman:issuerAltman(issuer,reports,t) }];
  }));
}
