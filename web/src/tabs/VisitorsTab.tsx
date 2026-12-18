import type React from "react";
import { countOf, earlySignLines, goalDrivers, pagePath, percent, smallSampleNote, visitCount, visitorIntro, whatPeopleDid, type AnalysisResult, type VisitorField as VisitorFieldData } from "@tracetray/shared";
import { alikeNote, deviceAnalysis, inactiveVisits, INACTIVE_TEXT, visitorTypes } from "../lib/analysis";
import { groupColors } from "../lib/palette";
import TraitBars from "../components/TraitBars";
import { Link, useLocation } from "react-router";
import VisitorField from "../components/VisitorField";
import PatternDumbbells from "../components/PatternDumbbells";
import GroupSignature from "../components/GroupSignature";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useAskAbout } from "../lib/askLink";
import { useState } from "react";
import { useDevice } from "../lib/useDevice";
import { useSelection } from "../state/selection";

// Whole percentages, like the sentences beside them, unless that would round a few visits down to 0%.
const rate = (value: number) => percent(value, value > 0 && value < 0.01 ? 1 : 0);

export default function VisitorsTab({ result, page }: { result: AnalysisResult; page: string }) {
  const device = useDevice();
  const api = useApi();
  const { siteKey } = useSite();
  const { search } = useLocation();
  const routes = useLoad(() => api.groupRoutes(siteKey, page, device), [api, siteKey, page, device, result.ran_at]).data?.routes ?? null;
  const [focus, setFocus] = useState<number | null>(null);
  const loaded = useLoad(() => api.visitorField(siteKey, page, device), [api, siteKey, page, device, result.ran_at]);
  const { group, setGroup } = useSelection();
  const askAbout = useAskAbout();
  const types = visitorTypes(result, device);
  const colors = groupColors(types.map(t => t.key));
  const source = deviceAnalysis(result, device);
  const alike = alikeNote(result, device);
  const inactive = inactiveVisits(result, device);
  const drivers = goalDrivers(result, device);
  const early = earlySignLines(result, device);
  const patterns = source?.goal_patterns?.patterns ?? null;
  const sampleNote = smallSampleNote(visitCount(result, device), device);
  const picked = types.some(type => type.id === group);

  return (
    <div className="content">
      <div className="tab-intro">
        <p>{visitorIntro(result, device, types.length)}</p>
        {sampleNote && <p className="sample-note">{sampleNote}</p>}
      </div>
      <div className="visitor-split">
        <FieldPanel loaded={loaded} grouped={types.length > 0 && !alike} focus={focus} noun={`${device} visits`}
          groups={types.map((type, i) => ({ id: type.id, name: type.headline, color: colors[i] }))} />
        {types.length > 0 && !alike && loaded.data?.field && (
          <section className="panel groups-pane">
            <div className="panel-head"><h2>Groups</h2></div>
            <div className="group-rows">
              {types.map((type, i) => (
                <div className="group-row" key={type.id} tabIndex={0} onPointerEnter={() => setFocus(type.id)} onPointerLeave={() => setFocus(null)} onFocus={() => setFocus(type.id)} onBlur={() => setFocus(null)}>
                  <div className="group-row-top"><span className="group-dot" style={{ background: colors[i] }} /><b>{type.headline}</b><em>{rate(type.share)} of visits</em></div>
                  <div className="group-row-body">
                    {routes && <GroupSignature routes={routes} id={type.id} color={colors[i]} />}
                    <div className="group-row-facts">
                      {type.story?.summary && <p>{type.story.summary}</p>}
                      {type.story?.goal && (
                        <>
                          <svg className="goal-share" width="100%" height="10" aria-hidden="true">
                            <rect width="100%" height="10" rx="3" fill="var(--canvas)" />
                            <rect width={`${Math.min(100, type.story.goal.rate * 100)}%`} height="10" rx="3" fill="var(--goal)" />
                            <line x1={`${Math.min(100, type.story.goal.average * 100)}%`} x2={`${Math.min(100, type.story.goal.average * 100)}%`} y1="-2" y2="12" stroke="var(--ink)" strokeWidth="2" />
                          </svg>
                          <span className="muted">{rate(type.story.goal.rate)} reached {type.story.goal.name}, visits that interacted {rate(type.story.goal.average)}</span>
                        </>
                      )}
                      {routes && <Link className="ask-link" to={{ pathname: "/pages/attention", search: traceSearch(search, type.id) }}>Trace this group</Link>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="panel-body">
              <details>
                <summary>For analysts</summary>
                <p className="muted">
                  Groups {source?.structure === "clear" ? "are clearly separated" : "overlap but are real"}.
                  {typeof source?.silhouette_score === "number" ? ` Silhouette ${source.silhouette_score.toFixed(2)}.` : ""}
                  {typeof source?.stability === "number" ? ` Stability ${source.stability.toFixed(2)} across resamples.` : ""}
                  {typeof source?.algorithm_agreement === "number" ? ` A second clustering method agrees ${source.algorithm_agreement.toFixed(2)}.` : ""}
                  {" "}The map keeps {Math.round(loaded.data.field.explained * 100)}% of the differences between visits, so read closeness as approximate.
                </p>
              </details>
            </div>
          </section>
        )}
      </div>
      {(alike || sampleNote) && loaded.data?.field && (() => {
        const did = whatPeopleDid(loaded.data.field, loaded.data.sections, inactive?.count ?? 0);
        return did && (
          <section className="panel">
            <div className="panel-head"><h2>What people did</h2></div>
            <div className="panel-body did-list">
              {did.rows.map(row => (
                <div className="did-row" key={row.key}>
                  <span>{row.label}</span><b className="num">{rate(row.share)}</b>
                  <div className="meter" aria-hidden="true"><i style={{ width: `${row.share * 100}%` }} /></div>
                </div>
              ))}
              <p className="muted">Each of the {did.total.toLocaleString()} visits is counted once, under the last of these it did.{did.noLayout ? " This page has no layout picture yet, so reading on means scrolling past halfway." : ""}</p>
            </div>
          </section>
        );
      })()}
      {types.length === 0 ? (
        <section className="panel"><p className="empty">{source?.failure?.message || `Not enough ${device} visits yet to sort them into groups.`}</p></section>
      ) : (
        <div className="type-grid">
          {alike ? (
            <section className="panel type-card" style={{ "--type": "var(--d1)", "--fill": "var(--d1)" } as React.CSSProperties}>
              <div className="panel-head">
                <h2>No reliable groups found</h2>
                <div className="end"><span className="share num">{Math.round((1 - (inactive?.share || 0)) * 100)}%</span></div>
              </div>
              <div className="panel-body type-body">
                <div className="meter" aria-hidden="true"><i style={{ width: `${(1 - (inactive?.share || 0)) * 100}%` }} /></div>
                <p className="muted">{countOf(source?.session_count || 0, "visit")}</p>
                <p>{alike}</p>
                <button type="button" className="ask-link" onClick={() =>
                  askAbout(`How do ${device} visitors use ${pagePath(page)}, and what should I change?`)}>
                  Ask about these visitors
                </button>
              </div>
            </section>
          ) : types.map((type, i) => (
            <section className={`panel type-card${group === type.id ? " chosen" : picked ? " other" : ""}`} key={type.id} onPointerEnter={() => setFocus(type.id)} onPointerLeave={() => setFocus(null)} onFocus={() => setFocus(type.id)} onBlur={() => setFocus(null)} style={{ "--type": colors[i], "--fill": colors[i] } as React.CSSProperties}>
              <div className="panel-head">
                <h2><button type="button" className="type-name" aria-pressed={group === type.id} onClick={() => setGroup(group === type.id ? null : type.id)}>{type.headline}</button></h2>
                <div className="end"><span className="share num">{Math.round(type.share * 100)}%</span></div>
              </div>
              <div className="panel-body type-body">
                <div className="meter" aria-hidden="true"><i style={{ width: `${type.share * 100}%` }} /></div>
                <p className="muted">{countOf(type.sessions, `${device} visit`)}{type.age ? ` · ${type.age}` : ""}{type.trend && <span className="who-trend">{type.trend.up ? "▲" : "▼"} {type.trend.text}</span>}</p>
                {type.story?.goal && (
                  <p className="group-goal">
                    <span className={`verdict ${type.story.goal.standing === "above" ? "better" : type.story.goal.standing === "below" ? "worse" : ""}`}>{rate(type.story.goal.rate)} reached {type.story.goal.name}</span>
                    <small>{device} visits that interacted {rate(type.story.goal.average)}</small>
                  </p>
                )}
                {type.lever && <p className="who-lever" title={type.lever.full}>{type.lever.short}</p>}
                {type.story?.summary !== undefined ? type.story.summary && <p>{type.story.summary}</p> : !type.story?.traits?.length && type.story?.body && <p>{type.story.body}</p>}
                {(type.story?.traits?.length || 0) > 0 && (
                  <>
                    <h3>Against the page average</h3>
                    <TraitBars traits={type.story!.traits!} color={colors[i]} />
                  </>
                )}
                {(type.story?.suggestions?.length || 0) > 0 && (
                  <>
                    <h3>What to try</h3>
                    <ul>{type.story!.suggestions.map(s => <li key={s}>{s}</li>)}</ul>
                  </>
                )}
                <button type="button" className="ask-link" onClick={() =>
                  askAbout(`What should I change on ${pagePath(page)} for the "${type.headline}" ${device} visitors, and why?`)}>
                  Ask about this group
                </button>
              </div>
            </section>
          ))}
          {inactive && (
            <section className="panel type-card" style={{ "--type": "var(--d-neutral)", "--fill": "var(--d-neutral)" } as React.CSSProperties}>
              <div className="panel-head">
                <h2>Left without interacting</h2>
                <div className="end"><span className="share num">{Math.round(inactive.share * 100)}%</span></div>
              </div>
              <div className="panel-body type-body">
                <div className="meter" aria-hidden="true"><i style={{ width: `${inactive.share * 100}%` }} /></div>
                <p className="muted">{countOf(inactive.count, "visit")}</p>
                {inactive.goal?.rate ? <p className="group-goal"><span className="verdict">{rate(inactive.goal.rate)} reached {inactive.goal.name}</span></p> : null}
                <p>{INACTIVE_TEXT[device]} Some read without touching anything; others left straight away. They can't be grouped, since there's no behaviour to compare.</p>
              </div>
            </section>
          )}
        </div>
      )}
      {(drivers || early.length > 0) && (
        <section className="panel driver-panel">
          <div className="panel-head"><h2>What goes with reaching {result.goal?.name}</h2></div>
          <div className="panel-body">
            {drivers && (
              <>
                {drivers.intro && <p className="muted">{drivers.intro}</p>}
                {patterns && <PatternDumbbells patterns={patterns} goal={result.goal?.name ?? "the goal"} />}
                <details className="driver-more"><summary>Read these as sentences</summary>
                  <ul className="driver-list">{drivers.lines.map(line => <li key={line}>{line}</li>)}</ul>
                </details>
                <p className="muted">These go together with reaching the goal. They don't show that one causes the other.</p>
              </>
            )}
            {early.length > 0 && (
              <>
                <h3>Early signs</h3>
                <p className="muted">{drivers ? "Not enough evidence to be sure of these, so they're leads to watch, not findings." : "Not enough evidence to confirm anything yet. These are leads to watch, not findings."}</p>
                <ul className="driver-list">{early.map(line => <li key={line}>{line}</li>)}</ul>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function FieldPanel({ loaded, grouped, focus, noun, groups }: { loaded: ReturnType<typeof useLoad<VisitorFieldData>>; grouped: boolean; focus: number | null; noun: string; groups: { id: number; name: string; color: string }[] }) {
  const data = loaded.data;
  if (loaded.error) return <section className="panel"><p className="empty">The map of visits didn't load: {loaded.error}</p></section>;
  if (!data) return loaded.loading ? <p className="loading">Loading…</p> : null;
  if (!data.field) {
    return data.needs_refresh ? (
      <section className="panel"><div className="panel-head"><h2>Every visit, one dot each</h2></div>
        <p className="panel-note">This analysis was saved before the visit map existed. Refresh the analysis to see it.</p></section>
    ) : null;
  }
  return (
    <section className="panel field-panel">
      <div className="panel-head"><h2>{data.field.visits.toLocaleString()} visits, one dot each</h2></div>
      <div className="panel-body">
        <VisitorField field={data.field} goal={data.goal} sections={data.sections} changes={data.changes} groups={groups} grouped={grouped} focus={focus} noun={noun} />
        <p className="muted field-note">The map keeps {Math.round(data.field.explained * 100)}% of the differences between visits, so read closeness as approximate.</p>
      </div>
    </section>
  );
}

function traceSearch(search: string, group: number) {
  const next = new URLSearchParams(search);
  next.set("group", String(group));
  return `?${next}`;
}
