import { useEffect, useMemo, useRef, useState } from "react";
import { pageLabel, percent, type SiteFlow as SiteFlowData } from "@tracetray/shared";
import { ease, reducedMotion, tween } from "../lib/motion";
import DataTable from "./DataTable";

const MIN_WIDTH = 640, STEPS = 5, NODE_W = 9, GAP = 30, TOP = 30, HEIGHT = 290;
const OTHER = "other", LEFT = "left";
type Band = { x0: number; y0: number; x1: number; y1: number; h: number };
type Node = { x: number; y: number; h: number; n: number; out: number; in: number };

const pageOf = (key: string) => key.slice(key.indexOf(":") + 1);
const isOther = (key: string) => pageOf(key) === OTHER, isLeft = (key: string) => pageOf(key) === LEFT;
const label = (key: string) => (isOther(key) ? "Other pages" : isLeft(key) ? "Left" : pageLabel(pageOf(key)));
const sortKey = (key: string, rank: Map<string, number>) => (isLeft(key) ? 99 : isOther(key) ? 98 : rank.get(pageOf(key)) ?? 97);

export default function SiteFlow({ flow }: { flow: SiteFlowData }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; text: string } | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(MIN_WIDTH, Math.round(entry.contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [flow.routes.length > 0]);

  const layout = useMemo(() => {
    const routes = flow.routes.map(route => {
      const steps = route.steps.map((page, i) => `${i}:${page === null ? OTHER : page}`);
      if (steps.length < STEPS) steps.push(`${steps.length}:${LEFT}`);
      const links: string[] = [];
      for (let i = 0; i + 1 < steps.length; i++) links.push(`${steps[i]}>${steps[i + 1]}`);
      return { steps, links, n: route.n };
    });
    const nodes = new Map<string, number>(), links = new Map<string, number>(), through = new Map<string, number>();
    for (const route of routes) {
      for (const key of route.steps) nodes.set(key, (nodes.get(key) || 0) + route.n);
      for (const key of route.links) links.set(key, (links.get(key) || 0) + route.n);
      for (const page of new Set(route.steps.map(s => s.slice(s.indexOf(":") + 1)))) through.set(page, (through.get(page) || 0) + route.n);
    }
    const rank = new Map([...through].sort((a, b) => b[1] - a[1]).map(([page], i) => [page, i]));
    return { routes, nodes, links, rank };
  }, [flow]);

  const geometry = useMemo(() => {
    if (!width || !layout.routes.length) return null;
    const colW = (width - 118) / (STEPS - 1);
    const cols = Array.from({ length: STEPS }, (_, i) => [...layout.nodes].filter(([key]) => Number(key[0]) === i).sort((a, b) => sortKey(a[0], layout.rank) - sortKey(b[0], layout.rank)));
    // Each node needs room for its label, so a full column makes the chart taller.
    const height = Math.max(HEIGHT, TOP + Math.max(...cols.map(c => c.length)) * (GAP + 14));
    const scale = Math.min(...cols.filter(c => c.length).map(c => (height - TOP - (c.length - 1) * GAP) / c.reduce((sum, r) => sum + r[1], 0)));
    const at = new Map<string, Node>();
    cols.forEach((col, i) => {
      let y = TOP;
      for (const [key, n] of col) { at.set(key, { x: 2 + i * colW, y, h: Math.max(1.5, n * scale), out: 0, in: 0, n }); y += Math.max(1.5, n * scale) + GAP; }
    });
    const band = new Map<string, Band>();
    const order = (key: string) => key.split(">").map(part => sortKey(part, layout.rank));
    for (const key of [...layout.links.keys()].sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1])) {
      const [from, to] = key.split(">").map(part => at.get(part)!);
      const h = layout.links.get(key)! * scale;
      band.set(key, { x0: from.x + NODE_W, y0: from.y + from.out, x1: to.x, y1: to.y + to.in, h });
      from.out += h; to.in += h;
    }
    return { at, band, height };
  }, [layout, width]);

  const shape = (b: Band, f = 1) => {
    const m = (b.x0 + b.x1) / 2, h = b.h * f;
    return `M${b.x0},${b.y0}C${m},${b.y0} ${m},${b.y1} ${b.x1},${b.y1}L${b.x1},${b.y1 + h}C${m},${b.y1 + h} ${m},${b.y0 + h} ${b.x0},${b.y0 + h}Z`;
  };

  const lit = hover ?? picked;
  const part = useMemo(() => {
    const share = new Map<string, number>();
    if (lit) for (const route of layout.routes) if (route.steps.includes(lit)) for (const link of route.links) share.set(link, (share.get(link) || 0) + route.n);
    return share;
  }, [layout, lit]);

  useEffect(() => { if (picked && !layout.nodes.has(picked)) setPicked(null); }, [layout, picked]);

  // One pass when the flow first shows: each dot stands for ten journeys on their real route, or more on busy sites.
  const played = useRef(false);
  useEffect(() => {
    if (!geometry || played.current || reducedMotion()) return;
    played.current = true;
    const el = canvas.current!, ratio = window.devicePixelRatio || 1;
    el.width = width * ratio; el.height = (geometry.height + 4) * ratio;
    const c = el.getContext("2d")!;
    c.scale(ratio, ratio);
    const style = getComputedStyle(el), hot = style.getPropertyValue("--goal").trim() || "#f5a040", cool = style.getPropertyValue("--d-neutral").trim() || "#888";
    const each = Math.max(10, Math.ceil(flow.total / 600));
    const dots: { route: (typeof layout.routes)[number]; delay: number; lane: number }[] = [];
    for (const route of layout.routes) for (let i = 0; i < Math.round(route.n / each); i++) dots.push({ route, delay: ((dots.length * 0.6180339) % 1) * 0.3, lane: (dots.length * 0.381966) % 1 });
    return tween(2800, f => {
      c.clearRect(0, 0, width, geometry.height + 4);
      if (f >= 1) return;
      for (const d of dots) {
        const p = ((f - d.delay) / 0.7) * 4, i = Math.floor(p);
        if (p < 0 || i >= d.route.links.length) continue;
        const b = geometry.band.get(d.route.links[i])!, u = p - i, e = ease(u);
        c.fillStyle = isLeft(d.route.links[i].split(">")[1]) ? cool : hot;
        c.beginPath(); c.arc(b.x0 + (b.x1 - b.x0) * u, b.y0 + (b.y1 - b.y0) * e + b.h * d.lane, 2, 0, 7); c.fill();
      }
    });
  }, [geometry]);

  if (!layout.routes.length) return <p className="empty">No journeys in these dates.</p>;
  const total = flow.total;
  const place = (event: { clientX: number; clientY: number }, title: string, text: string) => {
    const rect = box.current!.getBoundingClientRect();
    setTip({ x: Math.min(Math.max(event.clientX - rect.left, 90), Math.max(90, width - 90)), y: event.clientY - rect.top, title, text });
  };

  return (
    <div className="flow" ref={box}>
      {geometry && (
        <>
          <svg width={width} height={geometry.height + 4} role="group" aria-label="Where journeys go, step by step. Choose a page to light the journeys through it.">
            <g className={`flow-ribbons${lit ? " picked" : ""}`}>
              {[...layout.links.keys()].map(key => (
                <path key={key} className={`ribbon${isLeft(key.split(">")[1]) ? " out" : ""}${part.has(key) ? " lit" : ""}`} d={shape(geometry.band.get(key)!)}
                  onPointerMove={event => { const [a, b] = key.split(">"); place(event, `${label(a)} → ${label(b)}`, `${layout.links.get(key)!.toLocaleString()} journeys, ${percent(layout.links.get(key)! / geometry.at.get(a)!.n)} of those at ${label(a)}`); }}
                  onPointerLeave={() => setTip(null)} />
              ))}
            </g>
            <g className="flow-shares">
              {[...part].map(([key, n]) => <path key={key} className="ribbon share" d={shape(geometry.band.get(key)!, n / layout.links.get(key)!)} />)}
            </g>
            {[...geometry.at].map(([key, node]) => (
              <g key={key} className="flow-node" tabIndex={0} role="button" aria-pressed={picked === key} aria-label={`${label(key)}, step ${Number(key[0]) + 1}: ${node.n.toLocaleString()} journeys`}
                onPointerEnter={event => { setHover(key); place(event, `${label(key)}, step ${Number(key[0]) + 1}`, `${node.n.toLocaleString()} journeys, ${percent(node.n / total)} of all ${total.toLocaleString()}`); }}
                onPointerLeave={() => { setHover(null); setTip(null); }}
                onClick={() => setPicked(picked === key ? null : key)}
                onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setPicked(picked === key ? null : key); } }}>
                <rect className="hit" x={node.x - 4} y={node.y - 22} width={112} height={node.h + 26} />
                <rect className={isLeft(key) ? "left" : "page"} x={node.x} y={node.y} width={NODE_W} height={node.h} rx={2} />
                <text className={isLeft(key) || isOther(key) ? "" : "ink"} x={node.x} y={node.y - 7}>{label(key)} {node.n.toLocaleString()}</text>
              </g>
            ))}
          </svg>
          <canvas ref={canvas} aria-hidden="true" />
        </>
      )}
      {tip && <div className="chart-tip" style={{ left: tip.x, top: tip.y - 54 }}><b>{tip.title}</b><span>{tip.text}</span></div>}
      <DataTable caption="Routes through the site" head={["Route", "Journeys"]}
        rows={flow.routes.map(r => [r.steps.map(step => (step === null ? "Other pages" : pageLabel(step))).join(" → "), r.n])} />
      {flow.covered < flow.total && <p className="note">The busiest {flow.routes.length.toLocaleString()} routes cover {percent(flow.covered / flow.total)} of journeys.</p>}
    </div>
  );
}
