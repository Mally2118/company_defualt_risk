"""Reproducible supplementary audit; never overwrites the production MARS artefact.

Run python -m ml.legal_study. Unknown labels remain unknown. Threshold research
uses calibration labels only and is descriptive on the already inspected test.
"""
import gzip
import hashlib
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone

import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score, precision_recall_curve

from ml.observations import ROOT, PUBLIC, legal_records, legal_label, available
from ml.research import CASES, DATES, TEST, experiment, split, usable, metrics
from ml.mars import probability


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def tally(rows, target="confirmed"):
    known = [r for r in rows if r[target] is not None]
    return dict(n=len(known), issuers=len({r["issuer_id"] for r in known}),
                positive=sum(r[target] == 1 for r in known),
                negative=sum(r[target] == 0 for r in known),
                unknown=len(rows)-len(known),
                positive_issuers=len({r["issuer_id"] for r in known if r[target] == 1}),
                negative_issuers=len({r["issuer_id"] for r in known if r[target] == 0}))


def select_threshold(y, p, beta=2):
    """Called exclusively with a pre-test calibration sample."""
    if len(set(y)) != 2:
        return None
    precision, recall, thresholds = precision_recall_curve(y, p)
    f = (1+beta**2)*precision[:-1]*recall[:-1] / np.maximum(beta**2*precision[:-1]+recall[:-1], 1e-12)
    return float(thresholds[np.argmax(f)])


def simple_metrics(y, p, threshold):
    if not len(y) or len(set(y)) < 2:
        return None
    m = metrics(np.asarray(y), np.asarray(p), threshold)
    return {k: m[k] for k in ("roc_auc", "pr_auc", "precision", "recall", "f1", "brier", "confusion", "threshold", "calibration")}


def rank_metrics(y, z, cutoff):
    if not y or len(set(y)) < 2:
        return dict(roc_auc=None, pr_auc=None, precision=None, recall=None,
                    reason="Нужны положительные и отрицательные исходы на одинаковых срезах.")
    y = np.asarray(y)
    raised = np.asarray(z) < cutoff
    tp, fp, fn = int(sum(raised & (y == 1))), int(sum(raised & (y == 0))), int(sum(~raised & (y == 1)))
    return dict(roc_auc=float(roc_auc_score(y, -np.asarray(z))),
                pr_auc=float(average_precision_score(y, -np.asarray(z))),
                precision=tp/(tp+fp) if tp+fp else 0., recall=tp/(tp+fn) if tp+fn else 0.,
                reason="Порог исторической зоны, не подбирался по тесту; Z-score не является вероятностью.")


def paired_comparisons(rows, research):
    result = []
    # Versions are neither pooled nor applied outside the version assigned in the panel.
    for version, cutoff in (("Z", 1.81), ("Z′", 1.23), ("Z″", 1.1)):
        eligible = [r for r in rows if r["date"] >= TEST and r["confirmed"] is not None
                    and r["z_version"] == version and r["z"] is not None]
        result.append(dict(method="Altman "+version, version=version, target="Default_6M",
                           counts=tally(eligible), threshold=cutoff,
                           metrics=rank_metrics([r["confirmed"] for r in eligible], [r["z"] for r in eligible], cutoff),
                           brier=None, limitation="Нет отдельно обученного преобразования Z-score в юридическую PD."))
        for variant in ("A", "B", "C"):
            model = research.get("models", {}).get(variant)
            sample = [r for r in eligible if model and usable(r["features"],
                      [p["name"] for p in model["preprocess"]], "confirmed", variant)]
            result.append(dict(method=f"MARS-{variant} / Altman {version}", version=version,
                               target="Default_6M", counts=tally(sample), metrics=None,
                               limitation="Нет проверенной юридической MARS; парная выборка не сформирована." if not model
                               else "Требуется независимый тест юридической модели перед публикацией парных метрик."))
    return result


def audit_labels(rows, evidence, cutoff):
    by_id = defaultdict(list)
    coverage = defaultdict(list)
    for e in evidence["events"]:
        by_id[e["issuer_id"]].append(e)
    for c in evidence.get("coverage", []):
        coverage[c["issuer_id"]].append(c)
    records = {id_: legal_records(e) for id_, e in by_id.items()}
    rating_publications = defaultdict(list)
    for rating in evidence["ratings"]:
        rating_publications[(rating["issuer_id"],rating["source"],rating["date"])].append(available(rating))
    mismatches, future_reports, future_ratings, future_outcomes = [], [], [], []
    for r in rows:
        dated, ambiguous = records.get(r["issuer_id"], ([], None))
        expected = legal_label(r["date"], dated, ambiguous, coverage[r["issuer_id"]], cutoff)
        if expected != r["confirmed"]:
            mismatches.append([r["issuer_id"], r["date"], r["confirmed"], expected])
        if r.get("report_date") and r["report_date"] > r["date"]:
            future_reports.append([r["issuer_id"], r["date"]])
        if any(a["date"] > r["date"] or any(d and d>r["date"] for d in rating_publications[(r["issuer_id"],a["source"],a["date"])]) for a in r.get("ratings", [])):
            future_ratings.append([r["issuer_id"], r["date"]])
        if r["horizon"] > cutoff and r["confirmed"] is not None:
            future_outcomes.append([r["issuer_id"], r["date"]])
    negatives = [r for r in rows if r["confirmed"] == 0]
    earliest_evidence = min((r["confirmed_available"] for r in negatives),default=None)
    first = {id_: min(e["date"] for e in dated) for id_, (dated, _) in records.items() if dated}
    keys = [(e["issuer_id"], e.get("isin"), e["date"], e["type"]) for e in evidence["events"]]
    return dict(counts=tally(rows), latest_negative_snapshot=max((r["date"] for r in negatives),default=None),
                earliest_negative_availability=earliest_evidence,
                prospective_negative_snapshots=sum(r["date"]>=earliest_evidence for r in negatives) if earliest_evidence else 0,
                dated_default_issuers=len(first),
                event_rows_with_confirmation=sum(bool(e.get("confirmed_on")) for e in evidence["events"] if e["type"] == "confirmed"),
                all_confirmed_status_issuers=len({e["issuer_id"] for e in evidence["events"] if e["type"] == "confirmed"}),
                first_events_by_year=dict(sorted(Counter(d[:4] for d in first.values()).items())),
                duplicate_event_keys=len(keys)-len(set(keys)),
                negative_stages=dict(Counter(split(r, "confirmed") for r in rows if r["confirmed"] == 0)),
                coverage_availability=dict(Counter(c.get("available_from", "unknown") for c in evidence.get("coverage", []))),
                label_mismatches=mismatches, future_reports=future_reports,
                future_ratings=future_ratings, immature_known_outcomes=future_outcomes,
                limitation="Статусы по выпускам не равны числу первых юридических дефолтов. Для отрицательного исхода нужен полный горизонт по всем обязательствам эмитента.")


def threshold_study(rows, research):
    model = research["proxyModels"]["B"]
    names = [p["name"] for p in model["preprocess"]]
    sets = {part: [r for r in rows if split(r, "board") == part and r["board"] is not None
                   and usable(r["features"], names, "board", "B")
                   and (part == "test" or r["issuer_id"] not in CASES)]
            for part in ("train", "validation", "calibration", "test")}
    assert not CASES & {r["issuer_id"] for part in ("train", "validation", "calibration") for r in sets[part]}
    cal, test = sets["calibration"], sets["test"]
    cp = probability(model, [r["features"] for r in cal])
    cy = [r["board"] for r in cal]
    threshold = select_threshold(cy, cp, beta=2)
    original = next(e for e in research["experiments"] if e["target"] == "board" and e["variant"] == "B")
    old_threshold = original["metrics"]["threshold"]
    p = probability(model, [r["features"] for r in test])
    y = np.asarray([r["board"] for r in test])
    old, candidate = simple_metrics(y, p, old_threshold), simple_metrics(y, p, threshold)
    precision, recall, grid = precision_recall_curve(cy, cp)
    at_recall = np.where(recall[:-1] >= .5)[0]
    recall_threshold = float(grid[at_recall[np.argmax(precision[at_recall])]]) if len(at_recall) else None
    alternatives = [dict(policy="F4 на калибровке", metrics=simple_metrics(y,p,select_threshold(cy,cp,beta=4))),
                    dict(policy="Максимальная precision при recall ≥0.5 на калибровке", metrics=simple_metrics(y,p,recall_threshold) if recall_threshold is not None else None)]
    seen = {r["issuer_id"] for part in ("train", "validation", "calibration") for r in sets[part]}
    unseen = np.asarray([r["issuer_id"] not in seen for r in test])
    # Cluster bootstrap: issuer, not overlapping monthly window, is the resampling unit.
    indices = defaultdict(list)
    for i, r in enumerate(test):
        indices[r["issuer_id"]].append(i)
    ids = list(indices)
    rng = np.random.default_rng(42)
    recall_deltas = []
    for _ in range(300):
        ix = np.concatenate([indices[id_] for id_ in rng.choice(ids, len(ids), replace=True)])
        positives = y[ix] == 1
        if positives.sum():
            recall_deltas.append(float(np.mean((p[ix][positives] >= threshold).astype(float)
                                              - (p[ix][positives] >= old_threshold).astype(float))))
    yearly = []
    for year in sorted({r["date"][:4] for r in test}):
        mask = np.asarray([r["date"].startswith(year) for r in test])
        yearly.append(dict(year=year, n=int(mask.sum()), positive=int(y[mask].sum()),
                           original=simple_metrics(y[mask], p[mask], old_threshold),
                           candidate=simple_metrics(y[mask], p[mask], threshold)))
    return dict(target="board", model_version=model["version"], production_model_changed=False,
                selection="F2 на калибровочном отрезке; тестовые исходы не использованы при выборе порога.",
                counts={part: tally(sample, "board") for part, sample in sets.items()},
                original=old, candidate=candidate, alternatives=alternatives, years=yearly,
                unseen=dict(n=int(unseen.sum()), issuers=len({r["issuer_id"] for r, keep in zip(test, unseen) if keep}),
                            original=simple_metrics(y[unseen], p[unseen], old_threshold),
                            candidate=simple_metrics(y[unseen], p[unseen], threshold)),
                recall_delta_issuer_interval=np.quantile(recall_deltas, [.025, .975]).tolist(),
                excluded_cases=sorted(CASES),
                reproduction_error=max(abs(old[k]-original["metrics"][k]) for k in ("roc_auc", "pr_auc", "brier", "recall", "precision")),
                importance=original.get("basis_importance", [])[:5],
                limitation="Это исследование порога той же модели, не новая модель и не улучшение калибровки. Калибровка и подбор порога используют один отрезок; положительных эмитентов на нём мало. Тест уже изучался ранее, поэтому результат требует нового внешнего периода. Производственный порог сохранён.")


def build():
    path = ROOT/"data/processed/issuer_observations.jsonl.gz"
    with gzip.open(path, "rt", encoding="utf8") as f:
        rows = [json.loads(line) for line in f]
    evidence, research = load(PUBLIC/"evidence.json"), load(PUBLIC/"research.json")
    market = load(PUBLIC/"market.json")
    candidates = load(ROOT/"data/sources/legal_study_candidates.json")
    audit = audit_labels(rows, evidence, market["retrieved"][:10])
    with gzip.open(ROOT/"data/processed/market_registry.json.gz","rt",encoding="utf8") as f:
        registry = json.load(f)
    issuer_by_isin = {r["isin"]:str(r["emitent_inn"]) for r in registry if r.get("isin") and r.get("emitent_inn")}
    aliases = {r["id"]:str(r["inn"]) for r in market["issuers"] if r.get("inn")}
    matched = [e for e in evidence["events"] if e.get("isin") in issuer_by_isin]
    audit["identity_audit"] = dict(checked_events=len(matched),unmapped_events=len(evidence["events"])-len(matched),
        mismatches=[dict(issuer_id=e["issuer_id"],isin=e["isin"],registry_inn=issuer_by_isin[e["isin"]]) for e in matched
                    if aliases.get(e["issuer_id"],e["issuer_id"])!=issuer_by_isin[e["isin"]]],
        duplicate_catalog_inns=[inn for inn,n in Counter(aliases.values()).items() if n>1])

    trials = [experiment(rows, "confirmed", variant, CASES)[0] for variant in ("A", "B", "C")]
    reason = (f"Юридическая PD не обучена: подтверждения отрицательных окон опубликованы только 02.02.2026; "
              f"{audit['negative_stages'].get('gap',0)} из {audit['counts']['negative']} отрицательных окон попадают в защитный временной разрыв. "
              "В обучении, настройке и калибровке нет отрицательных эмитентов.")
    result = dict(version="legal-study-v1", generated_at=datetime.now(timezone.utc).isoformat(),
                  target="Default_6M", target_definition="Первый документально подтверждённый юридический дефолт в (дата среза; дата среза + 6 календарных месяцев], только при завершённом горизонте; неизвестное = null.",
                  observation_cutoff=market["retrieved"][:10], research_version=research["version"],
                  code_hashes={str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in (ROOT/"ml/legal_study.py",ROOT/"ml/research.py",ROOT/"ml/observations.py",ROOT/"ml/mars.py",ROOT/"frontend/check-credit-history.mjs")},
                  data_hashes={p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                               for p in (path, PUBLIC/"evidence.json", PUBLIC/"research.json", PUBLIC/"study-cases.json", ROOT/"data/sources/legal_study_candidates.json")},
                  audit=audit, legal_trials=trials, legal_pd_available=False, legal_pd_reason=reason,
                  new_usable_positive=0, new_usable_negative=0, candidates=candidates,
                  required_data=["Исторические подтверждения отсутствия дефолта по всем обязательствам эмитента, доступные до границ обучения/настройки/калибровки.",
                                 "Точная дата первого юридического дефолта и публикации; техническая просрочка и дата рейтинга не являются заменой.",
                                 "Не менее трёх независимых эмитентов каждого класса на каждом этапе — минимальный технический барьер, не доказательство статистической мощности.",
                                 "Новый неиспользованный тестовый период и группы новых эмитентов."],
                  boundaries=list(DATES), excluded_cases=sorted(CASES),
                  paired=paired_comparisons(rows, research), threshold_study=threshold_study(rows, research),
                  sources=[dict(url="https://www.moex.com/a23", purpose="Определения событий; отсутствие строки в реестре не доказывает отрицательный исход."),
                           dict(url="https://acra-ratings.ru/research/2816/?lang=ru", purpose="Агрегированная статистика не даёт индивидуальных отрицательных окон."),
                           dict(url="https://www.nsd.ru/files/4kbz8yqb346d7r123g3tg4dgws/", purpose="Правила НРД, а не полный архив исполнения по эмитенту."),
                           dict(url=candidates[0]["source"], purpose="Подтверждённое событие Завода КЭС; точная дата первого дефолта не установлена.")])
    assert not any(audit[k] for k in ("label_mismatches", "future_reports", "future_ratings", "immature_known_outcomes"))
    assert result["threshold_study"]["reproduction_error"] < 1e-10
    (PUBLIC/"legal-study.json").write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)+"\n", encoding="utf8")
    report = ["# Дополнительное исследование юридической PD", "", reason, "",
              "Команда воспроизведения: `python -m ml.legal_study`. Исходная production-модель не меняется.", "",
              "## Аудит", "", "```json", json.dumps(audit, ensure_ascii=False, indent=2), "```", "",
              "## MARS-A/B/C", "", "```json", json.dumps(trials, ensure_ascii=False, indent=2), "```", "",
              "## Порог режима «Д»", "", "```json", json.dumps(result["threshold_study"], ensure_ascii=False, indent=2), "```", "",
              "## Дополнительные источники", ""]
    report += [f'- [{s["purpose"]}]({s["url"]})' for s in result["sources"]]
    report += ["", "Новых пригодных положительных окон: 0. Отрицательных: 0. Кандидат КЭС сохранён отдельно, не подменяет дату первого юридического дефолта датой рейтингового действия.",
               "Парные сравнения и недоступные метрики сохранены в frontend/public/data/legal-study.json. Победитель не объявляется.",
               "README, производственные артефакты и исторические панели не изменяются."]
    (ROOT/"reports/legal_pd_study.md").write_text("\n".join(report)+"\n", encoding="utf8")
    print(json.dumps({"audit": audit, "old": result["threshold_study"]["original"],
                      "candidate": result["threshold_study"]["candidate"]}, ensure_ascii=False))
    return result


if __name__ == "__main__":
    build()
