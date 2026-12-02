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

ROOT=Path(__file__).resolve().parents[1]
PUBLIC=ROOT/"frontend/public/data"
PROCESSED=ROOT/"data/processed"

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
        for f in ("cash","debt","profit","revenue"):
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

def rows(evidence,market):
    ids={str(i.get("inn")):i["id"] for i in market["issuers"] if i.get("inn")}
    by_issuer=lambda name: grouped(evidence.get(name,[]),"issuer_id")
    reports,ratings,events,coverage,board,cov=[by_issuer(k) for k in ("reports","ratings","events","coverage","board_events","board_coverage")]
    expanded_coverage=grouped(evidence.get("expanded_coverage",[])+[c for c in evidence.get("coverage",[]) if c.get("scope")=="all_events"],"issuer_id")
    confirmed=defaultdict(list)
    for issuer,records in events.items():
        for event in records:
            recognition=event.get("confirmed_on") or (event["date"] if event.get("published") and event["type"]=="confirmed" else None)
            if event["type"]=="confirmed" and recognition:
                confirmed[issuer].append({**event,"date":recognition,"confirmed_published":max(recognition,event.get("published") or recognition) if event.get("confirmation_source") else max(recognition,available(event) or recognition)})
    data=defaultdict(list)
    with gzip.open(PROCESSED/"market_months.csv.gz","rt",encoding="utf8") as stream:
        for q in csv.DictReader(stream):
            issuer=ids.get(q["inn"],q["issuer_id"])
            data[issuer,q["date"]].append(q)
    previous=defaultdict(lambda:defaultdict(list))
    cutoff=market["retrieved"][:10]
    output=[]
    for (issuer,t),quotes in sorted(data.items()):
        f,r=financial(reports[issuer],t,ratings[issuer])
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
        financial_year=latest_report([item for item in reports[issuer] if item.get("frequency") in ("annual","ttm")],t)
        z=altman(financial_year,financial_year.get("kind"))
        rating_sources=[]
        for agency in sorted({a["agency"] for a in ratings[issuer]}):
            known=[a for a in ratings[issuer] if a["agency"]==agency and available(a)<=t and a["date"]<=t]
            if known:
                rating_sources.append(max(known,key=lambda a:a["date"])["source"])
        row=dict(issuer_id=issuer,date=t,horizon=months(t,6),report_date=r.get("published"),report_period=r.get("period"),
                 report_age_days=(date.fromisoformat(t)-date.fromisoformat(r["period"])).days if r else None,
                 report_source=r.get("source"),rating_sources=rating_sources,z_report=financial_year.get("published"),features=f,z=z["score"],z_version=z["version"])
        for target,elist,covlist,types in [
                ("confirmed",confirmed[issuer],coverage[issuer],{"confirmed"}),
                ("expanded",events[issuer],expanded_coverage[issuer],{"confirmed","technical"}),
                ("board",board[issuer],cov[issuer],None)]:
            row[target]=label(t,elist,covlist,cutoff,types)
            row[target+"_active"]=any(e["date"]<=t and (types is None or e["type"] in types) for e in elist)
            # Never train on a finalized status until its public availability can be established.
            positives=[e for e in elist if t<e["date"]<=row["horizon"] and (types is None or e["type"] in types)]
            coverage_date=row["horizon"]
            if row[target]==0 and target!="board":
                coverage_date=min(c.get("available_from") or cutoff for c in covlist if c["start"]<=t and c["end"]>=row["horizon"])
            row[target+"_available"]=min(((e["date"] if target=="board" else e.get("confirmed_published") or e.get("published") or cutoff) for e in positives),default=coverage_date)
        output.append(row)
    return output
