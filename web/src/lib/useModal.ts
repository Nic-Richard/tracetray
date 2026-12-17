import { useEffect, useRef, useState } from "react";

export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  // Read during render, before autoFocus and StrictMode's second mount move focus inside.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const box = dialog.current!;
    if (!box.open) box.showModal();
    // Unmounting an open dialog doesn't hand focus back.
    return () => { setTimeout(() => { if (!box.isConnected && opener?.isConnected) opener.focus(); }); };
  }, [opener]);

  return dialog;
}
