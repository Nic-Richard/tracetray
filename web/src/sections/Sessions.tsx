import { useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import { pageLabel, pageNamer, timeAgo, visitDuration } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useSelection } from "../state/selection";
import PagePulse from "../components/PagePulse";
import DeviceSwitch from "../components/DeviceSwitch";

const SHOWN = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

function TimeStrip({ rows, from, to }: { rows: { session_id: string; start_time: number; device_type: string }[]; from: string; to: string }) {
  const start = Date.parse(`${from}T00:00:00Z`), span = Date.parse(`${to}T00:00:00Z`) + DAY_MS - start;
  if (!rows.length || !(span > 0)) return null;
  return (
    <svg className="time-strip" viewBox="0 0 400 18" preserveAspectRatio="none" role="img" aria-label={`When these ${rows.length} visits happened, ${from} to ${to}`}>
      <line x1="0" x2="400" y1="9" y2="9" stroke="var(--line)" />
      {rows.map(row => <rect key={row.session_id} x={Math.min(398, Math.max(0, ((row.start_time - start) / span) * 400))} y="3" width="2" height="12" rx="1" fill={row.device_type === "mobile" ? "var(--mobile)" : "var(--desktop)"} fillOpacity="0.75" />)}
    </svg>
  );
}

export default function Sessions() {
  const api = useApi();
  const { search } = useLocation();
  const { siteKey, site } = useSite();
  const [page, setPage] = useState("");
  const { range, device, label } = useSelection();
  const timeseries = useLoad(() => api.timeseries(siteKey, null, 84), [api, siteKey]);
  const sessions = useLoad(() => api.recentSessions(siteKey, 100, { from: range.from, to: range.to, device: device === "all" ? null : device }), [api, siteKey, range.from, range.to, device]);
  const pages = useMemo(() => [...new Set((sessions.data ?? []).map(s => s.page))].sort((a, b) => pageLabel(a).localeCompare(pageLabel(b))), [sessions.data]);
  const name = useMemo(() => pageNamer(pages), [pages]);
  // A page picked on another site or in other dates may have no visits here.
  const picked = pages.includes(page) ? page : "";
  const rows = (sessions.data ?? []).filter(s => !picked || s.page === picked).slice(0, SHOWN);
  const open = (target: string) => {
    const next = new URLSearchParams(search);
    next.set("page", target);
    next.delete("group");
    return { pathname: "/pages", search: `?${next}` };
  };

  return (
    <div className="content">
      <div className="section-head site-head">
        <h1 className="section-title">Recent visits</h1>
        <DeviceSwitch single={false} />
        <p className="tab-intro" style={{ flexBasis: "100%" }}>The latest visits to {site.name}, {label}, newest first. Each visit to a page counts once.</p>
      </div>
      <PagePulse page={null} timeseries={timeseries.data} error={timeseries.error} result={null} />
      {sessions.error && <p className="page-status error" style={{ padding: 0 }}>{sessions.error}</p>}
      {!sessions.data && !sessions.error && <p className="loading">Loading…</p>}
      {sessions.data && (
        <section className="panel">
          {sessions.data.length === 0 ? <p className="empty">No finished visits {label}.</p> : (
            <>
              <div className="panel-head">
                <h2>{page ? name(page) : "All pages"}</h2>
                <div className="end">
                  <select className="visits-filter" aria-label="Show visits to" value={picked} onChange={event => setPage(event.target.value)}>
                    <option value="">All pages</option>
                    {pages.map(p => <option key={p} value={p}>{name(p)}</option>)}
                  </select>
                </div>
              </div>
              <TimeStrip rows={rows} from={range.from} to={range.to} />
              <div className="table-scroll">
                <table>
                  <thead><tr><th>When</th><th>Page</th><th className="hide-sm">Came from</th><th>Device</th><th className="right">Time on page</th><th className="right hide-sm">Clicks or taps</th></tr></thead>
                  <tbody>
                    {rows.map(s => (
                      <tr key={s.session_id}>
                        <td>{timeAgo(s.start_time)}</td>
                        <td><span className="cell-page"><Link to={open(s.page)} title={s.page}>{name(s.page)}</Link></span></td>
                        <td className="hide-sm">{s.source ?? ""}</td>
                        <td><span className="device"><span className="dot" style={{ background: s.device_type === "mobile" ? "var(--mobile)" : "var(--desktop)" }} />{s.device_type === "mobile" ? "Phone" : "Desktop"}</span></td>
                        <td className="right num">{visitDuration(s.summary?.duration_ms)}</td>
                        <td className="right num hide-sm">{(s.device_type === "mobile" ? s.summary?.taps : s.summary?.clicks) ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
