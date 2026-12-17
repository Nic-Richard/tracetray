import type { Device } from "@tracetray/shared";
import { useSite } from "../state/site";
import { useSelection } from "../state/selection";

/** For views that can only draw one device: All shows desktop, or phones on a page only phones visit. */
export function useDevice(): Device {
  const { device } = useSelection();
  const { page, pages } = useSite();
  if (device !== "all") return device;
  const daily = pages?.find(p => p.page === page)?.daily;
  return daily && !daily.desktop.some(Boolean) && daily.mobile.some(Boolean) ? "mobile" : "desktop";
}
