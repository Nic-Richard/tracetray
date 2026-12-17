import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { pageLabel, pagePath } from "@tracetray/shared";
import { useSite } from "../state/site";
import { useSelection } from "../state/selection";

const SHOWN = 12;

interface Command {
  name: string;
  hint: string;
  run: () => void;
}

export default function JumpTo({ onClose }: { onClose: () => void }) {
  const { pages, page, setPage, sites, siteKey, setSite } = useSite();
  const { days, choose, setDevice } = useSelection();
  const navigate = useNavigate();
  const { search, pathname } = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const box = dialog.current!;
    if (!box.open) box.showModal();
    return () => { setTimeout(() => { if (!box.isConnected && opener?.isConnected) opener.focus(); }); };
  }, [opener]);

  function openPage(value: string) {
    if (pathname.startsWith("/pages")) return setPage(value);
    const next = new URLSearchParams(search);
    next.set("page", value);
    next.delete("group");
    next.delete("member");
    navigate({ pathname: "/pages", search: `?${next}` });
  }

  const go = (path: string) => () => navigate({ pathname: path, search });
  const commands: Command[] = [];
  if (page) {
    const here = pageLabel(page);
    for (const [path, name] of [["", "Overview"], ["/visitors", "Visitors"], ["/attention", "Attention and clicks"], ["/trends", "Trends"], ["/details", "Details"]]) commands.push({ name, hint: here, run: go(`/pages${path}`) });
  }
  for (const item of pages || []) commands.push({ name: pageLabel(item.page), hint: pagePath(item.page), run: () => openPage(item.page) });
  for (const [path, name] of [["/journeys", "Journeys"], ["/ask", "Ask"], ["/sessions", "Recent visits"], ["/setup", "Setup"]]) commands.push({ name, hint: "Section", run: go(path) });
  commands.push(
    { name: "All devices", hint: "Device", run: () => setDevice("all") },
    { name: "Desktop only", hint: "Device", run: () => setDevice("desktop") },
    { name: "Phones only", hint: "Device", run: () => setDevice("mobile") }
  );
  for (const n of [7, 30, 84]) if (n <= days.length) commands.push({ name: `Last ${n} days`, hint: "Dates", run: () => choose(days.length - n, days.length) });
  for (const site of sites) if (site.key !== siteKey) commands.push({ name: site.name, hint: "Website", run: () => setSite(site.key) });

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = commands.filter(command => words.every(word => `${command.name} ${command.hint}`.toLowerCase().includes(word))).slice(0, SHOWN);
  const picked = Math.min(at, shown.length - 1);

  function run(command: Command) {
    onClose();
    command.run();
  }

  function keys(event: KeyboardEvent) {
    if (event.key === "Enter" && shown[picked]) { event.preventDefault(); run(shown[picked]); }
    if (!shown.length || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    setAt((picked + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
  }

  return (
    <dialog ref={dialog} className="jump" aria-label="Jump to" onClose={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <input autoFocus value={query} onChange={event => { setQuery(event.target.value); setAt(0); }} onKeyDown={keys} placeholder="A page, tab, date range or website"
        role="combobox" aria-expanded="true" aria-controls="jump-list" aria-activedescendant={shown[picked] ? `jump-${picked}` : undefined} aria-label="Jump to" />
      <ul id="jump-list" role="listbox">
        {shown.map((command, i) => (
          <li key={`${command.hint}:${command.name}:${i}`} id={`jump-${i}`} role="option" aria-selected={i === picked} onClick={() => run(command)} onMouseMove={() => setAt(i)}>
            <span>{command.name}</span><small>{command.hint}</small>
          </li>
        ))}
        {shown.length === 0 && <li className="none">Nothing matches “{query}”.</li>}
      </ul>
    </dialog>
  );
}
