import {creditAssessment,issuerMarket} from "./creditAssessment.js";
export function diagnosticHistory(db,issuer){
 const issues=db.issues.filter(i=>i.issuer_id===issuer.id);
 const reports=db.reports.filter(r=>r.issuer_id===issuer.id);
 const ratings=db.ratings.filter(r=>r.issuer_id===issuer.id);
 const events=db.events.filter(r=>r.issuer_id===issuer.id);
 // Monthly closes plus the current cut: each evaluation uses the same dated algorithm.
 const byMonth=new Map();
 for(const i of issues) for(const q of db.q.get(i.isin)||[]) if(q.date<=db.diagnostics.get(issuer.id).t){
 const key=q.date.slice(0,7);if(!byMonth.has(key)||byMonth.get(key)<q.date)byMonth.set(key,q.date);
 }
 const dates=[...new Set([...byMonth.values(),db.diagnostics.get(issuer.id).t])].sort();
 return dates.map(t=>{const d=creditAssessment({issuer,reports,ratings,events,market:issuerMarket(issues,db.q,t),t});return {d:t,v:d.score,status:d.status,version:d.version};});
}
