import { useApi } from "../api";
import { useSite } from "../state/site";
import { useLoad } from "../lib/useLoad";
import { useDevice } from "../lib/useDevice";
import GroupShiftsView from "./GroupShiftsView";

export default function GroupShifts({ page }: { page: string }) {
  const api = useApi();
  const { siteKey } = useSite();
  const device = useDevice();
  const shifts = useLoad(() => api.groupShifts(siteKey, page), [api, siteKey, page]);
  if (shifts.error) return <section className="panel"><p className="empty">How the groups changed didn't load: {shifts.error}</p></section>;
  return shifts.data ? <GroupShiftsView shifts={shifts.data} device={device} /> : null;
}
