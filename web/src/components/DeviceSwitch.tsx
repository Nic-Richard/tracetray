import { useSelection } from "../state/selection";
import { useDevice } from "../lib/useDevice";
import type { DeviceFilter } from "../lib/periods";

const CHOICES: [DeviceFilter, string][] = [["all", "All"], ["desktop", "Desktop"], ["mobile", "Phones"]];

export default function DeviceSwitch({ single }: { single: boolean }) {
  const { device, setDevice } = useSelection();
  const drawn = useDevice();
  const on = single ? drawn : device;
  return (
    <div className="seg device-switch" role="group" aria-label="Device">
      {CHOICES.filter(([key]) => !single || key !== "all").map(([key, name]) => (
        <button key={key} type="button" className={on === key ? "on" : ""} aria-pressed={on === key} onClick={() => setDevice(key)}>{name}</button>
      ))}
    </div>
  );
}
