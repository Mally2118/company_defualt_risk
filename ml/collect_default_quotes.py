"""Extend daily ISS history for documented default issues, including delisted securities."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import gzip
import json

from ml.collect_market import OUT, PUBLIC, history

DEST = OUT / "market_default_daily.json.gz"


def collect():
    market=json.loads((PUBLIC/"market.json").read_text(encoding="utf8"))
    evidence=json.loads((PUBLIC/"evidence.json").read_text(encoding="utf8"))
    with gzip.open(OUT/"market_registry.json.gz","rt",encoding="utf8") as stream:
        identifiers={r["isin"]:r["secid"] for r in json.load(stream)}
    cutoff=market["retrieved"][:10]
    jobs={}
    for event in evidence["events"]:
        isin,recognition=event.get("isin"),event.get("confirmed_on")
        if event["type"]=="confirmed" and isin and recognition and recognition<=cutoff:
            jobs[isin]=min(recognition,jobs.get(isin,recognition))

    def series(job):
        isin,end=job
        start=(date.fromisoformat(end)-timedelta(days=390)).isoformat()
        transition="2019-10-14"
        regimes=[("EQOB",start,min(end,"2019-10-13")),("TQCB",max(start,transition),end)]
        quotes=[]
        for board,since,till in regimes:
            if since>till:
                continue
            for q in history(since,identifiers.get(isin,isin),till,board):
                if q.get("NUMTRADES") and q.get("CLOSE") and since<=q["TRADEDATE"]<=till:
                    quotes.append({"isin":isin,"date":q["TRADEDATE"],"board":board,"price":q["CLOSE"],
                                   "yield":q.get("YIELDCLOSE"),"numtrades":q["NUMTRADES"],
                                   "turnover":q.get("VALUE"),"zspread":q.get("ZSPREAD")})
        return isin,quotes

    with ThreadPoolExecutor(4) as pool:
        quotes=dict(pool.map(series,sorted(jobs.items())))
    if jobs and not any(quotes.values()):
        raise ValueError("ISS returned no valid trades")
    temp=DEST.with_suffix(".tmp")
    with gzip.open(temp,"wt",encoding="utf8") as stream:
        json.dump({"cutoff":cutoff,"quotes":quotes},stream,separators=(",",":"))
    temp.replace(DEST)
    print({k:len(v) for k,v in quotes.items()})


if __name__=="__main__":
    collect()
