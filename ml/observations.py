import calendar
import csv
import gzip
import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from statistics import median, stdev
from math import log, sqrt
from ml.features import ratios, number, altman
from ml.market_features import aggregate, compare_peers, index_history, issue_features

ROOT=Path(__file__).resolve().parents[1]
PUBLIC=ROOT/"frontend/public/data"
PROCESSED=ROOT/"data/processed"
TARGETS=("confirmed","technical","expanded","board","market_stress")

def months(d,n):
    d=date.fromisoformat(d)
    y,m=divmod(d.year*12+d.month-1+n,12)
    return date(y,m+1,min(d.day,calendar.monthrange(y,m+1)[1])).isoformat()

def grouped(items,key):
    result=defaultdict(list)
    for item in items:
        result[item[key]].append(item)
    return result

def label(t,events,coverage,cutoff,types=None):
    """Incident event, at-risk at t. All accepted horizons have matured."""
    horizon=months(t,6)
    relevant=sorted(e["date"] for e in events if types is None or e["type"] in types)
    if relevant and relevant[0]<=t:
        return None
    if horizon>cutoff:
        return None
    if any(t<d<=horizon for d in relevant):
        return 1
    if any(c["start"]<=t and c["end"]>=horizon for c in coverage):
        return 0
    return None

def available(record):
    """Use the later of formal publication and actual public availability."""
    day=record.get("published") or record.get("date")
    return max(day,record.get("available_from") or day) if day else None

def latest_report(reports,t):
    known=[r for r in reports if r.get("standard") != "ФНС · доходы и расходы"
           and r.get("published") and r["period"]<=r["published"] and available(r)<=t]
    return max(known,key=lambda r:(r["period"],r.get("scope")=="group",r["published"]),default={})

def financial(reports,t,ratings):
    r=latest_report(reports,t)
    result=ratios(r)
    for n,key in [(3,"q"),(12,"y")]:
        previous_period=months(r["period"],-n) if r else None
        if r:
            end=date.fromisoformat(r["period"])
            if end.day==calendar.monthrange(end.year,end.month)[1]:
                old=date.fromisoformat(previous_period)
                previous_period=old.replace(day=calendar.monthrange(old.year,old.month)[1]).isoformat()
        match=[p for p in reports if r and p["period"]==previous_period
               and p.get("published") and available(p)<=t and
               all(p.get(k)==r.get(k) for k in ("standard","scope","frequency","unit"))]
        prev=max(match,key=lambda p:p["published"],default={})
        for f in ("cash","debt","profit","revenue","equity"):
            x,y=r.get(f),prev.get(f)
            result[f+"_"+key]=(x-y)/abs(y) if number(x) and number(y) and y!=0 and (n==12 or r.get("frequency")=="quarter") else None
    # Single national scale. Do not assign a missing rating the lowest grade.
    scale=["ruD","ruC","ruCC","ruCCC","ruB-","ruB","ruB+","ruBB-","ruBB","ruBB+",
           "ruBBB-","ruBBB","ruBBB+","ruA-","ruA","ruA+","ruAA-","ruAA","ruAA+","ruAAA"]
    agency=[a for a in ratings if a["agency"]=="Эксперт РА" and available(a)<=t and a["date"]<=t]
    def rank(at):
        recent=max((a for a in agency if a["date"]<=at and available(a)<=at),key=lambda a:a["date"],default={})
        return scale.index(recent["rating"]) if recent.get("rating") in scale else None
    result["ra_rank"]=rank(t)
    for n in (3,6,12):
        old=rank(months(t,-n))
        result[f"ra_change_{n}"]=rank(t)-old if old is not None and rank(t) is not None else None
    nkr_scale=["D.ru","C.ru","CC.ru","CCC.ru","B-.ru","B.ru","B+.ru","BB-.ru","BB.ru","BB+.ru",
               "BBB-.ru","BBB.ru","BBB+.ru","A-.ru","A.ru","A+.ru","AA-.ru","AA.ru","AA+.ru","AAA.ru"]
    nkr=sorted((a for a in ratings if a["agency"]=="НКР" and available(a)<=t and a["date"]<=t),key=lambda a:a["date"])
    def nkr_rank(at):
        prev=next((a for a in reversed(nkr) if a["date"]<=at and available(a)<=at),{})
        return nkr_scale.index(prev["rating"]) if prev.get("rating") in nkr_scale else None
    result["nkr_rank"]=nkr_rank(t)
    for n in (3,6,12):
        prev=nkr_rank(months(t,-n))
        result[f"nkr_change_{n}"]=result["nkr_rank"]-prev if prev is not None and result["nkr_rank"] is not None else None
    return result,r

def legal_records(events):
    confirmed=[]
    for event in events:
        day=event.get("confirmed_on")
        published=event.get("confirmed_published") or available(event)
        if event["type"]=="confirmed" and day and published:
            confirmed.append({**event,"date":day,"onset":event["date"],
                              "confirmed_published":max(day,published,available(event) or published)})
    first=min((e["date"] for e in confirmed),default=None)
    known_onsets={(e.get("isin"),e["onset"]) for e in confirmed}
    ambiguous=min((e["date"] for e in events if e["type"]=="confirmed"
                   and (e.get("isin"),e["date"]) not in known_onsets
                   and (first is None or e["date"]<first)),default=None)
    return confirmed,ambiguous

def legal_label(t, dated, ambiguous, coverage, cutoff):
    value=label(t,dated,coverage,cutoff,{"confirmed"})
    horizon=months(t,6)
    if ambiguous and ambiguous<=horizon:
        # If both bounds of the possible first-event date lie in the same window,
        # the binary result is known even if the exact first day is unresolved.
        return 1 if value==1 and t<ambiguous else None
    return value

def market_outcomes(series, cutoff):
    """Observed monthly crossing below 70%. Require every forward slot for zero."""
    for index,row in enumerate(series):
        t,horizon=row["date"],row["horizon"]
        row.update(market_stress=None,market_stress_available=horizon)
        current=row["features"].get("market_min_price")
        if horizon>cutoff or current is None or current<70:
            continue
        forward=[p for p in series[index+1:index+8] if t<p["date"]<=horizon
                 and p["features"].get("market_min_price") is not None]
        events=[p["date"] for p in forward if p["features"]["market_min_price"]<70]
        if events:
            row.update(market_stress=1,market_stress_available=events[0])
        elif len({p["date"][:7] for p in forward if p["date"][:7]!=t[:7]})==6:
            row["market_stress"]=0

def rows(evidence,market):
    ids={str(i.get("inn")):i["id"] for i in market["issuers"] if i.get("inn")}
    by_issuer=lambda name: grouped(evidence.get(name,[]),"issuer_id")
    reports,ratings,events,coverage,board,cov=[by_issuer(k) for k in ("reports","ratings","events","coverage","board_events","board_coverage")]
    expanded_coverage=grouped(evidence.get("expanded_coverage",[])+[c for c in evidence.get("coverage",[]) if c.get("scope")=="all_events"],"issuer_id")
    legal={issuer:legal_records(records) for issuer,records in events.items()}
    data=defaultdict(list)
    with gzip.open(PROCESSED/"market_months.csv.gz","rt",encoding="utf8") as stream:
        for q in csv.DictReader(stream):
            issuer=ids.get(q["inn"],q["issuer_id"])
            data[issuer,q["date"]].append(q)
    previous=defaultdict(lambda:defaultdict(list))
    monthly=defaultdict(dict)
    daily,actions=index_history(market)
    cutoff=market["retrieved"][:10]
    output=[]
    for (issuer,t),quotes in sorted(data.items()):
        f,r=financial(reports[issuer],t,ratings[issuer])
        for k in ("cash","ocf","profit"):
            value,assets=r.get(k),r.get("assets")
            f[k+"_assets"]=value/assets if number(value) and number(assets) and assets>0 else None
        for k in ("price","yield","volume"):
            values=[float(q[k]) for q in quotes if q[k] not in (None,"")]
            f["market_"+k]=median(values) if values else None
        changes={n:[] for n in (1,3,6)}
        durations=[]
        volatilities=[]
        for q in quotes:
            if q.get("maturity") and q["maturity"]>t:
                durations.append((date.fromisoformat(q["maturity"])-date.fromisoformat(t)).days)
            if not q["price"]:
                continue
            history=previous[issuer][q["isin"]]
            for n in changes:
                goal=date.fromisoformat(months(t,-n))
                closest=min(history,key=lambda h:abs((h[0]-goal).days),default=None)
                if closest and abs((closest[0]-goal).days)<=7 and closest[1]>0:
                    changes[n].append(float(q["price"])/closest[1]-1)
            history.append((date.fromisoformat(t),float(q["price"])))
            previous[issuer][q["isin"]]=history[-8:]
            trailing=history[-7:]
            # Six contiguous calendar-month returns on the same issue.
            if len(trailing)==7 and all(p>0 for day,p in trailing):
                pairs=list(zip(trailing,trailing[1:]))
                if all((b.year-a.year)*12+b.month-a.month==1 for (a,p),(b,v) in pairs):
                    volatilities.append(stdev(log(v/p) for (a,p),(b,v) in pairs)*sqrt(12))
        for n,values in changes.items():
            f[f"market_return_{n}m"]=median(values) if values else None
        f["market_volatility_6m"]=median(volatilities) if volatilities else None
        f["market_maturity_days"]=median(durations) if durations else None
        measures=[]
        dt=date.fromisoformat(t)
        for q in quotes:
            isin=q["isin"]
            history=monthly[issuer,isin]
            # Daily coverage was selected for the case study. Keep the training panel
            # homogeneous and export the daily enhancements only for those held-out charts.
            measures.append(issue_features(dt,q,history,([],{}),actions.get(isin,[])))
            if q["price"]:
                history[dt]=q
                if len(history)>8:
                    del history[next(iter(history))]
        f.update(aggregate(measures))
        financial_year=latest_report([item for item in reports[issuer] if item.get("frequency") in ("annual","ttm")],t)
        z=altman(financial_year,financial_year.get("kind"))
        rating_sources=[]
        rating_snapshot=[]
        for agency in sorted({a["agency"] for a in ratings[issuer]}):
            known=[a for a in ratings[issuer] if a["agency"]==agency and available(a)<=t and a["date"]<=t]
            if known:
                rating=max(known,key=lambda a:a["date"])
                rating_sources.append(rating["source"])
                rating_snapshot.append({k:rating.get(k) for k in ("agency","rating","date","source")})
        row=dict(issuer_id=issuer,date=t,horizon=months(t,6),report_date=available(r),report_period=r.get("period"),
                 report_age_days=(date.fromisoformat(t)-date.fromisoformat(r["period"])).days if r else None,
                 report_source=r.get("source"),rating_sources=rating_sources,ratings=rating_snapshot,
                 z_report=financial_year.get("published"),features=f,z=z["score"],z_version=z["version"])
        if issuer in ("samolet","eurotrans"):
            extra=aggregate(issue_features(dt,q,{},daily.get(q["isin"],([],{})),actions.get(q["isin"],[]))
                            for q in quotes if q["isin"] in daily)
            row["daily_features"]=extra
        dated,ambiguous=legal.get(issuer,([],None))
        for target,elist,covlist,types in [
                ("confirmed",dated,coverage[issuer],{"confirmed"}),
                ("technical",events[issuer],expanded_coverage[issuer],{"technical"}),
                ("expanded",events[issuer],expanded_coverage[issuer],{"confirmed","technical"}),
                ("board",board[issuer],cov[issuer],None)]:
            row[target]=(legal_label(t,elist,ambiguous,covlist,cutoff) if target=="confirmed"
                         else label(t,elist,covlist,cutoff,types))
            row[target+"_active"]=any(e["date"]<=t and (types is None or e["type"] in types) for e in elist)
            # Never train on a finalized status until its public availability can be established.
            positives=[e for e in elist if t<e["date"]<=row["horizon"] and (types is None or e["type"] in types)]
            coverage_date=row["horizon"]
            if row[target]==0 and target!="board":
                coverage_date=min(c.get("available_from") or cutoff for c in covlist if c["start"]<=t and c["end"]>=row["horizon"])
            first=min(positives,key=lambda e:e["date"],default=None)
            row[target+"_available"]=(first["date"] if target=="board" else first.get("confirmed_published") or available(first) or cutoff) if first else coverage_date
        output.append(row)
    compare_peers(output)
    for series in grouped(output,"issuer_id").values():
        market_outcomes(series,cutoff)
    return output
