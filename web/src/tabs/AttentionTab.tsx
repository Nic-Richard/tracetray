import type { AnalysisResult, Device } from "@tracetray/shared";
import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useDevice } from "../lib/useDevice";
import { usePageShot } from "../lib/usePageShot";
import AttentionContent from "../components/AttentionContent";
import TraceView from "../components/TraceView";

const DEVICES: [Device, string][] = [["desktop", "Desktop"], ["mobile", "Phones"]];

export default function AttentionTab({ page, result }: { page: string; result: AnalysisResult | null }) {
  const api = useApi();
  const { siteKey } = useSite();
  const [device, setDevice] = useDevice();
  const profile = useLoad(() => api.attention(siteKey, page), [api, siteKey, page]);
  const desktopShot = usePageShot(page, "desktop", profile.data?.shots?.desktop);
  const phoneShot = usePageShot(page, "mobile", profile.data?.shots?.mobile);
  const shot = device === "desktop" ? desktopShot : phoneShot;
  const pictured = Boolean(profile.data?.shots?.[device]);
  const traced = useLoad(() => (pictured ? api.trace(siteKey, page, device) : null), [api, siteKey, page, device, pictured]);

  if (profile.error) return <div className="content"><p className="page-status error" style={{ padding: 0 }}>{profile.error}</p></div>;
  if (!profile.data) return <p className="loading">Loading…</p>;

  const data = profile.data;
  const trace = pictured ? traced.data?.trace : null;
  const waiting = pictured && !traced.data && !traced.error;

  return (
    <div className="content attention-tab">
      <div className="seg device-switch" role="group" aria-label="Device">
        {DEVICES.map(([key, name]) => <button key={key} type="button" className={device === key ? "on" : ""} aria-pressed={device === key} onClick={() => setDevice(key)}>{name}</button>)}
      </div>
      {pictured && traced.error && <p className="page-status error" role="status" style={{ padding: 0 }}>The chart of how people move down this page didn't load: {traced.error}. <button type="button" className="link-button" onClick={traced.reload}>Try again</button></p>}
      {pictured && shot.error && <p className="page-status error" role="status" style={{ padding: 0 }}>The page picture didn't load: {shot.error}. The numbers below don't depend on it.</p>}
      {waiting ? <section className="panel trace-waiting"><p className="empty">Tracing visits down the page…</p></section>
        : trace ? <TraceView key={`${siteKey}:${page}:${device}`} trace={trace} data={data} device={device} src={shot.url} pictureFailed={Boolean(shot.error)} />
          : <AttentionContent data={data} result={result} desktopShot={desktopShot.url} phoneShot={phoneShot.url} only={device} />}
    </div>
  );
}
