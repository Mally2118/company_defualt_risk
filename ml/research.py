"""Run with python -m ml.research. Frozen, date-based test; no random row split."""
import argparse
import gzip
import hashlib
from datetime import datetime,timezone
import json
from tempfile import NamedTemporaryFile
from collections import Counter
from pathlib import Path
import numpy as np
from sklearn.metrics import (average_precision_score,brier_score_loss,confusion_matrix,
                            precision_recall_curve,precision_recall_fscore_support,roc_auc_score,roc_curve)
from sklearn.calibration import calibration_curve
from ml.observations import TARGETS,rows,ROOT,PUBLIC,PROCESSED
from ml.mars import train,probability,design,transform
from ml.write_reports import write as write_reports
from ml.market_experiment import DAILY_PATH, RATE_PATH, assess

VERSION="mars-6m-v2"
TEST="2025-03-01"
CASES={"samolet","eurotrans"}
DATES=("2022-04-01","2023-08-01",TEST)
LEGAL_VARIANTS=("A","B","C")
LEGACY_MARKET={"market_price","market_yield","market_volume","market_maturity_days",
               "market_volatility_6m",*(f"market_return_{n}m" for n in (1,3,6))}
NEW_FINANCIAL={"cash_assets","ocf_assets","profit_assets","equity_q","equity_y"}

def feature_names(data,target,variant):
    features={k for r in data for k in r["features"]}
    if target=="confirmed":
        return sorted(k for k in features if variant=="C" or k.startswith("market_")==(variant=="B"))
    return sorted(k for k in features if (not k.startswith("market_") and k not in NEW_FINANCIAL)
                  or (variant=="B" and k in LEGACY_MARKET))

def usable(features,names,target,variant):
    present={name.startswith("market_") for name in names if features.get(name) is not None}
    return present=={False,True} if target=="confirmed" and variant=="C" else bool(present)

def dump(path,obj):
    path.parent.mkdir(exist_ok=True,parents=True)
    with NamedTemporaryFile("w",dir=path.parent,suffix=".tmp",encoding="utf8",delete=False) as out:
        tmp=Path(out.name)
        try:
            json.dump(obj,out,ensure_ascii=False,separators=(",",":"),allow_nan=False)
        except Exception:
            out.close()
            tmp.unlink(missing_ok=True)
            raise
    tmp.replace(path)

def split(r,target):
    for label,bound in zip(("train","validation","calibration"),DATES):
        if r["date"]<bound:
            return label if max(r["horizon"],r[target+"_available"])<bound else "gap"
    return "test"

def metrics(y,p,threshold):
    pred=p>=threshold
    pr,rc,f1,_=precision_recall_fscore_support(y,pred,average="binary",zero_division=0)
    fpr,tpr,_=roc_curve(y,p)
    precision,recall,_=precision_recall_curve(y,p)
    obs,mean=calibration_curve(y,p,n_bins=6,strategy="quantile")
    def points(x,y):
        idx=np.unique(np.linspace(0,len(x)-1,min(len(x),150)).astype(int))
        return [[float(x[i]),float(y[i])] for i in idx]
    return dict(roc_auc=float(roc_auc_score(y,p)),pr_auc=float(average_precision_score(y,p)),
                precision=float(pr),recall=float(rc),f1=float(f1),brier=float(brier_score_loss(y,p)),
                confusion=confusion_matrix(y,pred,labels=[0,1]).tolist(),roc=points(fpr,tpr),
                pr=points(recall,precision),calibration=points(mean,obs),threshold=float(threshold))

def experiment(data,target,variant,holdout):
    names=feature_names(data,target,variant)
    sets={k:[] for k in ("train","validation","calibration","test")}
    for r in data:
        part=split(r,target)
        if part not in sets or r[target] is None or (part!="test" and r["issuer_id"] in holdout):
            continue
        if usable(r["features"],names,target,variant):
            sets[part].append(dict(**{k:r["features"].get(k) for k in names},y=r[target],issuer_id=r["issuer_id"]))
    counts={k:dict(n=len(v),positive=sum(r["y"] for r in v),issuers=len(set(r["issuer_id"] for r in v)),
                   default_issuers=len(set(r["issuer_id"] for r in v if r["y"])),
                   no_default_issuers=len(set(r["issuer_id"] for r in v if not r["y"]))) for k,v in sets.items()}
    result=dict(target=target,variant=variant,counts=counts,metrics=None)
    if target=="confirmed":
        stages={"train":"обучение","validation":"настройка","calibration":"калибровка","test":"тест"}
        insufficient=[stages[part] for part,c in counts.items() if min(c["default_issuers"],c["no_default_issuers"])<3]
        if insufficient:
            return dict(**result,reason="Меньше трёх эмитентов каждого класса ("+", ".join(insufficient)+").",
                        status="insufficient_evidence"),None
    if any(c["positive"]==0 or c["positive"]==c["n"] for c in counts.values()):
        return dict(**result,reason="Для временной проверки нужны оба класса в каждом временном отрезке."),None
    try:
        model=train(sets["train"],sets["validation"],sets["calibration"],names,
                    require_both_groups=target=="confirmed" and variant=="C")
    except ValueError as e:
        return dict(**result,reason=str(e)),None
    def predict_part(part):
        selected=[r for r in sets[part] if usable(r,[p["name"] for p in model["preprocess"]],target,variant)]
        return selected,probability(model,selected)
    c,p=predict_part("calibration")
    v=[r["y"] for r in c]
    if len(set(v))<2:
        return dict(**result,reason="Недостаточно наблюдений с признаками модели для калибровки."),None
    # Use F1 threshold from calibration, before seeing test labels.
    pre,rec,thresholds=precision_recall_curve(v,p)
    f=2*pre[:-1]*rec[:-1]/np.maximum(pre[:-1]+rec[:-1],1e-12)
    threshold=thresholds[np.argmax(f)]
    t,p=predict_part("test")
    y=np.array([r["y"] for r in t])
    if len(set(y))<2:
        return dict(**result,reason="Для тестовой выборки недостаточно известных исходов."),None
    result["metrics"]=metrics(y,p,threshold)
    baseline=np.mean([r["y"] for r in sets["train"]])
    result["metrics"]["baseline_brier"]=float(np.mean((y-baseline)**2))
    result["metrics"]["prevalence"]=float(np.mean(y))
    # Permute only held-out features. This measures predictive sensitivity, not causation.
    rng=np.random.default_rng(42)
    result["importance"]={}
    for pinfo in model["preprocess"]:
        name=pinfo["name"]
        shuffled=rng.permutation([r.get(name) for r in t])
        perturbed=[{**r,name:value} for r,value in zip(t,shuffled)]
        result["importance"][name]=float(brier_score_loss(y,probability(model,perturbed))-result["metrics"]["brier"])
    params=model["preprocess"]
    basis=design(transform(t,params),model["terms"])
    contributions=basis*np.array(model["coefficients"])*model["calibration"][0]
    importance=[]
    for index,term in enumerate(model["terms"]):
        features=[("Пропуск · " if j>=len(params) else "")+params[j%len(params)]["name"] for j,k,s in term]
        importance.append(dict(index=index,features=features,mean_abs_logit=float(np.mean(np.abs(contributions[:,index])))))
    result["basis_importance"]=sorted(importance,key=lambda v:-v["mean_abs_logit"])
    seen=set(r["issuer_id"] for part in ("train","validation","calibration") for r in sets[part])
    mask=np.array([r["issuer_id"] not in seen for r in t])
    result["unseen"]=dict(n=int(mask.sum()),positive=int(y[mask].sum()),
                          metrics=metrics(y[mask],p[mask],threshold) if len(set(y[mask]))==2 else None)
    model.update(version=VERSION,target=target,variant=variant,usable_from=TEST)
    return result,model

def run(holdout=CASES):
    evidence=json.loads((PUBLIC/"evidence.json").read_text(encoding="utf8"))
    market=json.loads((PUBLIC/"market.json").read_text(encoding="utf8"))
    archive=PROCESSED/"financial_panel.jsonl.gz"
    if archive.exists():
        identities={(r["issuer_id"],r["period"],r["source"]) for r in evidence["reports"]}
        with gzip.open(archive,"rt",encoding="utf8") as stream:
            for line in stream:
                r=json.loads(line)
                if (r["issuer_id"],r["period"],r["source"]) not in identities:
                    evidence["reports"].append(r)
    inputs=[PUBLIC/"market.json",PUBLIC/"evidence.json",PROCESSED/"market_months.csv.gz"]
    if archive.exists():
        inputs.append(archive)
    inputs.extend(path for path in (RATE_PATH,DAILY_PATH) if path.exists())
    def digest(path):
        read=gzip.open if path.suffix==".gz" else open
        with read(path,"rb") as stream:
            return hashlib.file_digest(stream,"sha256").hexdigest()
    manifest={p.relative_to(ROOT).as_posix():digest(p) for p in inputs}
    code={f:digest(ROOT/"ml"/f) for f in ("research.py","mars.py","features.py","observations.py","market_features.py","market_experiment.py")}
    run_hash=hashlib.sha256(json.dumps([manifest,code,sorted(holdout)],sort_keys=True).encode()).hexdigest()
    version=VERSION+"-"+run_hash[:12]
    created=datetime.now(timezone.utc).isoformat(timespec="seconds")
    data=rows(evidence,market)
    PROCESSED.mkdir(exist_ok=True,parents=True)
    with gzip.open(PROCESSED/"issuer_observations.jsonl.gz","wt",encoding="utf8") as f:
        for r in data:
            f.write(json.dumps(r,ensure_ascii=False,allow_nan=False)+"\n")
    counts=dict(observations=len(data),issuers=len(set(r["issuer_id"] for r in data)))
    for t in TARGETS:
        counts[t]={str(key):value for key,value in Counter(r[t] for r in data).items()}
    result=dict(version=version,run_hash=run_hash,generated_at=created,data_hashes=manifest,code_hashes=code,status="Исследовательская проверка",reason="Покрытие юридических дефолтов неполно. Отсутствие записи в реестре не даёт отрицательной метки.",
                models={},proxyModels={},experiments=[],predictions=[],stress=[],counts=counts,excluded=sorted(holdout))
    for target in ("confirmed","expanded","board"):
        for variant in LEGAL_VARIANTS if target=="confirmed" else ("A","B"):
            exp,model=experiment(data,target,variant,holdout)
            result["experiments"].append(exp)
            if model:
                group={"board":"proxyModels","confirmed":"models","expanded":"expandedModels"}[target]
                model.update(version=version,run_hash=run_hash,generated_at=created)
                result.setdefault(group,{})[variant]=model
    # No pooling of raw Z, Z' and Z'' across versions.
    result["altman"]=[]
    for v in ("Z","Z′","Z″"):
        test=[r for r in data if r["date"]>=TEST and r["z_version"]==v and r["z"] is not None and r["confirmed"] is not None]
        labels=[r["confirmed"] for r in test]
        auc=roc_auc_score(labels,[-r["z"] for r in test]) if len(set(labels))==2 else None
        result["altman"].append(dict(version=v,n=len(test),positive=sum(labels),roc_auc=auc))
    result["pairedMars"]=[]
    for target,key in (("confirmed","models"),("expanded","expandedModels"),("board","proxyModels")):
        pair=result.get(key,{})
        if not set(LEGAL_VARIANTS if target=="confirmed" else ("A","B"))<=pair.keys():
            continue
        sample=[r for r in data if r["date"]>=TEST and r[target] is not None and
                all(usable(r["features"],[p["name"] for p in m["preprocess"]],target,variant)
                    for variant,m in pair.items())]
        y=[r[target] for r in sample]
        comp=dict(target=target,n=len(y),positive=sum(y),issuers=len({r["issuer_id"] for r in sample}))
        for variant,m in pair.items():
            exp=next(e for e in result["experiments"] if e["variant"]==variant and e["target"]==target)
            pred=probability(m,[r["features"] for r in sample]) if sample else []
            comp[variant]=metrics(y,pred,exp["metrics"]["threshold"]) if len(set(y))==2 else None
        result["pairedMars"].append(comp)
    result["pairedAltman"]=[]
    for target,group in (("confirmed","models"),("board","proxyModels")):
        variant=next((v for v in ("C","B","A") if v in result[group]),None)
        if not variant:
            continue
        comparator=result[group][variant]
        for v in ("Z","Z′","Z″"):
            sample=[r for r in data if r["date"]>=TEST and r["z_version"]==v and r["z"] is not None and r[target] is not None
                    and usable(r["features"],[p["name"] for p in comparator["preprocess"]],target,variant)]
            y=[r[target] for r in sample]
            result["pairedAltman"].append(dict(target=target,variant=variant,version=v,n=len(sample),positive=sum(y),
                 issuers=len({r["issuer_id"] for r in sample}),
                 z_auc=float(roc_auc_score(y,[-r["z"] for r in sample])) if len(set(y))==2 else None,
                 mars_auc=float(roc_auc_score(y,probability(comparator,[r["features"] for r in sample]))) if len(set(y))==2 else None))
    catalog={r["id"] for r in market["issuers"]}
    for r in data:
        if r["date"]<TEST or r["issuer_id"] not in catalog:
            continue
        x=r["features"]
        for target,group in (("confirmed","models"),("board","proxyModels")):
            ordered=LEGAL_VARIANTS if target=="confirmed" else ("A","B")
            variants=dict.fromkeys(ordered)
            for variant,m in result[group].items():
                if not r[target+"_active"] and usable(x,[p["name"] for p in m["preprocess"]],target,variant):
                    variants[variant]=float(probability(m,[x])[0])
            preferred=next((v for v in reversed(ordered) if variants[v] is not None),None)
            model=result[group].get(preferred)
            score=variants.get(preferred)
            point=dict(issuer_id=r["issuer_id"],date=r["date"],horizon=r["horizon"],target=target,pd=score,variants=variants,selected_variant=preferred,
                       outcome=r[target],model=version+"-"+target+"-"+(model["variant"] if model else "—"),
                       features={k:v for k,v in x.items() if v is not None},report_date=r["report_date"],
                       report_period=r["report_period"],report_age_days=r["report_age_days"],sources=list(filter(None,[r["report_source"],*r["rating_sources"],"https://iss.moex.com/iss/history/engines/stock/markets/bonds/boards/TQCB/securities.json?date="+r["date"]])),
                       ratings=r["ratings"],z=r["z"],z_version=r["z_version"],
                       daily_features=r.get("daily_features",{}),
                       technical_outcome=r["technical"],market_stress_outcome=r["market_stress"],
                       validation="Временная тестовая выборка" if score is not None else "Расчёт недоступен")
            if score is not None:
                result["predictions"].append(point)
            if r["issuer_id"] in CASES:
                result["stress"].append(point)
    result["priceExperiment"]=assess(data,evidence,TEST)
    result["legalEvents"]=[{k:e.get(k) for k in ("issuer_id","issuer_name","isin","date","confirmed_on",
                           "confirmed_published","cured_on","source","confirmation_source")}
                           for e in evidence["events"] if e["type"]=="confirmed" and e.get("confirmed_on")]
    write_reports(ROOT,result)
    dump(PUBLIC/"research.json",result)
    dump(ROOT/"models/artifacts/models.json",{k:result[k] for k in ("version","run_hash","generated_at","data_hashes","code_hashes","models","proxyModels")})
    print(json.dumps({"counts":counts,"metrics":[[e["target"],e["variant"],e["metrics"] and e["metrics"]["roc_auc"]] for e in result["experiments"]]},indent=2))

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--include-case-issuers",action="store_true",help="Allow the two case issuers into training")
    run(set() if parser.parse_args().include_case_issuers else CASES)
