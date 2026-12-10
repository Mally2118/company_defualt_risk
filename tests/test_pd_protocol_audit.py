R"""Read-only checks of the isolated methodological audit; stdlib only."""
import unittest
from ml.audit_pd_protocols import stage, available_variant, workbook_rows, excel_date, ROOT, source_constants

class ProtocolAudit(unittest.TestCase):
    def test_late_label_is_not_a_predictor_in_retrospective_protocol(self):
        r=dict(date="2021-01-29",horizon="2021-07-29",confirmed_available="2026-02-02")
        dates=("2022-04-01","2023-08-01","2025-03-01")
        self.assertEqual(stage(r,dates,"A"),"gap")
        self.assertEqual(stage(r,dates,"B"),"train")
        self.assertEqual(r["confirmed_available"],"2026-02-02")

    def test_cross_boundary_horizons_stay_purged(self):
        dates=("2022-04-01","2023-08-01","2025-03-01")
        r=dict(date="2022-01-31",horizon="2022-07-31",confirmed_available="2026-02-02")
        self.assertEqual(stage(r,dates,"B"),"gap")

    def test_financial_features_are_not_backfilled_by_retrospective_label_rule(self):
        r={"features":{"market_price":90,"equity_assets":None,"ra_rank":None}}
        self.assertFalse(available_variant(r,"A"))
        self.assertTrue(available_variant(r,"B"))
        self.assertFalse(available_variant(r,"C"))

    def test_archived_workbook_reader_and_dates(self):
        rows,_=workbook_rows(ROOT/"data/raw/chayko_v1.zip")
        self.assertEqual(len(rows),1836)
        self.assertEqual(len({r["ISIN"] for r in rows}),len(rows))
        self.assertEqual(excel_date(42501),"2016-05-11")
        self.assertEqual(sum(r["default_flag"]==1 and r["Статус"]=="Погашена" for r in rows),20)

    def test_constants_come_from_original_code(self):
        c=source_constants()
        self.assertEqual(c["DATES"][-1],c["TEST"])
        self.assertEqual(c["CASES"],{"samolet","eurotrans"})

if __name__=="__main__":unittest.main()
