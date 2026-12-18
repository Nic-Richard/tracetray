import { NavLink, useLocation, useNavigate } from "react-router";
import { UserButton } from "@clerk/clerk-react";
import Icon from "./Icon";
import { readStorage, writeStorage } from "../lib/storage";
import { useState } from "react";
import Menu from "./Menu";
import SiteMenu from "./SiteMenu";
import { useSite } from "../state/site";

export const SECTIONS = [
  { to: "/site", icon: "overview", label: "All pages", short: "Site" },
  { to: "/pages", icon: "pages", label: "Pages" },
  { to: "/ask", icon: "ask", label: "Ask" },
  { to: "/journeys", icon: "journeys", label: "Journeys" },
  { to: "/sessions", icon: "sessions", label: "Recent visits", short: "Visits", desktopOnly: true },
  { to: "/setup", icon: "setup", label: "Setup" }
];

function currentTheme(): "light" | "dark" {
  const saved = readStorage("tt-theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function Rail({ onReportBug, onJump }: { onReportBug: () => void; onJump: () => void }) {
  const { search } = useLocation();
  const [theme, setTheme] = useState(currentTheme);
  const [open, setOpen] = useState<"more" | "more-sites" | "rail-sites" | null>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { sites, site } = useSite();
  const close = () => setOpen(null);
  const inMore = SECTIONS.filter(section => section.desktopOnly);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    writeStorage("tt-theme", next);
    setTheme(next);
  }

  return (
    <nav className="rail" aria-label="Sections">
      <a className="rail-mark" href="/" title="TraceTray home"><img src="/logo-mark.svg" alt="TraceTray home" width="34" height="34" /></a>
      {SECTIONS.map(section => (
        <NavLink key={section.to} to={{ pathname: section.to, search }} title={`${section.label} (${SECTIONS.indexOf(section) + 1})`} aria-label={section.label} aria-keyshortcuts={String(SECTIONS.indexOf(section) + 1)}
          className={({ isActive }) => `rail-link${isActive ? " active" : ""}${section.desktopOnly ? " rail-desktop" : ""}`}>
          <Icon name={section.icon} />
          <span>{section.short ?? section.label}</span>
        </NavLink>
      ))}
      <div className="rail-more">
        <button type="button" className={`rail-link${inMore.some(section => pathname.startsWith(section.to)) ? " active" : ""}`} onClick={() => setOpen(open ? null : "more")}
          aria-expanded={open === "more" || open === "more-sites"} aria-haspopup="menu" title="More" aria-label="More">
          <Icon name="more" />
          <span>More</span>
        </button>
        {open === "more" && (
          <Menu label="More" className="menu-up" onClose={close}>
            <button type="button" role="menuitem" onClick={() => { close(); onJump(); }}>Jump to…</button>
            {inMore.map(section => (
              <button key={section.to} type="button" role="menuitem" onClick={() => { close(); navigate({ pathname: section.to, search }); }}>{section.label}</button>
            ))}
            {sites.length > 1 && <button type="button" role="menuitem" onClick={() => setOpen("more-sites")}>Switch website</button>}
            <button type="button" role="menuitem" onClick={() => { close(); toggleTheme(); }}>{theme === "dark" ? "Use light theme" : "Use dark theme"}</button>
            <button type="button" role="menuitem" onClick={() => { close(); onReportBug(); }}>Report a bug</button>
          </Menu>
        )}
        {open === "more-sites" && <SiteMenu className="menu-up" onClose={close} />}
      </div>
      <div className="rail-spacer" />
      {!pathname.startsWith("/pages") && (
        <button type="button" className="rail-link rail-desktop" onClick={onJump} title="Jump to (/)" aria-label="Jump to">
          <Icon name="search" />
        </button>
      )}
      {sites.length > 1 && !pathname.startsWith("/pages") && (
        <div className="rail-sites rail-desktop">
          <button type="button" className="rail-link" onClick={() => setOpen(open === "rail-sites" ? null : "rail-sites")} aria-expanded={open === "rail-sites"} aria-haspopup="menu" title={`Switch website, now ${site.name}`} aria-label={`Switch website, now ${site.name}`}>
            <Icon name="switch" />
          </button>
          {open === "rail-sites" && <SiteMenu className="menu-side" onClose={close} />}
        </div>
      )}
      <button type="button" className="rail-link rail-desktop" onClick={onReportBug} title="Report a bug" aria-label="Report a bug">
        <Icon name="bug" />
      </button>
      <button type="button" className="rail-link rail-desktop" onClick={toggleTheme} title={theme === "dark" ? "Light theme" : "Dark theme"} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}>
        <Icon name={theme === "dark" ? "sun" : "moon"} />
      </button>
      <div className="rail-user">
        <UserButton>
          <UserButton.MenuItems>
            <UserButton.Link label="Billing" labelIcon={<Icon name="setup" size={14} />} href="/billing" />
          </UserButton.MenuItems>
        </UserButton>
      </div>
    </nav>
  );
}
