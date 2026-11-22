"""Render tables from the run being exported, including negative and unknown results."""
from collections import defaultdict
from pathlib import Path
def write(root,result):
    folder=root/"reports"
    folder.mkdir(exist_ok=True)
    target_names={"board":"Первый вход в режим «Д»","confirmed":"Подтверждённый дефолт","expanded":"Расширенное определение"}
    lines=["# Сравнение моделей","",
           f"Версия модели — {result['version']}. Панель включает {result['counts']['observations']} наблюдений по {result['counts']['issuers']} эмитентам.",
           "", "| Цель | Вариант | Тестовые строки | Эмитенты с событием | ROC-AUC | AP | Precision | Recall | F1 | Brier |",
           "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for e in result["experiments"]:
        c=e["counts"]["test"]
        m=e["metrics"] or {}
        values=[f"{m[k]:.4f}" if k in m else "—" for k in ("roc_auc","pr_auc","precision","recall","f1","brier")]
        lines.append("| "+" | ".join(map(str,[target_names[e["target"]],e["variant"],c["n"],c["default_issuers"],*values]))+" |")
    lines+=["","Пропуск метрик означает отсутствие пригодной независимой проверки. Число строк с событием может превышать число независимых событий из-за пересекающихся окон.",
            "","## Проверка на общей подвыборке","",
            "| Исход | Версия Альтмана | Строк | Эмитентов | Строк с событием | ROC-AUC отрицательного Z | ROC-AUC MARS B |",
            "|---|---|---:|---:|---:|---:|---:|"]
    fmt=lambda x: "—" if x is None else f"{x:.4f}"
    for p in result["pairedAltman"]:
        lines.append(f"| {target_names[p['target']]} | {p['version']} | {p['n']} | {p['issuers']} | {p['positive']} | {fmt(p['z_auc'])} | {fmt(p['mars_auc'])} |")
    lines+=["","Использован последний доступный годовой отчёт. Большинство эмитентов не имеет полного набора полей Альтмана. Повторение одного Z для нескольких месяцев не создаёт новых независимых отчётов. Обобщать результат на рынок и калибровать Z в юридическую шестимесячную PD по этой выборке нельзя."]
    for e in result["experiments"]:
        m=e["metrics"]
        if not m:
            continue
        tn,fp=m["confusion"][0]
        fn,tp=m["confusion"][1]
        lines+=["",f"## MARS {e['variant']} для исхода «{target_names[e['target']]}»","",
                f"Порог {m['threshold']:.2%}. Из {tp+fn} положительных строк обнаружено {tp}; пропущено {fn}. Ложных тревог {fp} на {tn+fp} отрицательных строк.",
                f"Доля положительных строк {m['prevalence']:.2%}. Для постоянного прогноза по частоте обучения Brier равен {m['baseline_brier']:.5f}, у MARS — {m['brier']:.5f}.",
                f"На новых эмитентах доступно {e['unseen']['n']} строк. ROC-AUC {fmt((e['unseen']['metrics'] or {}).get('roc_auc'))}.",
                "", "Порядок признаков по росту Brier после однократной воспроизводимой перестановки на тесте:",
                "",*["- "+k+" · "+fmt(v) for k,v in sorted(e["importance"].items(),key=lambda i:-i[1])]]
    (folder/"model_comparison.md").write_text("\n".join(lines)+"\n",encoding="utf8")
    lines=["# Ретроспективная проверка","",
           "Значения относятся к первому появлению бумаги эмитента на биржевой доске дефолтных облигаций. Цель и признаки разделены по времени. Юридический дефолт требует отдельного источника с датой подтверждения.",
           "","Эмитенты, исключённые из обучения, настройки и калибровки — "+(", ".join(result["excluded"]) or "нет")+".",
           "","| Эмитент | Дата прогноза | Отчёт опубликован | Цена, % номинала | Доходность ISS, % | Оценка 6М | Вход в режим в окне |",
           "|---|---|---|---:|---:|---:|---|"]
    for p in result["stress"]:
        if p["target"]!="board":
            continue
        issuer={"samolet":"Самолёт","eurotrans":"ЕвроТранс"}[p["issuer_id"]]
        f=p["features"]
        estimate="—" if p["pd"] is None else f"{p['pd']:.2%}"
        label={None:"Исход неизвестен",0:"Нет",1:"Да"}[p["outcome"]]
        lines.append(f"| {issuer} | {p['date']} | {p['report_date'] or '—'} | {fmt(f.get('market_price'))} | {fmt(f.get('market_yield'))} | {estimate} | {label} |")
    model=result["proxyModels"].get("B")
    if model:
        thresh=next(e["metrics"]["threshold"] for e in result["experiments"] if e["variant"]=="B" and e["target"]=="board")
        for id_,name in (("samolet","Самолёт"),("eurotrans","ЕвроТранс")):
            points=[p for p in result["stress"] if p["issuer_id"]==id_ and p["target"]=="board" and p["outcome"]==1 and p["pd"] is not None]
            if points:
                first=next((p for p in points if p["pd"]>=thresh),None)
                conclusion="Первое пересечение порога в этих окнах "+first["date"]+"." if first else "Ни на одной из этих дат модель не достигла порога тревоги."
                lines+=["",f"{name}. Известно {len(points)} зрелых положительных окон. Оценки от {min(p['pd'] for p in points):.2%} до {max(p['pd'] for p in points):.2%} при пороге {thresh:.2%}. {conclusion}"]
            else:
                lines+=["",f"{name}. Для дат с завершённым горизонтом в архиве нет положительного окна по этому исходу. По незавершённым окнам нельзя оценить своевременность прогноза."]
    lines+=["","Для каждой даты значения рассчитанных признаков, источники и версия модели находятся в таблице ретроспективы в приложении и в массиве stress файла research.json."]
    (folder/"results.md").write_text("\n".join(lines)+"\n",encoding="utf8")
