"""Prepare CC BY licensed research snapshots. Only dates proven by the source are used."""
import argparse
import calendar
import gzip
import hashlib
import json
from collections import defaultdict
from datetime import date
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from openpyxl import load_workbook
from collect_market import ROOT, SPECIAL, eligible, issuer_id

RAS = "https://data.mendeley.com/datasets/tbxkx595pv/1"
OUTCOMES = "https://data.mendeley.com/datasets/h2v5cfydx5/1"
RAW, OUT = ROOT / "data/raw", ROOT / "data/processed"


def spreadsheet(path):
    with ZipFile(path) as archive:
        files = [f for f in archive.namelist() if f.endswith(".xlsx")]
        if len(files) != 1:
            raise ValueError("Ожидалась одна книга XLSX")
        workbook = load_workbook(BytesIO(archive.read(files[0])), read_only=True, data_only=True)
    try:
        rows = iter(workbook.active.values)
        headers = next(rows)
        for row in rows:
            yield dict(zip(headers, row))
    finally:
        workbook.close()


def active_windows(registry, book):
    issues = defaultdict(set)
    for row in registry:
        if row["isin"] and row["isin"].startswith("RU") and row["emitent_inn"] and row["group"] == "stock_bonds":
            issues[issuer_id(row)].add(row["isin"])
    verified = {}
    duplicates = set()
    for row in spreadsheet(book):
        if (row["default_flag"] == 0 and row["Статус"] == "Погашена"
                and row["end_date"] == row["Погашение"] and row["end_date"].date() < date(2026,2,2)):
            if row["ISIN"] in verified:
                duplicates.add(row["ISIN"])
            verified[row["ISIN"]] = row
    valid = set(verified) - duplicates
    results = []
    for issuer, isins in issues.items():
        if not isins.issubset(valid):
            continue
        for isin in sorted(isins):
            record = verified[isin]
            results.append(dict(issuer_id=issuer, isin=isin, start=str(record["issue_date"].date()),
                                end=str(record["end_date"].date()), available_from="2026-02-02",
                                published="2026-02-02", scope="confirmed", source=OUTCOMES,
                                verification="Все российские ISIN эмитента в ISS найдены среди погашенных с default_flag=0"))
    return results


def financials(registry, book):
    ids = {r["emitent_inn"]:issuer_id(r) for r in registry if eligible(r)}
    fields = {"assets":"1600", "current_assets":"1200","cash":"1250","current_liabilities":"1500",
              "retained_earnings":"1370","equity":"1300","inventory":"1210","short_debt":"1510"}
    annual_fields = {"profit":"2400","operating_profit":"2200","revenue":"2110","interest":"2330"}
    rows = {}
    duplicates = set()
    for raw in spreadsheet(book):
        issuer = ids.get(str(raw["inn"]))
        if not issuer:
            continue
        year, q = raw["year"], raw["quarter"]
        if q not in (0,1,2,3):
            continue
        month = 3*q if q else 12  # Authors encode a full fiscal year with quarter=0.
        date_ = str(date(year,month,calendar.monthrange(year,month)[1]))
        nums = {}
        for key, code in (fields | (annual_fields if q == 0 else {})).items():
            x = raw["line_"+code]
            if isinstance(x,(float,int)):
                nums[key] = (abs(x) if key == "interest" else x) / 1000
        if q == 0 and isinstance(raw["line_2300"], (int,float)) and "interest" in nums:
            nums["ebit"] = round(raw["line_2300"]/1000 + nums["interest"],3)
        if not nums.get("assets") or nums["assets"]<=0:
            continue
        if "equity" in nums:
            nums["liabilities"] = round(nums["assets"] - nums["equity"],3)
            if nums["liabilities"] < 0:
                continue
        if isinstance(raw["line_1410"],(int,float)) and "short_debt" in nums:
            nums["debt"] = round(nums["short_debt"] + raw["line_1410"]/1000,3)
        if not isinstance(raw["line_1700"],(int,float)) or abs(raw["line_1600"]-raw["line_1700"])>1:
            continue
        key=(issuer,date_)
        if key in rows:
            duplicates.add(key)
        category = raw.get("okved_section")
        kind = {"K":"financial","C":"manufacturing_unspecified"}.get(category, "non_manufacturing" if category else None)
        rows[key] = dict(issuer_id=issuer, period=date_, frequency="annual" if q==0 else "quarter",
                         published="2025-11-20", available_from="2025-11-20", report_published=None,
                         standard="РСБУ", scope="entity", kind=kind,unit="млн ₽",source=RAS,
                         retrieved="2026-11-22", verification="Академический набор, баланс проверен",**nums)
    selected=[r for key,r in rows.items() if key not in duplicates]
    tmp = OUT/"financial_panel.tmp.gz"
    with gzip.open(tmp,"wt",encoding="utf8") as f:
        for r in selected:
            f.write(json.dumps(r,ensure_ascii=False,separators=(",",":"))+"\n")
    tmp.replace(OUT/"financial_panel.jsonl.gz")
    return selected


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--financial-zip",type=Path,help="ZIP версии 1 Marakueva и Popova")
    p.add_argument("--outcome-zip",type=Path,default=RAW/"chayko_v1.zip")
    args=p.parse_args()
    with gzip.open(OUT/"market_registry.json.gz","rt",encoding="utf8") as f:
        registry=json.load(f)
    coverage=active_windows(registry,args.outcome_zip)
    (OUT/"coverage_chayko.json").write_text(json.dumps(coverage,ensure_ascii=False,indent=2),encoding="utf8")
    print(len(coverage),"интервалов")
    if args.financial_zip:
        panel=financials(registry,args.financial_zip)
        print(len(panel),"отчетов")
        print("SHA256",hashlib.file_digest(args.financial_zip.open("rb"),"sha256").hexdigest())

if __name__=="__main__":
    main()


