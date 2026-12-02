import { memo, useMemo, useRef, useState } from 'react';
import type { Series } from '../analytics/series';
import { fmt } from '../shared/time';

interface Props {
  series: Series[];
  height?: number;
  yLabel?: string;
  xLabel?: string;
  yMin?: number;
  formatY?: (v: number) => string;
  title?: string;
  testId?: string;
}

const W = 340;
const PAD = { l: 38, r: 10, t: 8, b: 20 };

function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (!(hi > lo)) return [lo];
  const span = hi - lo;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

/**
 * Lightweight SVG line chart: single y-axis, 2px lines, recessive grid,
 * crosshair + tooltip on hover, legend for ≥2 series.
 */
function LineChartImpl({ series, height = 120, yLabel, xLabel = 'simulation years', yMin, formatY = (v) => fmt(v, Math.abs(v) < 10 ? 2 : 0), title, testId }: Props) {
  const [hoverX, setHoverX] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const H = height;
  const { x0, x1, y0, y1 } = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of series) for (const [x, y] of s.points) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
    if (x1 - x0 < 1e-6) x1 = x0 + 0.01;
    if (yMin !== undefined) y0 = Math.min(yMin, y0);
    if (y1 - y0 < 1e-9) y1 = y0 + 1;
    const pad = (y1 - y0) * 0.06;
    return { x0, x1, y0: yMin !== undefined && y0 === yMin ? y0 : y0 - pad, y1: y1 + pad };
  }, [series, yMin]);
  const sx = (x: number) => PAD.l + ((x - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (y: number) => PAD.t + (1 - (y - y0) / (y1 - y0)) * (H - PAD.t - PAD.b);
  const yTicks = niceTicks(y0, y1);
  const xTicks = niceTicks(x0, x1, 4);

  const paths = series.map((s) => {
    let d = '';
    // Decimate to ≤ 400 points for rendering; tooltips use full data.
    const step = Math.max(1, Math.floor(s.points.length / 400));
    for (let i = 0; i < s.points.length; i += step) {
      const [x, y] = s.points[i];
      d += `${d ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
    }
    const last = s.points[s.points.length - 1];
    if (last && step > 1) d += `L${sx(last[0]).toFixed(1)},${sy(last[1]).toFixed(1)}`;
    return { s, d };
  });

  const hover = hoverX === null ? null : series.map((s) => {
    let best: [number, number] | null = null, bd = Infinity;
    for (const p of s.points) { const d = Math.abs(p[0] - hoverX); if (d < bd) { bd = d; best = p; } }
    return { s, p: best };
  });

  const onMove = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const x = x0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (x1 - x0);
    setHoverX(Math.max(x0, Math.min(x1, x)));
  };

  const empty = series.every((s) => s.points.length === 0);
  return (
    <figure className="chart" data-testid={testId}>
      {title && <figcaption className="chart-title">{title}{yLabel && <span className="chart-unit"> · {yLabel}</span>}</figcaption>}
      {series.length > 1 && (
        <div className="chart-legend">
          {series.map((s) => (
            <span key={s.id}><i style={{ background: s.color }} />{s.label}</span>
          ))}
        </div>
      )}
      <div className="chart-body">
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} onPointerMove={onMove} onPointerLeave={() => setHoverX(null)} role="img" aria-label={title}>
          {yTicks.map((t) => (
            <g key={`y${t}`}>
              <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} className="grid" />
              <text x={PAD.l - 5} y={sy(t) + 3} className="tick" textAnchor="end">{formatY(t)}</text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={`x${t}`} x={sx(t)} y={H - 6} className="tick" textAnchor="middle">{t}</text>
          ))}
          {empty && <text x={W / 2} y={H / 2} className="tick" textAnchor="middle">No samples yet</text>}
          {paths.map(({ s, d }) => <path key={s.id} d={d} stroke={s.color} className="line" />)}
          {hover && hoverX !== null && (
            <>
              <line x1={sx(hoverX)} x2={sx(hoverX)} y1={PAD.t} y2={H - PAD.b} className="crosshair" />
              {hover.map(({ s, p }) => p && <circle key={s.id} cx={sx(p[0])} cy={sy(p[1])} r={4} fill={s.color} stroke="#151b18" strokeWidth={2} />)}
            </>
          )}
        </svg>
        {hover && hoverX !== null && (
          <div className="chart-tip" style={{ left: `${(sx(hoverX) / W) * 100}%` }}>
            <div className="tip-x">{xLabel === 'simulation years' ? `Year ${hoverX.toFixed(2)}` : hoverX.toFixed(2)}</div>
            {hover.map(({ s, p }) => p && (
              <div key={s.id} className="tip-row"><i style={{ background: s.color }} />{s.label}<b>{formatY(p[1])}</b></div>
            ))}
          </div>
        )}
      </div>
    </figure>
  );
}

/** Re-render only when data or layout change (formatters are treated as stable). */
export const LineChart = memo(LineChartImpl, (a, b) =>
  a.series === b.series && a.height === b.height && a.title === b.title && a.yLabel === b.yLabel && a.yMin === b.yMin);
