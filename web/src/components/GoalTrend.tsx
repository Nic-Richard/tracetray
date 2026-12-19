import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import GoalTrendChart from "./GoalTrendChart";

export default function GoalTrend({ page, edits = 0 }: { page: string; edits?: number }) {
  const api = useApi();
  const { siteKey } = useSite();
  const trend = useLoad(() => api.goalTrend(siteKey, page), [api, siteKey, page]);
  const changes = useLoad(() => api.pageChanges(siteKey, page), [api, siteKey, page, edits]);
  if (trend.error) return <section className="panel"><p className="empty">The goal trend didn't load: {trend.error}</p></section>;
  return trend.data ? <GoalTrendChart trend={trend.data} changes={changes.data || []} /> : null;
}
