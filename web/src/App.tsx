import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router";
import { ApiError, type Account } from "@tracetray/shared";
import DeleteAccount from "./sections/DeleteAccount";
import { useApi } from "./api";
import { SiteProvider, useSite } from "./state/site";
import { SelectionProvider } from "./state/selection";
import Rail, { SECTIONS } from "./components/Rail";
import PageTree from "./components/PageTree";
import PageSheet from "./components/PageSheet";
import JumpTo from "./components/JumpTo";
import BugReport from "./components/BugReport";
import TrialOffer from "./components/TrialOffer";
import ScreenBoundary from "./components/ScreenBoundary";
import PageView from "./sections/PageView";
import Ask from "./sections/Ask";
import Journeys from "./sections/Journeys";
import SiteView from "./sections/SiteView";
import Sessions from "./sections/Sessions";

const Setup = lazy(() => import("./sections/Setup"));

function Shell() {
  const { pathname } = useLocation();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState("");
  const [jumping, setJumping] = useState(false);
  const { account, siteKey, page } = useSite();
  const main = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  const api = useApi();
  const chosenPlan = params.get("plan");
  const [offering, setOffering] = useState(!!account.trial_offer && !chosenPlan);
  const onPages = pathname.startsWith("/pages");

  useEffect(() => {
    if (params.get("checkout") !== "success") return;
    setNotice("Subscription activated. Welcome to TraceTray.");
    setParams(prev => { const next = new URLSearchParams(prev); next.delete("checkout"); return next; }, { replace: true });
  }, [params, setParams]);

  const checkoutStarted = useRef(false);
  useEffect(() => {
    if (chosenPlan !== "starter" && chosenPlan !== "pro" && chosenPlan !== "ultra") return;
    if (checkoutStarted.current) return;
    checkoutStarted.current = true;
    setNotice("Opening checkout…");
    api.checkout(chosenPlan, params.get("interval") === "year" ? "year" : "month")
      .then(({ url }) => { window.location.href = url; })
      .catch(err => {
        setNotice(`${err instanceof Error ? err.message : "Checkout didn't open"}. You can start a trial from Pricing.`);
        setParams(prev => { const next = new URLSearchParams(prev); next.delete("plan"); next.delete("interval"); return next; }, { replace: true });
      });
  }, []);

  useEffect(() => { setSheetOpen(false); }, [pathname]);
  const goTo = useNavigate();
  const search = useLocation().search;
  useEffect(() => {
    const jump = (event: KeyboardEvent) => {
      const section = SECTIONS[Number(event.key) - 1];
      if (!section || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || document.querySelector("dialog[open]")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      goTo({ pathname: section.to, search });
    };
    document.addEventListener("keydown", jump);
    return () => document.removeEventListener("keydown", jump);
  }, [goTo, search]);
  useEffect(() => {
    const open = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || document.querySelector("dialog[open]")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      setJumping(true);
    };
    document.addEventListener("keydown", open);
    return () => document.removeEventListener("keydown", open);
  }, []);
  useEffect(() => {
    if (hash) return;
    main.current?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [pathname, siteKey, page, hash]);

  return (
    <div className={`shell${onPages ? "" : " no-tree"}`}>
      <Rail onReportBug={() => setReporting(true)} onJump={() => setJumping(true)} />
      {onPages && <PageTree />}
      <main className="main" ref={main}>
        {notice && (
          <div className="notice" role="status">
            <span>{notice}</span>
            <button type="button" className="muted-button" onClick={() => setNotice("")} aria-label="Dismiss">Dismiss</button>
          </div>
        )}
        <ScreenBoundary name={`${siteKey}:${page}:${pathname}`}>
        <Routes>
          <Route path="/" element={<Navigate to={{ pathname: "/site", search: window.location.search }} replace />} />
          <Route path="/site" element={<SiteView />} />
          <Route path="/pages/:tab?" element={<PageView onPickPage={() => setSheetOpen(true)} onJump={() => setJumping(true)} />} />
          <Route path="/ask" element={<Ask />} />
          <Route path="/journeys" element={<Journeys />} />
          <Route path="/sessions" element={<Sessions />} />
          <Route path="/setup" element={<Suspense fallback={<p className="loading">Loading…</p>}><Setup /></Suspense>} />
          <Route path="*" element={<Navigate to="/site" replace />} />
        </Routes>
        </ScreenBoundary>
      </main>
      {sheetOpen && (
        <PageSheet onClose={() => setSheetOpen(false)} />
      )}
      {jumping && <JumpTo onClose={() => setJumping(false)} />}
      {reporting && <BugReport onClose={() => setReporting(false)} />}
      {offering && <TrialOffer onClose={() => setOffering(false)} />}
    </div>
  );
}

export default function App() {
  const api = useApi();
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    if (pathname === "/delete-account") return;
    api.account().then(setAccount).catch(err => {
      if (err instanceof ApiError && err.body.account_deleting) setClosing(true);
      else setError(err.message);
    });
  }, [api]);

  if (pathname === "/delete-account" || closing) return <DeleteAccount />;
  if (error) return <p className="loading">TraceTray couldn't load your account: {error}. Refresh the page to try again.</p>;
  if (!account) return <p className="loading">Loading…</p>;
  return (
    <SiteProvider account={account}>
      <SelectionProvider>
        <Shell />
      </SelectionProvider>
    </SiteProvider>
  );
}
