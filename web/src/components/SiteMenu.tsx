import { useLocation, useNavigate } from "react-router";
import { useSite } from "../state/site";
import Menu from "./Menu";

export default function SiteMenu({ className, onClose }: { className?: string; onClose: () => void }) {
  const { sites, siteKey, setSite } = useSite();
  const navigate = useNavigate();
  const { search } = useLocation();

  return (
    <Menu label="Websites" className={className} onClose={onClose}>
      {sites.map(site => (
        <button key={site.key} type="button" role="menuitem" onClick={() => { setSite(site.key); onClose(); }}>
          <span>{site.name}</span>{site.key === siteKey && <span aria-label="current">✓</span>}
        </button>
      ))}
      <hr />
      <button type="button" role="menuitem" onClick={() => { navigate({ pathname: "/setup", search }); onClose(); }}>Add or manage websites</button>
    </Menu>
  );
}
