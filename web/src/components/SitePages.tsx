import { useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import { countOf, isPageGroup, pageLabel, pagePath, percent, type PageSummary } from "@tracetray/shared";
import { useSelection } from "../state/selection";
import Sparkline from "./Sparkline";

type Sort = "visits" | "phones";
const FIRST = 10;

export default function SitePages({ pages }: { pages: PageSummary[] }) {
  const { days, from, to, device } = useSelection();
  const { search } = useLocation();
  const [sort, setSort] = useState<Sort>("visits");
  const [all, setAll] = useState(false);

  const rows = useMemo(() => pages.filter(p => !p.locked && p.daily).map(p => {
    const daily = p.daily!;
    const at = (series: number[]) => series.slice(from, to).reduce((a, b) => a + b, 0);
    const desktop = at(daily.desktop), phones = at(daily.mobile);
    const visits = device === "desktop" ? desktop : device === "mobile" ? phones : desktop + phones;
    return { page: p, visits, phoneShare: desktop + phones ? phones / (desktop + phones) : 0, trend: daily.desktop.map((v, i) => (device === "mobile" ? 0 : v) + (device === "desktop" ? 0 : daily.mobile[i])) };
  }).sort((a, b) => (sort === "phones" ? b.phoneShare - a.phoneShare : b.visits - a.visits) || b.visits - a.visits), [pages, from, to, device, sort]);
  const total = rows.reduce((sum, r) => sum + r.visits, 0);
  const th = (key: Sort, text: string) => <th className="r"><button type="button" className={sort === key ? "on" : ""} aria-pressed={sort === key} onClick={() => setSort(key)}>{text}</button></th>;
  const open = (page: string) => { const next = new URLSearchParams(search); next.set("page", page); next.delete("group"); return { pathname: "/pages", search: `?${next}` }; };

  if (!rows.length) return <p className="empty">No pages have visits yet.</p>;
  return (
    <div className="scroll">
      <table className="site-pages">
        <thead><tr><th>Page</th><th>{days.length / 7 >= 12 ? "12 weeks" : `${Math.round(days.length / 7)} weeks`}</th>{th("visits", "Visits")}<th className="r">Share</th>{th("phones", "On phones")}</tr></thead>
        <tbody>
          {(all ? rows : rows.slice(0, FIRST)).map(({ page, visits, phoneShare, trend }) => (
            <tr key={page.page}>
              <td><Link to={open(page.page)}><b>{pageLabel(page.page)}</b></Link><small>{isPageGroup(page.page) && page.pages_in_group ? `${pagePath(page.page)}, ${countOf(page.pages_in_group, "page")}` : pagePath(page.page)}</small></td>
              <td><Sparkline values={trend} /></td>
              <td className="r num">{visits.toLocaleString()}</td>
              <td className="r num">{total ? percent(visits / total) : "–"}</td>
              <td className="r num">{visits || phoneShare ? percent(phoneShare) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > FIRST && <p className="site-pages-more"><button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length.toLocaleString()} pages`}</button></p>}
    </div>
  );
}
