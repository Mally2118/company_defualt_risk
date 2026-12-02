"""Adaptive paired hinges with forward RSS search, backward deletion and logistic refit."""
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss

def fit_preprocess(rows, names):
    params=[]
    for name in names:
        values=[r[name] for r in rows if r.get(name) is not None]
        if len(values)<4 or len(set(values))<2:
            continue
        lo,q1,mid,q3,hi=np.quantile(values,[.01,.25,.5,.75,.99])
        if hi>lo:
            params.append(dict(name=name,low=float(lo),high=float(hi),median=float(mid),scale=float(q3-q1 or hi-lo)))
    return params

def transform(rows,params):
    if not params:
        return np.empty((len(rows),0))
    raw=np.array([[r.get(p["name"]) for p in params] for r in rows],dtype=float)
    med=np.array([p["median"] for p in params])
    missing=~np.isfinite(raw)
    clipped=np.clip(np.where(missing,med,raw),[p["low"] for p in params],[p["high"] for p in params])
    return np.column_stack(((clipped-med)/[p["scale"] for p in params],missing))

def design(x,terms):
    cols=[np.prod([np.maximum(0,s*(x[:,j]-k)) for j,k,s in term],axis=0) for term in terms]
    return np.column_stack(cols) if cols else np.empty((len(x),0))

def choose_terms(x,y,max_pairs=5):
    """Both reflected hinges share the same parent, interaction degree bounded by 2."""
    design_cols=np.ones((len(y),1))
    terms=[[]]
    used=set()
    for _ in range(max_pairs):
        best=None
        coef=np.linalg.lstsq(design_cols,y,rcond=None)[0]
        residual=y-design_cols@coef
        # Project candidate pairs onto the orthogonal complement of the existing basis.
        u,singular,_=np.linalg.svd(design_cols,full_matrices=False)
        q=u[:,singular>singular[0]*1e-10]
        for parent,term in enumerate(terms):
            if len(term)>=2:
                continue
            value=design_cols[:,parent]
            for j in range(x.shape[1]):
                if any(t[0]==j for t in term):
                    continue
                active=x[value>0,j]
                if len(np.unique(active))<2:
                    continue
                for k in np.unique(np.quantile(active,[.1,.25,.5,.75,.9])):
                    if (parent,j,k) in used:
                        continue
                    a=x[:,j]-k
                    pair=np.column_stack((value*np.maximum(a,0),value*np.maximum(-a,0)))
                    z=pair-q@(q.T@pair)
                    if np.linalg.norm(z)<1e-8:
                        continue
                    gain=np.sum((z@np.linalg.lstsq(z,residual,rcond=1e-8)[0])**2)
                    if gain>1e-7 and (best is None or gain>best[0]+1e-10):
                        best=(gain,parent,j,float(k),pair)
        if best is None:
            break
        _,p,j,k,pair=best
        used.add((p,j,k))
        terms.extend([terms[p]+[[j,k,s]] for s in (1,-1)])
        design_cols=np.column_stack((design_cols,pair))
    return terms[1:]

def train(train_rows,val_rows,cal_rows,names,require_both_groups=False):
    params=fit_preprocess(train_rows,names)
    x=transform(train_rows,params)
    y=np.array([r["y"] for r in train_rows])
    terms=choose_terms(x,y)
    options=[]
    xv=transform(val_rows,params)
    yv=[r["y"] for r in val_rows]
    while terms:
        z=design(x,terms)
        logistic=LogisticRegression(max_iter=1000,random_state=42).fit(z,y)
        loss=log_loss(yv,logistic.predict_proba(design(xv,terms)),labels=[0,1])
        options.append((loss,list(terms),logistic))
        # Delete the least useful function by training RSS, independent of validation.
        def deletion_loss(i):
            reduced=np.column_stack((np.ones(len(y)),np.delete(z,i,axis=1)))
            return np.linalg.norm(y-reduced@np.linalg.lstsq(reduced,y,rcond=None)[0])
        drop=min(range(len(terms)),key=deletion_loss)
        terms=terms[:drop]+terms[drop+1:]
    if not options:
        raise ValueError("На обучении отсутствуют информативные базисные функции")
    _,terms,reg=min(options,key=lambda o:(o[0],len(o[1])))
    used=sorted({j%len(params) for term in terms for j,k,s in term})
    used_names=[params[j]["name"] for j in used]
    def available(row):
        groups={name.startswith("market_") for name in used_names if row.get(name) is not None}
        return groups=={False,True} if require_both_groups else bool(groups)
    cal_rows=[r for r in cal_rows if available(r)]
    if len({r["y"] for r in cal_rows})<2:
        raise ValueError("Недостаточно известных исходов с наблюдаемыми признаками для калибровки.")
    logits=reg.decision_function(design(transform(cal_rows,params),terms)).reshape(-1,1)
    platt=LogisticRegression(random_state=42).fit(logits,[r["y"] for r in cal_rows])
    # The exported feature list contains only predictors actually used by a retained hinge.
    # Keep missingness columns aligned after compacting the original design matrix.
    indices={old:new for new,old in enumerate(used)}
    terms=[[[indices[j%len(params)]+(len(used) if j>=len(params) else 0),k,s] for j,k,s in term] for term in terms]
    params=[params[j] for j in used]
    return dict(preprocess=params,terms=terms,coefficients=reg.coef_[0].tolist(),intercept=float(reg.intercept_[0]),
                calibration=[float(platt.coef_[0,0]),float(platt.intercept_[0])],require_both_groups=require_both_groups)

def probability(model,rows):
    z=design(transform(rows,model["preprocess"]),model["terms"])
    raw=model["intercept"]+z@model["coefficients"]
    a,b=model["calibration"]
    return 1/(1+np.exp(-np.clip(raw*a+b,-700,700)))
