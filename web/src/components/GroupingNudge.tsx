import { useState } from "react";
import { Link, useLocation } from "react-router";
import { isPageGroup, pagePath } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { readSession, writeSession } from "../lib/storage";
import Icon from "./Icon";

function matchesPattern(path: string, pattern: string): boolean {
  const parts = path.split("/").filter(Boolean);
  const rule = pattern.split("/").filter(Boolean);
  return parts.length === rule.length && rule.every((segment, i) => segment.startsWith(":") || segment === parts[i]);
}

/** Suggests grouping pages that follow one pattern. With no page given, it offers the first suggestion for the site. */
export default function GroupingNudge({ page }: { page: string | null }) {
  const api = useApi();
  const { siteKey } = useSite();
  const { search } = useLocation();
  const dismissKey = `tracetray.nudge-dismissed.${siteKey}`;
  const [dismissed, setDismissed] = useState(() => readSession(dismissKey) === "1");
  const groups = useLoad(() => api.pageGroups(siteKey), [api, siteKey]);
  const match = page === null ? groups.data?.suggestions[0] : isPageGroup(page) ? undefined : groups.data?.suggestions.find(s => matchesPattern(pagePath(page), s.pattern));
  if (groups.error && !dismissed && page !== null && !isPageGroup(page)) return <p className="page-status error" role="status" style={{ padding: 0 }}>Grouping suggestions didn't load: {groups.error}</p>;
  if (!match || dismissed) return null;
  return (
    <div className="nudge">
      <div>
        <b>This page could be part of a group</b>
        <p>{match.pages.toLocaleString()} pages follow the pattern <code>{match.pattern}</code>. Grouping them gives one view with enough visits to sort into visitor groups sooner.</p>
      </div>
      <Link className="btn" to={{ pathname: "/setup", search }}>Review the suggestion</Link>
      <button type="button" className="nudge-close" aria-label="Hide this suggestion until your next visit" onClick={() => { writeSession(dismissKey, "1"); setDismissed(true); }}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

