import { useEffect, useMemo, useRef, useState } from "react";
import { percent, type FieldDot, type VisitorField as FieldData } from "@tracetray/shared";
import { cssVar, useThemeVersion } from "../lib/palette";
import { ease, reducedMotion, tween } from "../lib/motion";

export type Arrange = "alike" | "group" | "outcome" | "section" | "source";
export type Colour = "goal" | "group";

const ARRANGE: [Arrange, string][] = [["alike", "How alike"], ["group", "Group"], ["outcome", "Outcome"], ["section", "Furthest section"], ["source", "Source"]];
const MOVE_MS = 760;
const PLAY_MS = 750;
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Props {
  field: NonNullable<FieldData["field"]>;
  goal: string | null;
  sections: FieldData["sections"];
  changes: FieldData["changes"];
  groups: { id: number; name: string; color: string }[];
  /** Whether this device's groups held up; without them the dots can't be arranged or coloured by group. */
  grouped: boolean;
  focus: number | null;
  noun: string;
}

type Layout = { pos: [number, number][]; radius: number; tags: { x: number; y: number; name: string; note: string }[]; height: number };

function weekLabel(from: number, week: number) {
  return new Date(from + week * 7 * 86400000).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

export default function VisitorField({ field, goal, sections, changes, groups, grouped, focus, noun }: Props) {
  const [arrange, setArrange] = useState<Arrange>(grouped ? "group" : "alike");
  const [colour, setColour] = useState<Colour>(grouped ? "group" : "goal");
  const [week, setWeek] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<[number, number][]>([]);
  const radius = useRef(3);
  const stop = useRef<() => void>(() => {});
  const moving = useRef(false);
  const theme = useThemeVersion();
  const hasGoal = goal !== null && field.dots.some(d => d[3] >= 0);
  const small = width > 0 && width < 500;
  const baseHeight = small ? 390 : 470;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const sectionOf = (depth: number) => {
    let found = -1;
    sections.forEach((s, i) => { if (s.from * 100 <= depth) found = i; });
    return found;
  };

  const layout = useMemo<Layout | null>(() => {
    if (!width) return null;
    const dots = field.dots, R = small ? 1.8 : 2.8;
    if (arrange === "alike") {
      return { pos: dots.map(d => [R + 8 + (d[0] / 1000) * (width - 2 * R - 16), R + 8 + (d[1] / 1000) * (baseHeight - 2 * R - 16)]), radius: R, tags: [], height: baseHeight };
    }
    const key = (d: FieldDot) =>
      arrange === "group" ? d[2] : arrange === "outcome" ? (d[3] > 0 ? 1 : 0) : arrange === "section" ? sectionOf(d[4]) : d[5];
    const by = new Map<number, number[]>();
    dots.forEach((d, i) => { const k = key(d); (by.get(k) || by.set(k, []).get(k)!).push(i); });
    const keys = [...by.keys()].sort((a, b) => arrange === "section" ? a - b : by.get(b)!.length - by.get(a)!.length);
    const name = (k: number) =>
      arrange === "group" ? groups.find(g => g.id === k)?.name ?? "Group"
        : arrange === "outcome" ? (k ? `Reached ${goal}` : "Didn't")
          : arrange === "section" ? (sections[k]?.name || "Top only") : field.sources[k] ?? "Other";
    const cols = small ? Math.min(2, keys.length) : Math.min(keys.length, 3), rows = Math.ceil(keys.length / cols);
    const cw = width / cols, baseRow = baseHeight / rows;
    const biggest = Math.max(...keys.map(k => by.get(k)!.length));
    const step = Math.min(13, Math.sqrt(Math.max(1, (cw - 16) * (baseRow - 56)) / (biggest * 1.08)));
    // Few visits don't need the full height: a row is as tall as its tallest stack of dots, so the dots don't sit at the bottom of an empty panel.
    const perRow = Math.max(3, Math.floor((cw - 16) / step));
    const ch = Math.min(baseRow, Math.max(150, Math.ceil(biggest / perRow) * step + 70));
    const height = ch * rows;
    const pos: [number, number][] = [];
    const tags: Layout["tags"] = [];
    keys.forEach((k, j) => {
      const list = [...by.get(k)!].sort((a, b) => dots[b][3] - dots[a][3] || dots[a][2] - dots[b][2]);
      const ox = (j % cols) * cw + 6, oy = Math.floor(j / cols) * ch, per = Math.max(3, Math.floor((cw - 16) / step));
      list.forEach((n, i) => { pos[n] = [ox + R + (i % per) * step, oy + ch - 8 - Math.floor(i / per) * step]; });
      const reached = list.filter(i => dots[i][3] > 0).length;
      tags.push({
        x: clamp(ox, 0, width - 100), y: Math.max(oy, oy + ch - 8 - Math.ceil(list.length / per) * step - 40), name: name(k),
        note: `${list.length.toLocaleString()} visits${hasGoal ? `, ${percent(reached / list.length, 0)} reached it` : ""}`
      });
    });
    return { pos, radius: clamp(step * 0.4, 1.4, 5.2), tags, height };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, arrange, width, baseHeight, small, groups, sections, goal, hasGoal]);
  const height = layout?.height ?? baseHeight;

  const draw = (opts: { focus: number | null; week: number | null; colour: Colour }) => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !width) return;
    const ratio = window.devicePixelRatio || 1;
    if (el.width !== Math.round(width * ratio) || el.height !== Math.round(height * ratio)) { el.width = Math.round(width * ratio); el.height = Math.round(height * ratio); }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const hot = cssVar("--goal"), cool = cssVar("--d-neutral");
    const hueOf = new Map(groups.map(g => [g.id, cssVar(g.color.replace(/^var\((.*)\)$/, "$1"))]));
    const hue = hueOf;
    field.dots.forEach((d, i) => {
      const p = shown.current[i];
      if (!p) return;
      ctx.globalAlpha = (opts.focus === null || d[2] === opts.focus) && (opts.week === null || d[6] === opts.week) ? 0.84 : 0.07;
      ctx.fillStyle = opts.colour === "group" ? hue.get(d[2]) || cool : d[3] > 0 ? hot : cool;
      ctx.beginPath();
      ctx.arc(p[0], p[1], radius.current, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    if (arrange === "alike" && opts.colour === "group" && !moving.current) {
      const inWeek = (d: FieldDot) => opts.week === null || d[6] === opts.week;
      const total = field.dots.filter(inWeek).length;
      for (const g of groups) {
        const ids: number[] = [];
        field.dots.forEach((d, i) => { if (d[2] === g.id && inWeek(d)) ids.push(i); });
        if (!ids.length || !total) continue;
        const share = ids.length / total, r = (small ? 45 : 80) * Math.sqrt(share);
        const x = ids.reduce((sum, i) => sum + shown.current[i][0], 0) / ids.length, y = ids.reduce((sum, i) => sum + shown.current[i][1], 0) / ids.length;
        const hue = hueOf.get(g.id) || cool;
        ctx.strokeStyle = hue; ctx.fillStyle = hue; ctx.lineWidth = 2.5;
        ctx.globalAlpha = 0.14; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1; ctx.stroke();
        ctx.font = '600 12.5px "Instrument Sans", sans-serif'; ctx.textAlign = "center"; ctx.lineWidth = 4; ctx.strokeStyle = cssVar("--panel");
        const label = `${g.name} ${percent(share, 0)}`;
        const half = ctx.measureText(label).width / 2 + 3, wide = ctx.canvas.width / ctx.getTransform().a;
        const lx = Math.min(Math.max(x, half), wide - half), ly = Math.max(y - r - 7, 13);
        ctx.strokeText(label, lx, ly); ctx.fillStyle = cssVar("--ink"); ctx.fillText(label, lx, ly); ctx.textAlign = "left";
      }
    }
  };

  const current = useRef({ focus, week, colour });
  current.current = { focus, week, colour };

  // A layout change can be interrupted: each dot always starts from where it is now.
  useEffect(() => {
    if (!layout) return;
    stop.current();
    const goalPos = layout.pos;
    if (!shown.current.length || reducedMotion()) {
      shown.current = goalPos.map(p => [...p] as [number, number]);
      radius.current = layout.radius;
      moving.current = false;
      draw(current.current);
      return;
    }
    const from = shown.current.map(p => [...p] as [number, number]), fromR = radius.current;
    moving.current = true;
    stop.current = tween(MOVE_MS, f => {
      for (let i = 0; i < goalPos.length; i++) {
        const u = ease(clamp(f * 1.3 - 0.3 * ((i * 0.6180339) % 1), 0, 1));
        shown.current[i] = [lerp(from[i][0], goalPos[i][0], u), lerp(from[i][1], goalPos[i][1], u)];
      }
      radius.current = lerp(fromR, layout.radius, ease(f));
      if (f >= 1) moving.current = false;
      draw(current.current);
    });
    return () => stop.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  useEffect(() => { draw({ focus, week, colour }); }, [focus, week, colour, theme, width, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!playing) return;
    let w = 0;
    setWeek(0);
    const timer = window.setInterval(() => {
      w += 1;
      if (w >= field.weeks.n) { window.clearInterval(timer); setWeek(null); setPlaying(false); } else setWeek(w);
    }, PLAY_MS);
    return () => window.clearInterval(timer);
  }, [playing, field.weeks.n]);

  const counts = useMemo(() => {
    const out = Array(field.weeks.n).fill(0) as number[];
    for (const d of field.dots) if (d[6] >= 0 && d[6] < out.length) out[d[6]]++;
    return out;
  }, [field]);
  const most = Math.max(1, ...counts);
  const key = colour === "group" ? groups.map(g => ({ name: g.name, color: g.color })) : [{ name: goal ? `Reached ${goal}` : "Reached the goal", color: "var(--goal)" }, { name: "Didn't", color: "var(--d-neutral)" }];

  return (
    <>
      <div className="field-controls">
        <span className="note">Arrange</span>
        <div className="seg" role="group" aria-label="Arrange the visits">
          {ARRANGE.map(([id, label]) => (
            <button key={id} type="button" className={arrange === id ? "on" : ""} aria-pressed={arrange === id} disabled={id === "group" && !grouped}
              title={id === "group" && !grouped ? "No groups held up on this device" : undefined}
              onClick={() => { setArrange(id); if (id === "group") setColour("group"); else if (id === "outcome" && hasGoal) setColour("goal"); }}>{label}</button>
          ))}
        </div>
        {hasGoal && (
          <>
            <span className="note">Colour</span>
            <div className="seg" role="group" aria-label="Colour the visits">
              <button type="button" className={colour === "goal" ? "on" : ""} aria-pressed={colour === "goal"} onClick={() => setColour("goal")}>Goal</button>
              <button type="button" className={colour === "group" ? "on" : ""} aria-pressed={colour === "group"} disabled={!grouped} onClick={() => setColour("group")}>Group</button>
            </div>
          </>
        )}
      </div>
      <div className="field-cloud" ref={box} style={{ height }}>
        <canvas ref={canvas} role="img" aria-label={`${field.dots.length.toLocaleString()} ${noun}, one dot each, arranged by ${ARRANGE.find(a => a[0] === arrange)![1].toLowerCase()}`}
          style={{ width: "100%", height }} />
        {layout?.tags.map(tag => (
          <div className="field-tag" key={tag.name} style={{ left: tag.x, top: tag.y }}><b>{tag.name}</b>{tag.note}</div>
        ))}
      </div>
      <div className="field-weeks">
        <button type="button" className="ghost" disabled={playing || field.weeks.n < 2} onClick={() => setPlaying(true)}>Play the weeks</button>
        <svg width="100%" height="46" preserveAspectRatio="none" viewBox={`0 0 ${field.weeks.n * 20} 46`} role="group" aria-label="Visits by week">
          {counts.map((n, i) => (
            <rect key={i} x={i * 20 + 1} y={40 - (n / most) * 36} width={18} height={(n / most) * 36 + 4} rx={2}
              className={`field-week${week === null || week === i ? " on" : ""}`} tabIndex={0} role="button" aria-pressed={week === i}
              aria-label={`Week of ${weekLabel(field.weeks.from, i)}: ${n} visits`}
              onClick={() => { setPlaying(false); setWeek(week === i ? null : i); }}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPlaying(false); setWeek(week === i ? null : i); } }}>
              <title>{`Week of ${weekLabel(field.weeks.from, i)}: ${n} visits`}</title>
            </rect>
          ))}
          {changes.map(c => {
            const at = (Date.parse(`${c.day}T00:00:00Z`) - field.weeks.from) / (7 * 86400000);
            if (at < 0 || at > field.weeks.n) return null;
            return <line key={c.day} x1={at * 20} x2={at * 20} y1={0} y2={46} stroke="var(--ink)" strokeWidth={2} strokeDasharray="3 3" vectorEffect="non-scaling-stroke"><title>{`${c.note || "A change you recorded"}, ${c.day}`}</title></line>;
          })}
        </svg>
      </div>
      <div className="field-key">{key.map(k => <span key={k.name}><i style={{ background: k.color }} />{k.name}</span>)}</div>
    </>
  );
}
