import { smallSampleNote, type AnalysisResult } from "@tracetray/shared";
import { useApi } from "../api";
import { useSelection } from "../state/selection";
import { visitorTypes } from "../lib/analysis";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useDevice } from "../lib/useDevice";
import { usePageShot } from "../lib/usePageShot";
import AttentionContent from "../components/AttentionContent";
import TraceView from "../components/TraceView";

export default function AttentionTab({ page, result }: { page: string; result: AnalysisResult | null }) {
  const api = useApi();
  const { siteKey } = useSite();
  const device = useDevice();
  const { group, setGroup } = useSelection();
  const profile = useLoad(() => api.attention(siteKey, page), [api, siteKey, page]);
  const desktopShot = usePageShot(page, "desktop", profile.data?.shots?.desktop);
  const phoneShot = usePageShot(page, "mobile", profile.data?.shots?.mobile);
  const shot = device === "desktop" ? desktopShot : phoneShot;
  const pictured = Boolean(profile.data?.shots?.[device]);
  const traced = useLoad(() => (pictured ? api.trace(siteKey, page, device, group) : null), [api, siteKey, page, device, pictured, group]);

  if (profile.error) return <div className="content"><p className="page-status error" style={{ padding: 0 }}>{profile.error}</p></div>;
  if (!profile.data) return <p className="loading">Loading…</p>;

  const data = profile.data;
  const trace = pictured ? traced.data?.trace : null;
  const name = visitorTypes(result, device).find(type => type.id === group)?.headline || "This group";
  const sampleNote = trace ? smallSampleNote(trace.all.visits, device) : null;
  const waiting = pictured && !traced.data && !traced.error;

  return (
    <div className="content attention-tab">
      {pictured && group !== null && (
        <p className="trace-group" role="status">
          {traced.data && !traced.data.trace
            ? `${name} doesn't have enough visits to trace yet, so this shows everyone. `
            : `Showing ${name} only. `}
          <button type="button" className="link-button" onClick={() => setGroup(null)}>Show everyone</button>
        </p>
      )}
      {sampleNote && <p className="sample-note">{sampleNote}</p>}
      {pictured && traced.error && <p className="page-status error" role="status" style={{ padding: 0 }}>The chart of how people move down this page didn't load: {traced.error}. <button type="button" className="link-button" onClick={traced.reload}>Try again</button></p>}
      {pictured && shot.error && <p className="page-status error" role="status" style={{ padding: 0 }}>The page picture didn't load: {shot.error}. The numbers below don't depend on it.</p>}
      {waiting ? <section className="panel trace-waiting"><p className="empty">Tracing visits down the page…</p></section>
        : trace ? <TraceView key={`${siteKey}:${page}:${device}:${group}`} trace={trace} data={data} device={device} src={shot.url} pictureFailed={Boolean(shot.error)} />
          : <AttentionContent data={data} result={result} desktopShot={desktopShot.url} phoneShot={phoneShot.url} only={device} />}
    </div>
  );
}
