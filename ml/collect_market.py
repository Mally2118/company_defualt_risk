"""Read public delayed ISS data. Cache each response with URL and retrieval timestamp."""

from __future__ import annotations

import argparse
import calendar
import csv
import gzip
import hashlib
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
if __package__:
    from .moex_transport import open_source
else:
    from moex_transport import open_source

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/market"
OUT = ROOT / "data/processed"
PUBLIC = ROOT / "frontend/public/data"
ISS = "https://iss.moex.com/iss/"
HISTORY = "history/engines/stock/markets/bonds/boards/TQCB/securities"
BOARD = "engines/stock/markets/bonds/boards/"
TODAY = date.fromisoformat(
    os.environ.get("BONDRISK_AS_OF", date.today().isoformat())
).isoformat()
RAW = Path(os.environ.get("BONDRISK_ISS_CACHE", RAW))
HISTORY_COLS = "SECID,TRADEDATE,CLOSE,YIELDCLOSE,YIELDTOOFFER,VOLUME,VALUE,NUMTRADES,MATDATE,DURATION,ZSPREAD"
BOARD_COLS = "SECID,ISIN,SHORTNAME,SECNAME,MATDATE,FACEVALUE,FACEUNIT,COUPONPERCENT,COUPONVALUE,NEXTCOUPON,COUPONPERIOD,OFFERDATE,FACEVALUE_TYPE,BOND_SUBTYPE,PREVDATE,PREVPRICE"


def read(path, **params):
    url = ISS + path + ".json?" + urlencode({"iss.meta": "off", **params})
    key = hashlib.sha256(url.encode()).hexdigest()[:24]
    file = RAW / (key + ".json.gz")
    if file.exists():
        with gzip.open(file, "rt", encoding="utf8") as stream:
            return json.load(stream)
    for attempt in range(3):
        try:
            with open_source(url, timeout=30) as stream:
                obj = json.load(stream)
            break
        except HTTPError as exc:
            if exc.code not in (500, 502, 503, 504) or attempt == 2:
                raise
        except (OSError, ValueError):
            if attempt == 2:
                raise
        time.sleep(2**attempt)
    result = {
        "url": url,
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
        "response": obj,
    }
    tmp = file.with_suffix(".tmp")
    with gzip.open(tmp, "wt", encoding="utf8") as stream:
        json.dump(result, stream, ensure_ascii=False, separators=(",", ":"))
    tmp.replace(file)
    return result


def rows(response, table):
    obj = response["response"][table]
    return [dict(zip(obj["columns"], row)) for row in obj["data"]]


def registry():
    records = []
    start = 0
    while True:
        obj = read(
            "securities", group_by="group", group_by_filter="stock_bonds", start=start
        )
        page = rows(obj, "securities")
        records.extend(page)
        if len(page) < 100:
            break
        start += len(page)
    with gzip.open(OUT / "market_registry.json.gz", "wt", encoding="utf8") as f:
        json.dump(records, f, ensure_ascii=False)
    return records


def history(day, isin=None, till=None, board="TQCB"):
    path = HISTORY.replace("TQCB", board) + ("/" + isin if isin else "")
    args = {"from": day, "till": till} if isin else {"date": day}
    start = 0
    while True:
        obj = read(path, **args, start=start, **{"history.columns": HISTORY_COLS})
        data = rows(obj, "history")
        yield from data
        start += len(data)
        cursor = rows(obj, "history.cursor")
        if not data or start >= cursor[0]["TOTAL"]:
            break


def quarter_slice(d):
    for n in range(9):
        day = (d - timedelta(days=n)).isoformat()
        board = "EQOB" if day < "2019-10-14" else "TQCB"
        data = list(history(day, board=board))
        if any(r["NUMTRADES"] for r in data):
            return data
    return []


def quarters(reg, monthly=False):
    index = {r["secid"]: r for r in reg if eligible(r)}
    end = date.fromisoformat(TODAY)
    days = [
        date(y, m, calendar.monthrange(y, m)[1])
        for y in range(2016, end.year + 1)
        for m in (range(1, 13) if monthly else (3, 6, 9, 12))
        if date(y, m, calendar.monthrange(y, m)[1]) <= end
    ]
    fields = [
        "issuer_id",
        "inn",
        "isin",
        "date",
        "price",
        "yield",
        "volume",
        "maturity",
        "turnover",
        "numtrades",
        "zspread",
    ]
    output = OUT / ("market_months.csv.gz" if monthly else "market_quarters.csv.gz")
    with (
        gzip.open(output.with_suffix(".tmp"), "wt", encoding="utf8", newline="") as f,
        ThreadPoolExecutor(4) as ex,
    ):
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for data in ex.map(quarter_slice, days):
            for row in data:
                issue = index.get(row["SECID"])
                if issue and row["NUMTRADES"] and row["CLOSE"] is not None:
                    writer.writerow(
                        dict(
                            zip(
                                fields,
                                [
                                    issuer_id(issue),
                                    issue["emitent_inn"],
                                    issue["isin"],
                                    row["TRADEDATE"],
                                    row["CLOSE"],
                                    row["YIELDCLOSE"],
                                    row["VOLUME"],
                                    row["MATDATE"],
                                    row.get("VALUE"),
                                    row.get("NUMTRADES"),
                                    row.get("ZSPREAD"),
                                ],
                            )
                        )
                    )
            print("slice", data[0]["TRADEDATE"] if data else "no session", flush=True)

    output.with_suffix(".tmp").replace(output)


def eligible(r):
    return bool(
        r["isin"]
        and r["isin"].startswith("RU")
        and r["emitent_inn"]
        and len(r["emitent_inn"]) == 10
        and r["type"] in ("exchange_bond", "corporate_bond")
    )


def issuer_id(row):
    return SPECIAL.get(row["emitent_inn"], row["emitent_inn"])


SPECIAL = {
    "9731004688": "samolet",
    "5029169023": "eurotrans",
    "7826705374": "baltic",
    "7838360491": "lsr",
    "7724451748": "jetlend",
    "7705619586": "etalon",
}


def catalog(reg):
    sectors = {}
    for line in (
        (ROOT / "data/raw/market_selection.txt")
        .read_text(encoding="utf-8-sig")
        .splitlines()
    ):
        if line and not line.startswith("#"):
            sector, inns = line.split("|")
            sectors.update({inn: sector for inn in inns.split()})
    static = {}
    for board in ("TQCB", "TQRD"):
        obj = read(
            BOARD + board + "/securities",
            **{"iss.only": "securities", "securities.columns": BOARD_COLS},
        )
        static.update({r["ISIN"]: r for r in rows(obj, "securities")})

    with gzip.open(OUT / "market_quarters.csv.gz", "rt", encoding="utf8") as f:
        panel = list(csv.DictReader(f))
    series = {}
    for r in panel:
        series.setdefault(r["isin"], []).append(r)
    issuers = []
    issues = []
    quotes = {}
    for inn, sector in sectors.items():
        candidates = {
            r["isin"]: r for r in reg if r["emitent_inn"] == inn and eligible(r)
        }
        if not candidates:
            raise ValueError(f"No documented issue for {inn}")

        def quality(isin):
            return (isin in static, len(series.get(isin, [])), isin)

        selected = sorted(candidates, key=quality, reverse=True)
        # Limit rendered issue set, keep broad unscreened universe for modelling.
        selected = selected[: 16 if inn in SPECIAL else 8]
        r = candidates[selected[0]]
        id_ = issuer_id(r)
        name = re.sub(
            r"публичное акционерное общество", "ПАО", r["emitent_title"], flags=re.I
        )
        name = re.sub(
            r"общество с ограниченной ответственностью", "ООО", name, flags=re.I
        )
        name = re.sub(r"акционерное общество", "АО", name, flags=re.I)
        name = re.sub('^([^"]+) "(.+)"$', r"\1 «\2»", name)
        issuer = {
            "id": id_,
            "name": name,
            "legal_name": r["emitent_title"],
            "sector": sector,
            "inn": inn,
            "ogrn": None,
            "source": ISS + "securities.json?q=" + selected[0],
        }
        if id_ == "etalon":
            issuer.update(
                name="АО «Эталон-Финанс»",
                aliases=["АО «Лидер-Инвест»", "ЗАО «Лидер-Инвест»"],
                group="Группа Эталон",
                ogrn="1047796714646",
                alias_source="https://etalongroup.com/investors/securities/",
            )
        if id_ == "samolet":
            issuer["name"] = "ПАО «ГК Самолёт»"
        issuers.append(issuer)
        for isin in selected:
            ref = candidates[isin]
            cur = static.get(isin, {})
            h = series.get(isin, [])
            issue = {
                "issuer_id": id_,
                "isin": isin,
                "name": ref["name"],
                "source": ISS + "securities/" + isin + ".json",
                "face": cur.get("FACEVALUE"),
                "currency": cur.get("FACEUNIT"),
                "coupon": cur.get("COUPONPERCENT"),
                "maturity": cur.get("MATDATE") or (h[-1]["maturity"] if h else None),
                "next_coupon": cur.get("NEXTCOUPON"),
                "coupon_value": cur.get("COUPONVALUE"),
                "coupon_period_days": cur.get("COUPONPERIOD"),
                "offer": cur.get("OFFERDATE"),
                "face_type": cur.get("FACEVALUE_TYPE"),
                "board": ref["primary_boardid"],
                "status": (
                    "Режим торгов Д"
                    if ref["primary_boardid"] == "TQRD"
                    else "Допущен к торгам"
                )
                if ref["is_traded"]
                else "Архив биржи",
                "market_source": ISS + HISTORY + "/" + isin + ".json",
            }
            issues.append(issue)
            for x in h:
                quotes[isin, x["date"]] = {
                    "isin": isin,
                    "date": x["date"],
                    "price": float(x["price"]),
                    "yield": float(x["yield"]) if x["yield"] else None,
                    "volume": int(float(x["volume"])),
                }
            if cur.get("PREVPRICE") and cur.get("PREVDATE"):
                quotes.setdefault(
                    (isin, cur["PREVDATE"]),
                    {
                        "isin": isin,
                        "date": cur["PREVDATE"],
                        "price": cur["PREVPRICE"],
                        "yield": None,
                        "volume": None,
                    },
                )

        if id_ in SPECIAL.values():
            sample = sorted(
                selected, key=lambda s: len(series.get(s, [])), reverse=True
            )[:3]
            for isin in sample:
                boards = ["TQCB"] + (["TQRD"] if id_ == "eurotrans" else [])
                for board in boards:
                    for q in history("2023-01-01", isin, TODAY, board):
                        if q["NUMTRADES"] and q["CLOSE"] is not None:
                            quotes[isin, q["TRADEDATE"]] = {
                                "isin": isin,
                                "date": q["TRADEDATE"],
                                "price": q["CLOSE"],
                                "yield": q["YIELDCLOSE"],
                                "volume": q["VOLUME"],
                                "offer_yield": q["YIELDTOOFFER"],
                                "board": board,
                                "duration_days": q.get("DURATION"),
                                "zspread": q.get("ZSPREAD"),
                                "numtrades": q.get("NUMTRADES"),
                                "turnover": q.get("VALUE"),
                            }
    result = {
        "issuers": issuers,
        "issues": issues,
        "quotes": [quotes[key] for key in sorted(quotes)],
        "retrieved": TODAY,
        "quote_definition": "Цена закрытия, % номинала. Доходность ISS YIELDCLOSE, % годовых, методика зависит от выпуска. Объём VOLUME в бумагах.",
        "terms": "https://www.moex.com/a2193",
        "verification": "Прямой ответ MOEX ISS. Биржевое разрешение на публикацию не проверено.",
    }
    from market_terms import enrich

    enrich(result, ROOT, SPECIAL.values(), read, rows)
    assert all(r["date"] <= TODAY for r in result["quotes"])
    retrieved_at = max(
        json.loads(gzip.decompress(p.read_bytes()))["retrieved_at"]
        for p in RAW.glob("*.json.gz")
    )
    result["retrieved"] = retrieved_at[:10]
    (PUBLIC / "market.json").write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf8"
    )
    print(len(issuers), len(issues), len(quotes))


if __name__ == "__main__":
    for p in [RAW, OUT, PUBLIC]:
        p.mkdir(exist_ok=True, parents=True)
    parser = argparse.ArgumentParser()
    parser.add_argument("step", choices=["registry", "quarters", "months", "catalog"])
    step = parser.parse_args().step
    if step == "registry":
        reg = registry()
        print(len(reg))
    else:
        with gzip.open(OUT / "market_registry.json.gz", "rt", encoding="utf8") as f:
            reg = json.load(f)
        if step in ("months", "quarters"):
            quarters(reg, monthly=step == "months")
        else:
            catalog(reg)
