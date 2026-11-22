"""Static instrument identity and scheduled cash flows. The calendar does not prove payment."""

from io import BytesIO
import re
from urllib.request import urlopen
from zipfile import ZipFile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

CBR_URL = "https://www.cbr.ru/vfs/registers/rcb/list_reestrcb_20260930.zip"


def cbr_ids(root):
    archive = root / "data/raw/market_cbr_20260930.zip"
    if not archive.exists():
        archive.write_bytes(urlopen(CBR_URL, timeout=60).read())
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    ids = {}
    with (
        ZipFile(archive) as outer,
        ZipFile(BytesIO(outer.read(outer.namelist()[0]))) as excel,
    ):
        shared = [
            "".join(si.itertext())
            for si in ET.parse(excel.open("xl/sharedStrings.xml")).getroot()
        ]
        for _, row in ET.iterparse(
            excel.open("xl/worksheets/sheet1.xml"), events=("end",)
        ):
            if row.tag != ns + "row":
                continue
            record = {}
            for cell in row.iter(ns + "c"):
                value = cell.findtext(ns + "v")
                if cell.get("t") == "s" and value is not None:
                    value = shared[int(value)]
                record[re.sub(r"\d+$", "", cell.attrib["r"])] = value
            if record.get("F") and record.get("G") and len(record["G"]) == 13:
                ids[record["F"]] = record["G"]
            row.clear()
    return ids


def enrich(result, root, special, read, rows):
    ids = cbr_ids(root)
    for r in result["issuers"]:
        if r["inn"] in ids:
            r["ogrn"] = ids[r["inn"]]
            r["ogrn_source"] = CBR_URL

    def fetch(issue):
        isin = issue["isin"]
        path = "securities/" + isin + "/bondization"
        out = []
        fields = {
            "coupons": ("Купон", "coupondate"),
            "amortizations": ("Номинал", "amortdate"),
            "offers": ("Оферта", "offerdate"),
        }
        start = 0
        while True:
            obj = read(path, start=start)
            full_page = False
            for table, (kind, date_col) in fields.items():
                page = rows(obj, table)
                full_page |= len(page) >= 20
                for r in page:
                    day = r[date_col]
                    if day and day != "0000-00-00":
                        out.append(
                            {
                                "date": day,
                                "kind": kind,
                                "value": r.get("value"),
                                "currency": r.get("faceunit"),
                                "percent": r.get("valueprc"),
                                "offer_type": r.get("offertype"),
                            }
                        )
            # ISS pagination is 20 by default for bondization.
            if not full_page:
                break
            start += 20
        unique = {
            (r["date"], r["kind"], r.get("value"), r.get("offer_type")): r for r in out
        }
        issue["schedule"] = sorted(unique.values(), key=lambda r: r["date"])
        issue["schedule_source"] = "https://iss.moex.com/iss/" + path + ".json"
        desc = rows(
            read("securities/" + isin, **{"iss.only": "description"}), "description"
        )
        values = {r["name"]: r["value"] for r in desc}
        issue["first_trade"] = values.get("STARTDATEMOEX")
        issue["initial_face"] = (
            float(values["INITIALFACEVALUE"])
            if values.get("INITIALFACEVALUE")
            else None
        )

    with ThreadPoolExecutor(4) as pool:
        list(
            pool.map(fetch, [r for r in result["issues"] if r["issuer_id"] in special])
        )
