import type React from "react";
import { percent, type AnalysisResult, type AttentionProfile, type SectionAttention } from "@tracetray/shared";
import PagePicture from "./PagePicture";
import AnalysisScope from "./AnalysisScope";

export function SampleScope({ data, device }: { data: AttentionProfile; device: "desktop" | "mobile" }) {
  const sample = data.samples?.[device];
  if (!sample) return <p className="note">Dates weren't saved for this sample</p>;
  const dates = sample.from && sample.to ? `${sample.from.slice(0, 10)} to ${sample.to.slice(0, 10)} (UTC)` : "dates not saved";
  return (
    <details className="note analysis-scope">
      <summary>{sample.visits.toLocaleString()} {device} visits · {dates} · Scope and exclusions</summary>
      <p>{`Latest ${sample.limit.toLocaleString()} eligible completed visits at most; unfinished visits, trimmed events and visits without full detail are excluded. ${device === "desktop" ? "Only visits with recorded cursor movement are selected; each measure uses visits with the required events." : `${(data.phone_reading?.visits || 0).toLocaleString()} visits with recorded scroll pauses contribute to the shading.`}`}</p>
    </details>
  );
}

const PinKey = ({ parts }: { parts: SectionAttention | null }) => parts?.elements.length
  ? <p className="pin-key">Dots show the share of visits that clicked there; red ones were clicked but don't do anything.</p> : null;

function SectionFacts({ parts }: { parts: SectionAttention }) {
  const goal = parts.goal?.name;
  const compared = Boolean(goal) && parts.sections.some(s => s.goal);
  return (
    <div className="section-facts">
      {parts.callouts.length > 0 && <ul className="callouts">{parts.callouts.map(text => <li key={text}>{text}</li>)}</ul>}
      <table>
        <thead><tr><th>Section</th><th>Reach</th><th>On screen</th><th>Came back</th>{compared && <th>With / without {goal}</th>}</tr></thead>
        <tbody>{parts.sections.map(s => (
          <tr key={s.name}><td>{s.name}</td><td className="num">{percent(s.reach)}</td><td className="num">{s.seconds != null ? `${s.seconds} s` : "–"}</td><td className="num">{percent(s.returned)}</td>
            {compared && <td className="num">{s.goal ? `${s.goal.reached} / ${s.goal.missed} s` : "–"}</td>}</tr>
        ))}</tbody>
      </table>
      <p className="muted">From {parts.visits.toLocaleString()} visits. On screen is the typical time a section was in view for visits that reached it; came back counts visits that scrolled away and returned.</p>
    </div>
  );
}

function phoneMean(result: AnalysisResult | null, ...features: string[]): number | null {
  const clusters = (result?.mobile?.clusters || []).filter(c => features.some(f => typeof c.feature_means[f] === "number"));
  const total = clusters.reduce((sum, c) => sum + c.n, 0);
  if (!total) return null;
  return clusters.reduce((sum, c) => sum + (features.map(f => c.feature_means[f]).find(v => typeof v === "number") ?? 0) * c.n, 0) / total;
}

export default function AttentionContent({ data, result, desktopShot, phoneShot, only }: {
  data: AttentionProfile; result: AnalysisResult | null; desktopShot: string | null; phoneShot: string | null; only?: "desktop" | "mobile";
}) {
  const zones = data.zone_breakdown;
  const maxZone = Math.max(zones.top, zones.middle, zones.bottom, 0.01);
  const phoneDepth = phoneMean(result, "scroll_depth_reached", "scroll_depth_norm");
  const phoneTaps = phoneMean(result, "tap_rate");
  const phonePause = phoneMean(result, "avg_attention_pause_ms");
  const phoneVisits = (result?.mobile?.clusters || []).reduce((sum, c) => sum + c.n, 0);
  const showDesktop = only !== "mobile" && data.sessions > 0, showPhones = only !== "desktop" && phoneDepth !== null;
  if (only === "mobile" && !showPhones) {
    return <div className="content"><section className="panel"><div className="empty"><b>No phone reading yet</b><p>Phone attention comes from scrolling, taps and pauses. It shows up once the page has enough phone visits and has been analyzed.</p></div></section></div>;
  }
  if (!showDesktop && !showPhones) {
    return <div className="content"><section className="panel"><div className="empty"><b>No cursor data yet</b><p>Attention comes from desktop visits that move the cursor. It shows up after a few of those.</p></div></section></div>;
  }

  const desktopParts = data.sections?.desktop ?? null;
  const phoneParts = data.sections?.mobile ?? null;
  const goalAt = (device: "desktop" | "mobile") => {
    const depth = result?.goal?.position?.[device];
    return result?.goal && typeof depth === "number" ? { name: result.goal.name, depth } : null;
  };

  return (
    <div className="content">
      {showDesktop && <>
      <SampleScope data={data} device="desktop" />
      <section className="panel">
        <div className="panel-head"><h2>{desktopParts?.sections.length ? "How far people get, and what they click" : "Where the cursor spends time"}</h2><div className="end"><span className="ask-note">{data.sessions.toLocaleString()} desktop visits</span></div></div>
        <div className={`panel-body attention${desktopShot && data.shots?.desktop ? " pictured" : ""}`}>
          <div className="depth-col">
          {desktopShot && data.shots?.desktop ? (
            <PagePicture src={desktopShot} info={data.shots.desktop} bands={data.depth_profile.map(b => b.weight)} color="var(--d1)"
              reach={data.reach?.desktop} goal={goalAt("desktop")} parts={desktopParts} label="Cursor activity shaded over a picture of the page" />
          ) : (
            <div className="depth" role="img" aria-label="Cursor activity from the top of the page to the bottom">
              {data.depth_profile.map(band => <i key={band.band} style={{ opacity: 0.08 + band.weight * 0.92 }} title={`${Math.round(band.depth * 100)}% down: ${percent(band.share)} of cursor activity`} />)}
              <span className="depth-top">Top of page</span><span className="depth-bottom">Bottom</span>
            </div>
          )}
          <div className="depth-legend" aria-hidden="true"><small>Cursor activity</small><span>Less</span><i /><span>More</span></div>
          {desktopShot && data.shots?.desktop && <PinKey parts={desktopParts} />}
          </div>
          {desktopParts?.sections.length ? <SectionFacts parts={desktopParts} /> : <div className="zones">
            {([["Top third", zones.top], ["Middle third", zones.middle], ["Bottom third", zones.bottom]] as const).map(([label, value]) => (
              <div key={label} className="zone">
                <span>{label}</span>
                <div className="meter"><i style={{ width: `${(value / maxZone) * 100}%` }} /></div>
                <b className="num">{percent(value)}</b>
              </div>
            ))}
            {data.insight && <p className="muted">{data.insight}</p>}
            {data.reach?.desktop && (
              <div className="reach-facts">
                <div><b className="num">{percent(data.reach.desktop.p50)}</b><span>of the way down, reached by half of visits</span></div>
                {data.reach.desktop.fold != null && <div><b className="num">{percent(data.reach.desktop.fold)}</b><span>of the page fits on a typical first screen</span></div>}
              </div>
            )}
            <p className="muted">Measured as a share of each page's full height, with every visit counting equally.{desktopShot && data.shots?.desktop && ` Picture taken ${new Date(data.shots.desktop.taken_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })} at 1,280 pixels wide.`}</p>
          </div>}
        </div>
      </section>
      </>}
      {showPhones && phoneDepth !== null && (
        <section className="panel">
          <div className="panel-head"><h2>On phones</h2><div className="end"><span className="ask-note">{phoneVisits.toLocaleString()} phone visits</span></div></div>
          <div className="panel-body scope-row"><SampleScope data={data} device="mobile" /></div>
          <div className={`panel-body phone-attention${phoneShot && data.shots?.mobile ? " pictured" : ""}`}>
            <div className="depth-col">
            {phoneShot && data.shots?.mobile ? (
              <PagePicture src={phoneShot} info={data.shots.mobile} bands={data.phone_reading?.bands || []} color="var(--mobile)"
                reach={data.reach?.mobile} goal={goalAt("mobile")} parts={phoneParts} label="Where phone visitors pause scrolling, shaded over a picture of the page" />
            ) : (
              <div className="phone-depth" role="img" aria-label={`Phone visitors get ${percent(phoneDepth)} of the way down on average`}>
                <i style={{ height: percent(phoneDepth) }} />
                <span>{percent(phoneDepth)}</span>
              </div>
            )}
            {phoneShot && data.shots?.mobile && <PinKey parts={phoneParts} />}
            </div>
            {phoneParts?.sections.length ? <SectionFacts parts={phoneParts} /> : <div className="facts">
              {result && <AnalysisScope result={result} device="mobile" />}
              <p className="note">The phone measures below use the last analysis; the shaded pause map uses the separate sample above.</p>
              <div style={{ "--fill": "var(--mobile)" } as React.CSSProperties}><b className="num">{percent(phoneDepth)}</b><span>of the way down the page, on average</span></div>
              {phoneTaps !== null && <div style={{ "--fill": "var(--d3)" } as React.CSSProperties}><b className="num">{(phoneTaps * 60).toFixed(1)}</b><span>taps a minute</span></div>}
              {phonePause !== null && phonePause > 0 && <div style={{ "--fill": "var(--d4)" } as React.CSSProperties}><b className="num">{(phonePause / 1000).toFixed(1)} s</b><span>a typical pause before scrolling on</span></div>}
              <p className="muted">Phones don't have a cursor, so this comes from scrolling, taps and pauses in scrolling.{phoneShot && data.shots?.mobile && " The shading shows where scrolling paused."}</p>
            </div>}
          </div>
        </section>
      )}
    </div>
  );
}
