import type { Trace } from "@tracetray/shared";

const APART = 0.05;

export interface Stop {
  at: number;
  text: string;
}

export function sectionAt(trace: Trace, depth: number): number | null {
  let found: number | null = null;
  trace.sections.forEach((s, i) => { if (s.top <= depth && (found === null || s.top >= trace.sections[found].top)) found = i; });
  return found;
}

export const placeName = (trace: Trace, depth: number) => {
  const i = sectionAt(trace, depth);
  return i === null ? "the top of the page" : `“${trace.sections[i].name}”`;
};

export function traceStory(trace: Trace): Stop[] {
  const goal = trace.goal;
  if (!goal) return [];
  const { reached, missed } = goal;
  const stops: Stop[] = [];
  const first = trace.all.mid[0];
  if (first !== null) stops.push({ at: 0, text: `On arrival, the middle of the typical screen is on ${placeName(trace, first)}. ${reached.visits.toLocaleString()} of these visits go on to “${goal.name}” and ${missed.visits.toLocaleString()} don't.` });

  let gap = 0, widest = 0;
  reached.mid.forEach((value, t) => {
    const other = missed.mid[t];
    if (value === null || other === null || Math.abs(value - other) <= gap) return;
    gap = Math.abs(value - other);
    widest = t;
  });
  if (gap >= APART) {
    const a = reached.mid[widest]!, b = missed.mid[widest]!;
    const same = placeName(trace, a) === placeName(trace, b);
    stops.push({ at: widest, text: `The two are furthest apart at ${widest * trace.step} seconds. ${same
      ? `Both are in ${placeName(trace, a)}, with the ones who go on ${a < b ? "higher up" : "further down"}.`
      : `The ones who go on are typically at ${placeName(trace, a)}, and the rest at ${placeName(trace, b)}.`}` });
  } else {
    stops.push({ at: 0, text: "The two move down the page together, so where people look doesn't separate them here." });
  }

  if (goal.decide) {
    const { counts, steps } = goal.decide;
    let peak = -1;
    counts.forEach((n, i) => { if (n !== null && (peak < 0 || n > counts[peak]!)) peak = i; });
    if (peak >= 0) {
      const from = peak * steps * trace.step;
      stops.push({ at: Math.min(trace.steps - 1, (peak + 0.5) * steps), text: `“${goal.name}” is reached most often ${from} to ${from + steps * trace.step} seconds in, by ${counts[peak]!.toLocaleString()} visits.` });
    }
  }
  if (goal.button !== null) stops.push({ at: stops[stops.length - 1].at, text: `The dashed line is the ${goal.name} button. Part of any gap is simply where that button sits, so this doesn't show that other sections cost you anything.` });
  return stops;
}
