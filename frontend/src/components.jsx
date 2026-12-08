import React, { useState, useId, useRef, useEffect } from "react";
import { ExternalLink, Inbox } from "lucide-react";

export const fmt = (v, n = 1) =>
  v == null || !Number.isFinite(Number(v))
    ? "—"
    : Number(v).toLocaleString("ru-RU", { maximumFractionDigits: n });
export const date = (v) =>
  v ? String(v).slice(0, 10).split("-").reverse().join(".") : "—";
export const link = (p, id) =>
  "#/" + p + (id ? "/" + encodeURIComponent(id) : "");
export function Source({ url, children = "Источник" }) {
  return /^https?:\/\//.test(url || "") ? (
    <a className="source" href={url} target="_blank" rel="noreferrer">
      {children} <ExternalLink size={13} />
    </a>
  ) : null;
}
export function Empty({ children }) {
  return (
    <div className="empty">
      <Inbox size={19} />
      {children}
    </div>
  );
}
export function Panel({ title, sub, action, children, className = "" }) {
  return (
    <section className={"panel " + className}>
      <header className="panelhead">
        <div>
          <h2>{title}</h2>
          {sub && <small>{sub}</small>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
export function Stat({ title, value, note, icon: Icon, color = "mint" }) {
  return (
    <div className={"stat " + color}>
      <div className="statlabel">
        <span>{title}</span>
        <Icon size={18} />
      </div>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}
export const colors = [
  "#48d5b3",
  "#70a9eb",
  "#ad9be1",
  "#e8b270",
  "#76b7c6",
  "#de8f9e",
];
export function Chart({ series, unit = "%", height = 230, domain }) {
  const container=useRef(null);
  const [chartWidth,setChartWidth]=useState(730);
  const [pos, setPos] = useState(null),
    gid = useId().replace(/:/g, "");
  const lines = series
    .map((s) => ({
      ...s,
      points: s.points
        .filter((p) => domain || (typeof p.v === "number" && Number.isFinite(p.v)))
        .sort((a, b) => a.d.localeCompare(b.d)),
    }))
    .filter((s) => s.points.length);
  useEffect(()=>{const observer=new ResizeObserver(([entry])=>setChartWidth(Math.max(240,entry.contentRect.width)));if(container.current)observer.observe(container.current);return ()=>observer.disconnect()},[lines.length>0]);
  if (!lines.length) return <Empty>За этот период наблюдений нет.</Empty>;
  const dates = [
      ...new Set(lines.flatMap((s) => s.points.map((p) => p.d))),
    ].sort(),
    vals = lines.flatMap((s) => s.points.map((p) => p.v));
  const lo = Math.min(...vals.filter(Number.isFinite)),
    hi = Math.max(...vals.filter(Number.isFinite)),
    pad = Math.max((hi - lo) * 0.1, 0.01);
  const left = 45,
    right = chartWidth-24,
    top = 18,
    bottom = height - 34,
    min = domain?.[0] ?? lo - pad,
    max = domain?.[1] ?? hi + pad;
  const first = Date.parse(dates[0]),
    span = Date.parse(dates.at(-1)) - first;
  const x = (d) =>
      left + ((Date.parse(d) - first) / (span || 1)) * (right - left),
    y = (v) => bottom - ((v - min) / (max - min)) * (bottom - top);
  const active =
    pos == null
      ? null
      : dates.reduce((a, b) =>
          Math.abs(x(a) - pos) < Math.abs(x(b) - pos) ? a : b,
        );
  return (
    <div ref={container} className="chart" onMouseLeave={() => setPos(null)}>
      <svg
        role="img"
        aria-label={"Динамика по датам, " + unit}
        viewBox={`0 0 ${chartWidth} ${height}`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPos(((e.clientX - r.left) / r.width) * chartWidth);
        }}
      >
        <defs>
          <linearGradient id={gid} x2="0" y2="1">
            <stop stopColor={lines[0].color || colors[0]} stopOpacity=".19" />
            <stop offset="1" stopColor={colors[0]} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4].map((i) => {
          const v = min + ((max - min) * i) / 4;
          return (
            <g key={i}>
              <line
                x1={left}
                x2={right}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--border)"
                strokeDasharray="3 5"
              />
              <text x={left - 7} y={y(v) + 4} textAnchor="end">
                {fmt(v, 1)}
              </text>
            </g>
          );
        })}
        {lines.map((s, i) => {
          const ps = s.points,
            path = ps
              .map((p, j) => Number.isFinite(p.v) ? ((j && Number.isFinite(ps[j-1].v)) ? "L" : "M") + x(p.d) + " " + y(p.v) : "")
              .join(" ");
          return (
            <g key={s.name}>
              {i === 0 && !domain && (
                <path
                  d={
                    path +
                    " L" +
                    x(ps.at(-1).d) +
                    " " +
                    bottom +
                    " L" +
                    x(ps[0].d) +
                    " " +
                    bottom +
                    " Z"
                  }
                  fill={"url(#" + gid + ")"}
                />
              )}
              <path
                d={path}
                stroke={s.color || colors[i]}
                fill="none"
                strokeWidth="2.6"
              />
              {domain && ps.filter(p=>Number.isFinite(p.v)).map(p=><circle key={p.d} cx={x(p.d)} cy={y(p.v)} r="2.5" fill={s.color||colors[i]}/>)}
              {!domain && Number.isFinite(ps.at(-1).v) && <circle
                cx={x(ps.at(-1).d)}
                cy={y(ps.at(-1).v)}
                r="3.2"
                fill={s.color || colors[i]}
              />}
            </g>
          );
        })}
        {[
          ...new Set(
            [0, 0.25, 0.5, 0.75, 1].map(
              (i) => dates[Math.round(i * (dates.length - 1))],
            ),
          ),
        ].map((d) => (
          <text key={d} x={x(d)} y={height - 8} textAnchor="middle">
            {date(d).slice(3)}
          </text>
        ))}
        {active && (
          <line
            x1={x(active)}
            x2={x(active)}
            y1={top}
            y2={bottom}
            stroke="#97b1bc"
            strokeDasharray="3 3"
          />
        )}
      </svg>
      {active && (
        <div
          className="tooltip"
          style={{ left: Math.min(70, Math.max(5, (pos / chartWidth) * 100)) + "%" }}
        >
          {date(active)}
          {lines.map((s) => (
            <div key={s.name}>
              {s.name} · {fmt(s.points.find((p) => p.d === active)?.v, 2)}{" "}
              {unit} {s.points.find((p)=>p.d===active)?.status}
            </div>
          ))}
        </div>
      )}
      <div className="legend">
        {lines.map((s, i) => (
          <span key={s.name}>
            <i style={{ background: s.color || colors[i] }} />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}
export function Table({ heads, rows }) {
  return rows.length ? (
    <div className="tablewrap" tabIndex={0} aria-label="Таблица — доступна горизонтальная прокрутка">
      <table>
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j} className={typeof v==="number" || (typeof v==="string" && /^[\d\s.,%×+−—-]+$/u.test(v))?"numeric":undefined}>{v ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty>Нет доступных записей.</Empty>
  );
}
