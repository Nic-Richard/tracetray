import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { compactNumber, countOf, isPageGroup, pageLabel, pagePath, type GroupMember, type PageSummary } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { heatColor } from "../lib/heat";
import Icon from "./Icon";
import SiteMenu from "./SiteMenu";

const PREVIEW = 3;

function Row({ item, max, active, pinned, onPick, onPin }: {
  item: PageSummary; max: number; active: boolean; pinned: boolean; onPick: () => void; onPin: () => void;
}) {
  const group = isPageGroup(item.page);
  const detail = group ? `${pagePath(item.page)}, ${item.pages_in_group === undefined ? "many pages" : countOf(item.pages_in_group, "page")}` : pagePath(item.page);
  return (
    <div className="tree-line">
      <button type="button" className={`tree-row${active ? " active" : ""}${item.locked ? " locked" : ""}`} onClick={onPick} aria-current={active ? "page" : undefined}
        title={item.locked ? "Past your plan's page limit this month" : undefined}>
        <span className="heat" style={{ background: heatColor(item.sessions, max) }} />
        <span><b>{pageLabel(item.page)}</b>{detail !== pageLabel(item.page) && <small>{detail}</small>}</span>
        <span className="count num">{item.locked ? <Icon name="lock" size={13} /> : compactNumber(item.sessions)}</span>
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

  useEffect(() => { setMembers({}); setMembersFailed(null); setQuery(""); }, [siteKey]);

  useEffect(() => {
    if (!page || !isPageGroup(page) || members[page] || pages?.find(p => p.page === page)?.locked) return;
    let cancelled = false;
    api.groupMembers(siteKey, page, { limit: PREVIEW, days: 30 })
      .then(result => { if (!cancelled) setMembers(m => ({ ...m, [page]: result.rows.slice(0, PREVIEW) })); })
      .catch(() => { if (!cancelled) { setMembers(m => ({ ...m, [page]: [] })); setMembersFailed(page); } });
    return () => { cancelled = true; };
  }, [api, siteKey, page, pages, members]);

  const max = useMemo(() => Math.max(1, ...(pages || []).map(p => p.sessions)), [pages]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (pages || []).filter(p => !q || pageLabel(p.page).toLowerCase().includes(q) || pagePath(p.page).toLowerCase().includes(q));
  }, [pages, query]);

  const pinned = filtered.filter(p => pins.includes(p.page));
  const groups = filtered.filter(p => !pins.includes(p.page) && isPageGroup(p.page));
  const singles = filtered.filter(p => !pins.includes(p.page) && !isPageGroup(p.page));

  function pick(value: string) {
    setPage(value);
    if (!pathname.startsWith("/pages")) navigate({ pathname: "/pages", search: `?site=${encodeURIComponent(siteKey)}&page=${encodeURIComponent(value)}` });
    onPicked?.();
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
        <Row item={item} max={max} active={item.page === page} pinned={pins.includes(item.page)} onPick={() => pick(item.page)} onPin={() => togglePin(item.page)} />
        {item.page === page && isPageGroup(item.page) && (members[item.page] || []).map(member => (
          <button key={member.path} type="button" className={`tree-row tree-child${member.path === chosenMember ? " chosen" : ""}`} aria-pressed={member.path === chosenMember}
            onClick={() => showMember(member.path)} title="Find it in this group's pages">
            <span className="heat" style={{ background: heatColor(member.sessions, max) }} />
            <span><b>{member.path}</b></span>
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
      <p className="tree-period">Visits, last 30 days</p>
      <div className="tree-items">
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
