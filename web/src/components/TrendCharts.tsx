import { Line } from "react-chartjs-2";
import { CategoryScale, Chart, LinearScale, LineElement, PointElement, Tooltip } from "chart.js";
import { percent, type UxTrendPoint } from "@tracetray/shared";
import { cssVar, useThemeVersion } from "../lib/palette";
import DataTable from "./DataTable";

Chart.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip);

interface Measure {
  key: keyof UxTrendPoint;
  title: string;
  explain: string;
  format: (value: number) => string;
  share?: boolean;
  color: string;
}

const MEASURES: Measure[] = [
  { key: "engaged", title: "Engaged visits", explain: "Stayed 10 seconds or more and scrolled, clicked or tapped", format: v => percent(v), share: true, color: "--d2" },
  { key: "scroll_depth", title: "Scroll depth", explain: "How far down the page visitors get. Lower isn't always worse: they may find what they need sooner", format: v => percent(v), share: true, color: "--d1" },
  { key: "time_on_page_ms", title: "Time on page", explain: "Average visit length, with visits over 30 minutes counted as 30", format: v => v >= 60000 ? `${(v / 60000).toFixed(1)} min` : `${Math.round(v / 1000)} s`, color: "--d3" },
  { key: "actions_per_visit", title: "Clicks and taps", explain: "Per visit. More can mean interest, or visitors hunting for something", format: v => v.toFixed(1), color: "--d4" }
];

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// A week needs this many visits before its numbers say much.
export const MIN_WEEK_VISITS = 30;

const weekLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

type Change = { day: string; note: string | null };

function marks(series: UxTrendPoint[], changes: Change[]) {
  const first = Date.parse(series[0].week_start);
  return changes.map(change => (Date.parse(`${change.day}T00:00:00Z`) - first) / WEEK_MS).filter(at => at >= 0 && at < series.length).map(at => Math.min(at, series.length - 1));
}

function MeasureCard({ measure, points, theme, changes }: { measure: Measure; points: UxTrendPoint[]; theme: number; changes: Change[] }) {
  const series = points.filter(p => typeof p[measure.key] === "number");
  if (series.length === 0) {
    return <section className="panel trend"><div className="panel-head"><h2>{measure.title}</h2></div><p className="empty">Not measured on this page yet.</p></section>;
  }
  const latest = series[series.length - 1];
  const last = latest[measure.key] as number;
  const earlier = series.slice(0, -1).filter(p => p.visits >= MIN_WEEK_VISITS);
  const baseline = earlier.length ? earlier.reduce((sum, p) => sum + (p[measure.key] as number) * p.visits, 0) / earlier.reduce((sum, p) => sum + p.visits, 0) : null;
  const change = baseline === null ? 0 : measure.share ? last - baseline : baseline ? (last - baseline) / baseline : 0;
  const judged = baseline !== null && latest.visits >= MIN_WEEK_VISITS;
  const moved = judged && Math.abs(change) >= (measure.share ? 0.03 : 0.05);
  const color = cssVar(measure.color);
  const amount = Math.round(Math.abs(change) * 100);
  const label = moved ? `${change > 0 ? "Up" : "Down"} ${amount}${measure.share ? " points" : "%"}` : "About the same";
  const partial = Date.parse(latest.week_start) + WEEK_MS > Date.now() ? series.length - 1 : -1;

  return (
    <section className="panel trend">
      <div className="panel-head">
        <h2>{measure.title}</h2>
        <div className="end">
          {judged && <span className="verdict">{label}</span>}
          <b className="num trend-value">{measure.format(last)}</b>
        </div>
      </div>
      <div className="panel-body">
        <p className="muted">{measure.explain}.{baseline !== null && ` The weeks before averaged ${measure.format(baseline)}.`}</p>
        <div style={{ height: 150, marginTop: 12 }}>
          <Line
            key={theme}
            data={{
              labels: series.map(p => weekLabel(p.week_start)),
              datasets: [{ data: series.map(p => p[measure.key] as number), borderColor: color, backgroundColor: color, borderWidth: 3, pointBorderWidth: 2, pointRadius: 4,
                pointBackgroundColor: series.map((_, i) => (i === partial ? cssVar("--panel") : color)),
                segment: { borderDash: ctx => (ctx.p1DataIndex === partial ? [5, 4] : undefined) } }]
            }}
            plugins={[{
              id: "changes",
              afterDatasetsDraw(chart) {
                const { ctx, chartArea, scales } = chart;
                const step = scales.x.getPixelForValue(1) - scales.x.getPixelForValue(0);
                ctx.save();
                ctx.strokeStyle = cssVar("--ink"); ctx.lineWidth = 1.5; ctx.setLineDash([2, 3]);
                for (const at of marks(series, changes)) {
                  const px = scales.x.getPixelForValue(0) + at * step;
                  ctx.beginPath(); ctx.moveTo(px, chartArea.top); ctx.lineTo(px, chartArea.bottom); ctx.stroke();
                }
                ctx.restore();
              }
            }]}
            options={{
              maintainAspectRatio: false,
              animation: false,
              plugins: { legend: { display: false }, tooltip: { callbacks: { title: items => `Week from ${items[0]?.label}${items[0]?.dataIndex === partial ? ", so far" : ""}`, label: ctx => `${measure.format(ctx.parsed.y ?? 0)}, ${series[ctx.dataIndex].visits.toLocaleString()} visits` } } },
              scales: { x: { grid: { display: false }, ticks: { color: cssVar("--muted"), maxTicksLimit: 5, font: { size: 13 } } }, y: { min: 0, max: measure.share ? 1 : undefined, grace: measure.share ? 0 : "8%", border: { display: false }, grid: { color: cssVar("--line") }, ticks: { color: cssVar("--muted"), maxTicksLimit: 4, font: { size: 12 }, callback: value => measure.format(Number(value)) } } }
            }}
          />
        </div>
      </div>
    </section>
  );
}

export default function TrendCharts({ points, changes = [] }: { points: UxTrendPoint[]; changes?: Change[] }) {
  const theme = useThemeVersion();
  return <>
    <p className="tab-intro">Each point is one week of visits, starting Monday; the hollow one is this week so far. It's compared with the weeks before it once it has {MIN_WEEK_VISITS} visits.</p>
    {points.every(p => !p.visits)
      ? <section className="panel"><p className="empty">No visits to this page in the last few weeks.</p></section>
      : <>
        <div className="trend-grid">{MEASURES.map(measure => <MeasureCard key={measure.key} measure={measure} points={points} theme={theme} changes={changes} />)}</div>
        <DataTable caption="Weekly measures" head={["Week from", "Visits", ...MEASURES.map(m => m.title)]}
          rows={points.map(p => [p.week_start.slice(0, 10), p.visits, ...MEASURES.map(m => typeof p[m.key] === "number" ? m.format(p[m.key] as number) : "–")])} />
      </>}
  </>;
}
