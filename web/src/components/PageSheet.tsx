import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import PageTree from "./PageTree";

export default function PageSheet({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const sheet = dialog.current!;
    if (!sheet.open) sheet.showModal();
    // Unmounting an open dialog doesn't hand focus back.
    return () => { setTimeout(() => { if (!sheet.isConnected && opener?.isConnected) opener.focus(); }); };
  }, []);

  return (
    <dialog ref={dialog} className="sheet" aria-label="Choose a page" onClose={onClose}>
      <div className="sheet-top"><button type="button" className="btn" onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button></div>
      <PageTree onPicked={onClose} />
    </dialog>
  );
}
