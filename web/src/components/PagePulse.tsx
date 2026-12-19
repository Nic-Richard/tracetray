import { analysisPeriod, percent, visitCount, type AnalysisResult, type GoalRate, type Timeseries } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useSelection } from "../state/selection";
import { useLoad } from "../lib/useLoad";
import { PERIODS, totalsOf, utcToday } from "../lib/periods";
import { interpretationOf } from "../lib/analysis";
import Timeline from "./Timeline";
import DataTable from "./DataTable";

const FEW = 30;

const signed = (value: number, digits: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}`;

function Share({ part, whole }: { part: number; whole: number }) {
  if (!whole) return <b className="num">–</b>;
  if (whole < FEW) return <b className="num">{part} of {whole}</b>;
  return <b className="num">{percent(part / whole, part / whole < 0.1 ? 1 : 0)}</b>;
}

export default function PagePulse({ page, timeseries, error, goal, result }: {
  page: string | null; timeseries: Timeseries | null; error: string; goal?: GoalRate; result: AnalysisResult | null;
}) {
  const api = useApi();
  const { siteKey } = useSite();
  const { days, from, to, label, device, choose } = useSelection();
  const changes = useLoad(() => (page ? api.pageChanges(siteKey, page) : null), [api, siteKey, page]);

  if (!timeseries) return <section className="panel pulse waiting"><p className="empty">{error ? `Visits by day didn't load: ${error}` : "Loading visits…"}</p></section>;

  const now = totalsOf(timeseries.series, days, from, to, device);
  // Today isn't over, so comparisons stop at yesterday.
  const end = to === days.length && days[to - 1] === utcToday() ? to - 1 : to;
  const span = end - from;
  const current = totalsOf(timeseries.series, days, from, end, device);
  const before = span > 0 && from >= span ? totalsOf(timeseries.series, days, from - span, from, device) : null;
  const comparable = before && before.visits >= FEW && current.visits >= FEW ? before : null;
  const against = `on the ${span} days before`;
  const points = (part: "engaged" | "reached") => comparable && `${signed((current[part] / current.visits - comparable[part] / comparable.visits) * 100, 1)} pts ${against}`;

  const analysed = visitCount(result, "desktop") + visitCount(result, "mobile");
  const inactive = (result?.inactive_count || 0) + (result?.mobile?.inactive_count || 0);
  const comparison = interpretationOf(result)?.device_comparison;

  return (
    <section className="panel pulse">
      <div className="pulse-figures">
        <div>
          <span>Visits</span>
          <b className="num">{now.visits.toLocaleString()}</b>
          {comparable && <small>{signed((current.visits / comparable.visits - 1) * 100, 0)}% {against}</small>}
        </div>
        <div title="10 seconds or more, with a scroll, click or tap">
          <span>Engaged</span>
          <Share part={now.engaged} whole={now.visits} />
          {comparable && <small>{points("engaged")}</small>}
        </div>
        {goal && (
          <div>
            <span>{goal.name}</span>
            <Share part={now.reached} whole={now.visits} />
            {comparable && <small>{points("reached")}</small>}
          </div>
        )}
        <div>
          <span>On phones</span>
          <b className="num">{now.visits ? percent(now.phones) : "–"}</b>
          {now.visits > 0 && <i className="pulse-split" aria-hidden="true"><i style={{ flex: 1 - now.phones, background: "var(--desktop)" }} /><i style={{ flex: now.phones, background: "var(--mobile)" }} /></i>}
        </div>
      </div>
      <Timeline series={timeseries.series} changes={changes.data || []} />
      <DataTable caption={`Visits per day, ${label}`} head={["Day (UTC)", "Desktop", "Phones", "Engaged"]}
        rows={timeseries.series.filter(d => d.date >= days[from] && d.date <= days[to - 1]).map(d => [d.date, device === "mobile" ? 0 : d.desktop, device === "desktop" ? 0 : d.mobile, device === "desktop" ? d.engaged_desktop ?? d.engaged : device === "mobile" ? d.engaged - (d.engaged_desktop ?? 0) : d.engaged])} />
      <div className="pulse-key">
        {device !== "mobile" && <span><i style={{ background: "var(--desktop)" }} />Desktop</span>}
        {device !== "desktop" && <span><i style={{ background: "var(--mobile)" }} />Phones</span>}
        <div className="seg" role="group" aria-label="Period">
          {PERIODS.filter(([n]) => n <= days.length).map(([n, name]) => (
            <button key={n} type="button" className={to === days.length && to - from === n ? "on" : ""} aria-pressed={to === days.length && to - from === n} onClick={() => choose(days.length - n, days.length)}>{name}</button>
          ))}
        </div>
        <span className="pulse-dates num">{label} (UTC)</span>
      </div>
      {changes.error && <p className="pulse-note" role="status">Your marked changes didn't load: {changes.error}</p>}
      {result?.inactive_count != null && analysed > 0 && (
        <details className="pulse-note">
          <summary>{percent(inactive / analysed)} left without interacting in the last analysis</summary>
          <p>They didn't scroll, click, tap or move the cursor. The analysis covers {analysisPeriod(result, "desktop")} and doesn't follow the dates above.</p>
          {comparison && <p>{comparison}</p>}
        </details>
      )}
    </section>
  );
}
