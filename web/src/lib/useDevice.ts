import { useCallback } from "react";
import { useSearchParams } from "react-router";
import type { Device } from "@tracetray/shared";

export function useDevice(): [Device, (next: Device) => void] {
  const [params, setParams] = useSearchParams();
  const device: Device = params.get("device") === "mobile" ? "mobile" : "desktop";
  const set = useCallback((next: Device) => {
    setParams(prev => {
      const out = new URLSearchParams(prev);
      if (next === "mobile") out.set("device", next);
      else out.delete("device");
      return out;
    }, { replace: true });
  }, [setParams]);
  return [device, set];
}
