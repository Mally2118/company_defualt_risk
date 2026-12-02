const base = "https://iss.moex.com/iss/";
type Row = Record<string, unknown>;
type Block = { columns: string[]; data: unknown[][] };
type Response = Record<string, Block>;

const boards = ["TQRD", "TQCB", "EQDB", "EQOB"];
const ttl = 15 * 60 * 1000;
const cache = new Map<
  string,
  { until: number; request: ReturnType<typeof load> }
>();
const retry = new Set([408, 429, 500, 502, 503, 504]);

function rows(response: Response, table: string): Row[] {
  const block = response[table];
  if (!Array.isArray(block?.columns) || !Array.isArray(block?.data))
    throw new Error("Некорректная таблица ISS");
  return block.data.map((values) =>
    Object.fromEntries(block.columns.map((key, i) => [key, values[i]])),
  );
}
const n = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(path: string, params: Record<string, string>) {
  const url =
    base +
    path +
    ".json?" +
    new URLSearchParams({ "iss.meta": "off", ...params });
  for (let attempt = 0; ; attempt++) {
    let response: globalThis.Response;
    try {
      response = await fetch(url, {
        credentials: "omit",
        signal: AbortSignal.timeout(12000),
      });
    } catch (error) {
      if (attempt === 1) throw error;
      await delay(1000);
      continue;
    }
    if (response.ok) return [(await response.json()) as Response, url] as const;
    if (attempt === 1 || !retry.has(response.status))
      throw new Error("ISS · HTTP " + response.status);
    const after = Number(response.headers.get("Retry-After"));
    if (after > 10) throw new Error("ISS ограничила частоту запросов");
    await delay(Math.max(1000, after * 1000 || 0));
  }
}

async function load(isin: string) {
  const [detail, source] = await request("securities/" + isin, {
    "iss.only": "description,boards",
  });
  const from = new Date(Date.now() - 366 * 86400000).toISOString().slice(0, 10);
  const known = rows(detail, "boards").filter(
    (b) =>
      b.engine === "stock" &&
      b.market === "bonds" &&
      boards.includes(String(b.boardid)),
  );
  const active = known.filter(
    (b) => typeof b.history_till === "string" && b.history_till >= from,
  );
  const description = Object.fromEntries(
    rows(detail, "description").map((r) => [String(r.name), r.value]),
  );
  const observations = new Map<string, ReturnType<typeof quote>>();
  for (const board of boards) {
    const metadata = active.find((b) => b.boardid === board);
    if (!metadata) continue;
    const security = typeof metadata.secid === "string" ? metadata.secid : isin;
    const path =
      "history/engines/stock/markets/bonds/boards/" +
      board +
      "/securities/" +
      encodeURIComponent(security);
    let start = 0;
    for (let page = 0; page < 16; page++) {
      const [response, url] = await request(path, {
        from,
        start: String(start),
        "iss.only": "history,history.cursor",
      });
      const batch = rows(response, "history"),
        cursor = rows(response, "history.cursor")[0];
      if (!cursor && !batch.length && start === 0) break;
      const total = n(cursor?.TOTAL);
      if (
        total === null ||
        cursor.INDEX !== start ||
        (!batch.length && start < total)
      )
        throw new Error("Неполная страница истории ISS");
      for (const row of batch) {
        if (
          typeof row.TRADEDATE !== "string" ||
          !n(row.NUMTRADES) ||
          n(row.CLOSE) === null
        )
          continue;
        const q = quote(isin, board, row, url),
          key = board + "/" + q.date,
          old = observations.get(key);
        if (
          !old ||
          q.session === 3 ||
          (old.session !== 3 && (q.volume ?? 0) > (old.volume ?? 0))
        )
          observations.set(key, q);
      }
      start += batch.length;
      if (start >= total) break;
      if (page === 15) throw new Error("Достигнут предел пагинации ISS");
    }
  }
  return {
    source,
    retrieved: new Date().toISOString(),
    boards: known,
    description,
    quotes: [...observations.values()].sort((a, b) =>
      a.date.localeCompare(b.date),
    ),
  };
}

function quote(isin: string, board: string, r: Row, source: string) {
  return {
    isin,
    board,
    date: String(r.TRADEDATE),
    source,
    session: n(r.TRADINGSESSION),
    price: n(r.CLOSE),
    yield: n(r.YIELDCLOSE),
    volume: n(r.VOLUME),
    numtrades: n(r.NUMTRADES),
    turnover: n(r.VALUE),
    offer_yield: n(r.YIELDTOOFFER),
    duration_days: n(r.DURATION),
    zspread: n(r.ZSPREAD),
    face: n(r.FACEVALUE),
    coupon: n(r.COUPONPERCENT),
    coupon_value: n(r.COUPONVALUE),
    accrued: n(r.ACCINT),
    offer: r.OFFERDATE,
    quote_currency: r.CURRENCYID,
    yield_basis: r.BONDSUBTYPE,
  };
}

export function moexIssue(isin: string) {
  if (!/^RU[A-Z0-9]{10}$/.test(isin))
    return Promise.reject(new Error("Некорректный ISIN"));
  const old = cache.get(isin);
  if (old && old.until > Date.now()) return old.request;
  const request = load(isin);
  cache.set(isin, { until: Date.now() + ttl, request });
  request.catch(() => {
    if (cache.get(isin)?.request === request) cache.delete(isin);
  });
  return request;
}
