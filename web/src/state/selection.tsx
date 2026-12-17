import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useSite } from "./site";
import { addDays, shortDay, utcToday, type DeviceFilter } from "../lib/periods";

const DEFAULT_DAYS = 30;
export const MIN_DAYS = 7;

interface Selection {
  /** Every day the dashboard can show, oldest first (UTC). */
  days: string[];
  /** The chosen period as indexes into `days`; `to` is exclusive. It moves while dragging. */
  from: number;
  to: number;
  label: string;
  /** The period last let go of, for anything that has to ask the server. */
  range: { from: string; to: string };
  preview: (from: number, to: number) => void;
  choose: (from: number, to: number) => void;
  cancel: () => void;
  device: DeviceFilter;
  setDevice: (device: DeviceFilter) => void;
  group: number | null;
  setGroup: (group: number | null) => void;
}

const SelectionContext = createContext<Selection | null>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const { pages } = useSite();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<[number, number] | null>(null);

  const daily = pages?.find(p => p.daily)?.daily;
  const first = daily?.from ?? addDays(utcToday(), 1 - DEFAULT_DAYS), count = daily?.desktop.length ?? DEFAULT_DAYS;
  const days = useMemo(() => Array.from({ length: count }, (_, i) => addDays(first, i)), [first, count]);

  const askedFrom = params.get("from"), askedTo = params.get("to");
  const [savedFrom, savedTo] = useMemo(() => {
    const shortest = Math.min(MIN_DAYS, days.length);
    let from = Math.max(0, days.length - DEFAULT_DAYS), to = days.length;
    if (askedFrom && askedTo && askedFrom <= askedTo) {
      to = Math.max(shortest, days.filter(day => day <= askedTo).length);
      from = Math.min(to - shortest, days.filter(day => day < askedFrom).length);
    }
    return [from, to];
  }, [days, askedFrom, askedTo]);
  useEffect(() => setDraft(null), [savedFrom, savedTo]);

  const change = useCallback((edit: (next: URLSearchParams) => void) => {
    setParams(prev => { const next = new URLSearchParams(prev); edit(next); return next; }, { replace: true });
  }, [setParams]);

  const [from, to] = draft ?? [savedFrom, savedTo];
  const deviceParam = params.get("device"), groupParam = params.get("group");

  const value: Selection = {
    days, from, to,
    label: `${shortDay(days[from])} to ${shortDay(days[to - 1])}`,
    range: useMemo(() => ({ from: days[savedFrom], to: days[savedTo - 1] }), [days, savedFrom, savedTo]),
    preview: (a, b) => setDraft([a, b]),
    cancel: () => setDraft(null),
    choose: (a, b) => {
      setDraft(null);
      change(next => {
        if (b === days.length && b - a === Math.min(DEFAULT_DAYS, days.length)) { next.delete("from"); next.delete("to"); }
        else { next.set("from", days[a]); next.set("to", days[b - 1]); }
      });
    },
    device: deviceParam === "desktop" || deviceParam === "mobile" ? deviceParam : "all",
    setDevice: device => change(next => {
      if (device === "all") next.delete("device");
      else next.set("device", device);
      // A group only means something on the device it was found on.
      next.delete("group");
    }),
    group: groupParam !== null && /^\d+$/.test(groupParam) ? Number(groupParam) : null,
    setGroup: group => change(next => {
      if (group === null) next.delete("group");
      else next.set("group", String(group));
    })
  };
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useSelection(): Selection {
  const state = useContext(SelectionContext);
  if (!state) throw new Error("useSelection needs SelectionProvider");
  return state;
}
