"""Compute the coverage of the published catalog without treating missing values as zeros."""
import json
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "frontend/public/data"
FIELDS = ("assets","current_assets","liabilities","current_liabilities","equity","cash","receivables",
          "revenue","cost_of_sales","ebit","ebitda","profit","interest","ocf","investing_cf","financing_cf")


def main():
    market,evidence,research = [json.loads((PUBLIC/f"{k}.json").read_text(encoding="utf8"))
                                for k in ("market","evidence","research")]
    ids={i["id"] for i in market["issuers"]}
    issues={i["isin"] for i in market["issues"]}
    overlay_path=PUBLIC/"market-update.json"
    overlay=json.loads(overlay_path.read_text(encoding="utf8")) if overlay_path.exists() else {"quotes":[]}
    quotes={q["isin"] for q in market["quotes"]+overlay["quotes"] if q["price"] is not None}
    rated={r["issuer_id"] for r in evidence["ratings"] if r.get("rating")}
    rows=[r for r in evidence["reports"] if r["issuer_id"] in ids]
    reports=[r for r in rows if r["standard"]=="МСФО" or r["standard"].startswith("РСБУ")]
    scope={(r["issuer_id"],r["period"]) for r in reports}
    confirmed=[e for e in evidence["events"] if e["type"]=="confirmed"]
    cohorts={t:{p["issuer_id"] for p in research["predictions"] if p["target"]==t and p["pd"] is not None}
             for t in ("confirmed","board")}
    lines=["# Покрытие данных BondRisk", "",
           f"Исторический снимок рынка — {market['retrieved'][:10]}. Модель — {research['version']}.",
           "", "| Показатель | Покрытие |","|---|---:|",
           f"| Эмитенты каталога | {len(ids)} |",f"| Выпуски | {len(issues)} |",
           f"| Выпуски с наблюдаемым закрытием | {len(issues&quotes)}/{len(issues)} ({len(issues&quotes)/len(issues):.1%}) |",
           f"| Эмитенты с историей присвоенного рейтинга | {len(ids&rated)}/{len(ids)} ({len(ids&rated)/len(ids):.1%}) |",
           f"| Финансовые отчёты витрины по эмитентам каталога | {len(reports)} |",
           f"| Уникальные пары эмитент × период | {len(scope)} |",
           f"| События со статусом «дефолт» / с явной датой признания | {len(confirmed)} / {sum(bool(e.get('confirmed_on')) for e in confirmed)} |",
           f"| Эмитенты с исторической оценкой юридического PD | {len(ids&cohorts['confirmed'])} |",
           f"| Эмитенты с исторической оценкой первого входа в режим «Д» | {len(ids&cohorts['board'])} |",
           "", "## Заполненность данных РСБУ и МСФО", "",
           "Доля строк, в которых известно поле. Накопительные показатели оцениваются в масштабе исходного периода. Строки ФНС с одними итоговыми доходами и расходами исключены.",
           "", "| Поле | Известно | Доля |","|---|---:|---:|"]
    for field in FIELDS:
        count=sum(r.get(field) is not None for r in reports)
        lines.append(f"| {field} | {count} | {count/len(reports):.1%} |")
    lines += ["","## Проверка шести обязательных эмитентов","",
              "| Эмитент | Выпуски | Периоды РСБУ/МСФО | Рейтинговые действия | Дефолт / тех. / исполнение |",
              "|---|---:|---:|---:|---:|"]
    for issuer in ("samolet","eurotrans","baltic","lsr","jetlend","etalon"):
        name=next(r["name"] for r in market["issuers"] if r["id"]==issuer)
        statuses=[sum(e["issuer_id"]==issuer and e["type"]==t for e in evidence["events"]) for t in ("confirmed","technical","cured")]
        lines.append(f"| {name} | {sum(i['issuer_id']==issuer for i in market['issues'])} | {sum(i==issuer for i,_ in scope)} | {sum(r['issuer_id']==issuer for r in evidence['ratings'])} | {' / '.join(map(str,statuses))} |")
    lines += ["","Нулевое число записей в реестре отражает покрытие выгрузки. Оно не подтверждает отсутствие исторических нарушений."]
    (ROOT/"reports/data_coverage.md").write_text("\n".join(lines)+"\n",encoding="utf8")


if __name__=="__main__":
    main()
