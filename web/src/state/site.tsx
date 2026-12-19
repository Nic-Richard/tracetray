import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { Account, PageSummary, Site } from "@tracetray/shared";
import { useApi } from "../api";
import { readStorage, writeStorage } from "../lib/storage";

interface SiteState {
  account: Account;
  sites: Site[];
  site: Site;
  siteKey: string;
  setSite: (key: string) => void;
  setSites: (sites: Site[]) => void;
  pages: PageSummary[] | null;
  pagesError: string;
  reloadPages: () => void;
  /** Selected page or group; null until pages load or when the site has none. */
  page: string | null;
  setPage: (page: string) => void;
  pins: string[];
  togglePin: (page: string) => void;
}

const SiteContext = createContext<SiteState | null>(null);
const pinKey = (siteKey: string) => `tt-pins:${siteKey}`;

export function SiteProvider({ account, children }: { account: Account; children: ReactNode }) {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const [sites, setSites] = useState<Site[]>(account.sites);
  const [loaded, setLoaded] = useState<{ key: string; list: PageSummary[] } | null>(null);
  const [pagesError, setPagesError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);

  const requestedSite = params.get("site");
  const site = sites.find(s => s.key === requestedSite) || sites.find(s => s.key === readStorage("tt-site")) || sites[0];
  const siteKey = site.key;
  const [pins, setPins] = useState<string[]>([]);

  useEffect(() => {
    try { setPins(JSON.parse(readStorage(pinKey(siteKey)) || "[]")); } catch { setPins([]); }
  }, [siteKey]);

  useEffect(() => {
    let cancelled = false;
    setPagesError("");
    api.pages(siteKey, { daily: true })
      .then(list => { if (!cancelled) setLoaded({ key: siteKey, list }); })
      .catch(err => { if (!cancelled) setPagesError(err.message); });
    return () => { cancelled = true; };
  }, [api, siteKey, reloadCount]);
  const pages = loaded?.key === siteKey ? loaded.list : null;

  const requestedPage = params.get("page");
  const page = useMemo(() => {
    if (!pages?.length) return null;
    if (requestedPage && pages.some(p => p.page === requestedPage)) return requestedPage;
    const pinned = pins.find(pin => pages.some(p => p.page === pin));
    return pinned || pages[0].page;
  }, [pages, requestedPage, pins]);

  const setSite = useCallback((key: string) => {
    writeStorage("tt-site", key);
    setParams(prev => { const next = new URLSearchParams(prev); next.set("site", key); next.delete("page"); next.delete("member"); next.delete("group"); return next; });
  }, [setParams]);

  const setPage = useCallback((value: string) => {
    setParams(prev => { const next = new URLSearchParams(prev); next.set("site", siteKey); next.set("page", value); next.delete("member"); next.delete("group"); return next; });
  }, [setParams, siteKey]);

  const togglePin = useCallback((value: string) => {
    // With no page in the address the first pin is shown, so pinning another would switch pages.
    if (!requestedPage && page) setParams(prev => { const next = new URLSearchParams(prev); next.set("page", page); return next; }, { replace: true });
    setPins(current => {
      const next = current.includes(value) ? current.filter(p => p !== value) : [...current, value];
      writeStorage(pinKey(siteKey), JSON.stringify(next));
      return next;
    });
  }, [siteKey]);

  const reloadPages = useCallback(() => setReloadCount(n => n + 1), []);

  const value: SiteState = {
    account, sites, site, siteKey, setSite, setSites,
    pages, pagesError, reloadPages,
    page, setPage, pins, togglePin
  };
  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>;
}

export function useSite(): SiteState {
  const state = useContext(SiteContext);
  if (!state) throw new Error("useSite needs SiteProvider");
  return state;
}
