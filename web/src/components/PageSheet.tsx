import { useModal } from "../lib/useModal";
import Icon from "./Icon";
import PageTree from "./PageTree";

export default function PageSheet({ onClose }: { onClose: () => void }) {
  const dialog = useModal();

  return (
    <dialog ref={dialog} className="sheet" aria-label="Choose a page" onClose={onClose}>
      <div className="sheet-top"><button type="button" className="btn" onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button></div>
      <PageTree onPicked={onClose} />
    </dialog>
  );
}
