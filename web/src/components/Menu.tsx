import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

// The opener has to share this menu's parent, or focus and outside clicks break.
export default function Menu({ label, className = "", onClose, children }: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const menu = ref.current!, holder = menu.parentElement!;
    const opener = holder.querySelector<HTMLElement>("[aria-expanded]");
    menu.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => {
      if (document.activeElement === document.body || menu.contains(document.activeElement)) opener?.focus();
    };
  }, []);

  useEffect(() => {
    const close = (event: MouseEvent) => { if (!ref.current?.parentElement?.contains(event.target as Node)) onClose(); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]")].filter(item => item.offsetParent !== null);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : null;
    if (next === null || !items.length) return;
    event.preventDefault();
    items[(next + items.length) % items.length].focus();
  }

  return (
    <div className={`menu${className ? ` ${className}` : ""}`} ref={ref} role="menu" aria-label={label} onKeyDown={keys}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.parentElement?.contains(event.relatedTarget)) onClose(); }}>
      {children}
    </div>
  );
}
