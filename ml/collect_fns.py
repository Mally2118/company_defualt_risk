"""Extract directly matching bond issuers from the dated public FNS revenue/expense release."""

import argparse
from datetime import date, datetime
import gzip
from hashlib import sha256
import json
from pathlib import Path
import shutil
import tempfile
from urllib.request import urlopen
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from collect_market import OUT, ROOT, SPECIAL, eligible

SOURCE = "https://file.nalog.ru/opendata/7707329152-revexp/data-20261025-structure-20180110.zip"
PASSPORT = "https://www.nalog.gov.ru/opendata/7707329152-revexp/"
VERSION = "2026-10-25"


def extract(archive):
    with gzip.open(OUT / "market_registry.json.gz", "rt", encoding="utf8") as f:
        inns = {r["emitent_inn"] for r in json.load(f) if eligible(r)}
    found = {}
    raw = []
    with ZipFile(archive) as z:
        for name in z.namelist():
            with z.open(name) as f:
                for document in ET.parse(f).getroot().findall("Документ"):
                    org = document.find("СведНП")
                    amounts = document.find("СведДохРасх")
                    inn = org.attrib["ИННЮЛ"]
                    if inn not in inns:
                        continue
                    period = (
                        datetime.strptime(document.attrib["ДатаСост"], "%d.%m.%Y")
                        .date()
                        .isoformat()
                    )
                    key = (inn, period)
                    record = dict(
                        issuer_id=SPECIAL.get(inn, inn),
                        inn=inn,
                        period=period,
                        published=VERSION,
                        available_from=VERSION,
                        retrieved=date.today().isoformat(),
                        source=SOURCE,
                        disclosure=PASSPORT,
                        unit="млн ₽",
                        standard="РСБУ",
                        frequency="annual",
                        scope="entity",
                        kind="unknown",
                        verification="Открытые данные ФНС, точный ИНН и идентификатор документа",
                        document_id=document.attrib["ИдДок"],
                        income_total=float(amounts.attrib["СумДоход"]) / 1e6,
                        expense_total=float(amounts.attrib["СумРасход"]) / 1e6,
                    )
                    if key in found and (
                        found[key]["income_total"],
                        found[key]["expense_total"],
                    ) != (record["income_total"], record["expense_total"]):
                        raise ValueError("Conflicting documents: " + str(key))
                    found[key] = record
                    raw.append(
                        {
                            "file": name,
                            "document": ET.tostring(document, encoding="unicode"),
                        }
                    )
    with gzip.open(
        ROOT / "data/raw/market_fns_extract.json.gz", "wt", encoding="utf8"
    ) as f:
        json.dump(
            {
                "source": SOURCE,
                "sha256": sha256(archive.read_bytes()).hexdigest(),
                "rows": raw,
            },
            f,
            ensure_ascii=False,
        )
    output = sorted(found.values(), key=lambda r: r["issuer_id"])
    (OUT / "reports_fns.json").write_text(
        json.dumps(output, ensure_ascii=False), encoding="utf8"
    )
    print("Issuer/year records:", len(output))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--archive", type=Path, help="Previously downloaded official XML ZIP"
    )
    args = parser.parse_args()
    if args.archive:
        extract(args.archive)
    else:
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "fns.zip"
            with urlopen(SOURCE, timeout=90) as response, p.open("wb") as f:
                shutil.copyfileobj(response, f)
            extract(p)
