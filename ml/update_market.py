"""Append confirmed ISS closing observations to the separate Pages market overlay."""
import argparse
import csv
import gzip
import json
import time
from datetime import date, datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from ml.collect_evidence import OUT, ROOT
from ml.moex_transport import open_source

BASE = "https://iss.moex.com/iss/history/engines/stock/markets/bonds/boards"
YIELDS = "https://iss.moex.com/iss/history/engines/stock/markets/bonds/yields.json"
BOARDS = ("TQCB", "TQRD")
FIELDS = dict(price="CLOSE", yield_="YIELDCLOSE", volume="VOLUME",
              offer_yield="YIELDTOOFFER", duration_days="DURATION", zspread="ZSPREAD",
              numtrades="NUMTRADES", turnover="VALUE", face="FACEVALUE",
              coupon="COUPONPERCENT", coupon_value="COUPONVALUE", accrued="ACCINT",
              yield_basis="BONDSUBTYPE", session="TRADINGSESSION")


def get(url, allow_missing=False):
    for attempt in range(3):
        try:
            with open_source(url, timeout=25) as response:
                return json.load(response)
        except HTTPError as exc:
            if allow_missing and exc.code == 404:
                return None
            if exc.code not in (408, 429, 500, 502, 503, 504) or attempt == 2:
                raise
            retry_after = exc.headers.get("Retry-After", "")
            if retry_after.isdigit() and int(retry_after) > 30:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
            retry_after = ""
        time.sleep(int(retry_after) if retry_after.isdigit() else 2**attempt)


def table(document, name):
    block = document[name]
    return [dict(zip(block["columns"], row, strict=True)) for row in block["data"]]


def session(board, day):
    path = f"{BASE}/{board}/securities.json"
    start = 0
    while True:
        params = urlencode({"iss.meta":"off","iss.only":"history,history.cursor","date":day,"start":start})
        url = f"{path}?{params}"
        document = get(url)
        time.sleep(0.2)
        batch = table(document, "history")
        cursor = table(document,"history.cursor")
        if not cursor and start == 0 and not batch:
            return
        if not cursor or cursor[0]["INDEX"] != start:
            raise ValueError(f"Неожиданная пагинация {board} {day}")
        for row in batch:
            if row["TRADEDATE"] != day:
                raise ValueError("ISS вернула данные другой даты")
            if row.get("BOARDID") == board and row.get("NUMTRADES") and row.get("CLOSE") is not None:
                fields = {k: row.get(c) for k,c in FIELDS.items()}
                fields["yield"] = fields.pop("yield_")
                yield dict(**fields,isin=row["SECID"],date=day,board=board,source=url)
        start += len(batch)
        if start >= cursor[0]["TOTAL"]:
            return
        if not batch:
            raise ValueError("Пропущена страница ISS")

def seed_monthly(market, saved):
    """Keep enough published monthly closes to evaluate 30/90-day moves in the catalogue."""
    symbols={i["isin"] for i in market["issues"]}
    since=(date.fromisoformat(market["retrieved"][:10])-timedelta(days=180)).isoformat()
    with gzip.open(ROOT/"data/processed/market_months.csv.gz","rt",encoding="utf8") as stream:
        for row in csv.DictReader(stream):
            isin,day=row["isin"],row["date"]
            if isin not in symbols or day < since or not row["price"]:
                continue
            data={k:float(row[k]) for k in ("price","yield","volume","numtrades","turnover","zspread") if row.get(k)}
            saved.setdefault((isin,"TQCB",day),dict(**data,isin=isin,date=day,board="TQCB",
                             source=f"{BASE}/TQCB/securities.json?date={day}",monthly=True))

def enrich_spreads(saved):
    day=max(row["date"] for row in saved.values())
    eligible={row["isin"]:row for row in saved.values() if row["date"]==day and row["board"]=="TQCB"}
    matched=0
    for offset in range(0,10000,100):
        query=urlencode({"date":day,"from":day,"till":day,"start":offset,"iss.meta":"off",
                         "history_yields.columns":"TRADEDATE,SECID,BOARDID,PRICE,GSPREADBP"})
        url=f"{YIELDS}?{query}"
        batch=table(get(url),"history_yields")
        for item in batch:
            row=eligible.get(item["SECID"])
            price,spread=item.get("PRICE"),item.get("GSPREADBP")
            if (row and item["TRADEDATE"]==day and item["BOARDID"]=="TQCB" and price is not None
                    and spread is not None and abs(price-row["price"])<=0.01):
                row.update(ofz_spread_bp=spread,spread_source=url)
                matched+=1
        if len(batch)<100:
            break
        time.sleep(0.1)
    if not matched:
        raise ValueError(f"ISS не вернула сопоставимые спреды GSPREADBP за {day}")
    print(f"Спреды GSPREADBP на {day}: {matched}")

def build(previous_url=None, reuse=False, spreads=False):
    target = OUT.with_name("market-update.json")
    market = json.loads(OUT.with_name("market.json").read_text(encoding="utf8"))
    remote = get(previous_url, allow_missing=True) if previous_url else None
    local = json.loads(target.read_text(encoding="utf8")) if target.exists() else None
    backups = [snapshot for snapshot in (local, remote) if snapshot is not None]
    saved = {}
    for snapshot in backups:
        if not isinstance(snapshot.get("quotes"),list):
            raise ValueError("Неполный предыдущий снимок")
        for r in snapshot["quotes"]:
            key=r["isin"],r["board"],r["date"]
            old=saved.get(key)
            if old is None or not r.get("monthly"):
                saved[key] = {**(old or {}),**r} if old and old["price"]==r["price"] else r
    seed_monthly(market,saved)
    if spreads:
        enrich_spreads(saved)
    previous = {
        "retrieved": max((s["retrieved"] for s in backups if s.get("retrieved")),default=None),
        "quotes": list(saved.values()),
    }
    if reuse:
        target.write_text(json.dumps(previous,ensure_ascii=False,allow_nan=False),encoding="utf8")
        return
    symbols={i["isin"] for i in market["issues"]}
    with gzip.open(ROOT/"data/processed/market_registry.json.gz","rt",encoding="utf8") as stream:
        identifiers={r["secid"]:r["isin"] for r in json.load(stream) if r.get("isin") in symbols}
    quotes={(r["isin"],r["board"],r["date"]):r for r in previous["quotes"]}
    today = date.today()
    newest=max((r["date"] for r in quotes.values()),default=market["retrieved"][:10])
    start_day=max(date.fromisoformat(newest)-timedelta(days=2),today-timedelta(days=14))
    for offset in range((today-start_day).days+1):
        day=start_day+timedelta(days=offset)
        if day.weekday()>4:
            continue
        for board in BOARDS:
            for quote in session(board, day.isoformat()):
                quote["isin"]=identifiers.get(quote["isin"],quote["isin"])
                if quote["isin"] not in symbols:
                    continue
                key=(quote["isin"],board,quote["date"])
                old=quotes.get(key)
                if old is None or quote["session"]==3 or old.get("session")!=3:
                    same_price=old and old.get("price")==quote["price"]
                    overlap={k:(old or {}).get(k) if v is None else v for k,v in quote.items()}
                    quotes[key]={**(old if same_price else {}),**overlap}
    if not quotes:
        raise ValueError("ISS не вернула ни одного закрытия каталога")
    if len(quotes)==len(previous["quotes"]) and newest==max(r["date"] for r in quotes.values()):
        print("No new sessions. Previous closing observations retained.")
        if target.exists() and previous_url is None:
            return
    snapshot={"retrieved":datetime.now(timezone.utc).isoformat(),"quotes":[quotes[k] for k in sorted(quotes)]}
    temp=target.with_suffix(".tmp")
    temp.write_text(json.dumps(snapshot,ensure_ascii=False,allow_nan=False,separators=(",",":")),encoding="utf8")
    temp.replace(target)
    print(f"ISS observations: {len(quotes)}. Last session: {max(r['date'] for r in quotes.values())}.")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--previous-url")
    parser.add_argument("--reuse",action="store_true")
    parser.add_argument("--enrich-spreads",action="store_true")
    args=parser.parse_args()
    build(args.previous_url,args.reuse,args.enrich_spreads)
