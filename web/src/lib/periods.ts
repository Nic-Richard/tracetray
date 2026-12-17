import type { DayCount } from "@tracetray/shared";

export type DeviceFilter = "all" | "desktop" | "mobile";

export const PERIODS: [number, string][] = [[7, "7 days"], [30, "30 days"], [84, "12 weeks"]];

const DAY_MS = 24 * 60 * 60 * 1000;

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const utcToday = () => new Date().toISOString().slice(0, 10);
export const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export interface Totals {
  visits: number;
  engaged: number;
  reached: number;
  phones: number;
}

/** Totals from `from` up to, not including, `to`. `phones` always counts both devices. */
export function totalsOf(series: DayCount[], days: string[], from: number, to: number, device: DeviceFilter): Totals {
  const wanted = new Set(days.slice(from, to));
  const sum = { visits: 0, engaged: 0, reached: 0, phones: 0 };
  let all = 0;
  for (const day of series) {
    if (!wanted.has(day.date)) continue;
    const engagedDesktop = day.engaged_desktop ?? 0, reachedDesktop = day.reached_desktop ?? 0, reached = day.reached ?? 0;
    sum.visits += device === "all" ? day.desktop + day.mobile : day[device];
    sum.engaged += device === "all" ? day.engaged : device === "desktop" ? engagedDesktop : day.engaged - engagedDesktop;
    sum.reached += device === "all" ? reached : device === "desktop" ? reachedDesktop : reached - reachedDesktop;
    sum.phones += day.mobile;
    all += day.desktop + day.mobile;
  }
  return { ...sum, phones: all ? sum.phones / all : 0 };
}
