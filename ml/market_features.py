"""ISS close-price features. Returns are price changes, in percent, excluding cash flows."""
from bisect import bisect_right
from collections import defaultdict
from datetime import date, timedelta
from math import isfinite, log, sqrt
from statistics import median, stdev


def numeric(value):
    if value is None or value == "":
        return None
    result = float(value)
    return result if isfinite(result) else None


def index_history(market):
    quotes = defaultdict(dict)
    for q in market["quotes"]:
        if q.get("board") in ("EQOB","TQCB") and q.get("numtrades") and (q.get("price") or 0) > 0:
            quotes[q["isin"]][date.fromisoformat(q["date"])] = q
    daily = {isin: (sorted(series), series) for isin, series in quotes.items()}
    actions = {i["isin"]: sorted(date.fromisoformat(a["date"]) for a in i["schedule"]
                                 if a["kind"] == "Номинал")
               for i in market["issues"] if "schedule" in i}
    return daily, actions


def compatible(start, end, actions):
    return bisect_right(actions, start) == bisect_right(actions, end)


def recent(days, goal, tolerance):
    stop = bisect_right(days, goal)
    if stop and (goal - days[stop - 1]).days <= tolerance:
        return days[stop - 1]
    return None


def issue_features(t, quote, history, daily, actions):
    price = numeric(quote["price"])
    f = {"min_price": price, "max_yield": numeric(quote["yield"])}
    for threshold in (90, 80, 70, 60, 50):
        f[f"price_below_{threshold}"] = float(price < threshold) if price is not None else None
    days, series = daily
    last = recent(days, t, 7)
    # The current cross-section always uses the same archived session.
    # Daily movements end at its latest observed trade, with separate staleness.
    if last:
        f["quote_age_days"] = (t - last).days
        latest = series[last]
    else:
        latest = quote
    f["zspread"] = numeric(latest.get("zspread"))
    f["trades"] = numeric(quote.get("numtrades"))
    f["turnover"] = numeric(quote.get("turnover"))
    for n in (7, 30, 90, 180):
        goal = (last or t) - timedelta(days=n)
        prior = recent(days, goal, 7) if last else None
        a = series[prior] if prior else None
        if a is None and n != 7:
            # The broad panel has one trading session per month.
            prior = recent(list(history), t - timedelta(days=n), 10)
            a = history.get(prior)
        then = numeric(a["price"]) if a else None
        comparable = prior and compatible(prior, t, actions)
        current = numeric(latest["price"])
        if comparable and current is not None and then is not None and then > 0:
            f[f"return_{n}d"] = (current / then - 1) * 100
        if a and n in (30, 90):
            for key, name in (("yield", "yield_change"), ("zspread", "spread_change")):
                before, after = numeric(a.get(key)), numeric(latest.get(key))
                # Do not compare yield observations across a scheduled principal payment.
                if comparable and before is not None and after is not None:
                    f[f"{name}_{n}d"] = after - before
    for n in (30, 90, 180):
        start = t - timedelta(days=n)
        back = [(d, numeric(series[d]["price"])) for d in days[bisect_right(days, start):bisect_right(days, t)]]
        if n == 30:
            if len(back) < 10:
                continue
            changes = [log(b/a) for (d,a),(e,b) in zip(back, back[1:])
                       if (e-d).days <= 5 and compatible(d, e, actions)]
            if len(changes) >= 9:
                f["volatility_daily_30d"] = stdev(changes) * sqrt(252)
                f["large_down_sessions_30d"] = sum(x <= log(.97) for x in changes)
            continue
        if len(back) < n // 4:
            back = [(d, numeric(q["price"])) for d, q in history.items() if d > start]
            back.append((t, price))
        if len(back) >= n // 30 and compatible(start, t, actions):
            peak = 0
            worst = 0
            for d, value in back:
                if value is None or value <= 0:
                    continue
                peak = max(peak, value)
                worst = min(worst, (value / peak - 1) * 100)
            if peak:
                f[f"drawdown_{n}d"] = worst
                f[f"below_peak_{n}d"] = (price / peak - 1) * 100 if price is not None else None
    return f


def compare_peers(rows):
    """Same-session issuer medians against similar remaining terms; no rating backfill."""
    groups=defaultdict(list)
    for r in rows:
        maturity=r["features"].get("market_maturity_days")
        if maturity is not None:
            bucket=bisect_right((365,1095,1825),maturity)
            groups[r["date"],bucket].append(r)
    for peers in groups.values():
        for field in ("price","return_90d","yield_change_30d"):
            key="market_"+field
            known=sorted((r["features"][key],r["issuer_id"]) for r in peers if r["features"].get(key) is not None)
            n=len(known)-1
            if n<10:
                continue
            # Median excluding this issuer without repeatedly scanning the full group.
            medians=(n//2,) if n%2 else (n//2-1,n//2)
            ranks={issuer:i for i,(_,issuer) in enumerate(known)}
            for r in peers:
                rank=ranks.get(r["issuer_id"])
                if rank is not None:
                    mid=sum(known[j+(j>=rank)][0] for j in medians)/len(medians)
                    r["features"][key+"_vs_peers"]=known[rank][0]-mid


def aggregate(metrics):
    metrics=list(metrics)
    columns = defaultdict(list)
    for item in metrics:
        for key, value in item.items():
            if value is not None:
                columns[key].append(value)
    result = {}
    for key, values in columns.items():
        if key.startswith("price_below_"):
            result[key] = sum(values) / len(values)
        elif key == "max_yield":
            result[key] = max(values)
        elif key == "min_price" or key.startswith(("drawdown_", "below_peak_")):
            result[key] = min(values)
        else:
            result[key] = median(values)
    if "min_price" in result:
        result["discount_to_par"] = 100 - result["min_price"]
    for n in (30, 90):
        values = columns[f"return_{n}d"]
        if values:
            result[f"worst_return_{n}d"] = min(values)
            result[f"price_drop_{n}d"] = float(min(values) <= -30)
    for key, source, threshold in (("yield_spike", "yield_change_30d", 5),
                                   ("spread_widening", "spread_change_30d", 300)):
        if columns[source]:
            result[key] = float(max(columns[source]) >= threshold)
    weighted = [(m["trades"], m["min_price"]) for m in metrics
                if m.get("trades") and m["min_price"] is not None]
    if weighted:
        result["trades_weighted_price"] = sum(w*p for w,p in weighted) / sum(w for w,_ in weighted)
    return {"market_" + key: value for key, value in result.items()}
