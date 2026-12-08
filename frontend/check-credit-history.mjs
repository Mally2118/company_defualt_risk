import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createGunzip } from "node:zlib";
import { createInterface } from "node:readline";
import { catalogDiagnostics, creditAssessment, diagnosticVersion, indexIssuerData, issuerMarket } from "./src/creditAssessment.js";
import { predict } from "./src/models.js";

const root = new URL("../", import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const lines = (path) => createInterface({
  input: createReadStream(new URL(path, root)).pipe(createGunzip()), crlfDelay: Infinity,
});
const market = json("frontend/public/data/market.json");
const overlay = json("frontend/public/data/market-update.json");
const evidence = json("frontend/public/data/evidence.json");
const research = json("frontend/public/data/research.json");
const issuers = new Map(market.issuers.map((x) => [x.id,x]));
const ids = new Map(market.issuers.map((x) => [x.inn,x.id]));
const issues = new Map(market.issues.map((x) => [x.isin,x]));
const [reports,ratings,events] = [evidence.reports,evidence.ratings,evidence.events].map(indexIssuerData);
const identity=(r) => [r.issuer_id,r.period,r.source].join("/");
const existing = new Set(evidence.reports.map(identity));
for await (const line of lines("data/processed/financial_panel.jsonl.gz")) {
  const r = JSON.parse(line);
  if (existing.has(identity(r))) continue;
  if (!reports.has(r.issuer_id)) reports.set(r.issuer_id,[]);
  reports.get(r.issuer_id).push(r);
}
const all = new Map();
const num = (v) => v === "" || v == null ? null : Number(v);
let fields = null;
for await (const line of lines("data/processed/market_months.csv.gz")) {
  if (!fields) { fields = line.split(","); continue; }
  const cells = line.split(",");
  if (fields.length !== cells.length) throw Error("Unexpected ISS snapshot row shape");
  const row = Object.fromEntries(fields.map((f,i) => [f,cells[i]]));
  const id = ids.get(row.inn) || row.issuer_id;
  if (!all.has(id)) all.set(id,new Map());
  const history=all.get(id);
  if (!history.has(row.isin)) history.set(row.isin,[]);
  history.get(row.isin).push({ isin:row.isin,date:row.date, price:num(row.price),yield:num(row.yield),
    volume:num(row.volume),numtrades:num(row.numtrades),maturity:row.maturity,zspread:num(row.zspread) });
}
for (const issues of all.values()) for (const q of issues.values()) q.sort((a,b) => a.date.localeCompare(b.date));
const caseIds = ["samolet","eurotrans","lsr","baltic","jetlend","etalon"];
const forecasts = [];
for await (const line of lines("data/processed/issuer_observations.jsonl.gz")) {
  const row=JSON.parse(line);
  const { issuer_id:id,date:t }=row;
  if(process.argv.includes("--export-cases") && !["samolet","eurotrans"].includes(id))continue;
  const history=all.get(id);
  if (!history) throw Error("Issuer quote index mismatch: " + id);
  const eligible=[...history].map(([isin,series]) => {
    const asOf=series.findLast((q) => q.date<=t);
    return { isin, maturity:asOf?.maturity, schedule:issues.get(isin)?.schedule };
  });
  const marketAt=issuerMarket(eligible,history,t);
  const diagnosis=creditAssessment({ issuer:issuers.get(id),reports:reports.get(id),ratings:ratings.get(id),
    events:events.get(id),market:marketAt,t });
  const pd=predict(research.proxyModels.B,row.features,t).pd;
  forecasts.push({ id,t, board:row.board,legal:row.confirmed,score:diagnosis.score,
    status:diagnosis.status, coverage:diagnosis.coverage,pd,sourcePrice:row.features.market_min_price,
    sourceReturn:row.features.market_worst_return_90d,price:marketAt.price,
    warning:diagnosis.negatives.map((f) => f.text).join(", "), financialDate:diagnosis.groups.financial.date,
    rating:diagnosis.groups.credit.factors.find((f) => f.id==="rating")?.text,
    horizon:row.horizon,z:row.z,zVersion:row.z_version,reportAvailable:row.report_date,
    yield:marketAt.yield,financialSource:diagnosis.groups.financial.source,marketSources:marketAt.sources,
    ratingSources:diagnosis.groups.credit.factors.map(f=>f.source).filter(Boolean) });
}
const modelThreshold=research.experiments.find((x) => x.target==="board" && x.variant==="B").metrics.threshold;
const test=forecasts.filter((r) => r.t>="2025-03-01");
const pp=(a,b) => b ? (100*a/b).toFixed(1)+"%" : "—";
const fmt=(x) => x==null || x==="" ? "—" : typeof x==="number" ? x.toFixed(2) : x;
const heading=(heads) => ["| "+heads.join(" | ")+" |","|"+heads.map(() => "---").join("|")+"|"];
const tableRow=(r) => "| "+r.map((v) => v ?? "—").join(" | ")+" |";
const report=[
  "# Историческая проверка кредитной диагностики","",
  "Версия "+diagnosticVersion+". Исследовательский снимок "+research.version+".",
  "", "Те же правила работают в браузере. На каждом историческом срезе использованы сведения, доступные к дате среза. Для общей проверки рынок представлен единым месячным архивом ISS. При расчёте текущего каталога более плотные дневные данные дают больше доступных признаков.",
  "", "Окна одного эмитента зависимы. В таблицах указаны частоты по окнам и число эмитентов. Отсутствие записи, незрелый горизонт и незавершённое покрытие исключены из метрик.",
  "", "## Подтверждённый дефолт","",
  ...heading(["Срез","Правило","Известных окон","Оценено окон","TP","FN","FP","TN","Recall","Частота ложных тревог"]),
];
function compare(sample, key, title, rule, signal) {
  const known=sample.filter((r) => r[key] != null);
  const counts={tp:0,fn:0,fp:0,tn:0};
  for (const r of known) {
    const alarm=signal(r);
    if (alarm==null) continue;
    counts[r[key] ? (alarm ? "tp":"fn") : (alarm ? "fp":"tn")]++;
  }
  const {tp,fn,fp,tn}=counts;
  report.push(tableRow([title,rule,known.length,tp+fn+fp+tn,tp,fn,fp,tn,pp(tp,tp+fn),pp(fp,fp+tn)]));
}
const diagnosisAlert=(r) => r.score==null ? null : r.score>=40;
const priceAlert=(r) => r.sourcePrice==null ? null : r.sourcePrice<70;
const dropAlert=(r) => r.sourceReturn==null ? null : r.sourceReturn<=-30;
for (const [title,sample] of [["Весь архив",forecasts],["С марта 2025",test]]) {
  compare(sample,"legal",title,"Диагностика от 40 баллов",diagnosisAlert);
  compare(sample,"legal",title,"Минимум цены ниже 70%",priceAlert);
  compare(sample,"legal",title,"Падение ≥30% за 90 дней",dropAlert);
  const common=sample.filter((r) => r.score!=null && r.sourcePrice!=null);
  compare(common,"legal",title+" · общие строки","Диагностика от 40 баллов",diagnosisAlert);
  compare(common,"legal",title+" · общие строки","Минимум цены ниже 70%",priceAlert);
}
const positive = forecasts.filter((r) => r.legal===1);
const evaluated = positive.filter((r) => r.score!=null);
report.push("", "Диагностика при наличии оценки охватила "+new Set(evaluated.map((r) => r.id)).size+" из "+
  new Set(positive.map((r) => r.id)).size+" эмитентов с дефолтом. Хотя бы одно предупреждение в положительном окне было у "+
  new Set(evaluated.filter(diagnosisAlert).map((r) => r.id)).size+" эмитентов.",
  "", "## Сравнение с MARS на биржевом исходе","",
  "Для сравнения взяты одинаковые наблюдения независимого теста с оценкой обеих методик. Цель — первый вход в режим «Д». Юридическую PD на этих данных оценить нельзя.",
  "",...heading(["Срез","Правило","Известных окон","Оценено окон","TP","FN","FP","TN","Recall","Частота ложных тревог"]));
const paired=test.filter((r) => r.score!=null && r.pd!=null && r.sourcePrice!=null);
compare(paired,"board","Общие строки теста","Диагностика от 40 баллов",diagnosisAlert);
compare(paired,"board","Общие строки теста","MARS с порогом "+pp(modelThreshold,1),(r) => r.pd>=modelThreshold);
compare(paired,"board","Общие строки теста","Минимум цены ниже 70%",priceAlert);
report.push("", "## Падения цены при полном отрицательном исходе","",
  ...heading(["Сигнал","Окон без дефолта","Эмитентов","Диагноз от 40 баллов","Без диагноза"]));
for (const [label,signal] of [["Цена ниже 70%",priceAlert],["Падение ≥30% за 90 дней",dropAlert],
    ["Падение ≥10% за 90 дней",(r) => r.sourceReturn!=null && r.sourceReturn<=-10]]) {
  const rows=forecasts.filter((r) => r.legal===0 && signal(r));
  report.push(tableRow([label,rows.length,new Set(rows.map((r) => r.id)).size,
    rows.filter(diagnosisAlert).length,rows.filter((r) => r.score==null).length]));
}
report.push("", "Хуже всего цены снижались в следующих размеченных отрицательных окнах.",
  "",...heading(["ИНН / эмитент","Дата","Худшее изменение цены за 90 дней, %","Диагноз"]));
const worst=forecasts.filter((r) => r.legal===0 && r.sourceReturn<0).sort((a,b) => a.sourceReturn-b.sourceReturn);
for (const id of [...new Set(worst.map((r) => r.id))].slice(0,5)) {
  const r=worst.find((v) => v.id===id);
  report.push(tableRow([issuers.get(id)?.name || id,r.t,fmt(r.sourceReturn),r.status]));
}
report.push("", "## Приоритетные эмитенты","",
  "Показаны зрелые и незрелые исторические окна. Знак ? означает, что исход юридического дефолта не установлен.",
  "",...heading(["Эмитент","Срез","Рыночная цена, %","Кредитное состояние","Баллы","Покрытие","Негативные признаки","Юридический исход 6М"]));
for (const id of caseIds) {
  const snapshots=forecasts.filter((r) => r.id===id);
  const chosen=new Set([snapshots.find((r) => r.score>=40),
    ...snapshots.filter((r) => r.legal===1),
    ...snapshots.filter((r) => r.t>="2026-01-01").filter((_,i) => i%3===0),snapshots.at(-1)]);
  for (const r of [...chosen].filter(Boolean).sort((a,b) => a.t.localeCompare(b.t)))
    report.push(tableRow([issuers.get(id)?.name,r.t,fmt(r.price),r.status,r.score,r.coverage,fmt(r.warning),r.legal ?? "?"]));
}
const merged=new Map(market.quotes.map((p) => [p.isin+"/"+p.date,p]));
for (const p of overlay.quotes) {
  const key=p.isin+"/"+p.date;
  const order=["EQOB","EQDB","TQCB","TQRD"];
  if (order.indexOf(p.board)>=order.indexOf(merged.get(key)?.board)) merged.set(key,p);
}
const byIsin=new Map();
for (const p of merged.values()) {
  if (!byIsin.has(p.isin)) byIsin.set(p.isin,[]);
  byIsin.get(p.isin).push(p);
}
const current=[...merged.values()].reduce((max,p) => p.date>max ? p.date : max,evidence.retrieved.slice(0,10));
for (const q of byIsin.values()) q.sort((a,b) => a.date.localeCompare(b.date));
const catalog=catalogDiagnostics(market.issuers,market.issues,byIsin,evidence,current);
const complete=[...catalog.values()].filter((d) => d.tier>=0).length;
report.push("", "## Покрытие каталога","",
  "На "+current+" диагностический результат доступен для "+complete+" из "+catalog.size+
  " эмитентов, включая документированные дефолты.");
report.push("",...heading(["Приоритетный эмитент","Кредитное состояние","Баллы","Покрытие"]));
for (const id of caseIds) {
  const d=catalog.get(id);
  report.push(tableRow([issuers.get(id).name,d.status,d.score,d.coverage]));
}
if(process.argv.includes("--export-cases")) writeFileSync(new URL("frontend/public/data/study-cases.json",root),JSON.stringify({version:diagnosticVersion,researchVersion:research.version,excluded:research.excluded,rows:forecasts.filter(r=>["samolet","eurotrans"].includes(r.id))}));
else writeFileSync(new URL("reports/credit_diagnostic_backtest.md",root),report.join("\n")+"\n");
console.log("Срезов",forecasts.length,"· заключений в каталоге",complete,"из",catalog.size);
