import { Link, useLocation } from "react-router";
import { pageLabel, type Finding } from "@tracetray/shared";

const RING = 119.4;

function Ring({ value }: { value: number }) {
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" aria-hidden="true">
      <circle cx="23" cy="23" r="19" fill="none" stroke="var(--line)" strokeWidth="6" />
      <circle cx="23" cy="23" r="19" fill="none" stroke="var(--d1)" strokeWidth="6" strokeDasharray={`${Math.min(1, Math.max(0, value)) * RING} 200`} transform="rotate(-90 23 23)" />
    </svg>
  );
}

export default function WorthALook({ findings, error }: { findings: Finding[] | null; error: string }) {
  const { search } = useLocation();
  const to = (finding: Finding) => {
    const next = new URLSearchParams(search);
    next.set("page", finding.page);
    next.delete("group");
    return { pathname: `/pages/${finding.tab}`, search: `?${next}` };
  };
  return (
    <section className="panel">
      <div className="panel-head"><h2>Worth a look</h2></div>
      {error ? <p className="empty">Findings didn't load: {error}</p>
        : !findings ? <p className="empty">Loading…</p>
        : findings.length === 0 ? <p className="empty">Nothing stands out yet. Busy pages with a goal and a few weeks of visits give this the most to find.</p>
        : (
          <div className="findings">
            {findings.map(finding => (
              <Link key={`${finding.kind}:${finding.page}`} className="finding" to={to(finding)}>
                <Ring value={finding.figure} />
                <b>{finding.headline}</b>
                <small>{finding.detail} On {pageLabel(finding.page)}.</small>
              </Link>
            ))}
          </div>
        )}
    </section>
  );
}
