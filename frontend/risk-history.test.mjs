import test from "node:test";
import assert from "node:assert/strict";
import {diagnosticHistory} from "./src/riskHistory.js";
import {creditAssessment,issuerMarket} from "./src/creditAssessment.js";
const issuer={id:"case",sector:"Промышленность"};
function fixture(){const issues=[{issuer_id:"case",isin:"bond"}];const quotes=[{date:"2025-01-15",price:95,volume:100,numtrades:10},{date:"2025-02-15",price:80,volume:100,numtrades:10}];return {issues,q:new Map([["bond",quotes]]),reports:[],ratings:[],events:[],diagnostics:new Map([["case",{t:"2025-02-15"}]])};}
test("history uses dated inputs; later publications cannot alter earlier scores",()=>{
 const db=fixture();const before=diagnosticHistory(db,issuer);
 db.q.get("bond").push({date:"2026-01-01",price:1,volume:100,numtrades:100});
 db.reports.push({issuer_id:"case",period:"2024-12-31",published:"2026-01-01",standard:"РСБУ",assets:100,equity:-100});
 db.events.push({issuer_id:"case",date:"2025-01-01",published:"2026-01-01",type:"confirmed",source:"https://example.org",confirmed_on:"2025-01-01"});
 assert.deepEqual(diagnosticHistory(db,issuer),before);
});
test("last point matches the same diagnostic algorithm at the cut",()=>{
 const db=fixture(),t="2025-02-15";
 const expected=creditAssessment({issuer,t,market:issuerMarket(db.issues,db.q,t)});
 const last=diagnosticHistory(db,issuer).at(-1);
 assert.equal(last.v,expected.score);assert.equal(last.status,expected.status);assert.equal(last.version,expected.version);
 assert.ok(diagnosticHistory(db,issuer).every(p=>p.v===null||(p.v>=0&&p.v<=100)));
});
