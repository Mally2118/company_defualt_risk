"""Numerical fixtures for formula and serialization tests only."""
import json
import subprocess
import unittest
from ml.features import altman,ratios
from ml.observations import label,latest_report,legal_label,legal_records,market_outcomes,months,ROOT

class Timing(unittest.TestCase):
    def test_legal_provenance(self):
        technical=dict(isin="A",date="2025-01-03",published="2025-01-03",type="technical")
        undated=dict(isin="B",date="2025-01-04",published="2025-01-04",type="confirmed")
        dated=dict(**{**undated,"date":"2025-01-15","published":"2025-01-25"},
                   confirmed_on="2025-01-22",confirmed_published="2025-01-25")
        events,ambiguous=legal_records([technical,undated,dated])
        self.assertEqual(ambiguous,"2025-01-04")
        self.assertEqual([(e["date"],e["confirmed_published"]) for e in events],[("2025-01-22","2025-01-25")])
        self.assertEqual(legal_label("2024-12-29",events,ambiguous,[],"2025-12-31"),1)
        self.assertIsNone(legal_label("2025-01-05",events,ambiguous,[],"2025-12-31"))
        self.assertIsNone(legal_label("2024-07-14",events,ambiguous,[],"2025-12-31"))

    def test_market_stress_requires_maturity_and_monthly_coverage(self):
        prices=[("2025-01-31",100),("2025-04-30",65)]
        series=[dict(date=d,horizon=months(d,6),features={"market_min_price":p}) for d,p in prices]
        market_outcomes(series,"2025-07-30")
        self.assertIsNone(series[0]["market_stress"])
        market_outcomes(series,"2025-07-31")
        self.assertEqual(series[0]["market_stress"],1)
        series[1]["features"]["market_min_price"]=80
        market_outcomes(series,"2025-07-31")
        self.assertIsNone(series[0]["market_stress"])

    def test_market_features_exclude_future_trades_and_amortization(self):
        from datetime import date
        from ml.market_features import issue_features
        t=date(2025,4,30)
        prior,future=date(2025,1,30),date(2025,5,1)
        start,end={"price":100,"yield":10},{"price":65,"yield":20}
        daily=([prior,future],{prior:start,future:{"price":20,"yield":50}})
        result=issue_features(t,end,{prior:start},daily,[])
        self.assertAlmostEqual(result["return_90d"],-35)
        blocked=issue_features(t,end,{prior:start},daily,[date(2025,3,1)])
        self.assertNotIn("return_90d",blocked)
        self.assertNotIn("yield_change_90d",blocked)

    def test_legal_market_and_fundamental_variants(self):
        from ml.research import feature_names, usable
        rows=[{"features":{"market_price":90,"equity_assets":0.1}}]
        for variant,expected in [("A",["equity_assets"]),("B",["market_price"]),("C",["equity_assets","market_price"])]:
            self.assertEqual(feature_names(rows,"confirmed",variant),expected)
        self.assertFalse(usable({"market_price":90},["market_price","equity_assets"],"confirmed","C"))

    def test_boundaries(self):
        self.assertEqual(months("2024-08-31",6),"2025-02-28")
        t="2024-08-31"
        cov=[dict(start=t,end="2025-02-28")]
        self.assertEqual(label(t,[dict(date="2025-02-28")],cov,"2025-02-28"),1)
        self.assertIsNone(label(t,[dict(date=t)],cov,"2025-02-28"))
        self.assertIsNone(label(t,[],cov,"2025-02-27"))
        self.assertIsNone(label(t,[],[], "2025-02-28"))
        self.assertEqual(label(t,[],cov,"2025-02-28"),0)

    def test_publication(self):
        reports=[dict(period="2024-12-31",published="2025-04-14")]
        self.assertEqual(latest_report(reports,"2025-04-13"),{})
        self.assertEqual(latest_report(reports,"2025-04-14"),reports[0])

    def test_later_availability(self):
        from ml.research import split
        item=dict(period="2023-12-31",published="2024-02-15",available_from="2024-03-01")
        self.assertEqual(latest_report([item],"2024-02-29"),{})
        row=dict(date="2021-08-31",horizon="2022-02-28",confirmed_available="2026-02-02")
        self.assertEqual(split(row,"confirmed"),"gap")
        self.assertEqual(split({**row,"confirmed_available":"2022-02-28"},"confirmed"),"train")

    def test_terms_compacted_and_asof_guard(self):
        source="import {predict} from './frontend/src/models.js';const model={terms:[[[0,0,1]]],preprocess:[{name:'x',median:1,low:0,high:2,scale:1}],calibration:[1,0],coefficients:[1],intercept:0,usable_from:'2025-03-01'};console.log(JSON.stringify([predict(model,{x:1},'2025-02-28').pd,predict(model,{unused:1}).pd]));"
        output=subprocess.check_output(["node","--input-type=module","-e",source],text=True,cwd=ROOT)
        self.assertEqual(json.loads(output),[None,None])

class Formula(unittest.TestCase):
    def test_ratios_and_z(self):
        r=dict(current_assets=50,current_liabilities=20,assets=100,retained_earnings=10,
               ebit=15,market_cap=75,liabilities=50,revenue=100,frequency="annual")
        self.assertAlmostEqual(altman(r,"public_manufacturing")["score"],2.895)
        self.assertIsNone(altman(r,"financial")["score"])
        self.assertIsNone(ratios({"debt":1,"ebitda":-2,"frequency":"annual"})["debt_ebitda"])
        self.assertIsNone(ratios({"cash":20})["quick_ratio"])
        self.assertEqual(ratios(r)["current_ratio"],2.5)
        self.assertIsNone(altman({**r,"frequency":"half"},"public_manufacturing")["score"])

    def test_exported_predictions(self):
        data=json.loads((ROOT/"frontend/public/data/research.json").read_text(encoding="utf8"))
        for group in ("models","proxyModels"):
            for model in data[group].values():
                from ml.mars import probability
                rows=[p["features"] for p in data["predictions"] if p["target"]==model["target"]][:30]
                if not rows:
                    continue
                # Exercise both imputation and clipping in addition to real rows.
                feature=model["preprocess"][0]
                rows+= [{**rows[0],feature["name"]:feature["high"]+100},{**rows[0],feature["name"]:None}]
                rows=[r for r in rows if any(r.get(p["name"]) is not None for p in model["preprocess"])]
                py=probability(model,rows)
                js="import {predict} from './frontend/src/models.js';import fs from 'node:fs';const [m,r]=JSON.parse(fs.readFileSync(0));console.log(JSON.stringify(r.map(x=>predict(m,x).pd)))"
                value=subprocess.run(["node","--input-type=module","-e",js],input=json.dumps([model,rows]),text=True,
                                     cwd=ROOT,capture_output=True,check=True)
                self.assertLess(max(abs(a-b) for a,b in zip(py,json.loads(value.stdout))),1e-10)

if __name__=="__main__":
    unittest.main()
