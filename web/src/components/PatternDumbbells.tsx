import { useEffect, useRef, useState } from "react";
import type { GoalPatterns } from "@tracetray/shared";

const ROW = 44, RIGHT = 40;

// For each fact, the goal rate with it and without it, on one shared scale.
export default function PatternDumbbells({ patterns, goal }: { patterns: GoalPatterns["patterns"]; goal: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rows = patterns.filter(p => p.holds !== false && p.with.visits > 0 && p.without.visits > 0).slice(0, 7);
  const rates = rows.map(p => [p.with.reached / p.with.visits, p.without.reached / p.without.visits] as const);
  const top = Math.max(0.05, ...rates.flat()) * 1.15;
  const x = (v: number) => 6 + (v / top) * Math.max(10, width - RIGHT - 12);
  const chars = Math.max(10, Math.floor(width / 6.5));

  return (
    <div className="dumbbells" ref={box}>
      <div className="field-key"><span><i style={{ background: "var(--goal)" }} />With it</span><span><i style={{ background: "var(--d-neutral)" }} />Without</span></div>
      {width > 0 && (
        <svg width={width} height={rows.length * ROW + 6} role="img" aria-label={`Rate of reaching ${goal} with and without each fact`}>
          {rows.map((p, i) => {
            const [a, b] = rates[i], y = i * ROW + 37, delta = Math.round((a - b) * 100);
            return (
              <g key={p.fact}>
                <title>{`${p.fact}: ${p.with.reached} of ${p.with.visits}, against ${p.without.reached} of ${p.without.visits}`}</title>
                <text x={4} y={y - 14} fill="var(--ink)" fontSize={13}>{p.fact.length > chars ? `${p.fact.slice(0, chars - 1)}…` : p.fact}</text>
                <line x1={x(a)} x2={x(b)} y1={y} y2={y} stroke="var(--line)" strokeWidth={2} />
                <circle cx={x(b)} cy={y} r={5} fill="var(--d-neutral)" />
                <circle cx={x(a)} cy={y} r={5} fill="var(--goal)" />
                <text x={width} y={y + 4} textAnchor="end" fill="var(--muted)" fontSize={12.5}>{delta >= 0 ? "+" : "−"}{Math.abs(delta)}</text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
