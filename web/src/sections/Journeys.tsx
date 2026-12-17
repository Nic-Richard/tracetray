import type React from "react";
import { journeyLabel, pageLabel, percent } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useAskAbout } from "../lib/askLink";
import ExpectedPaths from "../components/ExpectedPaths";

function Ranked({ title, note, rows, color }: { title: string; note: string; rows: { label: string; count: number }[]; color: string }) {
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <section className="panel">
      <div className="panel-head"><h2>{title}</h2><div className="end"><span className="ask-note">{note}</span></div></div>
      {rows.length === 0 ? <p className="empty">Nothing yet.</p> : (
        <ol className="click-list" style={{ "--fill": color } as React.CSSProperties}>
          {rows.map(row => (
            <li key={row.label}>
              <span className="click-text"><b title={row.label}>{row.label}</b></span>
              <span className="meter"><i style={{ width: `${(row.count / max) * 100}%` }} /></span>
              <b className="num">{row.count.toLocaleString()}</b>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function Journeys() {
  const api = useApi();
  const { siteKey, site } = useSite();
  const askAbout = useAskAbout();
  const journey = useLoad(() => api.journey(siteKey), [api, siteKey]);

  if (journey.error) return <div className="content"><p className="page-status error" style={{ padding: 0 }}>{journey.error}</p></div>;
  if (!journey.data) return <p className="loading">Loading…</p>;
  const data = journey.data;
  const journeys = data.total_visitors || 0;

  return (
    <div className="content">
      <div className="section-head">
        <h1 className="section-title">Journeys</h1>
        <p className="tab-intro">How people moved through {site.name} in the last 30 days: where they arrive, where they go next, and where they leave. A journey is the pages one person opened before a 30 minute break, so one person can make several, and one journey can hold several visits.</p>
      </div>
      {journeys === 0 ? (
        <section className="panel"><div className="empty"><b>No journeys yet</b><p>Journeys appear once people start visiting.</p></div></section>
      ) : (
        <>
          <div className="stat-strip">
            <div style={{ "--accent": "var(--d1)" } as React.CSSProperties}><b className="num">{journeys.toLocaleString()}</b><span>journeys</span></div>
            <div style={{ "--accent": "var(--d2)" } as React.CSSProperties}><b className="num">{percent(data.multi_page_visitors / journeys)}</b><span>had more than one page</span></div>
            <div style={{ "--accent": "var(--d4)" } as React.CSSProperties}><b className="num">{percent(data.single_page_visitors / journeys)}</b><span>ended after one page</span></div>
          </div>
          <div className="split even">
            <Ranked color="var(--d2)" title="Where journeys start" note="first page" rows={data.top_entries.map(r => ({ label: pageLabel(r.page), count: r.count }))} />
            <Ranked color="var(--d4)" title="Where journeys end" note="last page" rows={data.top_exits.map(r => ({ label: pageLabel(r.page), count: r.count }))} />
          </div>
          <Ranked color="var(--d1)" title="Most common moves" note="from one page to the next" rows={data.top_transitions.map(r => ({ label: journeyLabel(r.path), count: r.count }))} />
          <Ranked color="var(--d5)" title="Most common paths" note="first three pages" rows={data.top_paths.map(r => ({ label: journeyLabel(r.path), count: r.count }))} />
          <p><button type="button" className="ask-link" onClick={() => askAbout("Where do people leave the site, and what could keep them going?")}>Ask where people drop off</button></p>
        </>
      )}
      <ExpectedPaths />
    </div>
  );
}
