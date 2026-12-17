import type { Trace, TraceCohort } from "@tracetray/shared";
import { cssVar } from "./palette";

export interface Series {
  key: string;
  name: string;
  token: string;
  data: TraceCohort;
}

export const FOOT = 64;
const HERE = 32;

function context(canvas: HTMLCanvasElement, width: number, height: number) {
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const c = canvas.getContext("2d")!;
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.font = `12px ${cssVar("--font")}`;
  return c;
}

function rgbOf(token: string): number[] {
  const c = document.createElement("canvas").getContext("2d")!;
  c.fillStyle = cssVar(token);
  c.fillRect(0, 0, 1, 1);
  return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}

export function midAt(mid: (number | null)[], at: number): number | null {
  const i = Math.floor(at), a = mid[i], b = mid[i + 1];
  return a == null ? null : b == null ? a : a + (b - a) * (at - i);
}

export function tracePainter({ field, over, trace, series, width, height, shotWidth, shotHeight, section, glow }: {
  field: HTMLCanvasElement; over: HTMLCanvasElement; trace: Trace; series: Series[];
  width: number; height: number; shotWidth: number; shotHeight: number; section: number | null; glow: boolean;
}) {
  const ratio = window.devicePixelRatio || 1;
  const c = context(field, width, height + FOOT);
  const pc = context(over, shotWidth, shotHeight);
  const ink = cssVar("--ink"), muted = cssVar("--muted"), line = cssVar("--line-2"), back = cssVar("--canvas"), panel = cssVar("--panel"), hot = cssVar("--trace-reached");
  const colours = series.map(s => cssVar(s.token));
  const lead = rgbOf(series[0].token), main = series[0].data;
  const x = (t: number) => (t / (trace.steps - 1)) * width;
  const base = height + 42;
  const chosen = section === null ? null : trace.sections[section];

  const layer = document.createElement("canvas");
  const l = context(layer, width, height + FOOT);
  l.imageSmoothingQuality = "high";
  [...series].reverse().forEach(s => {
    const image = document.createElement("canvas");
    image.width = trace.steps;
    image.height = trace.rows;
    const ic = image.getContext("2d")!, pixels = ic.createImageData(trace.steps, trace.rows);
    const colour = rgbOf(s.token), cells = s.data.cells;
    let top = 1;
    for (let i = 2; i < cells.length; i += 3) top = Math.max(top, cells[i]);
    for (let i = 0; i < pixels.data.length; i += 4) pixels.data.set(colour, i);
    for (let i = 0; i < cells.length; i += 3) pixels.data[(cells[i + 1] * trace.steps + cells[i]) * 4 + 3] = (series.length > 1 ? 160 : 210) * (cells[i + 2] / top) ** 0.62;
    ic.putImageData(pixels, 0, 0);
    const column = width / (trace.steps - 1);
    l.save();
    l.beginPath();
    l.rect(0, 0, width, height);
    l.clip();
    l.drawImage(image, -column / 2, 0, column * trace.steps, height);
    l.restore();
  });
  series.forEach((s, i) => {
    l.strokeStyle = colours[i];
    l.lineWidth = 2.5;
    l.lineJoin = "round";
    l.beginPath();
    let on = false;
    s.data.mid.forEach((value, t) => {
      if (value === null) { on = false; return; }
      if (on) l.lineTo(x(t), value * height);
      else l.moveTo(x(t), value * height);
      on = true;
    });
    l.stroke();
    l.lineWidth = 1.5;
    l.beginPath();
    s.data.here.forEach((n, t) => {
      const y = base - (n / s.data.visits) * HERE;
      if (t) l.lineTo(x(t), y);
      else l.moveTo(x(t), y);
    });
    l.stroke();
  });

  const marks = document.createElement("canvas");
  const m = context(marks, width, height + FOOT);
  let labelled = -Infinity;
  m.textAlign = "right";
  trace.sections.forEach((s, i) => {
    const y = s.top * height;
    if (i) {
      m.strokeStyle = line;
      m.setLineDash([2, 4]);
      m.beginPath();
      m.moveTo(0, y);
      m.lineTo(width, y);
      m.stroke();
      m.setLineDash([]);
    }
    if (width < 260 || y - labelled < 18 || y + 18 > height) return;
    labelled = y;
    const text = s.name.length > 26 ? `${s.name.slice(0, 25)}…` : s.name;
    const w = Math.min(m.measureText(text).width, width * 0.4);
    m.fillStyle = panel;
    m.fillRect(width - w - 10, y + 2, w + 8, 17);
    m.fillStyle = muted;
    m.fillText(text, width - 6, y + 15, width * 0.4);
  });
  m.textAlign = "left";
  if (trace.goal?.button != null) {
    const y = trace.goal.button * height;
    m.strokeStyle = hot;
    m.setLineDash([7, 5]);
    m.beginPath();
    m.moveTo(0, y);
    m.lineTo(width, y);
    m.stroke();
    m.setLineDash([]);
    const text = "Goal button";
    const w = Math.min(m.measureText(text).width, width * 0.5);
    const at = y + 24 > height ? y - 20 : y + 4;
    m.fillStyle = panel;
    m.fillRect(4, at, w + 8, 17);
    m.fillStyle = ink;
    m.fillText(text, 8, at + 13, width * 0.5);
  }
  m.fillStyle = muted;
  if (width >= 260) m.fillText("Still on the page", 4, base - 2);
  const every = width < 440 ? 30 : 15;
  for (let s = 0; s < (trace.steps - 1) * trace.step; s += every) m.fillText(`${s} s`, x(s / trace.step) + 2, height + FOOT - 5);

  return function paint(at: number, reveal = 1) {
    c.clearRect(0, 0, width, height + FOOT);
    c.fillStyle = back;
    c.fillRect(0, 0, width, height);
    if (chosen) {
      c.fillStyle = ink;
      c.globalAlpha = 0.07;
      c.fillRect(0, chosen.top * height, width, (chosen.bottom - chosen.top) * height);
      c.globalAlpha = 1;
    }
    const shown = width * reveal;
    if (shown >= 1) c.drawImage(layer, 0, 0, shown * ratio, layer.height, 0, 0, shown, height + FOOT);
    c.drawImage(marks, 0, 0, width, height + FOOT);
    const px = Math.min(width - 0.5, Math.max(0.5, x(at)));
    c.strokeStyle = ink;
    c.beginPath();
    c.moveTo(px, 0);
    c.lineTo(px, base);
    c.stroke();

    pc.clearRect(0, 0, shotWidth, shotHeight);
    const step = Math.round(at);
    if (glow) {
      const now = new Array<number>(trace.rows).fill(0);
      let most = 1;
      for (let i = 0; i < main.cells.length; i += 3) {
        if (main.cells[i] !== step) continue;
        now[main.cells[i + 1]] = main.cells[i + 2];
        most = Math.max(most, main.cells[i + 2]);
      }
      const gradient = pc.createLinearGradient(0, 0, 0, height);
      const still = Math.sqrt(main.here[step] / main.visits);
      now.forEach((n, row) => gradient.addColorStop((row + 0.5) / trace.rows, `rgba(${lead.join()},${(0.5 * (n / most) * still).toFixed(3)})`));
      pc.fillStyle = gradient;
      pc.fillRect(0, 0, shotWidth, shotHeight);
    }
    series.forEach((s, i) => {
      const value = midAt(s.data.mid, at);
      if (value === null) return;
      c.fillStyle = colours[i];
      c.beginPath();
      c.arc(Math.min(width - 4.5, Math.max(4.5, px)), value * height, 4.5, 0, 2 * Math.PI);
      c.fill();
      const screen = trace.view * height;
      pc.strokeStyle = colours[i];
      pc.lineWidth = 2.5;
      pc.strokeRect(1.5 + i * 3, Math.max(1.5, value * height - screen / 2), shotWidth - 3 - i * 6, screen);
    });
    if (chosen) {
      pc.strokeStyle = cssVar("--trace-on-picture");
      pc.lineWidth = 2;
      pc.setLineDash([5, 3]);
      pc.strokeRect(4, chosen.top * height, shotWidth - 8, (chosen.bottom - chosen.top) * height);
      pc.setLineDash([]);
    }
  };
}
