import {
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceLine,
  Tooltip,
} from "recharts";
import React from "react";
import { Panel, fmt } from "./components";
export default function Curve({ points, title, xTitle, yTitle, diag = false }) {
  if (!points?.length) return null;
  return (
    <Panel title={title} sub={yTitle + " / " + xTitle}>
      <div className="curve-chart">
        <ResponsiveContainer width="100%" height={230}>
          <ScatterChart>
            <CartesianGrid stroke="#33414c" strokeDasharray="3 5" />
            <XAxis
              type="number"
              dataKey="x"
              domain={[0, 1]}
              name={xTitle}
              stroke="#a2b5bf"
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={[0, 1]}
              name={yTitle}
              width={34}
              stroke="#a2b5bf"
            />
            {diag && (
              <ReferenceLine
                segment={[
                  { x: 0, y: 0 },
                  { x: 1, y: 1 },
                ]}
                stroke="#748790"
                strokeDasharray="4 4"
              />
            )}
            <Tooltip
              formatter={(v) => fmt(v, 4)}
              contentStyle={{ background: "#151f28", borderColor: "#33414c" }}
              itemStyle={{ color: "#d4e4ed" }}
            />
            <Scatter
              data={points.map(([x, y]) => ({ x, y }))}
              fill="#53d7b3"
              line={{ stroke: "#53d7b3", strokeWidth: 2 }}
              shape={points.length > 20 ? () => null : "circle"}
              isAnimationActive={false}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}
