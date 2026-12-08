import {diagnosticHistory} from "./riskHistory.js";
import React,{useMemo,useState} from "react";
import {Panel,Chart,Table,date,fmt} from "./components";
import {diagnosticVersion} from "./creditAssessment.js";
export function RiskHistory({db,issuer}){
 const [range,setRange]=useState(365);
 const all=useMemo(()=>diagnosticHistory(db,issuer),[db,issuer]);
 const end=Date.parse(all.at(-1)?.d);
 const rows=all.filter(p=>!range||Date.parse(p.d)>=end-range*86400000);
 return <Panel title="Динамика кредитного риска" sub={"Единая версия "+diagnosticVersion+" · ретроспективный пересчёт, не сохранённые онлайн-прогнозы"}>
 <div className="seg">{[[183,"6М"],[365,"1Г"],[0,"Вся история"]].map(([n,label])=><button key={n} className={range===n?"active":""} onClick={()=>setRange(n)}>{label}</button>)}</div>
 <Chart domain={[0,100]} unit="баллов" series={[{name:"Диагностический риск",points:rows}]}/>
 <p>Числовых оценок за период: {rows.filter(p=>Number.isFinite(p.v)).length}. {rows.filter(p=>Number.isFinite(p.v)).length<2 && "История слишком короткая для оценки динамики."}</p>
 <p>Используются только котировки до даты среза и доступные к ней публикации. Пропуски не соединяются. При нехватке данных балл не рассчитывается. История ограничена доступным рыночным снимком; параметры алгоритма применены ретроспективно.</p>
 <details><summary>Наблюдения и категории риска</summary><Table heads={["Дата","Балл / 100","Категория","Версия"]} rows={rows.map(p=>[date(p.d),fmt(p.v,0),p.status,p.version])}/></details>
 </Panel>;
}
