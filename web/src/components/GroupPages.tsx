import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { compactNumber, pageLabel, type GroupMember, type MemberSort } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useSelection } from "../state/selection";
import { heatColor } from "../lib/heat";
import { nameInGroup } from "../lib/groupNames";
import Icon from "./Icon";

const PAGE_SIZE = 25;

export default function GroupPages({ page, groupSize }: { page: string; groupSize: number }) {
  const api = useApi();
  const { siteKey } = useSite();
  const { range, label } = useSelection();
  const [allTime, setAllTime] = useState(false);
  const [sort, setSort] = useState<MemberSort>("sessions");
  const [params, setParams] = useSearchParams();
  const member = params.get("member");
  const [query, setQuery] = useState(member ?? "");
  const [search, setSearch] = useState(member ?? "");
  const [rows, setRows] = useState<GroupMember[]>([]);
  const [total, setTotal] = useState(0);
  const [limited, setLimited] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const listed = useRef(0);

  useEffect(() => { setQuery(member ?? ""); setSearch(member ?? ""); }, [member]);

  function showAll() {
    setParams(prev => { const next = new URLSearchParams(prev); next.delete("member"); return next; }, { replace: true });
  }

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    listed.current++;
    setLoadingMore(false);
    setMoreError("");
    setLoading(true);
    setError("");
    api.groupMembers(siteKey, page, { ...(allTime ? {} : range), sort, q: search, limit: PAGE_SIZE })
      .then(result => { if (!cancelled) { setRows(result.rows); setTotal(result.total); setLimited(result.limited); setLoading(false); } })
      .catch(err => { if (!cancelled) { setError(err.message); setLoading(false); } });
    return () => { cancelled = true; };
  }, [api, siteKey, page, allTime, range, sort, search]);

  function loadMore() {
    const list = listed.current;
    setMoreError("");
    setLoadingMore(true);
    api.groupMembers(siteKey, page, { ...(allTime ? {} : range), sort, q: search, limit: PAGE_SIZE, offset: rows.length })
      .then(result => { if (list === listed.current) setRows(current => [...current, ...result.rows]); })
      .catch(err => { if (list === listed.current) setMoreError(err.message); })
      .finally(() => { if (list === listed.current) setLoadingMore(false); });
  }

  const max = Math.max(1, ...rows.map(r => r.sessions));
  const sortButton = (key: MemberSort, label: string) => (
    <button type="button" className={sort === key ? "on" : ""} onClick={() => setSort(key)} aria-pressed={sort === key}>{label}</button>
  );

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Pages in this group</h2>
        {member && <button type="button" className="link-button" onClick={showAll}>Show all</button>}
        <div className="end">
          {!limited && (
            <label className="search">
              <Icon name="search" size={14} />
              <input value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${groupSize.toLocaleString()} pages`} aria-label="Search pages in this group" />
            </label>
          )}
          <div className="seg" role="group" aria-label="Time range">
            <button type="button" className={allTime ? "" : "on"} aria-pressed={!allTime} onClick={() => setAllTime(false)} title={label}>These dates</button>
            <button type="button" className={allTime ? "on" : ""} aria-pressed={allTime} onClick={() => setAllTime(true)} title="As far back as your plan keeps">All history</button>
          </div>
        </div>
      </div>
      {error ? <p className="empty">{error}</p> : (
        <table className="group-table">
          <thead>
            <tr>
              <th className="page-head">Page</th>
              <th className="right">{sortButton("sessions", "Visits")}</th>
              <th className="right hide-sm clicks-head">{sortButton("clicks", "Clicks and taps")}</th>
              <th className="right hide-sm">Desktop</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.path} className={row.path === member ? "picked" : ""}>
                <td className="page-cell"><span className="cell-page"><i style={{ background: heatColor(row.sessions, max) }} /><span title={row.path}>{nameInGroup(page, row.path)}</span></span></td>
                <td className="right num"><span className="cell-bar"><i style={{ width: `${Math.max(4, (row.sessions / max) * 48)}px` }} />{row.sessions.toLocaleString()}</span></td>
                <td className="right num hide-sm">{row.clicks.toLocaleString()}</td>
                <td className="right num hide-sm">{row.sessions ? `${Math.round((row.desktop / row.sessions) * 100)}%` : "–"}</td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={4} className="empty">{search ? `No page in this group matches “${search}”.` : "No visits in this time range."}</td></tr>
            )}
          </tbody>
        </table>
      )}
      {moreError && <p className="form-error click-error" role="alert">More pages didn't load: {moreError}</p>}
      {limited ? (
        <div className="panel-foot">
          Showing the {Math.min(rows.length, total)} busiest of {compactNumber(groupSize)} {pageLabel(page).toLowerCase()}.{" "}
          <a className="link-button" href="/billing">Search all of them with Pro</a>
        </div>
      ) : rows.length < total && (
        <div className="panel-foot"><button type="button" className="link-button" onClick={loadMore} disabled={loading || loadingMore}>Show {Math.min(PAGE_SIZE, total - rows.length)} more of {total.toLocaleString()}</button></div>
      )}
    </section>
  );
}
