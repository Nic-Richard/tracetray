import { useState } from "react";
import type React from "react";
import { journeyLabel, pageNamer, percent } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useAskAbout } from "../lib/askLink";
import { useSelection } from "../state/selection";
import PagePulse from "../components/PagePulse";
import DeviceSwitch from "../components/DeviceSwitch";
import SiteFlow from "../components/SiteFlow";
import ExpectedPaths from "../components/ExpectedPaths";

type Row = { label: string; count: number; pages: string[]; detail?: string };

// Rows about the same pages light up together across the four lists.
const related = (row: Row, lit: string[]) => lit.every(page => row.pages.includes(page)) || row.pages.length === 1 && lit.includes(row.pages[0]);

function Ranked({ title, note, rows, color, lit, onLight }: { title: string; note: string; rows: Row[]; color: string; lit: string[] | null; onLight: (pages: string[] | null) => void }) {
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <section className="panel">
      <div className="panel-head"><h2>{title}</h2><div className="end"><span className="ask-note">{note}</span></div></div>
      {rows.length === 0 ? <p className="empty">Nothing yet.</p> : (
        <ol className="click-list" style={{ "--fill": color } as React.CSSProperties}>
          {rows.map(row => (
            <li key={row.label} tabIndex={0} className={lit ? related(row, lit) ? "lit" : "dim" : undefined}
              onPointerEnter={() => onLight(row.pages)} onPointerLeave={() => onLight(null)} onFocus={() => onLight(row.pages)} onBlur={() => onLight(null)}>
              <span className="click-text"><b title={row.label}>{row.label}</b></span>
              <span className="meter"><i style={{ width: `${(row.count / max) * 100}%` }} /></span>
              <b className="num">{row.count.toLocaleString()}{row.detail && <small>{row.detail}</small>}</b>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const stepsOf = (path: string) => path.split(/ -> | → /);

export default function Journeys() {
  const api = useApi();
  const { siteKey, site } = useSite();
  const askAbout = useAskAbout();
  const { range, device, label } = useSelection();
  const [lit, setLit] = useState<string[] | null>(null);
  const period = { from: range.from, to: range.to, device: device === "all" ? null : device } as const;
  const journey = useLoad(() => api.journey(siteKey, period), [api, siteKey, range.from, range.to, device]);
  const flow = useLoad(() => api.flow(siteKey, range.from, range.to, period.device), [api, siteKey, range.from, range.to, device]);
  const timeseries = useLoad(() => api.timeseries(siteKey, null, 84), [api, siteKey]);

  if (journey.error) return <div className="content"><p className="page-status error" style={{ padding: 0 }}>{journey.error}</p></div>;
  if (!journey.data) return <p className="loading">Loading…</p>;
  const data = journey.data;
  const journeys = data.total_visitors || 0;
  const name = pageNamer([...data.top_entries, ...data.top_exits].map(r => r.page)
    .concat([...data.top_transitions, ...data.top_paths].flatMap(r => stepsOf(r.path))));
  const lists = { lit, onLight: setLit };

  return (
    <div className="content">
      <div className="section-head site-head">
        <h1 className="section-title">Journeys</h1>
        <DeviceSwitch single={false} />
        <p className="tab-intro" style={{ flexBasis: "100%" }}>How people moved through {site.name}, {label}. A journey is the pages one person opened before a 30 minute break, so one person can make several.</p>
      </div>
      <PagePulse page={null} timeseries={timeseries.data} error={timeseries.error} result={null} />
      <section className="panel">
        <div className="panel-head"><h2>Every route through {site.name}</h2><div className="end"><span className="ask-note">Choose a page to follow it</span></div></div>
        {flow.error ? <p className="empty">The flow didn't load: {flow.error}</p> : !flow.data ? <p className="empty">Loading…</p> : <SiteFlow flow={flow.data} />}
      </section>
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
            <Ranked color="var(--d2)" title="Where journeys start" note="first page" rows={data.top_entries.map(r => ({ label: name(r.page), count: r.count, pages: [r.page] }))} {...lists} />
            <Ranked color="var(--d4)" title="Where journeys end" note="last page, and the share of views that ended there" rows={data.top_exits.map(r => ({ label: name(r.page), count: r.count, pages: [r.page], detail: r.views ? percent(r.count / r.views) : undefined }))} {...lists} />
          </div>
          <Ranked color="var(--d1)" title="Most common moves" note="from one page to the next" rows={data.top_transitions.map(r => ({ label: journeyLabel(r.path, name), count: r.count, pages: stepsOf(r.path) }))} {...lists} />
          <Ranked color="var(--d5)" title="Most common paths" note="first three pages" rows={data.top_paths.map(r => ({ label: journeyLabel(r.path, name), count: r.count, pages: stepsOf(r.path) }))} {...lists} />
          <p><button type="button" className="ask-link" onClick={() => askAbout("Where do people leave the site, and what could keep them going?")}>Ask where people drop off</button></p>
        </>
      )}
      <ExpectedPaths key={siteKey} />
    </div>
  );
}
