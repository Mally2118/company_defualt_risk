import {uploadedPrediction} from "./uploadPrediction";
import React, { useState } from "react";
import { UploadCloud, Download } from "lucide-react";
import { featureName } from "./research";
import { AltmanFormula, MarsFormula } from "./formula";
import { RatioName } from "./financial";
import { altman, ratios, predict } from "./models.js";
import { Panel, Table, fmt, date } from "./components";
import { exportCsv, download } from "./overview";
import { labels, reportFields as fields } from "./labels";
const normal = (v) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("ё", "е");
const keyOf = (v) =>
  fields.find((k) => [normal(k), normal(labels[k])].includes(normal(v)));
function number(v) {
  const s = String(v ?? "")
    .replace(/[\s\u00a0]/g, "")
    .replace(",", ".");
  return /^[-+]?\d+(\.\d+)?$/.test(s) && Number.isFinite(+s) ? +s : null;
}
function readGrid(grid) {
  const data = {},
    conflicts = new Set();
  function add(k, v) {
    const val = number(v);
    if (k && val != null) {
      if (Object.hasOwn(data, k) && data[k] !== val) conflicts.add(k);
      else data[k] = val;
    }
  }
  for (let i = 0; i < grid.length; i++) {
    const row = grid[i];
    if (row.filter(keyOf).length > 1) {
      for (let j = 0; j < row.length; j++) add(keyOf(row[j]), grid[i + 1]?.[j]);
    } else if (row.length === 2) add(keyOf(row[0]), row[1]);
  }
  for (const k of conflicts) delete data[k];
  return data;
}
async function parse(file) {
  if (file.size > 20e6) throw Error("Размер файла превышает 20 МБ.");
  const ext = file.name.split(".").at(-1).toLowerCase(),
    buf = await file.arrayBuffer();
  if (ext === "pdf") {
    const pdf = await import("pdfjs-dist"),
      worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdf.GlobalWorkerOptions.workerSrc = worker.default;
    const doc = await pdf.getDocument({
      data: buf,
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
    const grid = [];
    try {
      for (let p = 1; p <= Math.min(60, doc.numPages); p++) {
        const page = await doc.getPage(p),
          text = await page.getTextContent(),
          lines = new Map();
        for (const item of text.items) {
          if (!item.str?.trim()) continue;
          const y = Math.round(item.transform[5]);
          lines.set(y, [...(lines.get(y) || []), item.str.trim()]);
        }
        for (const words of lines.values()) {
          const match = words
            .join(" ")
            .match(/^(.+?)\s*[:;]\s*(-?\d[\d ,.\u00a0]*)$/);
          grid.push(match ? match.slice(1) : words);
        }
      }
    } finally {
      await doc.destroy();
    }
    return readGrid(grid);
  }
  if (!["csv", "xlsx"].includes(ext))
    throw Error("Выберите CSV, XLSX или текстовый PDF.");
  const x = await import("xlsx");
  const wb =
    ext === "csv"
      ? x.read(new TextDecoder("utf-8").decode(buf), {
          type: "string",
          raw: true,
        })
      : x.read(buf, { type: "array" });
  return readGrid(
    x.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {
      header: 1,
      blankrows: false,
    }),
  );
}
export function Upload({ db }) {
  const [data, setData] = useState({}),
    [msg, setMsg] = useState(""),
    [file, setFile] = useState("Ручной ввод"),
    [issuer, selectIssuer] = useState(""),
    [snapshot, setSnapshot] = useState(""),
    [busy, working] = useState(false),
    [result, setResult] = useState(null),
    [meta, setMeta] = useState({
      period: "",
      published: "",
      kind: "non_manufacturing",
      frequency: "annual",
      standard: "МСФО",
      unit: "млн ₽",
    });
  const snapshots = db.research.predictions
    .filter(
      (r) =>
        r.target === "board" &&
        r.issuer_id === issuer &&
        r.date >= meta.published &&
        !db.events.some(
          (e) =>
            e.issuer_id === issuer &&
            e.type === "confirmed" &&
            (e.confirmed_on || e.available_from || e.date) <= r.date,
        ),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const update = (k, v) => {
    setResult(null);
    setMeta({ ...meta, [k]: v });
  };
  async function load(f) {
    if (!f) return;
    working(true);
    setResult(null);
    setData({});
    setFile(f.name);
    try {
      const d = await parse(f);
      setData(d);
      setMsg(
        "Распознано полей: " +
          Object.keys(d).length +
          ". Проверьте значения, единицы и период. Неоднозначные поля заполните вручную.",
      );
    } catch (e) {
      setMsg(e.message);
    } finally {
      working(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    if (
      meta.period > meta.published ||
      meta.published > new Date().toLocaleDateString("sv-SE")
    ) {
      setMsg("Проверьте даты периода и публикации.");
      return;
    }
    const values = {};
    for (const [k, v] of Object.entries(data)) {
      if (v === "") continue;
      const n = number(v);
      if (n == null) {
        setMsg("Проверьте поле «" + labels[k] + "».");
        return;
      }
      values[k] = n;
    }
    if (!Object.keys(values).length) {
      setMsg("Заполните хотя бы один финансовый показатель.");
      return;
    }
    const report = { ...values, ...meta },
      features = ratios(report),
      model = db.research.models?.A;
    const observed = snapshots.find((r) => r.date === snapshot);
    const asOf = observed?.date || meta.published;
    const proxyModel = observed
      ? db.research.proxyModels?.B
      : db.research.proxyModels?.A;
    const observedFeatures = Object.fromEntries(
      Object.entries(observed?.features || {}).filter(
        ([k]) =>
          k.startsWith("market_") ||
          k.startsWith("ra_") ||
          k.startsWith("nkr_"),
      ),
    );
    const x = { ...observedFeatures, ...features };
    const proxy =
      proxyModel && asOf >= proxyModel.usable_from
        ? uploadedPrediction(proxyModel, x, asOf, meta.published)
        : { pd: null, reason: "Нет модели для доступных данных на эту дату" };
    const score =
      model?.usable_from && model.usable_from > asOf
        ? {
            pd: null,
            reason: "Модель обучена позднее даты публикации",
            factors: [],
          }
        : uploadedPrediction(model, features, asOf, meta.published);
    setResult({
      source: file,
      model_version: db.research.version,
      report,
      features,
      as_of: asOf,
      issuer: issuer || null,
      proxy,
      proxy_model: proxyModel?.version,
      proxy_variant: proxyModel?.variant,
      market_features: observedFeatures,
      market_sources: observed?.sources || [],
      altman: altman(report, meta.kind),
      prediction: score,
    });
    setMsg("");
  }
  return (
    <>
      <Panel
        title="Загрузить отчёт"
        sub="Обработка файла выполняется в браузере"
      >
        <div
          className="drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy) load(e.dataTransfer.files[0]);
          }}
        >
          <UploadCloud size={32} />
          <b>{busy ? "Чтение файла…" : "Перетащите файл отчётности"}</b>
          <small>CSV, XLSX или текстовый PDF · до 20 МБ</small>
          <label className="btn">
            Выбрать файл
            <input
              type="file"
              hidden
              disabled={busy}
              accept=".xlsx,.csv,.pdf"
              onChange={(e) => load(e.target.files[0])}
            />
          </label>
        </div>
        <p>
          Первый лист таблицы: два столбца «Показатель» и «Значение» для одного
          периода. В PDF распознаются однозначные пары названий и сумм.
        </p>
        <button
          onClick={() =>
            exportCsv("Шаблон отчётности.csv", [
              ["Показатель", "Значение"],
              ...fields.map((k) => [labels[k], ""]),
            ])
          }
        >
          <Download size={15} /> Скачать шаблон
        </button>
      </Panel>
      <form onSubmit={submit}>
        <Panel title="Проверка и ручной ввод" sub={file}>
          <div className="formgrid">
            {[
              ["period", "Конец отчётного периода"],
              ["published", "Дата публикации"],
            ].map(([k, l]) => (
              <label key={k}>
                {l}
                <input
                  required
                  type="date"
                  value={meta[k]}
                  onChange={(e) => update(k, e.target.value)}
                />
              </label>
            ))}
            {[
              [
                "standard",
                "Стандарт",
                [
                  ["МСФО", "МСФО"],
                  ["РСБУ", "РСБУ"],
                ],
              ],
              [
                "unit",
                "Единица измерения",
                [
                  ["млн ₽", "млн ₽"],
                  ["тыс. ₽", "тыс. ₽"],
                  ["₽", "₽"],
                ],
              ],
              [
                "frequency",
                "Длительность периода",
                [
                  ["annual", "Год"],
                  ["ttm", "Последние 12 месяцев"],
                  ["half", "Полугодие"],
                  ["quarter", "Квартал"],
                ],
              ],
              [
                "kind",
                "Тип компании",
                [
                  ["non_manufacturing", "Непроизводственная"],
                  ["public_manufacturing", "Публичная производственная"],
                  ["private_manufacturing", "Частная производственная"],
                  ["financial", "Банк / финансовая организация"],
                ],
              ],
            ].map(([k, l, opts]) => (
              <label key={k}>
                {l}
                <select
                  value={meta[k]}
                  onChange={(e) => update(k, e.target.value)}
                >
                  {opts.map(([v, s]) => (
                    <option key={v} value={v}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <hr />
          <details>
            <summary>
              Сопоставить отчёт с историческими данными эмитента
            </summary>
            <p>
              Выберите эмитента этого отчёта и срез после публикации. Биржевые и
              рейтинговые признаки добавятся к расчёту вероятности перехода в
              режим «Д».
            </p>
            <div className="formgrid">
              <label>
                Эмитент отчёта
                <select
                  value={issuer}
                  onChange={(e) => {
                    selectIssuer(e.target.value);
                    setSnapshot("");
                    setResult(null);
                  }}
                >
                  <option value="">Новая компания</option>
                  {db.issuers.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Рыночный срез
                <select
                  value={snapshot}
                  onChange={(e) => {
                    setSnapshot(e.target.value);
                    setResult(null);
                  }}
                >
                  <option value="">Только отчётность</option>
                  {snapshots.map((r) => (
                    <option key={r.date} value={r.date}>
                      {date(r.date)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </details>
          <hr />
          <div className="formgrid">
            {fields.map((k) => (
              <label key={k}>
                {labels[k]}
                <input
                  inputMode="decimal"
                  placeholder="Нет данных"
                  value={data[k] ?? ""}
                  onChange={(e) => {
                    setResult(null);
                    setData({ ...data, [k]: e.target.value });
                  }}
                />
              </label>
            ))}
          </div>
          <p role="status">{msg}</p>
          <button className="primary" disabled={busy}>
            Подтвердить и рассчитать
          </button>
        </Panel>
      </form>
      {result && (
        <Panel
          title="Результат анализа"
          sub={
            "Дата расчёта " +
            date(result.as_of) +
            " · отчёт опубликован " +
            date(meta.published)
          }
        >
          <p className="kv">
            <span>
              MARS · PD 6М{" "}
              <MarsFormula
                model={db.research.models?.A}
                prediction={result.prediction}
              />
            </span>
            <b>
              {result.prediction.pd == null
                ? result.prediction.reason
                : fmt(result.prediction.pd * 100, 2) + "%"}
            </b>
          </p>
          <p className="kv">
            <span>
              Вероятность входа в режим «Д» за 6М{" "}
              <MarsFormula
                model={db.research.proxyModels?.[result.proxy_variant]}
                prediction={result.proxy}
              />
            </span>
            <b>
              {result.proxy.pd == null
                ? result.proxy.reason
                : fmt(result.proxy.pd * 100, 2) + "%"}
            </b>
          </p>
          <p className="kv">
            <span>
              Альтман {result.altman.version}{" "}
              <AltmanFormula score={{...result.altman,report:result.report}} kind={result.report.kind} source={result.report.source} issuerName={result.report.issuer_name} />
            </span>
            <b>
              {fmt(result.altman.score, 3)} · {result.altman.zone}
            </b>
          </p>
          {result.proxy.pd != null && (
            <details>
              <summary>Признаки и факторы биржевой оценки</summary>
              <p>
                {result.proxy_model} · срез {date(result.as_of)} · историческая
                проверка
              </p>
              <Table
                heads={["Рыночный или рейтинговый признак", "Значение"]}
                rows={Object.entries(result.market_features).map(([k, v]) => [
                  featureName(k),
                  fmt(v, 4),
                ])}
              />
              <Table
                heads={["Базисный член", "Вклад в логарифм шансов"]}
                rows={result.proxy.factors
                  .filter((f) => f.contribution !== 0)
                  .map((f) => [
                    f.name.split(" × ").map(featureName).join(" × "),
                    fmt(f.contribution, 4),
                  ])}
              />
            </details>
          )}
          {result.altman.missing.length > 0 && (
            <small>
              Для расчёта нужны:{" "}
              {result.altman.missing.map((k) => labels[k] || k).join(", ")}.
            </small>
          )}
          <Table
            heads={["Коэффициент", "Значение"]}
            rows={Object.entries(result.features).map(([k, v]) => [
              <RatioName
                name={k}
                label={labels[k] || k}
                report={result.report}
                value={v}
              />,
              v == null ? "Нет исходных данных или неприменим" : fmt(v, 3),
            ])}
          />
          <button
            onClick={() =>
              download(
                "Аналитический отчёт.json",
                JSON.stringify(result, null, 2),
                "application/json",
              )
            }
          >
            <Download size={16} /> Выгрузить отчёт
          </button>
        </Panel>
      )}
    </>
  );
}
