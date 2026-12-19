import { useEffect, useMemo, useRef, useState } from "react";
import { percent, rateRange, type GoalTrend } from "@tracetray/shared";
import DataTable from "./DataTable";

const HEIGHT = 190, TOP = 22, AXIS = 22, LEFT = 38;
const DAY_MS = 24 * 60 * 60 * 1000;

const rate = (value: number | null) => value === null ? "–" : percent(value, value < 0.1 ? 1 : 0);
const weekLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export default function GoalTrendChart({ trend, changes = [] }: { trend: GoalTrend; changes?: { day: string; note: string | null }[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [!!trend.goal]);

  const { goal, weeks, best } = trend;
  const target = goal?.target ?? null;
  const n = weeks.length;
  const drawn = useMemo(() => {
    const ranges = weeks.map(w => rateRange(w.reached, w.visits));
    const top = Math.max(0.05, target || 0, ...ranges.map(r => r?.[1] ?? 0)) * 1.08;
    const x = (i: number) => LEFT + ((i + 0.5) / n) * (width - LEFT - 8);
    const y = (value: number) => HEIGHT - (value / top) * (HEIGHT - TOP);
    return { ranges, top, x, y };
  }, [weeks, target, n, width]);

  if (!goal) return null;
  const { ranges, top, x, y } = drawn;
  const have = weeks.map((w, i) => ({ w, i, range: ranges[i] })).filter(p => p.w.rate !== null && p.range);
  const partial = weeks.length && Date.parse(`${weeks[weeks.length - 1].week}T00:00:00Z`) + 7 * DAY_MS > Date.now() ? weeks.length - 1 : -1;
  const latest = [...weeks].reverse().find(w => w.rate !== null && w.visits > 0);
  const picked = weeks.find(week => week.week === selected);
  const first = weeks.length ? Date.parse(`${weeks[0].week}T00:00:00Z`) : 0;
  const marks = changes.map(change => ({ ...change, at: (Date.parse(`${change.day}T00:00:00Z`) - first) / (7 * DAY_MS) })).filter(change => change.at >= 0 && change.at < n);
  const line = have.map(p => `${x(p.i)},${y(p.w.rate!)}`).join("L");
  const band = have.length > 1 ? `M${have.map(p => `${x(p.i)},${y(p.range![1])}`).join("L")}L${[...have].reverse().map(p => `${x(p.i)},${y(p.range![0])}`).join("L")}Z` : "";
  const ticks = [0, top / 2, top].map(v => Math.round(v * 100) / 100);
  const hovered = over !== null ? weeks[over] : null;
  const hoverRange = over !== null ? ranges[over] : null;

  return (
    <section className="panel goal-trend">
      <div className="panel-head">
        <h2>Reached {goal.name}, week by week</h2>
        <div className="end"><span className="ask-note">Shading is how much chance alone could move it</span></div>
      </div>
      <div className="panel-body">
        <p className="muted">
          {best ? <>Best week: <b>{rate(best.rate)}</b>, the week of {weekLabel(best.week)}.</> : "A best week shows once a full week has at least 30 visits."}
          {target !== null && latest?.rate != null && <> {latest.rate >= target ? "The latest week is at or above the target." : `The target is ${rate(target)}.`}</>}
        </p>
        <div className="goal-line-chart" ref={box}>
          {width > 0 && n > 0 && (
            <svg width={width} height={HEIGHT + AXIS} role="group" aria-label={`${goal.name} rate by week. Shading shows the range chance alone could explain.`} onPointerLeave={() => setOver(null)}>
              {ticks.map(v => (
                <g key={v}><line className="grid" x1={LEFT} x2={width - 8} y1={y(v)} y2={y(v)} /><text x={LEFT - 6} y={y(v) + 4} textAnchor="end">{percent(v, 0)}</text></g>
              ))}
              {band && <path className="band" d={band} />}
              {target !== null && <g><line className="target" x1={LEFT} x2={width - 8} y1={y(target)} y2={y(target)} /><text x={LEFT + 4} y={y(target) - 5}>target {rate(target)}</text></g>}
              {marks.map((m, i) => <line key={i} className="change" x1={LEFT + (m.at / n) * (width - LEFT - 8)} x2={LEFT + (m.at / n) * (width - LEFT - 8)} y1={8} y2={HEIGHT}><title>{`${weekLabel(m.day)}: ${m.note || "Your change"}`}</title></line>)}
              {have.length > 1 && <path className="rate" d={`M${line}`} />}
              {have.map(p => (
                <circle key={p.w.week} className={`pt${p.i === partial ? " partial" : ""}${best?.week === p.w.week ? " best" : ""}${selected === p.w.week ? " on" : ""}`} cx={x(p.i)} cy={y(p.w.rate!)} r={5}
                  tabIndex={0} role="button" aria-pressed={selected === p.w.week}
                  aria-label={`Week of ${weekLabel(p.w.week)}: ${rate(p.w.rate)}, ${p.w.reached.toLocaleString()} of ${p.w.visits.toLocaleString()} visits`}
                  onPointerEnter={() => setOver(p.i)} onFocus={() => setOver(p.i)} onBlur={() => setOver(null)}
                  onClick={() => setSelected(selected === p.w.week ? null : p.w.week)}
                  onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(selected === p.w.week ? null : p.w.week); } }} />
              ))}
              {weeks.map((w, i) => (i % 3 === 0 || i === n - 1) && <text key={w.week} x={x(i)} y={HEIGHT + 16} textAnchor="middle">{weekLabel(w.week)}</text>)}
            </svg>
          )}
          {hovered && hoverRange && hovered.rate !== null && (
            <div className="chart-tip" style={{ left: Math.min(Math.max(x(over!), 100), Math.max(100, width - 100)) }}>
              <b>Week of {weekLabel(hovered.week)}{over === partial ? ", so far" : ""}</b>
              <span>{rate(hovered.rate)}: {hovered.reached.toLocaleString()} of {hovered.visits.toLocaleString()}. Likely between {percent(hoverRange[0], 0)} and {percent(hoverRange[1], 0)}</span>
            </div>
          )}
        </div>
        <DataTable caption="Goal rate by week" head={["Week from", "Visits", "Reached", "Rate"]} rows={weeks.map(w => [w.week, w.visits, w.reached, rate(w.rate)])} />
        <p className="muted" aria-live="polite" style={{ marginTop: 12 }}>{picked ? `Week of ${weekLabel(picked.week)}: ${rate(picked.rate)} (${picked.reached.toLocaleString()} of ${picked.visits.toLocaleString()} visits).` : "Select a week to see its goal rate and visits."}</p>
      </div>
    </section>
  );
}
