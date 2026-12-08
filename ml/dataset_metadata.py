"""Export dataset counts and date ranges from the actual warehouse; no wall-clock freshness."""
import json
import sqlite3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
def build():
    with sqlite3.connect(ROOT / "data/processed/bondrisk.sqlite") as c:
        result = {t: c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("issuer", "issue", "observation", "report", "rating", "credit_event")}
        result["catalog_issuers"] = c.execute("SELECT COUNT(*) FROM issuer WHERE in_catalog=1").fetchone()[0]
        result["ranges"] = {t: c.execute(f"SELECT MIN({d}), MAX({d}) FROM {t}").fetchone() for t,d in (("observation","date"),("monthly_market","date"),("report","period"))}
    result["updated"] = {n: json.loads((ROOT / f"frontend/public/data/{n}.json").read_text(encoding="utf-8-sig")).get("retrieved") for n in ("market","evidence")}
    (ROOT / "frontend/public/data/dataset-metadata.json").write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    return result
if __name__ == "__main__":
    build()
