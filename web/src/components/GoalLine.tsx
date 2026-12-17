import { useState } from "react";
import { Link, useLocation } from "react-router";
import { countOf, describeGoal, percent, type GoalRates, type Timeseries } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useSelection } from "../state/selection";
import type { Loaded } from "../lib/useLoad";
import { totalsOf } from "../lib/periods";

const shown = (value: number) => percent(value, value < 0.1 ? 1 : 0);

/** The page's goal rate under the page title, or a way to set one. */
export default function GoalLine({ page, rates, timeseries }: { page: string; rates: Loaded<GoalRates>; timeseries: Timeseries | null }) {
  const api = useApi();
  const { siteKey } = useSite();
  const { days, from, to, label, device } = useSelection();
  const { search } = useLocation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  if (rates.error) return <p className="goal-line empty-goal" role="status">The goal rate didn't load: {rates.error}. <button type="button" className="link-button" onClick={rates.reload}>Try again</button></p>;
  if (!rates.data) return <div className="goal-line" />;
  const goals = rates.data.goals;
  if (!goals.length) {
    return (
      <p className="goal-line empty-goal">
        No goal for this page yet: <Link to={{ pathname: "/pages/clicks", search }}>pick a button on Clicks</Link>, or <Link to={{ pathname: "/setup", search, hash: "#goals" }}>set one in Setup</Link>.
      </p>
    );
  }

  const goal = goals[0];
  async function choose(id: string) {
    setSaving(true);
    setError("");
    try {
      await api.setMainGoal(siteKey, page, id);
      rates.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't save");
    } finally {
      setSaving(false);
    }
  }

  const totals = timeseries ? totalsOf(timeseries.series, days, from, to, device) : null;
  const rate = totals?.visits ? totals.reached / totals.visits : null;
  const who = device === "all" ? "visit" : device === "desktop" ? "desktop visit" : "phone visit";
  const checking = goal.backfill === "queued" || goal.backfill === "running";
  return (
    <div className="goal-line">
      <span className="goal-rate num">{rate === null ? "–" : shown(rate)}</span>
      <span className="goal-what" title={describeGoal(goal)}>
        <b>{goals.length > 1 ? (
          <select value={goal.id} onChange={event => choose(event.target.value)} disabled={saving} aria-label="Goal shown for this page">
            {goals.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        ) : goal.name}</b>
        <small>{checking ? "Checking past visits…" : totals ? `${totals.reached.toLocaleString()} of ${countOf(totals.visits, who)}, ${label}` : label}</small>
      </span>
      {goal.target != null && rate !== null && device === "all" && (
        rate >= goal.target
          ? <span className="goal-progress met">Target of {shown(goal.target)} reached</span>
          : <span className="goal-progress">
              <span className="meter" aria-hidden="true"><i style={{ width: `${(rate / goal.target) * 100}%`, background: "var(--good)" }} /></span>
              {Math.round((rate / goal.target) * 100)}% of the way to {shown(goal.target)}
            </span>
      )}
      {error && <span className="form-error" role="alert">{error}</span>}
    </div>
  );
}
