"""Point-in-time ratios. Missing operands and nonpositive denominators are undefined."""
import math

# name, numerator (or +/- expression), positive denominator, financial-sector exclusion
RATIOS = [
    ("current_ratio", "current_assets", "current_liabilities", True),
    ("quick_ratio", "cash+short_investments+receivables", "current_liabilities", True),
    ("absolute_ratio", "cash+short_investments", "current_liabilities", True),
    ("cash_short_debt", "cash", "short_debt", False),
    ("debt_ebitda", "debt", "ebitda", True),
    ("net_debt_ebitda", "debt-cash", "ebitda", True),
    ("debt_equity", "debt", "equity", False),
    ("equity_assets", "equity", "assets", False),
    ("liabilities_assets", "liabilities", "assets", False),
    ("interest_cover", "ebit", "interest", True),
    ("roa_end", "profit", "assets", False), ("roe_end", "profit", "equity", False),
    ("profit_margin", "profit", "revenue", True), ("ebitda_margin", "ebitda", "revenue", True),
    ("ocf_debt", "ocf", "debt", True),
]
def number(value):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value)

def expression(report, key):
    if "-" in key:
        a,b = (report.get(k) for k in key.split("-"))
        return a-b if number(a) and number(b) else None
    values = [report.get(k) for k in key.split("+")]
    return sum(values) if all(map(number,values)) else None

def ratios(report):
    result = {}
    for name, a,b, exclude in RATIOS:
        x,y = expression(report,a),report.get(b)
        applicable = not (exclude and report.get("kind") == "financial")
        annual = report.get("frequency") in ("annual","ttm")
        if name in ("debt_ebitda","net_debt_ebitda","roa_end","roe_end","ocf_debt") and not annual:
            applicable = False
        result[name] = x/y if applicable and number(x) and number(y) and y>0 else None
    result["fcf"] = expression(report,"ocf-capex")
    return result

ALTMAN = {
    "public_manufacturing": ("Z", [1.2,1.4,3.3,.6,1], [1.81,2.99]),
    "private_manufacturing": ("Z′",[.717,.847,3.107,.420,.998],[1.23,2.90]),
    "non_manufacturing": ("Z″",[6.56,3.26,6.72,1.05],[1.10,2.60]),
}

def altman(r,kind):
    if kind not in ALTMAN:
        return dict(score=None,version=None,zone="Вне области применения",missing=[])
    version,weights,bounds = ALTMAN[kind]
    fields = ["current_assets","current_liabilities","retained_earnings","ebit","assets","liabilities",
              "market_cap" if kind=="public_manufacturing" else "equity"]
    if len(weights)==5:
        fields.append("revenue")
    missing = [k for k in fields if not number(r.get(k))]
    missing.extend(k for k in ("assets","liabilities") if number(r.get(k)) and r[k]<=0)
    if r.get("frequency") not in ("annual","ttm"):
        missing.append("annual_or_ttm")
    if missing:
        return dict(score=None,version=version,zone="Недостаточно данных",missing=missing)
    a = r["assets"]
    x = [(r["current_assets"]-r["current_liabilities"])/a,r["retained_earnings"]/a,
         r["ebit"]/a,r[fields[6]]/r["liabilities"]]
    if len(weights)==5:
        x.append(r["revenue"]/a)
    score = sum(w*f for w,f in zip(weights,x))
    return dict(score=score,version=version,missing=[],zone="Зона риска" if score<bounds[0] else "Устойчивая зона" if score>bounds[1] else "Серая зона")
