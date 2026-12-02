"""Descriptive tests of fixed warning rules against independently documented defaults."""
from bisect import bisect_right
from collections import defaultdict
from datetime import date, datetime
import json
import gzip
import re
from urllib.request import urlopen

from ml.observations import ROOT, legal_records

RATE_PATH = ROOT / "data/sources/cbr_key_rate.json"
DAILY_PATH = ROOT / "data/processed/market_default_daily.json.gz"
RATE_URL = "https://www.cbr.ru/hd_base/KeyRate/"
RULES = (
    ("Цена ниже 70% номинала", "market_min_price", lambda n: n < 70),
    ("Падение ≥30% за 90 дней", "market_worst_return_90d", lambda n: n <= -30),
    ("Рост доходности ≥5 п. п. за 30 дней", "market_yield_spike", lambda n: n == 1),
)


def parse_rates(html):
    rows = re.findall(r"<td>(\d{2}\.\d{2}\.\d{4})</td>\s*<td>(\d+,\d+)</td>", html)
    if not rows:
        raise ValueError("No key rates in the Bank of Russia response")
    daily = sorted((datetime.strptime(d, "%d.%m.%Y").date().isoformat(), float(v.replace(",", ".")))
                   for d,v in rows)
    changes = [r for i,r in enumerate(daily) if i == 0 or r[1] != daily[i-1][1]]
    return changes, daily[-1][0]


def fetch_rates():
    url = RATE_URL + "?UniDbQuery.Posted=True&UniDbQuery.From=01.01.2016&UniDbQuery.To=22.11.2026"
    with urlopen(url, timeout=30) as stream:
        changes, last = parse_rates(stream.read().decode("utf8"))
    RATE_PATH.write_text(json.dumps(dict(source=url, last_session=last, changes=changes),
                                    indent=2)+"\n", encoding="utf8")


def assess(rows, evidence, test_from):
    rates = json.loads(RATE_PATH.read_text(encoding="utf8")) if RATE_PATH.exists() else {}
    change_days = [d for d,_ in rates.get("changes",[])]
    by_id = defaultdict(list)
    for event in evidence["events"]:
        by_id[event["issuer_id"]].append(event)
    first = {}
    for issuer,events in by_id.items():
        legal, uncertain = legal_records(events)
        if legal and not uncertain:
            first[issuer] = min(legal,key=lambda e:e["date"])
    result = []
    def rate(d):
        i = bisect_right(change_days,d)-1
        return rates["changes"][i][1] if i>=0 and d<=rates["last_session"] else None
    for name,key,signal in RULES:
        known = [r for r in rows if r["confirmed"] is not None and r["features"].get(key) is not None]
        def summarize(sample):
            counts = {k:0 for k in ("tp","fp","tn","fn")}
            for r in sample:
                raised=signal(r["features"][key])
                counts[("tp" if raised else "fn") if r["confirmed"] else ("fp" if raised else "tn")]+=1
            return dict(**counts, issuers=len({r["issuer_id"] for r in sample}),
                        default_issuers=len({r["issuer_id"] for r in sample if r["confirmed"]}))
        groups = {
            "Все размеченные окна": known,
            "Тестовый период": [r for r in known if r["date"]>=test_from],
            "Ставка <15%": [r for r in known if (v:=rate(r["date"])) is not None and v<15],
            "Ставка ≥15%": [r for r in known if (v:=rate(r["date"])) is not None and v>=15],
            "Медиана <10 сделок за сессию": [r for r in known if (v:=r["features"].get("market_trades")) is not None and v<10],
            "Медиана ≥10 сделок за сессию": [r for r in known if (v:=r["features"].get("market_trades")) is not None and v>=10],
        }
        cases = {}
        for r in known:
            if r["confirmed"] and r["issuer_id"] in first:
                hit = cases.setdefault(r["issuer_id"],[])
                if signal(r["features"][key]):
                    hit.append(r["date"])
        lead = []
        for issuer,hits in sorted(cases.items()):
            event=first[issuer]
            start=min(hits,default=None)
            days=(date.fromisoformat(event["date"])-date.fromisoformat(start)).days if start else None
            lead.append(dict(issuer=event.get("issuer_name",issuer),isin=event["isin"],signal=start,
                             default=event["date"],days=days,source=event["source"]))
        result.append(dict(name=name, groups={k:summarize(v) for k,v in groups.items()}, lead=lead))
    case_quotes={}
    if DAILY_PATH.exists():
        with gzip.open(DAILY_PATH,"rt",encoding="utf8") as stream:
            case_quotes=json.load(stream)["quotes"]
    daily=[]
    for issuer,event in sorted(first.items(),key=lambda x:x[1]["date"]):
        begin=date.fromisoformat(event["date"])
        q=[p for p in case_quotes.get(event["isin"],[]) if 0<(begin-date.fromisoformat(p["date"])).days<=180]
        if q:
            signal=next((p["date"] for p in q if p["price"]<70),None)
            daily.append(dict(issuer=event.get("issuer_name",issuer),isin=event["isin"],default=event["date"],
                              trades=len(q),min_price=min(p["price"] for p in q),first_signal=signal,
                              days=(begin-date.fromisoformat(signal)).days if signal else None,
                              quote_source="https://iss.moex.com/iss/history/engines/stock/markets/bonds/boards/TQCB/securities/"+event["isin"]+".json"))
    return dict(rate_source=rates.get("source"), rules=result, daily_cases=daily)


if __name__ == "__main__":
    fetch_rates()
