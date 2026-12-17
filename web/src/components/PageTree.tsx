import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { compactNumber, countOf, isPageGroup, pageLabel, pagePath, type GroupMember, type PageSummary } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { heatColor } from "../lib/heat";
import { nameInGroup } from "../lib/groupNames";
import Icon from "./Icon";
import SiteMenu from "./SiteMenu";
import Sparkline from "./Sparkline";
import { useSelection } from "../state/selection";
import { utcToday } from "../lib/periods";

const PREVIEW = 3;

function Row({ item, visits, trend, showPath, max, active, pinned, onPick, onPin }: {
  item: PageSummary; visits: number; trend: number[]; showPath: boolean; max: number; active: boolean; pinned: boolean; onPick: () => void; onPin: () => void;
}) {
  const detail = isPageGroup(item.page)
    ? `${pagePath(item.page)}, ${item.pages_in_group === undefined ? "many pages" : countOf(item.pages_in_group, "page")}`
    : pagePath(item.page);
  return (
    <div className="tree-line">
      <button type="button" className={`tree-row${active ? " active" : ""}${item.locked ? " locked" : ""}`} onClick={onPick} aria-current={active ? "page" : undefined}
        title={item.locked ? "Past your plan's page limit this month" : detail}>
        <span className="heat" style={{ background: heatColor(visits, max) }} />
        <span><b>{pageLabel(item.page)}</b>{showPath && <small>{pagePath(item.page)}</small>}</span>
        <Sparkline values={item.locked ? [] : trend} />
        <span className="count num">{item.locked ? <Icon name="lock" size={13} /> : compactNumber(visits)}</span>
      </button>
      <button type="button" className={`tree-pin${pinned ? " on" : ""}`} onClick={onPin} aria-label={pinned ? `Unpin ${pageLabel(item.page)}` : `Pin ${pageLabel(item.page)}`} title={pinned ? "Unpin" : "Pin to the top"}>
        {pinned ? "●" : "○"}
      </button>
    </div>
  );
}

export default function PageTree({ onPicked }: { onPicked?: () => void }) {
  const api = useApi();
  const { site, siteKey, pages, pagesError, page, setPage, pins, togglePin } = useSite();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [members, setMembers] = useState<Record<string, GroupMember[]>>({});
  const [membersFailed, setMembersFailed] = useState<string | null>(null);

  const { days, from, to, label, device, range } = useSelection();

  useEffect(() => { setMembers({}); setMembersFailed(null); }, [siteKey, range]);
  useEffect(() => { setQuery(""); }, [siteKey]);

  useEffect(() => {
    if (!page || !isPageGroup(page) || members[page] || pages?.find(p => p.page === page)?.locked) return;
    let cancelled = false;
    api.groupMembers(siteKey, page, { limit: PREVIEW, ...range })
      .then(result => { if (!cancelled) setMembers(m => ({ ...m, [page]: result.rows.slice(0, PREVIEW) })); })
      .catch(() => { if (!cancelled) { setMembers(m => ({ ...m, [page]: [] })); setMembersFailed(page); } });
    return () => { cancelled = true; };
  }, [api, siteKey, page, pages, members, range]);

  const byPage = useMemo(() => new Map((pages || []).map(item => {
    const daily = item.daily;
    if (!daily) return [item.page, { visits: item.sessions, trend: [] as number[] }];
    const count = daily.desktop.map((value, i) => (device === "all" ? value + daily.mobile[i] : daily[device][i]));
    let visits = 0;
    for (let i = from; i < to; i++) visits += count[i] ?? 0;
    const trend: number[] = [];
    for (let end = days[days.length - 1] === utcToday() ? count.length - 1 : count.length; end >= 7; end -= 7) trend.unshift(count.slice(end - 7, end).reduce((a, b) => a + b, 0));
    return [item.page, { visits, trend }];
  })), [pages, days, from, to, device]);
  const max = useMemo(() => Math.max(1, ...[...byPage.values()].map(counts => counts.visits)), [byPage]);
  const sharedNames = useMemo(() => {
    const seen = new Set<string>(), shared = new Set<string>();
    for (const name of (pages || []).map(p => pageLabel(p.page))) (seen.has(name) ? shared : seen).add(name);
    return shared;
  }, [pages]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (pages || []).filter(p => !q || pageLabel(p.page).toLowerCase().includes(q) || pagePath(p.page).toLowerCase().includes(q));
  }, [pages, query]);

  const pinned = filtered.filter(p => pins.includes(p.page));
  const groups = filtered.filter(p => !pins.includes(p.page) && isPageGroup(p.page));
  const singles = filtered.filter(p => !pins.includes(p.page) && !isPageGroup(p.page));

  function pick(value: string) {
    setPage(value);
    if (!pathname.startsWith("/pages")) {
      const next = new URLSearchParams(search);
      next.set("site", siteKey);
      next.set("page", value);
      navigate({ pathname: "/pages", search: `?${next}` });
    }
    onPicked?.();
  }

  function arrows(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".tree-row")];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))].focus();
  }

  const chosenMember = new URLSearchParams(search).get("member");

  function showMember(path: string) {
    const params = new URLSearchParams(search);
    if (path === chosenMember) params.delete("member");
    else params.set("member", path);
    navigate({ pathname: "/pages", search: `?${params}` });
    onPicked?.();
  }

  function renderRows(list: PageSummary[]) {
    return list.map(item => (
      <div key={item.page}>
        <Row item={item} visits={byPage.get(item.page)!.visits} trend={byPage.get(item.page)!.trend} showPath={sharedNames.has(pageLabel(item.page))} max={max} active={item.page === page} pinned={pins.includes(item.page)} onPick={() => pick(item.page)} onPin={() => togglePin(item.page)} />
        {item.page === page && isPageGroup(item.page) && (members[item.page] || []).map(member => (
          <button key={member.path} type="button" className={`tree-row tree-child${member.path === chosenMember ? " chosen" : ""}`} aria-pressed={member.path === chosenMember}
            onClick={() => showMember(member.path)} title={`${member.path}: find it in this group's pages`}>
            <span className="heat" style={{ background: heatColor(member.sessions, max) }} />
            <span><b>{nameInGroup(item.page, member.path)}</b></span>
            <span className="count num">{compactNumber(member.sessions)}</span>
          </button>
        ))}
        {item.page === page && membersFailed === page && <p className="tree-empty" role="status">This group's pages didn't load.</p>}
        {item.page === page && isPageGroup(item.page) && (item.pages_in_group || 0) > PREVIEW && (
          <button type="button" className="link-button tree-more" onClick={() => { navigate({ pathname: "/pages", search }); onPicked?.(); }}>
            All {item.pages_in_group?.toLocaleString()} {pageLabel(item.page).toLowerCase()}
          </button>
        )}
      </div>
    ));
  }

  return (
    <aside className="tree" aria-label="Pages">
      <div className="tree-site">
        <b title={site.name}>{site.name}</b>
        <button type="button" className="muted-button" onClick={() => setMenuOpen(open => !open)} aria-expanded={menuOpen}>Switch</button>
        {menuOpen && <SiteMenu onClose={() => setMenuOpen(false)} />}
      </div>
      <label className="tree-find">
        <Icon name="search" size={15} />
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a page"
          onKeyDown={event => { const first = [...pinned, ...groups, ...singles][0]; if (event.key === "Enter" && query.trim() && first) pick(first.page); }} aria-label="Find a page" />
      </label>
      <div className="tree-legend" aria-hidden="true">Fewer <i /> More</div>
      <p className="tree-period">Visits, {label}{device === "all" ? "" : device === "desktop" ? ", desktop" : ", phones"}</p>
      <div className="tree-items" onKeyDown={arrows}>
        {pages === null && !pagesError && <p className="tree-empty">Loading pages…</p>}
        {pagesError && <p className="tree-empty">{pagesError}</p>}
        {pages?.length === 0 && !pagesError && <p className="tree-empty">No pages yet. Add the tracking snippet from Setup and visits will show up here.</p>}
        {pages && pages.length > 0 && filtered.length === 0 && <p className="tree-empty">No page matches “{query}”.</p>}
        {pinned.length > 0 && <><div className="tree-heading">Pinned</div>{renderRows(pinned)}</>}
        {groups.length > 0 && <><div className="tree-heading">Groups</div>{renderRows(groups)}</>}
        {singles.length > 0 && <><div className="tree-heading">Pages</div>{renderRows(singles)}</>}
      </div>
    </aside>
  );
}
