import { Link, useLocation } from "react-router";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useSelection } from "../state/selection";
import { useLoad } from "../lib/useLoad";
import PagePulse from "../components/PagePulse";
import DeviceSwitch from "../components/DeviceSwitch";
import SiteFlow from "../components/SiteFlow";
import WorthALook from "../components/WorthALook";
import SitePages from "../components/SitePages";
import GroupingNudge from "../components/GroupingNudge";

const TIMELINE_DAYS = 84;

export default function SiteView() {
  const api = useApi();
  const { siteKey, site, pages, pagesError, reloadPages } = useSite();
  const { range, device, label } = useSelection();
  const { search } = useLocation();
  const timeseries = useLoad(() => api.timeseries(siteKey, null, TIMELINE_DAYS), [api, siteKey]);
  const flow = useLoad(() => api.flow(siteKey, range.from, range.to, device === "all" ? null : device), [api, siteKey, range.from, range.to, device]);
  const findings = useLoad(() => api.worthALook(siteKey), [api, siteKey]);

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
  if (!pages.length) {
    return (
      <div className="placeholder-section">
        <h1>No pages yet</h1>
        <p>Add the tracking snippet from Setup to your site. Pages show up here as soon as someone visits.</p>
        <p><Link className="btn primary" to={{ pathname: "/setup", search }}>Get the snippet</Link></p>
      </div>
    );
  }

  return (
    <div className="content site-view">
      <div className="section-head site-head">
        <h1 className="section-title">All pages</h1>
        <DeviceSwitch single={false} />
      </div>
      <GroupingNudge page={null} />
      <PagePulse page={null} timeseries={timeseries.data} error={timeseries.error} result={null} />
      <div className="split">
        <section className="panel">
          <div className="panel-head"><h2>How visitors move through {site.name}</h2><div className="end"><span className="ask-note">{label}. Choose a page to follow it.</span></div></div>
          {flow.error ? <p className="empty">The flow didn't load: {flow.error}</p> : !flow.data ? <p className="empty">Loading…</p> : <SiteFlow flow={flow.data} />}
        </section>
        <WorthALook findings={findings.data?.findings ?? null} error={findings.error} />
      </div>
      <section className="panel">
        <div className="panel-head"><h2>Pages</h2></div>
        <SitePages pages={pages} />
      </section>
    </div>
  );
}
