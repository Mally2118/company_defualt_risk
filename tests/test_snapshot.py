"""Integration checks against the actual versioned sources and model output."""
import gzip
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "frontend/public/data"


class Snapshot(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        def read(name):
            return json.loads((PUBLIC / (name + ".json")).read_text(encoding="utf8"))
        cls.market, cls.evidence, cls.research = map(read, ["market","evidence","research"])

    def test_catalog_and_market_keys(self):
        issuers, issues, quotes = (self.market[k] for k in ["issuers","issues","quotes"])
        ids = {r["id"] for r in issuers}
        self.assertEqual(len(ids), len(issuers))
        self.assertTrue({"samolet","eurotrans","jetlend","etalon","lsr","baltic"} <= ids)
        self.assertEqual(ids, {r["issuer_id"] for r in issues})
        isins = {r["isin"] for r in issues}
        self.assertEqual(len(isins), len(issues))
        self.assertEqual(len(quotes),len({(r["isin"], r["date"]) for r in quotes}))
        self.assertTrue(all(r["isin"] in isins and r["date"] <= self.market["retrieved"][:10] for r in quotes))

    def test_forecast_provenance(self):
        for p in self.research["predictions"]:
            self.assertTrue(0 <= p["pd"] <= 1)
            self.assertTrue(p["sources"] and p["model"] and p["features"])
            self.assertLess(p["date"], p["horizon"])
            if p["report_date"]:
                self.assertLessEqual(p["report_date"],p["date"])

    def test_observation_uniqueness_and_censoring(self):
        keys = set()
        cutoff = self.market["retrieved"][:10]
        with gzip.open(ROOT / "data/processed/issuer_observations.jsonl.gz","rt",encoding="utf8") as stream:
            for line in stream:
                r = json.loads(line)
                key = r["issuer_id"],r["date"]
                self.assertNotIn(key,keys)
                keys.add(key)
                if r["horizon"] > cutoff:
                    self.assertTrue(all(r[k] is None for k in ["confirmed","technical","expanded","board","market_stress"]))
        self.assertEqual(len(keys),self.research["counts"]["observations"])

