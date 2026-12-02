"""Merge verified offline CSV extracts. Input is a normalized UTF-8 table per entity."""
import csv
import math
from datetime import date
from urllib.parse import urlsplit

SCHEMA = {
    "reports": ("issuer_id", "period", "published", "scope", "standard", "frequency", "unit"),
    "ratings": ("issuer_id", "date", "published", "agency", "rating"),
    "events": ("issuer_id", "date", "published", "type", "description"),
    "coverage": ("issuer_id", "start", "end", "available_from"),
}
NUMERIC = set("assets current_assets current_liabilities cash short_investments receivables inventory short_debt debt equity liabilities ebit ebitda interest profit revenue ocf capex retained_earnings market_cap".split())
DATES = set("start end period date published retrieved available_from confirmed_on confirmed_published cured_on".split())


def merge_imports(snapshot, folder):
    for name, keys in SCHEMA.items():
        path = folder / (name + ".csv")
        if not path.is_file():
            continue
        required = set((*keys, "source", "retrieved", "verification"))
        with path.open(encoding="utf-8-sig", newline="") as stream:
            dialect = csv.Sniffer().sniff(stream.read(8192), delimiters=",;\t")
            stream.seek(0)
            reader = csv.DictReader(stream, dialect=dialect)
            if required.difference(reader.fieldnames or []):
                raise ValueError(f"{path}: отсутствуют обязательные колонки {required-set(reader.fieldnames or [])}")
            existing = {tuple(r.get(k) for k in keys) + (r.get("source"),) for r in snapshot[name]}
            for n, raw in enumerate(reader, 2):
                row = {k: v.strip() for k, v in raw.items() if isinstance(v, str) and v.strip()}
                if required.difference(row):
                    raise ValueError(f"{path}:{n} — пустые обязательные поля")
                if urlsplit(row["source"]).scheme not in {"http", "https"}:
                    raise ValueError(f"{path}:{n} — требуется URL документа")
                for field in DATES.intersection(row):
                    date.fromisoformat(row[field])
                for field in NUMERIC.intersection(row):
                    row[field] = float(row[field].replace(" ", "").replace(",", "."))
                    if not math.isfinite(row[field]):
                        raise ValueError(f"{path}:{n} — неверное значение {field}")
                if name == "coverage" and not row["start"] <= row["end"] <= row["available_from"]:
                    raise ValueError(f"{path}:{n} — проверьте границы подтверждённого покрытия")
                if name == "reports" and row["period"] > row["published"]:
                    raise ValueError(f"{path}:{n} — публикация раньше конца периода")
                if name == "events" and row["type"] not in {"confirmed","technical","cured","other"}:
                    raise ValueError(f"{path}:{n} — неизвестная категория события")
                if name == "events" and row.get("confirmed_on") and not (
                        row["date"] <= row["confirmed_on"] <= (row.get("confirmed_published") or row["published"])):
                    raise ValueError(f"{path}:{n} — проверьте дату дефолта и публикацию подтверждения")
                row.setdefault("available_from", row.get("published"))
                identity = tuple(row[k] for k in keys) + (row["source"],)
                if identity not in existing:
                    snapshot[name].append(row)
                    existing.add(identity)

