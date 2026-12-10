import { catalogDiagnostics } from "./creditAssessment.js";

interface Issuer {
  id: string;
  name: string;
  inn: string;
  sector: string;
}
interface Issue {
  isin: string;
  issuer_id: string;
  name: string;
}
interface Quote {
  board?: string;
  source?: string;
  prepared?: boolean;
  isin: string;
  date: string;
  price: number | null;
  yield: number | null;
  volume: number | null;
}
interface CreditEvent {
  issuer_id: string;
  isin: string;
  date: string;
  type: string;
  source: string;
}
interface Forecast {
  issuer_id: string;
  target: string;
  date: string;
  pd: number;
  change?: number;
}
interface Market {
  issuers: Issuer[];
  issues: Issue[];
  quotes: Quote[];
  retrieved: string;
}
interface Evidence {
  events: CreditEvent[];
  reports: unknown[];
  ratings: unknown[];
  retrieved: string;
}
interface Research {
  predictions: Forecast[];
  experiments: unknown[];
  stress: unknown[];
  version: string;
}
async function read<T>(name: string, requiredArrays: string[]): Promise<T> {
  const response = await fetch(
    import.meta.env.BASE_URL + "data/" + name + ".json",
  );
  if (!response.ok) throw new Error(name + " · HTTP " + response.status);
  const value = await response.json();
  if (!value || !requiredArrays.every((k) => Array.isArray(value[k])))
    throw new Error("Неверная структура " + name + ".json");
  return value as T;
}
export async function loadSnapshot() {
  const [metadata, m, e, r, overlay, study, studyCases] = await Promise.all([
    fetch(import.meta.env.BASE_URL + "data/dataset-metadata.json").then(r=>r.ok?r.json():null),
    read<Market>("market", ["issuers", "issues", "quotes"]),
    read<Evidence>("evidence", ["reports", "ratings", "events"]),
    read<Research>("research", ["predictions", "experiments", "stress"]),
    read<{ quotes: Quote[]; retrieved: string }>("market-update", [
      "quotes",
    ]).catch(() => null),
    read<any>("legal-study",["legal_trials","paired"]).catch(()=>null),
    read<any>("study-cases",["rows"]).catch(()=>null),
  ]);
  const merged = new Map(m.quotes.map((q) => [q.isin + "/" + q.date, q]));
  const priority = ["EQOB", "EQDB", "TQCB", "TQRD"];
  const known = new Set(m.issues.map((i) => i.isin));
  for (const q of overlay?.quotes || []) {
    if (!known.has(q.isin) || !Number.isFinite(q.price)) continue;
    const key = q.isin + "/" + q.date,
      previous = merged.get(key);
    if (
      priority.indexOf(q.board || "") >= priority.indexOf(previous?.board || "")
    )
      merged.set(key, { ...q, prepared: true });
  }
  const db = prepared({ ...m, quotes: [...merged.values()] }, e, r);
  const analysisDate = [m.retrieved, e.retrieved, ...[...db.q.values()].map((quotes) => quotes.at(-1)?.date)]
    .filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort().at(-1)!;
  return { ...db, metadata, study, studyCases, marketRetrieved: overlay?.retrieved || m.retrieved,
    diagnostics: catalogDiagnostics(db.issuers, db.issues, db.q, e, analysisDate) };
}
function prepared(m: Market, e: Evidence, r: Research) {
  const db = { ...m, ...e, research: r },
    byId = new Map(m.issuers.map((i) => [i.id, i])),
    q = new Map<string, Quote[]>();
  for (const row of m.quotes) {
    if (!q.has(row.isin)) q.set(row.isin, []);
    q.get(row.isin)!.push(row);
  }
  for (const v of q.values()) v.sort((a, b) => a.date.localeCompare(b.date));
  const confirmed = (e: CreditEvent) =>
    ["confirmed", "default", "confirmed_default", "Дефолт"].includes(e.type);
  const eventLabel = (e: CreditEvent) =>
    confirmed(e)
      ? "Дефолт"
      : (
          {
            technical: "Технический дефолт",
            technical_default: "Технический дефолт",
            cured: "Обязательство исполнено",
            other: "Иное нарушение",
          } as Record<string, string>
        )[e.type] || e.type;
  const points = new Map<string, Forecast[]>();
  for (const row of r.predictions || []) {
    const k = row.issuer_id + "/" + row.target;
    if (!points.has(k)) points.set(k, []);
    points.get(k)!.push(row);
  }
  for (const arr of points.values()) {
    arr.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < arr.length; i++)
      arr[i].change = arr[i].pd - arr[i - 1].pd;
  }
  const latest = (id: string) => points.get(id + "/confirmed")?.at(-1) || null;
  const proxyHistory = (id: string) => points.get(id + "/board") || [];
  const proxy = (id: string) => proxyHistory(id).at(-1) || null;
  const bands: [string, number][] = [
    ["До 2%", 0],
    ["От 2 до 10%", 0],
    ["От 10%", 0],
    ["Недостаточно данных", 0],
    ["После дефолта", 0],
  ];
  const defaultIds = new Set(
    e.events.filter(confirmed).map((v) => v.issuer_id),
  );
  for (const i of m.issuers) {
    let p = latest(i.id)?.pd;
    bands[
      defaultIds.has(i.id) ? 4 : p == null ? 3 : p < 0.02 ? 0 : p < 0.1 ? 1 : 2
    ][1]++;
  }
  return {
    ...db,
    byId,
    q,
    confirmed,
    eventLabel,
    latest,
    proxy,
    proxyHistory,
    bands,
    defaultIds,
  };
}
