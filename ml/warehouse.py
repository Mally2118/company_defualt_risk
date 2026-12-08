"""Build a queryable local SQLite warehouse from the versioned input snapshot."""
import csv
import gzip
import json
import sqlite3
from pathlib import Path
from time import sleep

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "frontend/public/data"
OUT = ROOT / "data/processed"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def build():
    market = read(PUBLIC / "market.json")
    evidence = read(PUBLIC / "evidence.json")
    path = OUT / "bondrisk.sqlite"
    temp = path.with_suffix(".part")
    temp.unlink(missing_ok=True)
    with sqlite3.connect(temp) as conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.executescript("""
        CREATE TABLE issuer(id TEXT PRIMARY KEY, name TEXT, inn TEXT, ogrn TEXT, sector TEXT,
                            in_catalog INTEGER NOT NULL, metadata TEXT NOT NULL);
        CREATE TABLE issue(isin TEXT PRIMARY KEY, issuer_id TEXT REFERENCES issuer,
                           name TEXT, maturity TEXT, source TEXT, metadata TEXT NOT NULL);
        CREATE TABLE closing_price(isin TEXT REFERENCES issue, date TEXT, price REAL, yield REAL,
                                   volume REAL, PRIMARY KEY(isin,date));
        CREATE TABLE monthly_market(issuer_id TEXT REFERENCES issuer, isin TEXT REFERENCES issue,
                                    date TEXT, price REAL, yield REAL, volume REAL, maturity TEXT,
                                    turnover REAL, numtrades INTEGER, zspread REAL,
                                    PRIMARY KEY(isin,date));
        CREATE TABLE report(issuer_id TEXT REFERENCES issuer, period TEXT, published TEXT,
                            standard TEXT, scope TEXT, unit TEXT, values_json TEXT NOT NULL);
        CREATE TABLE rating(issuer_id TEXT REFERENCES issuer, date TEXT, agency TEXT,
                            rating TEXT, source TEXT, metadata TEXT);
        CREATE TABLE credit_event(issuer_id TEXT REFERENCES issuer, isin TEXT, date TEXT,
                                  type TEXT, source TEXT, metadata TEXT);
        CREATE TABLE observation(issuer_id TEXT REFERENCES issuer, date TEXT, horizon TEXT,
                                 default_6m INTEGER, technical_default_6m INTEGER,
                                 expanded_6m INTEGER, board_d_6m INTEGER, market_stress_6m INTEGER,
                                 features_json TEXT, board_6m INTEGER AS (board_d_6m) VIRTUAL,
                                 PRIMARY KEY(issuer_id,date));
        """)
        def encode(r):
            return json.dumps(r, ensure_ascii=False, separators=(",", ":"))
        def issuer(r, catalog=False):
            conn.execute("INSERT OR IGNORE INTO issuer VALUES(?,?,?,?,?,?,?)",
                         (r["id"], r.get("name"), r.get("inn"), r.get("ogrn"),
                          r.get("sector"), int(catalog), encode(r)))
        def issue(r):
            conn.execute("INSERT OR IGNORE INTO issue VALUES(?,?,?,?,?,?)",
                         (r["isin"], r["issuer_id"], r.get("name"), r.get("maturity"),
                          r.get("source"), encode(r)))
        for r in market["issuers"]:
            issuer(r, True)
        for r in market["issues"]:
            issue(r)
        known = {r["id"] for r in market["issuers"]}
        instruments = {r["isin"] for r in market["issues"]}
        def ensure(id_, name=None, inn=None):
            if id_ not in known:
                issuer({"id": id_, "name": name, "inn": inn or (id_ if id_.isdigit() else None)})
                known.add(id_)
        for r in market["quotes"]:
            conn.execute("INSERT INTO closing_price VALUES(?,?,?,?,?)",
                         tuple(r.get(k) for k in ("isin","date","price","yield","volume")))
        with gzip.open(OUT / "market_months.csv.gz","rt",encoding="utf8") as f:
            for r in csv.DictReader(f):
                ensure(r["issuer_id"], inn=r.get("inn"))
                if r["isin"] not in instruments:
                    issue(r)
                    instruments.add(r["isin"])
                conn.execute("INSERT INTO monthly_market VALUES(?,?,?,?,?,?,?,?,?,?)",
                             tuple(r.get(k) or None for k in ("issuer_id","isin","date","price","yield","volume","maturity","turnover","numtrades","zspread")))
        for table, key, fields in [
            ("report","reports",["issuer_id","period","published","standard","scope","unit"]),
            ("rating","ratings",["issuer_id","date","agency","rating","source"]),
            ("credit_event","events",["issuer_id","isin","date","type","source"])
        ]:
            columns = ",".join("?" for _ in range(len(fields)+1))
            records = evidence[key]
            if table == "report" and (OUT / "financial_panel.jsonl.gz").exists():
                with gzip.open(OUT / "financial_panel.jsonl.gz", "rt", encoding="utf8") as stream:
                    complete = [json.loads(line) for line in stream]
                def identity(r):
                    return (r["issuer_id"],r["period"],r["published"],r["source"])
                records = {identity(r):r for r in [*complete,*records]}.values()
            for r in records:
                ensure(r["issuer_id"],r.get("issuer_name"),r.get("inn"))
                conn.execute(f"INSERT INTO {table} VALUES({columns})",
                             [r.get(k) for k in fields]+[encode(r)])
        with gzip.open(OUT / "issuer_observations.jsonl.gz","rt",encoding="utf8") as f:
            for line in f:
                r = json.loads(line)
                conn.execute("INSERT INTO observation VALUES(?,?,?,?,?,?,?,?,?)",
                             [r[k] for k in ("issuer_id","date","horizon","confirmed","technical","expanded","board","market_stress")]
                             +[encode({k:v for k,v in r["features"].items() if v is not None})])
        conn.executescript("""
        CREATE INDEX report_time ON report(issuer_id,published,period);
        CREATE INDEX rating_time ON rating(issuer_id,date);
        CREATE INDEX credit_event_time ON credit_event(issuer_id,date);
        CREATE INDEX issue_issuer ON issue(issuer_id);
        """)
        if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("Ошибка целостности SQLite")
    conn.close()
    for attempt in range(5):
        try:
            temp.replace(path)
            break
        except PermissionError:
            if attempt==4:
                raise
            sleep(0.25 * 2**attempt)
    print(path)


if __name__ == "__main__":
    build()
    from ml.dataset_metadata import build as metadata
    metadata()
