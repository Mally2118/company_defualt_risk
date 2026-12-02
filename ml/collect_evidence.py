"""Rebuild public credit evidence with exact issuer matching and censored listing windows."""
import argparse
import gzip
import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
if __package__:
    from .collect_market import eligible, issuer_id, SPECIAL
    from .imports import merge_imports
    from .moex_transport import open_source
else:
    from collect_market import eligible, issuer_id, SPECIAL
    from imports import merge_imports
    from moex_transport import open_source

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw"
OUT = ROOT / "frontend/public/data/evidence.json"
DEFAULTS = "https://web.moex.com/moex-web-icdb-api/api/v1/site-defaults"
ISS = "https://iss.moex.com/iss/history/engines/stock/markets/bonds/boards"


def retrieve(url):
    with open_source(url, timeout=45) as r:
        return json.load(r)


def refresh():
    archive = retrieve(DEFAULTS + "?pageNumber=0&pageSize=1000")
    for n in range(1, archive["page"]["totalPages"]):
        page = retrieve(f"{DEFAULTS}?pageNumber={n}&pageSize=1000")
        archive["list"].extend(page["list"])
    if len({x["id"] for x in archive["list"]}) != archive["page"]["totalElements"]:
        raise ValueError("Неполная выгрузка реестра")
    (RAW / "moex_defaults.json").write_text(json.dumps(archive, ensure_ascii=False), encoding="utf8")


def refresh_boards():
    boards = {}
    for board in ("EQDB", "TQRD", "TQUD", "TQED", "TQCB", "EQOB"):
        offset, rows = 0, []
        while True:
            table = retrieve(f"{ISS}/{board}/listing.json?iss.meta=off&start={offset}")["securities"]
            if not table["data"]:
                break
            rows.extend(dict(zip(table["columns"], r)) for r in table["data"])
            offset += len(table["data"])
        if len({r["SECID"] for r in rows}) != len(rows):
            raise ValueError("Повтор страниц ISS")
        boards[board] = rows
    with gzip.open(RAW / "listing_windows.json.gz", "wt", encoding="utf8") as f:
        json.dump({"retrieved": str(date.today()), "boards": boards}, f, ensure_ascii=False)


def build():
    archive = json.loads((RAW / "moex_defaults.json").read_text(encoding="utf-8-sig"))
    received = archive["timeStamp"][:10]
    events = []
    for row in archive["list"]:
        source = f"{DEFAULTS}/{row['id']}"
        kind = "confirmed" if row["defaultState"] == "Дефолт" else "technical"
        paid = (row["executeDate"] or "")[:10] or None
        text = f"{row['liabilityType']}. {row['defaultState']} в реестре MOEX. Дата начала просрочки."
        e = dict(issuer_id=SPECIAL.get(row["emitentInn"], row["emitentInn"]), date=row["technicalDefaultDate"][:10],
                 issuer_name=row["emitentShortName"], isin=row["instrumentIsin"], source=source, type=kind, published=None,
                 available_from=received, retrieved=received, verification="Реестр Московской биржи",
                 description=text, cured_on=paid, confirmed_on=None)
        if e["issuer_id"] == "eurotrans" and e["date"] == "2026-07-21" and kind == "confirmed":
            e.update(confirmed_on="2026-08-05", confirmed_published="2026-08-05", published="2026-08-05", available_from="2026-08-05", confirmation_source="https://www.moex.com/n103149?nt=111")
        if e["issuer_id"] == "samolet" and e["date"] == "2026-11-09":
            e.update(published="2026-11-12", available_from="2026-11-12", confirmation_source="https://www.e-disclosure.ru/portal/event.aspx?EventId=iwCxhyqatEynTMqd01VDyQ-B-B")
        events.append(e)
        if paid:
            events.append({**e, "type": "cured", "date": paid, "description": f"{row['liabilityType']}. В реестре указана дата фактического исполнения."})
    for row in json.loads((ROOT / "data/sources/confirmed_events.json").read_text(encoding="utf8")):
        row["issuer_id"] = SPECIAL.get(row["issuer_id"], row["issuer_id"])
        matches = [e for e in events if e["issuer_id"]==row["issuer_id"] and e["isin"]==row["isin"]
                   and e["date"]==row["date"] and e["type"]=="confirmed"]
        event = {**row, "type":"confirmed", "retrieved":received, "published":row["confirmed_published"],
                 "available_from":row["confirmed_published"], "verification":"Датированное раскрытие"}
        if matches:
            match=matches[0]
            match.update({**event, "registry_source":match["source"]})
        else:
            events.append(event)
    with gzip.open(RAW / "listing_windows.json.gz", "rt", encoding="utf8") as f:
        snapshot = json.load(f)
    with gzip.open(ROOT / "data/processed/market_registry.json.gz", "rt", encoding="utf8") as f:
        registry = {r["secid"]: r for r in json.load(f) if eligible(r)}
    default_rows = []
    ranges = defaultdict(list)
    for board, rows in snapshot["boards"].items():
        for r in rows:
            security = registry.get(r["SECID"])
            if not security:
                continue
            id_ = issuer_id(security)
            start, end = r["history_from"], r["history_till"]
            source = f"{ISS}/{board}/securities/{r['SECID']}.json?from={start}&till={start}"
            if board not in ("TQCB", "EQOB"):
                default_rows.append(dict(issuer_id=id_, isin=security["isin"], date=start, published=start,
                                         source=source, board=board, retrieved=snapshot["retrieved"]))
            ranges[id_].append((start, end))
    first = {}
    for row in sorted(default_rows, key=lambda r: (r["date"], r["isin"])):
        first.setdefault(row["issuer_id"], row)
    coverage = []
    for id_, windows in ranges.items():
        merged = []
        for start, end in sorted(windows):
            if merged and date.fromisoformat(start) <= date.fromisoformat(merged[-1][1]) + timedelta(days=1):
                merged[-1][1] = max(merged[-1][1], end)
            else:
                merged.append([start, end])
        for start, end in merged:
            coverage.append(dict(issuer_id=id_, start=start, end=end, source=f"{ISS}/TQCB/listing.json",
                                 retrieved=snapshot["retrieved"]))
    curated = json.loads((ROOT / "data/sources/disclosures.json").read_text(encoding="utf-8-sig"))
    for key, file in [("reports","data/sources/additional_reports.json"), ("reports","data/sources/issuer_reports.json"), ("reports","data/processed/reports_fns.json"), ("ratings","data/processed/ratings_nkr.json")]:
        path = ROOT / file
        if path.exists():
            records = json.loads(path.read_text(encoding="utf-8-sig"))
            if file.endswith("reports_fns.json"):
                for record in records:
                    record["standard"] = "ФНС · доходы и расходы"
            curated[key].extend(records)
    data = dict(**curated, events=sorted(events,key=lambda r:r["date"]), board_events=list(first.values()),
                coverage=[], board_coverage=coverage, retrieved=received)
    legal_path = ROOT / "data/processed/coverage_chayko.json"
    if legal_path.exists():
        legal = json.loads(legal_path.read_text(encoding="utf8"))
        # Explicit evidence of a credit event overrides an academic clean-exit flag.
        disputed = {r["issuer_id"] for r in legal for e in events
                    if e["type"]=="confirmed" and r["issuer_id"]==e["issuer_id"]
                    and r["start"] <= e["date"] <= r["end"]}
        data["coverage"].extend(r for r in legal if r["issuer_id"] not in disputed)
    panel = ROOT / "data/processed/financial_panel.jsonl.gz"
    if panel.exists():
        catalog = {r["id"] for r in json.loads((OUT.parent/"market.json").read_text(encoding="utf8"))["issuers"]}
        series = defaultdict(list)
        with gzip.open(panel,"rt",encoding="utf8") as stream:
            for line in stream:
                report = json.loads(line)
                series[report["issuer_id"]].append(report)
        for issuer, reports in series.items():
            history = sorted(reports,key=lambda r:r["period"])
            data["reports"].extend(history if issuer in catalog else history[-1:])
    supplemental = ROOT / "data/sources/supplemental_reports.json"
    if supplemental.exists():
        data["reports"].extend(json.loads(supplemental.read_text(encoding="utf8")))
    supplemental_ratings = ROOT / "data/sources/supplemental_ratings.json"
    if supplemental_ratings.exists():
        data["ratings"].extend(json.loads(supplemental_ratings.read_text(encoding="utf8")))
    merge_imports(data, ROOT / "data/imports")
    data["expanded_coverage"] = [r for r in data["coverage"] if r.get("scope")=="all_events"]
    OUT.parent.mkdir(parents=True,exist_ok=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":")),encoding="utf8")
    tmp.replace(OUT)
    print({k:len(v) for k,v in data.items() if isinstance(v,list)})


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--refresh",action="store_true")
    p.add_argument('--boards-only', action='store_true')
    args = p.parse_args()
    if args.refresh:
        refresh()
    if args.refresh or args.boards_only:
        refresh_boards()
    build()




