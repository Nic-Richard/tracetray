import { useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import { pageLabel, timeAgo, visitDuration } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";

const SHOWN = 50;

export default function Sessions() {
  const api = useApi();
  const { search } = useLocation();
  const { siteKey, site } = useSite();
  const [page, setPage] = useState("");
  const sessions = useLoad(() => api.recentSessions(siteKey, 100), [api, siteKey]);
  const pages = useMemo(() => [...new Set((sessions.data ?? []).map(s => s.page))].sort((a, b) => pageLabel(a).localeCompare(pageLabel(b))), [sessions.data]);
  const rows = (sessions.data ?? []).filter(s => !page || s.page === page).slice(0, SHOWN);
  const open = (target: string) => {
    const next = new URLSearchParams(search);
    next.set("page", target);
    next.delete("group");
    return { pathname: "/pages/overview", search: `?${next}` };
  };

  return (
    <div className="content">
      <div className="section-head">
        <h1 className="section-title">Recent visits</h1>
        <p className="tab-intro">The latest visits to {site.name}, newest first. Each visit to a page counts once.</p>
      </div>
      {sessions.error && <p className="page-status error" style={{ padding: 0 }}>{sessions.error}</p>}
      {!sessions.data && !sessions.error && <p className="loading">Loading…</p>}
      {sessions.data && (
        <section className="panel">
          {sessions.data.length === 0 ? <p className="empty">No finished visits yet.</p> : (
            <>
              <div className="panel-head">
                <h2>{page ? pageLabel(page) : "All pages"}</h2>
                <div className="end">
                  <select className="visits-filter" aria-label="Show visits to" value={page} onChange={event => setPage(event.target.value)}>
                    <option value="">All pages</option>
                    {pages.map(p => <option key={p} value={p}>{pageLabel(p)}</option>)}
                  </select>
                </div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>When</th><th>Page</th><th className="hide-sm">Came from</th><th>Device</th><th className="right">Time on page</th><th className="right hide-sm">Clicks or taps</th></tr></thead>
                  <tbody>
                    {rows.map(s => (
                      <tr key={s.session_id}>
                        <td>{timeAgo(s.start_time)}</td>
                        <td><span className="cell-page"><Link to={open(s.page)} title={s.page}>{pageLabel(s.page)}</Link></span></td>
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
