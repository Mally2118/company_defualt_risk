"""Collect dated national-scale issuer rating actions from NCR's public issuer cards."""

import gzip
import html
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

from collect_market import ROOT, SPECIAL, OUT

BASE = "https://www.ratings.ru"
LIST_URL = BASE + "/ratings/issuers/"
RAW = ROOT / "data/raw/market_nkr"
TODAY = date.today().isoformat()


def get(url):
    for retry in range(3):
        try:
            with urlopen(url, timeout=16) as resp:
                return resp.read().decode()
        except HTTPError:
            raise
        except OSError:
            if retry == 2:
                raise
            time.sleep(1 + retry)


def clean(s):
    return " ".join(html.unescape(re.sub("<.*?>", " ", s, flags=re.S)).split())


def card(path):
    slug = path.strip("/").split("/")[-1]
    archive = RAW / (slug + ".json")
    if archive.exists():
        return json.loads(archive.read_text(encoding="utf8"))
    url = BASE + path
    t = get(url)
    identity = re.search(r">ИНН</span>\s*<span[^>]*>\s*(\d{10})\s*</span>", t)
    records = []
    if identity:
        inn = identity.group(1)
        pattern = r'class="rate-item__rating"[^>]*>(.*?)</p>.*?<a href="([^"]+)" class="rate-item__title"[^>]*>(.*?)</a>.*?class="rate-item__date"[^>]*>(.*?)</p>'
        for grade, release, title, day in re.findall(pattern, t, re.S):
            grade, title, day = map(clean, (grade, title, day))
            published = datetime.strptime(day, "%d.%m.%Y").date().isoformat()
            if (
                published > TODAY
                or "esg" in title.lower()
                or "облигац" in title.lower()
            ):
                continue
            withdrawn = "отозва" in title.lower()
            if not withdrawn and not re.fullmatch(
                r"(?:AAA|AA|A|BBB|BB|B|CCC|CC|C|D)(?:[+-])?\.ru", grade
            ):
                continue
            outlook = None
            for token, name in [
                ("стабильн", "Стабильный"),
                ("позитивн", "Позитивный"),
                ("негативн", "Негативный"),
                ("неопредел", "Неопределённый"),
            ]:
                if token in title.lower():
                    outlook = name
            records.append(
                dict(
                    issuer_id=SPECIAL.get(inn, inn),
                    inn=inn,
                    agency="НКР",
                    rating=None if withdrawn else grade,
                    outlook=None if withdrawn else outlook,
                    date=published,
                    published=published,
                    available_from=published,
                    period=None,
                    status="Отозван" if withdrawn else "Опубликован",
                    scope="Рейтинг эмитента",
                    source=BASE + release,
                    card=url,
                    retrieved=TODAY,
                    verification="Карточка эмитента НКР, совпадение по ИНН",
                )
            )
    archive.write_text(json.dumps(records, ensure_ascii=False), encoding="utf8")
    return records


def main():
    RAW.mkdir(exist_ok=True)
    index = get(LIST_URL)
    paths = sorted(set(re.findall('href="(/ratings/issuers/[^"/]+/)"', index)))
    if not paths:
        raise ValueError("No issuer cards on NCR's public list")
    records = []
    gaps = []

    def safe(path):
        try:
            return card(path)
        except (OSError, ValueError) as e:
            gaps.append({"url": BASE + path, "reason": str(e)})
            return []

    with ThreadPoolExecutor(4) as pool:
        for batch in pool.map(safe, paths):
            records.extend(batch)
    records = sorted(
        {(r["inn"], r["date"], r["source"]): r for r in records}.values(),
        key=lambda r: (r["issuer_id"], r["date"]),
    )
    (OUT / "ratings_nkr.json").write_text(
        json.dumps(records, ensure_ascii=False), encoding="utf8"
    )
    (RAW / "_registry.json").write_text(
        json.dumps(
            {
                "list_url": LIST_URL,
                "retrieved": TODAY,
                "cards": len(paths),
                "errors": gaps,
            },
            ensure_ascii=False,
        ),
        encoding="utf8",
    )
    print(len(records), len(gaps), flush=True)


if __name__ == "__main__":
    main()
