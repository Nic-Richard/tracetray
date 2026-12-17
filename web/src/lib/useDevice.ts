import type { Device } from "@tracetray/shared";
import { useSelection } from "../state/selection";

/** For views that can only draw one device: All shows desktop. */
export function useDevice(): Device {
  return useSelection().device === "mobile" ? "mobile" : "desktop";
}
