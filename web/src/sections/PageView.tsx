import { lazy, Suspense, useEffect, useState } from "react";
import { Link, NavLink, useLocation, useParams } from "react-router";
import { MIN_ANALYSIS_VISITS as MIN_SESSIONS, analysisPeriod, countOf, isPageGroup, pageLabel, pagePath, timeAgo, type GoalRate, type Stats, type Timeseries } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useSelection } from "../state/selection";
import { useLoad } from "../lib/useLoad";
import { heatColor } from "../lib/heat";
import { readSession, writeSession } from "../lib/storage";
import GroupPages from "../components/GroupPages";
import WhoVisits from "../components/WhoVisits";
import PagePulse from "../components/PagePulse";
import DeviceSwitch from "../components/DeviceSwitch";
import SummaryPanel from "../components/SummaryPanel";
import Icon from "../components/Icon";
import Menu from "../components/Menu";
import ClicksTab from "../tabs/ClicksTab";
import GoalLine from "../components/GoalLine";

const VisitorsTab = lazy(() => import("../tabs/VisitorsTab"));
const AttentionTab = lazy(() => import("../tabs/AttentionTab"));
const TrendsTab = lazy(() => import("../tabs/TrendsTab"));
const DetailsTab = lazy(() => import("../tabs/DetailsTab"));

const TIMELINE_DAYS = 84;
const TABS = [
  { key: "", label: "Overview" },
  { key: "visitors", label: "Visitors" },
  { key: "attention", label: "Attention and clicks" },
  { key: "trends", label: "Trends" },
  { key: "details", label: "Details" }
];

/** Why a page can't be sorted into visitor groups yet, in the page's own numbers. */
function readiness(stats: Stats): string {
  const total = stats.total_sessions;
  const active = stats.analysable_sessions;
  if (total === 0) return "Nobody has visited this page yet.";
  const counted = `${total.toLocaleString()} visit${total === 1 ? "" : "s"} so far, and ${active === total ? "all" : active.toLocaleString()} of them involved moving the cursor, clicking, tapping or scrolling`;
  if (active >= MIN_SESSIONS) return `This page has ${counted}. That's enough to sort visitors into groups.`;
  return `This page has ${counted}. TraceTray studies those to sort visitors into groups, and needs at least ${MIN_SESSIONS}.`;
}

function matchesPattern(path: string, pattern: string): boolean {
  const parts = path.split("/").filter(Boolean);
  const rule = pattern.split("/").filter(Boolean);
  return parts.length === rule.length && rule.every((segment, i) => segment.startsWith(":") || segment === parts[i]);
}

function GroupingNudge({ page }: { page: string }) {
  const api = useApi();
  const { siteKey } = useSite();
  const { search } = useLocation();
  const dismissKey = `tracetray.nudge-dismissed.${siteKey}`;
  const [dismissed, setDismissed] = useState(() => readSession(dismissKey) === "1");
  const groups = useLoad(() => api.pageGroups(siteKey), [api, siteKey]);
  const match = isPageGroup(page) ? undefined : groups.data?.suggestions.find(s => matchesPattern(pagePath(page), s.pattern));
  if (groups.error && !dismissed && !isPageGroup(page)) return <p className="page-status error" role="status" style={{ padding: 0 }}>Grouping suggestions didn't load: {groups.error}</p>;
  if (!match || dismissed) return null;
  return (
    <div className="nudge">
      <div>
        <b>This page could be part of a group</b>
        <p>{match.pages.toLocaleString()} pages follow the pattern <code>{match.pattern}</code>. Grouping them gives you one view of all of them, with enough visits to sort into visitor groups sooner.</p>
      </div>
      <Link className="btn" to={{ pathname: "/setup", search }}>Review the suggestion</Link>
      <button type="button" className="nudge-close" aria-label="Hide this suggestion until your next visit" onClick={() => { writeSession(dismissKey, "1"); setDismissed(true); }}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

function Overview({ page, stats, timeseries, timeseriesError, goal, groupSize, onRefresh, refreshing }: {
  page: string; stats: Stats; timeseries: Timeseries | null; timeseriesError: string; goal?: GoalRate; groupSize?: number; onRefresh: () => void; refreshing: boolean;
}) {
  const result = stats.last_analysis;

  return (
    <div className="content">
      <PagePulse page={page} timeseries={timeseries} error={timeseriesError} goal={goal} result={result} />
      <GroupingNudge page={page} />
      <div className="split">
        <div className="split-stack">
          {isPageGroup(page) && <GroupPages key={page} page={page} groupSize={groupSize || 0} />}
          {result && <SummaryPanel key={`${result.site_key}:${page}`} result={result} page={page} />}
        </div>
        {result ? <WhoVisits result={result} page={page} /> : (
          <section className="panel">
            <div className="empty">
              <b>No visitor groups yet</b>
              <p>{readiness(stats)}</p>
              {stats.analysable_sessions >= MIN_SESSIONS && <p style={{ marginTop: 14 }}><button type="button" className="btn primary" onClick={onRefresh} disabled={refreshing}>Analyze this page</button></p>}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function LockedPage() {
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1))
    .toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <div className="content">
      <section className="panel locked-panel">
        <Icon name="lock" size={22} />
        <h2>This page is past your plan's page limit</h2>
        <p>TraceTray is still collecting its visits, so nothing is lost. It opens again on {month}, or as soon as you move to a plan with more pages.</p>
        <p><a className="btn primary" href="/pricing">See plans</a></p>
      </section>
    </div>
  );
}

function MoreMenu({ onRefreshAll, onReset, busy }: { onRefreshAll: () => void; onReset: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="more">
      <button type="button" className="btn" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="menu" disabled={busy}>More</button>
      {open && (
        <Menu label="More page actions" className="menu-right" onClose={() => setOpen(false)}>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onRefreshAll(); }}>Refresh all pages</button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onReset(); }}>Clear this page's history</button>
        </Menu>
      )}
    </div>
  );
}

export default function PageView({ onPickPage, onJump }: { onPickPage: () => void; onJump: () => void }) {
  const api = useApi();
  const { siteKey, page, pages, pagesError, reloadPages } = useSite();
  const { tab = "" } = useParams();
  const { search } = useLocation();
  const here = `${siteKey}:${page}`;
  const [message, setMessage] = useState<{ here: string; text: string; error?: boolean; carry?: boolean } | null>(null);
  const setStatus = (next: { text: string; error?: boolean; carry?: boolean }) => setMessage({ here, ...next });
  const status = message?.here === here ? message : null;
  const [refreshing, setRefreshing] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const confirmReset = confirming === here;
  useEffect(() => {
    setConfirming(null);
    // Clearing a page's history moves to another page, and the confirmation goes along.
    setMessage(last => (last?.carry && last.here.startsWith(`${siteKey}:`) ? { ...last, here, carry: false } : null));
  }, [here]);

  const locked = !!pages?.find(p => p.page === page)?.locked;
  const stats = useLoad(() => (page && !locked ? api.stats(siteKey, page) : null), [api, siteKey, page, locked]);
  const rates = useLoad(() => (page && !locked ? api.goalRates(siteKey, page, 30) : null), [api, siteKey, page, locked]);
  const goal = rates.data?.goals[0];
  const goalKnown = Boolean(rates.data || rates.error);
  const timeseries = useLoad(() => (page && !locked && goalKnown ? api.timeseries(siteKey, page, TIMELINE_DAYS, goal?.id) : null), [api, siteKey, page, locked, goalKnown, goal?.id]);
  const { device, label: period } = useSelection();

  if (!pages && pagesError) {
    return (
      <div className="placeholder-section">
        <h1>Your pages didn't load</h1>
        <p>{pagesError}</p>
        <p><button type="button" className="btn primary" onClick={reloadPages}>Try again</button></p>
      </div>
    );
  }
  if (!pages) return <p className="loading">Loading…</p>;
  if (!page) {
    return (
      <div className="placeholder-section">
        <h1>No pages yet</h1>
        {status && <p role="status">{status.text}</p>}
        <p>Add the tracking snippet from Setup to your site. Pages show up here as soon as someone visits.</p>
        <p><Link className="btn primary" to={{ pathname: "/setup", search }}>Get the snippet</Link></p>
      </div>
    );
  }

  const summary = pages.find(p => p.page === page);
  const max = Math.max(1, ...pages.map(p => p.sessions));
  const label = pageLabel(page);
  const path = pagePath(page);

  async function refresh() {
    if (!page) return;
    setRefreshing(true);
    setStatus({ text: "Analyzing visits…" });
    try {
      const permit = await api.analysisPermit(siteKey, "page");
      const run = await api.runAnalysis(siteKey, permit.permit_token, page);
      const failure = run.result.failure;
      setStatus(failure
        ? { text: failure.message || `Not enough visits to sort into groups yet (${failure.have ?? 0} of the ${failure.needed ?? MIN_SESSIONS} needed).` }
        : { text: `Updated. ${permit.remaining_free_today} more refresh${permit.remaining_free_today === 1 ? "" : "es"} for this site today.` });
      stats.reload();
      reloadPages();
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message.charAt(0).toUpperCase() + err.message.slice(1) : "The analysis didn't finish.", error: true });
    } finally {
      setRefreshing(false);
    }
  }

  async function refreshAll() {
    const eligible = (pages || []).filter(p => p.analysable >= MIN_SESSIONS && !p.locked);
    if (!eligible.length) { setStatus({ text: `No page has ${MIN_SESSIONS} visits with movement, clicks or scrolling yet.`, error: true }); return; }
    setRefreshing(true);
    try {
      const permit = await api.analysisPermit(siteKey, "all", eligible.length);
      for (let i = 0; i < eligible.length; i++) {
        setStatus({ text: `Analyzing ${i + 1} of ${eligible.length}: ${pageLabel(eligible[i].page)}` });
        await api.runAnalysis(siteKey, permit.permit_token, eligible[i].page);
      }
      setStatus({ text: `Refreshed ${eligible.length} page${eligible.length === 1 ? "" : "s"}.` });
      stats.reload();
      reloadPages();
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message.charAt(0).toUpperCase() + err.message.slice(1) : "The refresh stopped.", error: true });
    } finally {
      setRefreshing(false);
    }
  }

  async function resetHistory() {
    if (!page) return;
    setRefreshing(true);
    try {
      const result = await api.resetPage(siteKey, page);
      setStatus({ text: `Cleared ${result.deleted_sessions.toLocaleString()} visits from ${label}. New visits start a fresh history.`, carry: true });
      setConfirming(null);
      reloadPages();
      stats.reload();
      timeseries.reload();
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : "The history wasn't cleared.", error: true });
    } finally {
      setRefreshing(false);
    }
  }

  const lastRun = stats.data?.last_analysis?.ran_at;
  return (
    <>
      <div className="page-tools">
        <div className="frame">
          <button type="button" className="page-pick" onClick={onPickPage}>
            <span className="heat" style={{ background: heatColor(summary?.sessions || 0, max) }} />
            <div><b>{label}</b><small>{summary?.pages_in_group ? `${path}, ${countOf(summary.pages_in_group, "page")}` : path}</small></div>
            <Icon name="chevron" size={14} />
          </button>
          <h1>{label}{label !== path && <code title={summary?.pages_in_group ? countOf(summary.pages_in_group, "page") : undefined}>{path}</code>}</h1>
          {!locked && tab !== "details" && <DeviceSwitch single={tab === "visitors" || tab === "attention" || tab === "clicks"} />}
          <button type="button" className="btn jump-open" onClick={onJump}>Jump to <kbd>/</kbd></button>
        </div>
      </div>
      <header className="masthead">
        <div className="frame">
          <div className="page-summary">
            {locked
              ? <p className="goal-line empty-goal">{countOf(summary?.sessions || 0, "visit")} in the last 30 days.</p>
              : <GoalLine key={page} page={page} rates={rates} timeseries={timeseries.data} />}
            {!locked && <div className="page-actions">
              {lastRun && <span className="ask-note" title={`Covers ${analysisPeriod(stats.data!.last_analysis!, "desktop")}`}>Analyzed {timeAgo(lastRun)}</span>}
              <MoreMenu onRefreshAll={refreshAll} onReset={() => setConfirming(here)} busy={refreshing} />
              <button type="button" className="btn" onClick={refresh} disabled={refreshing}>{refreshing ? "Analyzing…" : "Refresh analysis"}</button>
            </div>}
          </div>
          {!locked && timeseries.error && <p className="page-status error" role="status">Visits for {period}{device === "all" ? "" : ` on ${device === "desktop" ? "desktop" : "phones"}`} didn't load: {timeseries.error}</p>}
          {confirmReset && (
            <div className="confirm page-confirm">
              <p>Clear every visit and analysis recorded for {label}? Do this after a redesign so old behaviour doesn't mix with new. It can't be undone.</p>
              <div className="site-actions">
                <button type="button" className="btn danger" onClick={resetHistory} disabled={refreshing}>Clear history</button>
                <button type="button" className="btn" onClick={() => setConfirming(null)} disabled={refreshing}>Keep it</button>
              </div>
            </div>
          )}
          {status && <p className={`page-status${status.error ? " error" : ""}`} role="status">{status.text}</p>}
          <nav className="tabs" aria-label="Page views">
            {TABS.map(item => (
              <NavLink key={item.key} end to={{ pathname: `/pages${item.key ? `/${item.key}` : ""}`, search }} className={({ isActive }) => `tab${isActive || (item.key === "attention" && tab === "clicks") ? " active" : ""}`}>
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <div className="frame">
        {locked && <LockedPage />}
        {stats.error && <p className="page-status error" role="alert">This page's numbers didn't load: {stats.error}. <button type="button" className="link-button" onClick={stats.reload}>Try again</button></p>}
        {!locked && !stats.data && !stats.error && <p className="loading">Loading…</p>}
        {stats.data && tab === "" && (
          <Overview page={page} stats={stats.data} timeseries={timeseries.data} timeseriesError={timeseries.error} goal={goal} groupSize={summary?.pages_in_group} onRefresh={refresh} refreshing={refreshing} />
        )}
        {stats.data && (tab === "visitors" || tab === "details") && !stats.data.last_analysis && (
          <div className="content"><section className="panel"><div className="empty"><b>No visitor groups yet</b><p>{readiness(stats.data)}</p></div></section></div>
        )}
        <Suspense fallback={<p className="loading">Loading…</p>}>
        {stats.data?.last_analysis && tab === "visitors" && <VisitorsTab result={stats.data.last_analysis} page={page} />}
        {stats.data?.last_analysis && tab === "details" && <DetailsTab result={stats.data.last_analysis} />}
        {stats.data && goalKnown && (tab === "attention" || tab === "clicks") && (
          <div key={goal?.id} className="merged-tabs">
            {tab === "clicks" && <ClicksTab clicks={stats.data.click_summary} page={page} />}
            <AttentionTab page={page} result={stats.data.last_analysis} />
            {tab !== "clicks" && <ClicksTab clicks={stats.data.click_summary} page={page} />}
          </div>
        )}
        {stats.data && goalKnown && tab === "trends" && <TrendsTab key={goal?.id} page={page} />}
        </Suspense>
      </div>
    </>
  );
}
