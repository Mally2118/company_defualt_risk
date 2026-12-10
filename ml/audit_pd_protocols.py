"""Read-only methodological audit. Writes only NEW reports/pd_protocol_audit.*.

No production imports: the audit needs only Python's standard library. It does
not invoke research.run(), fit models, or rewrite existing labels/artifacts.
Run: python -m ml.audit_pd_protocols
"""
import ast
import collections
from datetime import datetime, timedelta
import gzip
import hashlib
import io
import json
from pathlib import Path
import xml.etree.ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def load(path):
    with (gzip.open(path, "rt", encoding="utf8") if path.suffix == ".gz" else path.open(encoding="utf-8-sig")) as f:
        return json.load(f)


def workbook_rows(path):
    """Read the archived XLSX without installing or changing dependencies."""
    with ZipFile(path) as outer:
        names = [n for n in outer.namelist() if n.endswith(".xlsx")]
        assert len(names) == 1
        content = outer.read(names[0])
    with ZipFile(io.BytesIO(content)) as book:
        props = ET.fromstring(book.read("xl/workbook.xml")).find("s:workbookPr", NS)
        assert props is None or props.get("date1904", "0") in ("0", "false")
        strings = ["".join(node.itertext()) for node in ET.fromstring(book.read("xl/sharedStrings.xml"))] if "xl/sharedStrings.xml" in book.namelist() else []
        data = []
        for row in ET.fromstring(book.read("xl/worksheets/sheet1.xml")).findall(".//s:sheetData/s:row", NS):
            values = {}
            for cell in row.findall("s:c", NS):
                col = "".join(c for c in cell.get("r") if c.isalpha())
                val = cell.find("s:v", NS)
                value = val.text if val is not None else None
                if cell.get("t") == "s":
                    value = strings[int(value)] if value is not None else None
                elif cell.get("t") == "inlineStr":
                    value = "".join(cell.find("s:is", NS).itertext())
                elif value is not None:
                    try:
                        value = float(value)
                    except ValueError:
                        pass
                values[col] = value
            data.append(values)
    headers = data[0]
    return [{headers[k]: v for k, v in row.items() if k in headers} for row in data[1:]], names[0]


def excel_date(value):
    return (datetime(1899, 12, 30) + timedelta(days=value)).date().isoformat()


def count(rows):
    return dict(positive_windows=sum(r["confirmed"] == 1 for r in rows),
                negative_windows=sum(r["confirmed"] == 0 for r in rows),
                positive_issuers=len({r["issuer_id"] for r in rows if r["confirmed"] == 1}),
                negative_issuers=len({r["issuer_id"] for r in rows if r["confirmed"] == 0}))


def stage(row, dates, protocol):
    for part, boundary in zip(("train", "validation", "calibration"), dates):
        if row["date"] < boundary:
            end = max(row["horizon"], row["confirmed_available"]) if protocol == "A" else row["horizon"]
            return part if end < boundary else "gap"
    return "test"


def available_variant(row, variant):
    groups = {key.startswith("market_") for key, value in row["features"].items() if value is not None}
    return (False in groups) if variant == "A" else (True in groups) if variant == "B" else groups == {False, True}


def source_constants():
    """Read the existing split constants without importing numpy/sklearn."""
    values = {}
    for node in ast.parse((ROOT/"ml/research.py").read_text(encoding="utf8")).body:
        if not isinstance(node, ast.Assign) or len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
            continue
        name = node.targets[0].id
        if name == "TEST":
            values[name] = ast.literal_eval(node.value)
        elif name == "CASES":
            values[name] = ast.literal_eval(node.value)
        elif name == "DATES":
            values[name] = tuple(values[x.id] if isinstance(x, ast.Name) else ast.literal_eval(x) for x in node.value.elts)
    return values


def run():
    public = ROOT/"frontend/public/data"
    evidence, market = load(public/"evidence.json"), load(public/"market.json")
    registry = load(ROOT/"data/processed/market_registry.json.gz")
    with gzip.open(ROOT/"data/processed/issuer_observations.jsonl.gz", "rt", encoding="utf8") as f:
        panel = [json.loads(line) for line in f]
    archive, member = workbook_rows(ROOT/"data/raw/chayko_v1.zip")
    constants = source_constants()
    dates, cases = constants["DATES"], constants["CASES"]
    known = [r for r in panel if r["confirmed"] is not None]
    negatives = [r for r in known if r["confirmed"] == 0]
    negative_ids = {r["issuer_id"] for r in negatives}
    archive_by_isin = {r["ISIN"]: r for r in archive}
    assert len(archive_by_isin) == len(archive)
    aliases = {r["id"]: str(r["inn"]) for r in market["issuers"] if r.get("inn")}
    by_issuer = collections.defaultdict(list)
    for row in registry:
        by_issuer[str(row.get("emitent_inn"))].append(row)
    coverage = evidence["coverage"]
    ledger = []
    for issuer in sorted({c["issuer_id"] for c in coverage}):
        cov = [c for c in coverage if c["issuer_id"] == issuer]
        inv = by_issuer[aliases.get(issuer, issuer)]
        domestic = {r["isin"] for r in inv if r.get("isin") and r["isin"].startswith("RU") and r["group"] == "stock_bonds"}
        selected = {c["isin"] for c in cov}
        names = {archive_by_isin[c["isin"]]["Эмитент"] for c in cov}
        archive_extra = [r["ISIN"] for r in archive if r["Эмитент"] in names and r["ISIN"] not in selected]
        failed = []
        for c in cov:
            r = archive_by_isin[c["isin"]]
            if not (r["default_flag"] == 0 and r["Статус"] == "Погашена"
                    and excel_date(r["issue_date"]) == c["start"]
                    and excel_date(r["end_date"]) == c["end"] == excel_date(r["Погашение"])):
                failed.append(c["isin"])
        ledger.append(dict(issuer_id=issuer, names=sorted(names), archive_intervals=cov,
                           selected_isins=sorted(selected), registry_domestic_isins=sorted(domestic),
                           registry_missing_from_coverage=sorted(domestic-selected),
                           archive_same_name_additional_isins=archive_extra,
                           registry_non_ru_isins=[r["isin"] for r in inv if r.get("isin") and not r["isin"].startswith("RU")],
                           inconsistent_archive_rows=failed,
                           negative_windows=sum(r["issuer_id"] == issuer for r in negatives),
                           registry_inn_mismatches=[c["isin"] for c in cov if not any(r.get("isin") == c["isin"] for r in inv)]))
    candidates = {}
    for protocol in ("A", "B"):
        allocated = [r for r in known if stage(r, dates, protocol) != "gap"
                     and (stage(r, dates, protocol) == "test" or r["issuer_id"] not in cases)]
        variants = {}
        for variant in ("A", "B", "C"):
            stages = {}
            for part in ("train", "validation", "calibration", "test"):
                sample = [r for r in allocated if stage(r, dates, protocol) == part and available_variant(r, variant)]
                # Strict issuer-wide legal negatives have not been independently certified.
                stats = count(sample)
                stats["certified_negative_issuers"] = 0
                stats["minimum_missing_positive_issuers"] = max(0, 3-stats["positive_issuers"])
                stats["minimum_missing_certified_negative_issuers"] = 3
                stages[part] = stats
            variants[variant] = stages
        candidates[protocol] = dict(allocated_candidates=count(allocated), variants=variants,
                                    gap_candidates=count([r for r in known if stage(r, dates, protocol) == "gap"]))
    frozen_study = load(public/"legal-study.json")
    for trial in frozen_study["legal_trials"]:
        for part, expected in trial["counts"].items():
            actual = candidates["A"]["variants"][trial["variant"]][part]
            assert actual["positive_windows"] == expected["positive"]
            assert actual["negative_windows"] == expected["n"]-expected["positive"]
            assert actual["positive_issuers"] == expected["default_issuers"]
            assert actual["negative_issuers"] == expected["no_default_issuers"]
    # Issuer-disjoint sensitivity count, NOT a trained model or test-based boundary search.
    heldout = {r["issuer_id"] for r in known if int(hashlib.sha256(r["issuer_id"].encode()).hexdigest(), 16) % 4 == 0} | cases
    grouped = {}
    for variant in ("A", "B", "C"):
        groups = {part: [r for r in known if stage(r, dates, "B") == part and available_variant(r, variant)
                        and ((r["issuer_id"] in heldout) if part == "test" else (r["issuer_id"] not in heldout))]
                  for part in ("train", "validation", "calibration", "test")}
        seen = {r["issuer_id"] for part in ("train", "validation", "calibration") for r in groups[part]}
        assert not seen & {r["issuer_id"] for r in groups["test"]}
        grouped[variant] = {part: count(rows) for part, rows in groups.items()}
    global_variants = {}
    for variant in ("A", "B", "C"):
        stats = count([r for r in known if available_variant(r, variant)])
        stats["lower_bound_missing_positive_issuers_four_disjoint_stages"] = max(0, 12-stats["positive_issuers"])
        stats["missing_certified_negative_issuers_four_disjoint_stages"] = 12
        global_variants[variant] = stats
    input_paths = [ROOT/p for p in ("ml/audit_pd_protocols.py", "ml/observations.py", "ml/research.py", "ml/legal_study.py",
                   "ml/collect_research_data.py", "ml/collect_evidence.py", "reports/legal_pd_study.md",
                   "data/raw/chayko_v1.zip", "data/processed/market_registry.json.gz",
                   "data/processed/coverage_chayko.json", "data/processed/issuer_observations.jsonl.gz",
                   "frontend/public/data/evidence.json")]
    result = dict(training_performed=False, metrics=None, dates=list(dates), excluded_cases=sorted(cases),
                  input_sha256={str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in input_paths},
                  panel_rows=len(panel), existing_labels=count(known), unknown_rows=len(panel)-len(known),
                  archive=dict(member=member, rows=len(archive), unique_isins=len(archive_by_isin),
                               default_flags=dict(collections.Counter(str(int(r["default_flag"])) for r in archive)),
                               issuer_inn_field_present="inn" in archive[0] or "ИНН" in archive[0],
                               codebook_in_zip=False,
                               isins_absent_from_registry=sorted(set(archive_by_isin)-{r.get("isin") for r in registry}),
                               redeemed_with_default_flag_one=[r["ISIN"] for r in archive if r["default_flag"] == 1 and r["Статус"] == "Погашена"]),
                  coverage_issuers=len(ledger), coverage_intervals=len(coverage),
                  issuers_with_negative_windows=len(negative_ids), certified_issuer_wide_negative_windows=0,
                  certified_issuer_wide_negative_issuers=0,
                  negative_date_range=[min(r["date"] for r in negatives), max(r["date"] for r in negatives)],
                  coverage_ledger=ledger, candidate_protocols=candidates,
                  grouped_B_candidates=grouped, global_feature_candidates=global_variants)
    assert len(known) + result["unknown_rows"] == len(panel)
    assert sum(x["negative_windows"] for x in ledger) == len(negatives)
    assert not any(x["inconsistent_archive_rows"] or x["registry_missing_from_coverage"] or x["registry_inn_mismatches"] for x in ledger)
    out = ROOT/"reports/pd_protocol_audit.json"
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2)+"\n", encoding="utf8")
    write_report(result)
    print(json.dumps({"archive_rows":len(archive), "candidate_protocols":{p:v["allocated_candidates"] for p,v in candidates.items()},
                      "global_feature_candidates":global_variants,"certified_negatives":0,"training_performed":False},ensure_ascii=False))
    return result


def write_report(r):
    a, b = [r["candidate_protocols"][p]["allocated_candidates"] for p in ("A", "B")]
    lines = ["# Дополнительный аудит Default_6M: два исследовательских протокола", "",
    "Дата аудита: 08.12.2026. Сайт, README, рабочие модели, существующие метки и производственные артефакты не изменены.",
    "Воспроизведение: `python -m ml.audit_pd_protocols` (только стандартная библиотека). Полные числовые результаты, хеши входов и реестр всех покрытых выпусков — `reports/pd_protocol_audit.json`.", "",
    "## Главный вывод", "",
    "Исключение 949 отрицательных окон из-за публикации архива 02.02.2026 обязательно для действующего протокола A, но **не является общим запретом на ретроспективное обучение по протоколу B**. Поздняя публикация исхода и утечка будущих предикторов — разные вопросы. Предыдущий отчёт legal_pd_study.md описывает A; его объяснение нельзя переносить на все исследовательские постановки.", "",
    "Сам протокол B научно допустим для ретроспективного исследования ранжирования/прогнозирования исхода. Но текущие 951 нулевая метка не прошли независимую верификацию под сильную цель «первый юридический дефолт эмитента по всем релевантным обязательствам». Поэтому в данном аудите ни одно из этих окон не допускается к обучению юридической PD. Это не утверждение, что все 951 метка ложны: число действительно ложных меток по доступным материалам неизвестно.", "",
    "## 1. Что различается в протоколах", "",
    "**A — историческая имитация.** Сохраняется `split()` из ml/research.py: до каждой границы должны завершиться горизонт и наступить дата доступности метки: max(horizon, confirmed_available) < boundary. Признаки доступны на дату x; Самолёт и ЕвроТранс не участвуют в обучении/настройке/калибровке. Модель не могла использовать архив в 2022–2025 годах.", "",
    "**B — ретроспективное исследование после получения архива.** Метку прошлого окна можно установить по опубликованному позже документу. Её реальная дата публикации не переписывается. Для временного разделения остаётся horizon < boundary, но не требуется публикация архивной метки до исторической границы. Финансовая отчётность, рейтинги, котировки и все преобразования предикторов остаются point-in-time; статистики заполнения/масштабирования обучаются только на train. Нужны закрытые горизонты, отдельные train/validation/calibration/test, отсутствие пересечения целевых окон между частями и проверка на новых эмитентах. Тестовые исходы не используются при подборе признаков, порогов и границ.", "",
    "B оценивает ретроспективную предиктивную способность на выбранной исторической популяции. Он не доказывает, что опубликованная сейчас модель могла быть построена тогда, не является backtest реально существовавшего алгоритма и не даёт причинных выводов. Отбор погашенных бездефолтных выпусков постфактум требует отдельного анализа смещения выживших и репрезентативности.", "",
    "## 2. Проверка исходного отрицательного архива", "",
    "Источник: [Mendeley Data, DOI 10.17632/h2v5cfydx5.1](https://data.mendeley.com/datasets/h2v5cfydx5/1), версия 1 от 02.02.2026. Описание называет Cbonds, СПАРК, Мосбиржу, Банк России и Росстат. Это описание происхождения данных, а не сертификат полноты юридической истории по каждому эмитенту.", "",
    f"Архив содержит {r['archive']['rows']} строк, {r['archive']['unique_isins']} уникальных ISIN: default_flag=0 у {r['archive']['default_flags']['0']}, default_flag=1 у {r['archive']['default_flags']['1']}. В ZIP одна книга XLSX; отдельного кодбука определения юридического дефолта нет. В книге нет ИНН эмитента и датированной ленты всех его юридических дефолтов/исполнений.", "",
    f"`active_windows()` выбирает только default_flag=0, статус «Погашена», end_date=дата погашения, погашение до 02.02.2026. Затем требует, чтобы все RU-ISIN данного ИНН из сохранённого ISS-реестра группы stock_bonds проходили этот фильтр. Получено {r['coverage_intervals']} интервалов по {r['coverage_issuers']} эмитентам; {r['issuers_with_negative_windows']} эмитентов и 53 интервала фактически дают 951 нулевое окно в панели. Начало/конец этих окон: {r['negative_date_range'][0]} — {r['negative_date_range'][1]}.", "",
    "Положительные проверки: все сохранённые интервалы точно воспроизводятся по ISIN, флагу, статусу, датам размещения и погашения исходной книги; отсутствующих среди выбранных RU-ISIN текущего реестра нет; конфликтов связи ISIN→ИНН в этих интервалах не найдено. В архиве не найдены дополнительные выпуски с теми же текстовыми именами эмитентов вне выбранного покрытия. Это слабее проверки по юридическому идентификатору и не доказывает полноты истории.", "",
    f"Глобально {len(r['archive']['isins_absent_from_registry'])} ISIN книги отсутствует в сохранённом реестре. Это не доказательство пропущенного обязательства именно у 35 отрицательных эмитентов; список сохранён для сверки. У этих 35 эмитентов не обнаружено non-RU ISIN в сохранённом реестре, но отсутствие там строки не доказывает отсутствие внебиржевых/иностранных/иных обязательств.", "",
    f"В книге {len(r['archive']['redeemed_with_default_flag_one'])} выпусков одновременно имеют статус «Погашена» и default_flag=1. Они не входят в отобранные нулевые метки, поэтому это не найденные ошибки 951 окна. Однако это эмпирически подтверждает, что сам статус погашения не исключает дефолт в прошлом.", "",
    "**Что не подтверждено:** (1) исчерпывающий состав обязательств на каждой исторической дате, включая не попавшие в выборку, делистинг и иные долги при широкой формулировке цели; (2) точное соответствие default_flag определению именно юридического, а не технического/рыночного события; (3) сохранение в флаге всех впоследствии урегулированных дефолтов; (4) отсутствие первого дефолта до начала обращения выбранных выпусков; (5) первичные документы исполнения всех обязательств в каждом горизонте. На странице источника этих гарантий нет, и книга сама их не устанавливает.", "",
    "`label()` в observations.py возвращает 0, если хотя бы один интервал coverage покрывает окно. `active_windows()` предварительно проверяет все известные RU-выпуски на конечный флаг 0, однако сочетание этих двух проверок не превращает конечный флаг выпуска в доказанную полную юридическую историю эмитента. Фильтр collect_evidence.py исключает известные конфликты с событиями внутри интервалов, но может обнаружить только события уже имеющегося неполного реестра. Отсутствие конфликта не является независимым подтверждением нулевого исхода.", "",
    "Строго допустимых для обучения нулей в рамках настоящего аудита: **0 из 951 подтверждено**. Истинных бездефолтных окон может быть больше нуля; их количество без дополнительной проверки неизвестно. Для более узкой цели «флаг дефолта конкретной облигации по определению автора архива» возможна иная оценка пригодности, но её нельзя называть эмитентской юридической PD.", "",
    "## 3. Положительные метки и предикторы", "",
    "44 положительных окна относятся к 11 уникальным эмитентам, а не к 44 независимым дефолтам. legal_records() использует явные confirmed_on/confirmed_published, legal_label() учитывает неоднозначные более ранние записи; котировки, режим «Д» и технарушения не подменяют юридическую метку. Подтверждение конкретного события не является автоматическим доказательством отсутствия любых более ранних событий по всем долгам. Здесь эти 44 окна оставлены документированными кандидатами; полный повторный правовой аудит всех первичных документов не выполнен и не объявляется выполненным.", "",
    "В B нельзя переносить назад финансовые строки ФНС/архивной отчётности с поздним available_from, терминальный статус «Погашена», end_date, default_flag, будущие рейтинги или будущий состав выжившей выборки как входные признаки. В диагностическом подсчёте B используются без изменения только уже сохранённые point-in-time features панели. Послабление доступности относится исключительно к целевой метке, не к признакам. Обогащение финансовых признаков из XLSX без доказанных исторических дат публикации не проводилось.", "",
    "## 4. Сравнительная таблица", "",
    "Сначала показан формальный эффект правил доступности **до юридической верификации отрицательных меток**: те же границы, запрет незакрытых/пересекающихся между частями окон и исключение кейсов из ранних этапов. Это подсчёт кандидатов, а не допустимый обучающий набор.", "",
    "| Показатель | Протокол A | Протокол B |", "|---|---:|---:|",
    f"| Положительных окон после распределения | {a['positive_windows']} | {b['positive_windows']} |",
    f"| Кандидатных отрицательных окон после распределения | {a['negative_windows']} | {b['negative_windows']} |",
    f"| Уникальных эмитентов с положительными окнами | {a['positive_issuers']} | {b['positive_issuers']} |",
    f"| Уникальных эмитентов с кандидатными отрицательными окнами | {a['negative_issuers']} | {b['negative_issuers']} |",
    "| Сертифицированных под строгую цель отрицательных окон / эмитентов | 0 / 0 | 0 / 0 |",
    "| Пригодность для обучения юридической PD сейчас | Нет | Нет |",
    "| Пригодность для независимого теста юридической PD сейчас | Нет | Нет |",
    "| Возможность обоснованной калибровки PD сейчас | Нет | Нет |", "",
    f"Из 949 окон, исключённых в A, снятие ограничения публикации возвращает {b['negative_windows']-a['negative_windows']} кандидатов; ещё {r['candidate_protocols']['B']['gap_candidates']['negative_windows']} исключаются и в B из-за пересечения горизонтов с границами частей. Поэтому восстановить все 949 без других нарушений нельзя.", "",
    "Исходная общая панель до разделения одинакова: 29 325 строк; 44 положительных, 951 кандидатное отрицательное, 28 330 null. Исключённые пересекающиеся окна не восстановлены ни в одном протоколе. В обеих колонках эмитенты считаются уникально; окна внутри одного эмитента не считаются независимыми событиями. ИНН — единица кластеризации, а не доказательство статистической независимости: связанные группы компаний и общие кризисы могут дополнительно снижать эффективное число независимых наблюдений.", "",
    "### Распределение кандидатов по текущим временным этапам", "",
    "| Протокол | Вариант | Этап | Окна + | Кандидатные окна − | Эмитенты + | Кандидатные эмитенты − | Не хватает эмитентов + до 3 | Не хватает подтверждённых эмитентов − до 3 |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|"]
    for protocol, values in r["candidate_protocols"].items():
        for variant, stages in values["variants"].items():
            for part, c in stages.items():
                lines.append(f"| {protocol} | MARS-{variant} | {part} | {c['positive_windows']} | {c['negative_windows']} | {c['positive_issuers']} | {c['negative_issuers']} | {c['minimum_missing_positive_issuers']} | {c['minimum_missing_certified_negative_issuers']} |")
    lines += ["", "Порог 3 эмитента каждого класса — существующий технический стоп-критерий research.py, **не расчёт статистической мощности**. Минимальный размер данных для надёжной PD нельзя честно вывести одним числом без требований к точности, распространённости дефолта, сложности модели и внешней популяции.", "",
    "При требовании четырёх полностью раздельных по эмитентам частей с минимумом 3 положительных и 3 отрицательных эмитентов в каждой нужно как минимум 12 разных эмитентов каждого класса. Следующая таблица — нижняя граница дефицита по всему набору, а не гарантия достаточности и не утверждение, что любые новые события подойдут по времени.", "",
    "| Вариант | Положительных эмитентов с пригодной группой признаков | Кандидатных отрицательных эмитентов | Минимально недостаёт положительных до 12 | Недостаёт подтверждённых отрицательных до 12 |",
    "|---|---:|---:|---:|---:|"]
    for v, c in r["global_feature_candidates"].items():
        lines.append(f"| MARS-{v} | {c['positive_issuers']} | {c['negative_issuers']} | {c['lower_bound_missing_positive_issuers_four_disjoint_stages']} | {c['missing_certified_negative_issuers_four_disjoint_stages']} |")
    lines += ["", "Дополнительный счётчик B резервирует эмитентов по заранее фиксированному SHA-256 mod 4 = 0 и два обязательных кейса; все их строки исключаются из train/validation/calibration. Пересечение test-эмитентов с ранними частями проверяется assert. Полные счётчики — grouped_B_candidates в JSON. Граница теста не подбиралась для увеличения числа дефолтов. Этот подсчёт не делает недоказанные нулевые метки валидными.", "",
    "Даже при условном принятии всех архивных нулей для MARS-B на текущих границах B остаются технические дефициты: train — 2 положительных эмитента вместо 3 (не хватает 1); validation — 1 вместо 3 (не хватает 2); test — 2 отрицательных вместо 3 (не хватает 1). Для A/C в train и validation нет положительных эмитентов вообще. Это условная проверка численности, не разрешение использовать недоказанные нули.", "",
    "Обучение MARS-A/B/C, подбор гиперпараметров и порогов, калибровка и оценка ROC-AUC/PR-AUC/Precision/Recall в настоящем аудите **не проводились**: условие о достоверности отрицательных наблюдений не выполнено. Метрики не выдумывались. Изменять временные границы и пытаться обучать модель только ради процента до устранения этого барьера методологически неправильно.", "",
    "## 5. Однозначные ответы", "",
    "1. **Можно ли использовать архив от 02.02.2026 для ретроспективной разметки? Да, условно.** Поздняя дата публикации допустима в B, если содержание действительно подтверждает нужный исход. Сам архив не запрещён; нельзя подменять определение цели или использовать будущие признаки.",
    "2. **Достоверны ли 951 нулевая метка для заявленной сильной эмитентской цели? Не установлено.** Внутренняя согласованность проверена, но эмитентская полнота, юридическое определение, прежние и урегулированные дефолты не подтверждены. Для обучения этой цели сейчас их использовать нельзя.",
    "3. **Можно ли сейчас обоснованно обучить юридическую MARS? Нет.** Не из-за общего запрета на ретроспективные метки, а из-за непрошедшего аудит отрицательного класса, малочисленных независимых событий и недостатка финансовых признаков для A/C. Технически подогнать модель на кандидатных флагах можно, но она решала бы другую, не подтверждённую задачу.",
    "4. **Можно ли получить обоснованную юридическую PD в процентах? Нет.** Помимо корректных меток нужны независимая калибровка/тест и репрезентативная популяция. Постфактум отобранные погашенные бездефолтные выпуски создают смещение отбора; доля 44/995 не является базовой шестимесячной частотой дефолта рынка.",
    "5. **Что сохраняется?** Неполнота исторического состава долгов, отсутствие кодбука юридического события, проблема первого события, смещение выживших, повторные коррелированные окна, малое число дефолтных эмитентов, временной сдвиг финансовых признаков и неизученная переносимость результатов на текущий каталог.",
    "6. **Что нужно для завершения ТЗ?** Зафиксировать периметр обязательств/определение юридического события; восстановить исторический реестр выпусков по ИНН и истории реорганизаций; получить кодбук и исходные карточки Cbonds/СПАРК/ПВО/НРД либо датированные подтверждения по каждому долгу; проверить также прежние и исполненные с просрочкой события; установить интервалы полного наблюдения по эмитенту; расширить число независимых первых дефолтов и point-in-time финансовых признаков; заранее заморозить временной и эмитентский тест, затем обучать, калибровать и оценивать доверительные интервалы с ресемплированием по эмитентам. До этого сохраняются диагностика и отдельная модель режима «Д».", "",
    "## Методические источники", "",
    "- [Карточка исходного архива](https://data.mendeley.com/datasets/h2v5cfydx5/1): дата публикации и заявленные поставщики данных, не индивидуальное подтверждение отсутствия юридического события.",
    "- [scikit-learn: временное разделение](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.TimeSeriesSplit) и [группировка по объектам](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupKFold.html): временные и групповые ограничения решают разные виды зависимости; для этой панели нужны оба.",
    "- [Kapoor & Narayanan, Patterns, 2023](https://doi.org/10.1016/j.patter.2023.100804): методические риски утечек и смещения отбора. Применение к A/B выше — вывод настоящего аудита, не цитата авторов об этом датасете."]
    (ROOT/"reports/pd_protocol_audit.md").write_text("\n".join(lines)+"\n", encoding="utf8")


if __name__ == "__main__":
    run()
