import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { DayCount } from "@tracetray/shared";
import { MIN_DAYS, useSelection } from "../state/selection";
import { shortDay, utcToday } from "../lib/periods";

const SPARSE_DAY = 8;
const HEIGHT = 150, TOP = 18, AXIS = 22;
const GRAB_PX = 12, CHAR_PX = 7;
// A press shorter than this is a click, not a new period.
const DRAG_DAYS = 3;

type Drag = { mode: "from" | "to" | "move" | "new"; at: number; from: number; to: number; latest: [number, number] | null };

export default function Timeline({ series, changes }: { series: DayCount[]; changes: { day: string; note: string | null }[] }) {
  const { days, from, to, label, device, preview, choose, cancel } = useSelection();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [over, setOver] = useState<number | null>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const n = days.length, shortest = Math.min(MIN_DAYS, n);
  const drawn = useMemo(() => {
    const byDay = new Map(series.map(day => [day.date, day]));
    const desktop = days.map(day => (device === "mobile" ? 0 : byDay.get(day)?.desktop ?? 0));
    const phones = days.map(day => (device === "desktop" ? 0 : byDay.get(day)?.mobile ?? 0));
    const stack = desktop.map((value, i) => value + phones[i]);
    const partial = days[n - 1] === utcToday();
    const whole = partial ? n - 1 : n;
    const top = Math.max(1, ...stack) * 1.12;
    const x = (i: number) => ((i + 0.5) / n) * width;
    const y = (value: number) => HEIGHT - (value / top) * (HEIGHT - TOP);
    const area = (low: number[], high: number[]) => whole < 2 ? "" : `M${high.slice(0, whole).map((v, i) => `${x(i)},${y(v)}`).join("L")}L${low.slice(0, whole).map((v, i) => `${x(i)},${y(v)}`).reverse().join("L")}Z`;
    // A few visits a day aren't a trend, so each day is drawn on its own rather than joined into a shape.
    const columns = Math.max(0, ...stack) <= SPARSE_DAY;
    return { desktop, phones, stack, partial, y, x, columns, desktopArea: area(new Array(n).fill(0), desktop), phoneArea: area(desktop, stack) };
  }, [series, days, device, n, width]);

  const x = (i: number) => (i / n) * width;
  const dayAt = (event: PointerEvent<SVGSVGElement>) => ((event.clientX - event.currentTarget.getBoundingClientRect().left) / width) * n;
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

  function down(event: PointerEvent<SVGSVGElement>) {
    const at = dayAt(event), grab = (GRAB_PX / width) * n;
    const nearFrom = Math.abs(at - from), nearTo = Math.abs(at - to);
    const mode = Math.min(nearFrom, nearTo) <= grab ? (nearFrom < nearTo ? "from" : "to") : at > from && at < to && to - from < n ? "move" : "new";
    drag.current = { mode, at, from, to, latest: null };
    event.currentTarget.setPointerCapture(event.pointerId);
    setOver(null);
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const at = dayAt(event), held = drag.current;
    if (!held) return setOver(clamp(Math.floor(at), 0, n - 1));
    let a = held.from, b = held.to;
    if (held.mode === "from") a = clamp(Math.round(at), 0, b - shortest);
    else if (held.mode === "to") b = clamp(Math.round(at), a + shortest, n);
    else if (held.mode === "move") {
      a = clamp(held.from + Math.round(at - held.at), 0, n - (held.to - held.from));
      b = a + held.to - held.from;
    } else {
      if (Math.abs(at - held.at) < DRAG_DAYS) return;
      a = clamp(Math.round(Math.min(at, held.at)), 0, n - shortest);
      b = clamp(Math.round(Math.max(at, held.at)), a + shortest, n);
    }
    held.latest = [a, b];
    preview(a, b);
  }

  function release() {
    if (drag.current?.latest) choose(...drag.current.latest);
    drag.current = null;
  }

  function abandon() {
    if (drag.current) cancel();
    drag.current = null;
  }

  function nudge(edge: "from" | "to", event: KeyboardEvent) {
    const by = event.shiftKey ? 7 : 1;
    const step = { ArrowLeft: -by, ArrowDown: -by, ArrowRight: by, ArrowUp: by, Home: -n, End: n }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    if (edge === "from") choose(clamp(from + step, 0, to - shortest), to);
    else choose(from, clamp(to + step, from + shortest, n));
  }

  const marks = changes.map(change => ({ ...change, at: days.indexOf(change.day) })).filter(change => change.at >= 0).sort((a, b) => a.at - b.at);
  const named = marks[marks.length - 1];
  const nameOnLeft = Boolean(named) && x(named.at + 0.5) > width / 2;
  const nameText = named ? named.note || "Your change" : "";
  const nameRoom = named ? Math.max(4, Math.floor((nameOnLeft ? x(named.at + 0.5) : width - x(named.at + 0.5)) / CHAR_PX) - 1) : 0;
  const nameShown = nameText.length > nameRoom ? `${nameText.slice(0, nameRoom - 1)}…` : nameText;
  const tickEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.min(4, Math.floor(width / 110)))));
  const handle = (edge: "from" | "to") => {
    const at = edge === "from" ? from : to;
    const left = clamp(x(at) - 2.5, 0, width - 5);
    const day = edge === "from" ? days[from] : days[to - 1];
    return (
      <g className="timeline-handle" role="slider" tabIndex={0} aria-label={edge === "from" ? "First day" : "Last day"}
        aria-valuemin={0} aria-valuemax={n} aria-valuenow={at} aria-valuetext={shortDay(day)} onKeyDown={event => nudge(edge, event)}>
        <rect className="hit" x={left - 9} y={TOP} width={23} height={HEIGHT - TOP} />
        <rect x={left} y={HEIGHT / 2 - 16} width={5} height={32} rx={2.5} />
      </g>
    );
  };

  return (
    <div className="timeline" ref={box}>
      {width > 0 && (
        <svg width={width} height={HEIGHT + AXIS} role="group" aria-label={`Visits by day, ${label} chosen. Drag or use the two sliders to change the dates.`}
          onPointerDown={down} onPointerMove={move} onPointerUp={release} onPointerCancel={abandon} onPointerLeave={() => setOver(null)}>
          {drawn.columns ? days.map((day, i) => {
            const w = Math.max(2, (width / n) * 0.7), left = drawn.x(i) - w / 2, upTo = i === n - 1 && drawn.partial ? 0 : 1;
            return upTo && (drawn.stack[i] > 0) && (
              <g key={day}>
                <rect className="area desktop" x={left} width={w} y={drawn.y(drawn.desktop[i])} height={HEIGHT - drawn.y(drawn.desktop[i])} />
                <rect className="area phones" x={left} width={w} y={drawn.y(drawn.stack[i])} height={drawn.y(drawn.desktop[i]) - drawn.y(drawn.stack[i])} />
              </g>
            );
          }) : <>
            <path d={drawn.desktopArea} className="area desktop" />
            <path d={drawn.phoneArea} className="area phones" />
          </>}
          {drawn.partial && <rect className="today" x={x(n - 1) + 1} width={Math.max(2, x(1) - 2)} y={drawn.y(drawn.stack[n - 1])} height={HEIGHT - drawn.y(drawn.stack[n - 1])} />}
          <rect className="outside" x={0} y={0} width={x(from)} height={HEIGHT} />
          <rect className="outside" x={x(to)} y={0} width={Math.max(0, width - x(to))} height={HEIGHT} />
          {marks.map((change, i) => <line key={i} className="change" x1={x(change.at + 0.5)} x2={x(change.at + 0.5)} y1={8} y2={HEIGHT}><title>{`${shortDay(change.day)}: ${change.note || "Your change"}`}</title></line>)}
          {named && <text className="change-name" x={x(named.at + 0.5) + (nameOnLeft ? -5 : 5)} y={12} textAnchor={nameOnLeft ? "end" : "start"}>{nameShown}</text>}
          {over !== null && <line className="cross" x1={x(over + 0.5)} x2={x(over + 0.5)} y1={TOP} y2={HEIGHT} />}
          {handle("from")}
          {handle("to")}
          {days.map((day, i) => i % tickEvery === 0 && <text key={day} x={x(i) + 2} y={HEIGHT + 16}>{shortDay(day)}</text>)}
        </svg>
      )}
      {over !== null && (
        <div className="chart-tip" style={{ left: clamp(x(over + 0.5), 90, width - 90) }}>
          <b>{shortDay(days[over])}{drawn.partial && over === n - 1 ? ", so far" : ""}</b>
          <span>{drawn.stack[over].toLocaleString()} visits{device === "all" ? `: ${drawn.desktop[over]} desktop, ${drawn.phones[over]} phones` : ""}</span>
        </div>
      )}
    </div>
  );
}
