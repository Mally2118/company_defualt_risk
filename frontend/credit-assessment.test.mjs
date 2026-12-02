import assert from "node:assert/strict";
import test from "node:test";
import { creditAssessment, issuerMarket } from "./src/creditAssessment.js";

const t="2026-03-31";
const known={ date:"2025-12-01",published:"2025-12-01",source:"https://example.test/record",verification:"Проверено" };
const grade={ ...known,rating:"AA.ru",agency:"НКР" };
const market={ date:t,price:82.5,return30:-9 };

test("fixed anchors and renormalization over market and rating", () => {
  const result=creditAssessment({ market,ratings:[grade],t });
  assert.equal(result.score,31);
  assert.equal(result.status,"Умеренный риск");
  assert.equal(result.coverage,"Ограниченное покрытие");
  const priceOnly=creditAssessment({ market:{date:t,price:45},t });
  assert.equal(priceOnly.score,null);
  assert.equal(priceOnly.tier,-1);
  const discounted=creditAssessment({ market:{date:t,price:45,return90:-60},t });
  assert.equal(discounted.score,79);
  assert.equal(discounted.status,"Высокий риск");
});

test("future publication and a withdrawn rating never enter the score", () => {
  const late={ ...known,date:"2026-03-01",published:"2026-04-15",available_from:"2026-03-01",
    rating:"C.ru",agency:"НКР" };
  const stale={ ...known,period:"2023-12-31",standard:"МСФО",assets:100,equity:-80 };
  const result=creditAssessment({ market,ratings:[grade,late],reports:[stale],t });
  assert.equal(result.groups.credit.factors[0].text,"Рейтинг AA.ru (НКР)");
  assert.equal(result.groups.financial.factors.length,0);
  const withdrawn=creditAssessment({ market,ratings:[grade,{...late,published:"2026-03-10",status:"Отозван"}],t });
  assert.equal(withdrawn.groups.credit.factors.length,0);
});

test("technical delay, confirmation and resolution depend on dated evidence", () => {
  const delay={ ...known,type:"technical",isin:"X" };
  assert.equal(creditAssessment({ market,events:[delay],t }).status,"Высокий риск");
  const event={ ...delay,type:"confirmed",confirmed_on:"2025-12-15",confirmed_published:"2026-04-01" };
  assert.notEqual(creditAssessment({ market,events:[event],t }).tier,5);
  event.confirmed_published="2025-12-15";
  assert.equal(creditAssessment({ market,events:[event],t }).tier,5);
  const cured={ ...event,cured_on:"2026-01-05",retrieved:"2026-04-01" };
  assert.equal(creditAssessment({ market,events:[cured],t }).tier,5);
  assert.notEqual(creditAssessment({ market,events:[cured],t:"2026-04-02" }).tier,5);
});

test("amortization, future closes, low trade count and maturity gate market inputs", () => {
  const close=(date,price,numtrades=10) => ({ date,price,numtrades,board:"TQCB" });
  const quotes=new Map([
    ["A",[close("2026-02-27",100),close(t,80),close("2026-04-01",20)]],
    ["B",[close(t,15,1)]],["C",[close(t,10)]],
  ]);
  const issues=[{isin:"A"},{isin:"B"},{isin:"C",maturity:"2026-03-01"}];
  const marketAt=issuerMarket(issues,quotes,t);
  assert.equal(marketAt.price,80);
  assert.ok(Math.abs(marketAt.return30+20)<1e-10);
  assert.equal(marketAt.thin,1);
  assert.equal(issuerMarket([{isin:"A",schedule:[{date:"2026-03-12",kind:"Номинал"}]}],quotes,t).return30,null);
});

test("bank diagnosis leaves industry-inappropriate multiples out", () => {
  const report={ ...known,standard:"РСБУ",period:"2025-09-30",assets:100,equity:10,
    current_assets:20,current_liabilities:100,interest:1,ebit:3,ocf:-20 };
  const bank=creditAssessment({ issuer:{sector:"Банки"},reports:[report],ratings:[grade],t });
  assert.deepEqual(bank.groups.financial.factors.map((f) => f.id),["equity_assets"]);
});
