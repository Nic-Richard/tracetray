import { useState } from "react";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useSelection } from "../state/selection";
import BeforeAfter from "../components/BeforeAfter";
import GoalTrend from "../components/GoalTrend";
import TrendCharts from "../components/TrendCharts";
import GroupShifts from "../components/GroupShifts";

export default function TrendsTab({ page }: { page: string }) {
  const api = useApi();
  const { siteKey } = useSite();
  const { device } = useSelection();
  const trends = useLoad(() => api.uxTrends(siteKey, page, 8), [api, siteKey, page]);
  const [edits, setEdits] = useState(0);
  const changes = useLoad(() => api.pageChanges(siteKey, page), [api, siteKey, page, edits]);
  if (trends.error) return <div className="content"><p className="page-status error" style={{ padding: 0 }}>{trends.error}</p></div>;
  if (!trends.data) return <p className="loading">Loading…</p>;
  return <div className="content">
    {device !== "all" && <p className="ask-note">Only How the groups changed follows the device switch. The other panels count all devices, unless a change was recorded for one.</p>}
    <GoalTrend page={page} edits={edits} />
    <GroupShifts page={page} />
    <BeforeAfter page={page} onChange={() => setEdits(n => n + 1)} />
    <TrendCharts points={trends.data.points} changes={changes.data || []} />
  </div>;
}
