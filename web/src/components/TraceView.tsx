import { useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import { percent, type AttentionProfile, type Device, type Trace } from "@tracetray/shared";
import { useThemeVersion } from "../lib/palette";
import { ease, reducedMotion, tween } from "../lib/motion";
import { FOOT, tracePainter, type Series } from "../lib/traceDraw";
import { placeName, sectionAt, traceStory } from "../lib/traceStory";
import { SampleScope } from "./AttentionContent";
import PagePicture from "./PagePicture";

const DRAW_MS = 700, STEP_MS = 170, STILL_STEP_MS = 700, WALK_MS = 760;
const GAP = 14;
const STILL: Record<string, string> = { reached: "going on to it", missed: "not", after: "after", before: "before" };

type Lens = "split" | "all" | "change";

const day = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function seriesFor(trace: Trace, lens: Lens): Series[] {
  if (lens === "split" && trace.goal) {
    return [
      { key: "reached", name: "Reached it", token: "--trace-reached", data: trace.goal.reached },
      { key: "missed", name: "Didn't", token: "--trace-missed", data: trace.goal.missed }
    ];
  }
  if (lens === "change" && trace.change) {
    return [
      { key: "after", name: `${trace.change.days} days after`, token: "--trace-after", data: trace.change.after },
      { key: "before", name: `${trace.change.days} days before`, token: "--trace-before", data: trace.change.before }
    ];
  }
  return [{ key: "all", name: "All visits", token: "--trace-missed", data: trace.all }];
}

export default function TraceView({ trace, data, device, src, pictureFailed }: { trace: Trace; data: AttentionProfile; device: Device; src: string | null; pictureFailed: boolean }) {
  const info = data.shots![device]!;
  const parts = data.sections?.[device] ?? null;
  const [lens, setLens] = useState<Lens>(trace.goal ? "split" : "all");
  const [picture, setPicture] = useState<"crowd" | "activity">("crowd");
  const [section, setSection] = useState<number | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [walk, setWalk] = useState<number | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; where: string; count: string } | null>(null);
  const [width, setWidth] = useState(0);
  const theme = useThemeVersion();

  const series = useMemo(() => seriesFor(trace, lens), [trace, lens]);
  const story = useMemo(() => traceStory(trace), [trace]);
  const stage = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const at = useRef(0);
  const reveal = useRef(reducedMotion() ? 1 : 0.25);
  const paint = useRef<((at: number, reveal?: number) => void) | null>(null);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);

  const shape = info.page_height / info.width;
  const tall = device === "mobile" ? Math.min(720, Math.max(420, window.innerHeight - 260)) : 540, narrow = width < 420;
  const wanted = Math.min(width * (narrow ? 0.44 : 0.36), Math.max(64, tall / shape));
  const height = Math.round(Math.min(1100, wanted * shape));
  const shotWidth = Math.round(height / shape);
  const shotHeight = Math.round(height * Math.min(1, info.shown_height / info.page_height));
  const plotWidth = Math.max(0, width - shotWidth - GAP);

  useEffect(() => {
    if (!plotWidth || !field.current || !over.current) return;
    paint.current = tracePainter({ field: field.current, over: over.current, trace, series, width: plotWidth, height, shotWidth, shotHeight, section, glow: picture === "crowd" });
    paint.current(at.current, reveal.current);
  }, [trace, series, plotWidth, height, shotWidth, shotHeight, section, picture, theme, src]);

  const measured = width > 0;
  useEffect(() => {
    if (!measured || reveal.current >= 1) return;
    return tween(DRAW_MS, f => {
      reveal.current = Math.max(reveal.current, ease(f));
      paint.current?.(at.current, reveal.current);
    });
  }, [measured]);

  useEffect(() => () => stop.current?.(), []);

  function moveTo(next: number) {
    at.current = Math.max(0, Math.min(trace.steps - 1, next));
    if (range.current) range.current.value = String(at.current);
    setStep(Math.round(at.current));
    paint.current?.(at.current, reveal.current);
  }

  function halt() {
    stop.current?.();
    stop.current = null;
    setPlaying(false);
  }

  function play() {
    if (playing) return halt();
    halt();
    const last = trace.steps - 1;
    const from = at.current >= last - 1 ? 0 : at.current;
    setPlaying(true);
    if (reducedMotion()) {
      moveTo(from);
      const timer = window.setInterval(() => {
        moveTo(Math.round(at.current) + 3);
        if (at.current >= last) halt();
      }, STILL_STEP_MS);
      stop.current = () => window.clearInterval(timer);
    } else {
      stop.current = tween((last - from) * STEP_MS, f => moveTo(from + (last - from) * f), halt);
    }
  }

  function show(index: number) {
    halt();
    setLens("split");
    setWalk(index);
    const from = at.current, to = story[index].at;
    if (reducedMotion()) moveTo(to);
    else stop.current = tween(WALK_MS, f => moveTo(from + (to - from) * ease(f)));
  }

  function point(event: React.PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    const next = Math.max(0, Math.min(trace.steps - 1, (x / box.width) * (trace.steps - 1)));
    if (!playing && walk === null) moveTo(next);
    if (y >= height) return setTip(null);
    const t = Math.round(next), row = Math.min(trace.rows - 1, Math.max(0, Math.floor((y / height) * trace.rows)));
    const count = series.map(s => {
      let n = 0;
      for (let i = 0; i < s.data.cells.length; i += 3) if (s.data.cells[i] === t && s.data.cells[i + 1] === row) n = s.data.cells[i + 2];
      return `${series.length > 1 ? `${s.name}: ` : ""}${n ? `${n.toLocaleString()} of ${s.data.here[t].toLocaleString()}` : `under ${trace.floor}`}`;
    }).join(" · ");
    setTip({ x: Math.min(box.width - 110, Math.max(110, x)), y, where: `${t * trace.step} s in, at ${placeName(trace, y / height)}`, count });
  }

  function pickOnPicture(event: React.MouseEvent<HTMLDivElement>) {
    const picked = sectionAt(trace, (event.clientY - event.currentTarget.getBoundingClientRect().top) / height);
    setSection(current => (current === picked ? null : picked));
  }

  const lenses: [Lens, string][] = [];
  if (trace.goal) lenses.push(["split", "Goal and the rest"]);
  lenses.push(["all", "Everyone"]);
  if (trace.change) lenses.push(["change", "Before and after your change"]);

  const decide = lens === "split" && trace.goal?.decide?.counts.some(n => n !== null) ? trace.goal.decide : null;
  const most = decide ? Math.max(...decide.counts.map(n => n ?? 0)) : 1;
  const chance = trace.goal?.chance?.[step];
  const compared = parts?.sections.some(s => s.goal);
  const seconds = step * trace.step;
  const still = series.map(s => `${s.data.here[step].toLocaleString()}${series.length > 1 ? ` ${STILL[s.key]}` : ""}`).join(", ");
  const summary = series.map(s => {
    const depth = s.data.mid[step];
    return `${s.name}: ${depth === null ? "too few visits still here for a middle" : `middle visit at ${placeName(trace, depth)}`}`;
  }).join(". ");
  const bands = picture === "activity" ? (device === "desktop" ? data.depth_profile.map(b => b.weight) : data.phone_reading?.bands || []) : [];

  return (
    <>
      <section className="panel trace">
        <div className="panel-head">
          <h2>How people move down this page</h2>
          {story.length > 0 && walk === null && <div className="end"><button type="button" className="btn" onClick={() => show(0)}>Walk me through it</button></div>}
        </div>
        <div className="trace-bar">
          {lenses.length > 1 && (
            <div className="seg" role="group" aria-label="Visits compared">
              {lenses.map(([key, name]) => <button key={key} type="button" className={lens === key ? "on" : ""} aria-pressed={lens === key} onClick={() => { halt(); setWalk(null); setLens(key); }}>{name}</button>)}
            </div>
          )}
          <div className="seg" role="group" aria-label="Shading on the picture">
            {([["crowd", "Crowd"], ["activity", device === "desktop" ? "Cursor" : "Reading pauses"]] as const).map(([key, name]) => (
              <button key={key} type="button" className={picture === key ? "on" : ""} aria-pressed={picture === key} onClick={() => setPicture(key)}>{name}</button>
            ))}
          </div>
        </div>
        <div className="panel-body trace-key">
          {lens === "split" && trace.goal && <b>{trace.goal.name}</b>}
          {lens === "change" && trace.change && <b>{trace.change.note || "Your change"}, {day(trace.change.day)}</b>}
          {series.map(s => <span key={s.key}><i style={{ background: `var(${s.token})` }} />{s.name}, {s.data.visits.toLocaleString()} visits</span>)}
          <span>Line is the middle visit, shading is the crowd</span>
        </div>
        {walk !== null && (
          <div className="trace-say">
            <p aria-live="polite">{story[walk].text}</p>
            <div>
              <small className="num">{walk + 1} of {story.length}</small>
              {walk > 0 && <button type="button" className="btn" onClick={() => show(walk - 1)}>Back</button>}
              {walk < story.length - 1 && <button type="button" className="btn primary" onClick={() => show(walk + 1)}>Next</button>}
              <button type="button" className="btn" onClick={() => { halt(); setWalk(null); }}>{walk < story.length - 1 ? "Close" : "Done"}</button>
            </div>
          </div>
        )}
        <div className="panel-body">
          <div className="trace-stage" ref={stage} style={{ "--shot": `${shotWidth}px`, "--gap": `${GAP}px` } as React.CSSProperties}>
            <div className="trace-shot" style={{ height: shotHeight }} onClick={pickOnPicture}>
              {src && (
                <PagePicture src={src} info={info} bands={bands} color={device === "desktop" ? "var(--d1)" : "var(--mobile)"} reach={data.reach?.[device]} parts={parts} shownWidth={shotWidth}
                  label="The page, with the most used buttons marked and shaded by where visits are" />
              )}
              {pictureFailed && <p className="trace-no-picture">Picture didn't load</p>}
              <canvas ref={over} className="trace-over" style={{ width: shotWidth, height: shotHeight }} aria-hidden="true" />
            </div>
            <div className="trace-field" style={{ height: height + FOOT }}>
              <canvas ref={field} style={{ width: plotWidth, height: height + FOOT }} role="img" aria-label={`${seconds} seconds in. ${summary}.`}
                onPointerMove={point} onPointerDown={event => { halt(); point(event); }} onPointerLeave={() => setTip(null)} />
              {tip && <div className={`trace-tip${tip.y < 70 ? " under" : ""}`} style={{ left: tip.x, top: tip.y }}><b>{tip.where}</b><span>{tip.count}</span></div>}
            </div>
            {decide && (
              <div className="trace-decide">
                <small>When they reach it</small>
                <svg viewBox={`0 0 ${trace.steps - 1} 40`} preserveAspectRatio="none" role="img" aria-label="Visits reaching the goal, by seconds since arriving">
                  {decide.counts.map((n, i) => n !== null && (
                    <rect key={i} x={i * decide.steps + 0.12} y={40 - (n / most) * 40} width={decide.steps - 0.24} height={(n / most) * 40}>
                      <title>{`${i * decide.steps * trace.step} to ${(i + 1) * decide.steps * trace.step} seconds: ${n} visits`}</title>
                    </rect>
                  ))}
                </svg>
              </div>
            )}
            <div className="trace-play">
              <button type="button" className="btn" onClick={() => { setWalk(null); play(); }}>{playing ? "Pause" : "Play the crowd"}</button>
              <input ref={range} type="range" min={0} max={trace.steps - 1} step={1} defaultValue={0} aria-label="Seconds since arriving" aria-valuetext={`${seconds} seconds`}
                onChange={event => { halt(); moveTo(Number(event.target.value)); }} />
              <span className="num"><b>{seconds} s</b> still here: {still}</span>
            </div>
          </div>
          <p className="trace-note">
            {lens === "split" && trace.goal && (trace.goal.after_visit
              ? "This goal comes after the visit, so each visit's whole time on the page counts. "
              : "Only time before the goal counts: a visit leaves the chart when it reaches it. ")}
            {lens === "split" && trace.goal?.button != null && "The dashed line is the goal's button, so part of any gap is where the button sits. "}
            {lens === "change" && "The day of the change is left out, and both sides are placed on today's picture. Traffic can differ between them too, so a gap doesn't prove the change caused it. "}
            {`Newest 2,000 ${device === "desktop" ? "desktop" : "phone"} visits with full detail at most${lens === "change" ? " on each side" : ""}. Spots with fewer than ${trace.floor} visits are left empty.`}
          </p>
        </div>
      </section>
      {parts?.sections.length ? (
        <section className="panel">
          <div className="panel-head"><h2>Section by section</h2><div className="end"><span className="ask-note">Choose one here or on the picture</span></div></div>
          {parts.callouts.length > 0 && <div className="panel-body"><ul className="trace-callouts">{parts.callouts.map(text => <li key={text}>{text}</li>)}</ul></div>}
          <div className="trace-scroll">
            <table className="trace-sections">
              <thead><tr>
                <th>Section</th><th>Got this far</th><th className="right">On screen</th><th className="right">Came back</th>
                {compared && <th className="right">On screen, goal / rest</th>}
                {chance && <th className="right">Go on to goal, from {seconds} s</th>}
              </tr></thead>
              <tbody>{parts.sections.map((s, i) => (
                <tr key={`${i}:${s.name}`} className={section === i ? "picked" : ""}>
                  <td><button type="button" className="link-button" aria-pressed={section === i} onClick={() => setSection(current => (current === i ? null : i))}>{s.name}</button></td>
                  <td><span className="trace-reach"><span className="meter"><i style={{ width: percent(s.reach) }} /></span><span className="num">{percent(s.reach)}</span></span></td>
                  <td className="right num">{s.seconds != null ? `${s.seconds} s` : "–"}</td>
                  <td className="right num">{percent(s.returned)}</td>
                  {compared && <td className="right num">{s.goal ? `${s.goal.reached} / ${s.goal.missed} s` : "–"}</td>}
                  {chance && <td className="right num" title={chance[i] ? `${chance[i]![1]} of ${chance[i]![0]} visits` : "Fewer than 20 visits"}>{chance[i] ? percent(chance[i]![1] / chance[i]![0]) : "–"}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="panel-body trace-foot">
            {chance && <p className="trace-note">The last column follows the playhead. Of the visits with that section mid-screen and short of the goal, it's the share that went on to reach it. It goes with the goal and doesn't show cause.</p>}
            <p className="trace-note">On screen is the typical time in view for visits that got that far. Came back counts visits that scrolled away and returned. Dots on the picture show the share of visits that clicked there, and red ones don't do anything.</p>
            <p className="trace-note">These section numbers come from {parts.visits.toLocaleString()} visits. The {device === "desktop" ? "cursor" : "reading pause"} shading has its own sample, which only takes visits with that measure:</p>
            <SampleScope data={data} device={device} />
          </div>
        </section>
      ) : null}
    </>
  );
}
