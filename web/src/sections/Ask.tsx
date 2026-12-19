import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ASK_STARTERS as STARTERS, ASK_LOOKUPS as LOOKUPS, answerBlocks, answerSpans, askHistory, pageLabel, type AskEntry as Entry, type AskEvidence } from "@tracetray/shared";
import DataTable from "../components/DataTable";
import { useApi } from "../api";
import { useSite } from "../state/site";

const LOOKUP_VIEWS: Record<string, string> = {
  list_pages: "/site", get_pages_in_group: "/site", get_overview: "/pages", get_traffic_trend: "/pages",
  get_top_clicks: "/pages/attention", get_traffic_sources: "/pages", get_visitor_journeys: "/journeys",
  get_ux_trends: "/pages/trends", get_attention: "/pages/attention", get_goals: "/setup#goals"
};

// Draws the numbers the answer rested on, from the lookup result itself.
function Evidence({ evidence, to }: { evidence: AskEvidence; to: object | null }) {
  const chart = evidence.chart;
  if (!chart) return null;
  const width = 320, height = 70;
  const columns = chart.kind === "bars" ? null : chart.rows;
  const top = columns ? Math.max(1, ...columns.map(d => ("value" in d ? d.value : d.desktop + d.mobile))) : 1;
  const step = columns ? width / columns.length : 0;
  const most = chart.kind === "bars" ? Math.max(1, ...chart.rows.map(r => r.value)) : 1;
  return (
    <figure className="ask-evidence">
      <figcaption className="ask-evidence-title">{chart.title}{evidence.days ? `, last ${evidence.days} days` : ""}{to && <> <Link to={to}>Open</Link></>}</figcaption>
      {chart.kind === "bars" ? (
        <ul className="ask-bars">
          {chart.rows.map(row => (
            <li key={row.label} title={row.note}>
              <span className="ask-bar-label">{row.label}</span>
              <span className="ask-bar"><i style={{ width: `${Math.max(2, (row.value / most) * 100)}%` }} /></span>
              <span className="ask-bar-value">{row.value.toLocaleString()}{chart.unit || ""}</span>
            </li>
          ))}
        </ul>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={chart.title}>
          {chart.rows.map((d, i) => {
            const first = "value" in d ? d.value : d.desktop, second = "value" in d ? 0 : d.mobile;
            const a = (first / top) * (height - 4), b = (second / top) * (height - 4);
            return <g key={d.label}><title>{`${d.label}: ${first + second}`}</title>
              <rect x={i * step + 1} width={Math.max(1, step - 2)} y={height - a} height={a} fill="var(--desktop)" />
              {b > 0 && <rect x={i * step + 1} width={Math.max(1, step - 2)} y={height - a - b} height={b} fill="var(--mobile)" />}
            </g>;
          })}
        </svg>
      )}
      <DataTable caption={chart.title} head={chart.kind === "days" ? ["Day", "Desktop", "Phones"] : chart.kind === "weeks" ? ["Week from", "Visits"] : [chart.title, chart.unit === "%" ? "Percent" : "Count"]}
        rows={chart.kind === "days" ? chart.rows.map(r => [r.label, r.desktop, r.mobile]) : chart.rows.map(r => [r.label, r.value])} />
    </figure>
  );
}

function bold(text: string): ReactNode[] {
  return answerSpans(text).map((part, i) => (part.bold ? <strong key={i}>{part.text}</strong> : <Fragment key={i}>{part.text}</Fragment>));
}

// Answers use short paragraphs, "- " bullets and **bold**; anything else shows as plain text.
function Answer({ text }: { text: string }) {
  const blocks = answerBlocks(text);
  return <>{blocks.map((block, i) => (Array.isArray(block)
    ? <ul key={i}>{block.map((item, j) => <li key={j}>{bold(item)}</li>)}</ul>
    : <p key={i}>{bold(block)}</p>))}</>;
}

export default function Ask() {
  const api = useApi();
  const { siteKey, site } = useSite();
  const [params, setParams] = useSearchParams();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const evidenceLink = (target: string, page?: string | null) => {
    const [pathname, hash] = target.split("#");
    const next = new URLSearchParams(params);
    next.delete("q");
    if (page && pathname.startsWith("/pages")) next.set("page", page);
    return { pathname, search: next.size ? `?${next}` : "", hash: hash ? `#${hash}` : "" };
  };
  const viewLink = (target: string) => {
    const [pathname, hash] = target.split("#");
    const next = new URLSearchParams(params);
    next.delete("q");
    return { pathname, search: next.size ? `?${next}` : "", hash: hash ? `#${hash}` : "" };
  };
  const endRef = useRef<HTMLDivElement>(null);

  const aboutPage = params.get("page");
  const dropPage = () => setParams(prev => { const next = new URLSearchParams(prev); next.delete("page"); next.delete("group"); return next; }, { replace: true });

  const shownSite = useRef(siteKey);
  useEffect(() => {
    if (shownSite.current === siteKey) return;
    shownSite.current = siteKey;
    setEntries([]);
  }, [siteKey]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest" }); }, [entries]);

  async function ask(question: string) {
    question = question.trim();
    if (!question || busy) return;
    const history = askHistory(entries);
    setBusy(true);
    setInput("");
    setEntries(current => [...current, { question }]);
    try {
      const result = await api.ask(siteKey, question, history, aboutPage);
      setEntries(current => current.map((e, i) => (i === current.length - 1 ? { ...e, answer: result.answer, lookups: result.lookups, evidence: result.evidence } : e)));
    } catch (err) {
      const message = err instanceof Error ? err.message : "couldn't answer that just now";
      setEntries(current => current.map((e, i) => (i === current.length - 1 ? { ...e, error: message.charAt(0).toUpperCase() + message.slice(1) } : e)));
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  // Sending spends money, so a question from the address is only filled in.
  const prefill = params.get("q");
  useEffect(() => {
    if (!prefill) return;
    setInput(prefill.slice(0, 500));
    setParams(prev => { const next = new URLSearchParams(prev); next.delete("q"); return next; }, { replace: true });
    inputRef.current?.focus();
  }, [prefill, setParams]);
  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [input]);

  function submit(event: FormEvent) {
    event.preventDefault();
    ask(input);
  }

  return (
    <div className="content ask">
      <div className="section-head"><h1 className="section-title">Ask</h1></div>
      <p className="ask-intro">Ask about visitors to {site.name} in plain English. TraceTray looks up the numbers (pages, traffic, clicks, journeys and past analyses) and explains what they show. It knows the goals you've set, but not revenue or who your visitors are.</p>
      {entries.length === 0 && (
        <div className="ask-starters">
          {STARTERS.map(starter => <button key={starter} type="button" className="chip" onClick={() => ask(starter)}>{starter}</button>)}
        </div>
      )}
      <div aria-live="polite" style={{ display: "grid", gap: 14 }}>
        {entries.map((entry, i) => (
          <Fragment key={i}>
            <div className="bubble-q">{entry.question}</div>
            {entry.error ? <div className="bubble-a error"><p>{entry.error}.</p></div>
              : entry.answer ? (
                <div className="bubble-a">
                  <Answer text={entry.answer} />
                  {entry.evidence?.filter(e => e.chart).slice(0, 3).map(e => <Evidence key={`${e.name}${e.page}${e.days}${e.period}`} evidence={e} to={LOOKUP_VIEWS[e.name] ? evidenceLink(LOOKUP_VIEWS[e.name], e.page) : null} />)}
                  {(entry.lookups?.length || 0) > 0 && (
                    <div className="lookups">Looked at {[...new Set(entry.lookups)].map(name => LOOKUP_VIEWS[name] ? <Link key={name} to={viewLink(LOOKUP_VIEWS[name])}>{LOOKUPS[name] || name}</Link> : <span key={name}>{LOOKUPS[name] || name}</span>)}</div>
                  )}
                </div>
              ) : <div className="bubble-a pending"><p>Looking at your data…</p></div>}
          </Fragment>
        ))}
        <div ref={endRef} />
      </div>
      {aboutPage && <p className="ask-page"><span className="chip">About {pageLabel(aboutPage)}<button type="button" aria-label="Ask about the whole site instead" onClick={dropPage}>×</button></span></p>}
      <form className="ask-form" onSubmit={submit}>
        <textarea ref={inputRef} rows={1} maxLength={500} value={input} placeholder="Ask a question about this website" aria-label="Your question"
          onChange={event => setInput(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); ask(input); } }} />
        <button type="submit" className="btn primary" disabled={busy || !input.trim()}>Ask</button>
      </form>
      <p className="ask-note">Answers come from an AI model reading your data. Check anything important against the other views.</p>
    </div>
  );
}
