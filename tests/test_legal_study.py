import gzip
import json
import unittest

import numpy as np

from ml.legal_study import audit_labels, select_threshold, ROOT, PUBLIC
from ml.observations import legal_label, legal_records
from ml.research import split, CASES, DATES


class LegalStudy(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with gzip.open(ROOT / "data/processed/issuer_observations.jsonl.gz", "rt", encoding="utf8") as f:
            cls.rows = [json.loads(line) for line in f]
        cls.study = json.loads((PUBLIC / "legal-study.json").read_text(encoding="utf8"))

    def test_snapshot_labels_and_censoring_are_reproduced(self):
        evidence = json.loads((PUBLIC / "evidence.json").read_text(encoding="utf8"))
        audited = audit_labels(self.rows, evidence, self.study["observation_cutoff"])
        for key in ("label_mismatches", "future_reports", "future_ratings", "immature_known_outcomes"):
            self.assertEqual(audited[key], [])
        self.assertEqual(audited["counts"], self.study["audit"]["counts"])
        self.assertGreater(audited["counts"]["unknown"], 0)
        self.assertFalse(self.study["legal_pd_available"])
        self.assertLess(self.study["audit"]["latest_negative_snapshot"],self.study["audit"]["earliest_negative_availability"])
        self.assertEqual(self.study["audit"]["prospective_negative_snapshots"],0)
        self.assertEqual(self.study["audit"]["identity_audit"]["mismatches"],[])
        self.assertEqual(self.study["audit"]["identity_audit"]["duplicate_catalog_inns"],[])

    def test_repeated_bond_defaults_are_one_incident_issuer_outcome(self):
        base = dict(type="confirmed", date="2024-01-03", published="2024-01-20",
                    confirmed_on="2024-01-18", confirmed_published="2024-01-20")
        dated, ambiguous = legal_records([{**base, "isin": "A"}, {**base, "isin": "B"}])
        self.assertEqual(legal_label("2023-12-31", dated, ambiguous, [], "2024-06-30"), 1)
        self.assertIsNone(legal_label("2024-01-18", dated, ambiguous, [], "2024-08-01"))
        self.assertIsNone(legal_label("2023-12-31", dated, ambiguous, [], "2024-06-29"))
        self.assertIsNone(legal_label("2023-01-01", [], None, [], "2024-08-01"))

    def test_purged_boundaries_and_new_issuer_independence(self):
        stages = {p: [] for p in ("train", "validation", "calibration", "test")}
        for row in self.rows:
            part = split(row, "board")
            if part in stages and row["board"] is not None and (part == "test" or row["issuer_id"] not in CASES):
                stages[part].append(row)
        seen = {r["issuer_id"] for p in ("train", "validation", "calibration") for r in stages[p]}
        self.assertFalse(seen & CASES)
        unseen = {r["issuer_id"] for r in stages["test"] if r["issuer_id"] not in seen}
        self.assertFalse(unseen & seen)
        for p, bound in zip(("train", "validation", "calibration"), DATES):
            self.assertTrue(all(max(r["horizon"], r["board_available"]) < bound for r in stages[p]))
        self.assertEqual(self.study["excluded_cases"], sorted(CASES))

    def test_threshold_uses_only_calibration_and_reproduces_original_test(self):
        y = [0, 1, 0, 1]
        p = np.array([.1, .4, .3, .7])
        before = select_threshold(y, p)
        self.assertEqual(before, .4)
        self.assertEqual(select_threshold(y, p), before)
        t = self.study["threshold_study"]
        self.assertLess(t["reproduction_error"], 1e-10)
        self.assertFalse(t["production_model_changed"])
        self.assertEqual(t["candidate"]["brier"], t["original"]["brier"])

    def test_case_sources_dates_and_unknown_outcomes(self):
        data = json.loads((PUBLIC / "study-cases.json").read_text(encoding="utf8"))
        self.assertEqual(set(data["excluded"]), CASES)
        self.assertEqual({r["id"] for r in data["rows"]}, CASES)
        for r in data["rows"]:
            self.assertTrue(not r.get("reportAvailable") or r["reportAvailable"] <= r["t"])
            if r["horizon"] > self.study["observation_cutoff"]:
                self.assertIsNone(r["legal"])
                self.assertIsNone(r["board"])


if __name__ == "__main__":
    unittest.main()
