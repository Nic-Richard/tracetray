import type { GroupRoutes } from "@tracetray/shared";

const W = 92, H = 48;

// A group's usual position down the page over its first minute (grey: everyone).
function line(mid: (number | null)[]) {
  let d = "";
  mid.slice(0, 34).forEach((v, t) => { if (v !== null) d += `${d ? "L" : "M"}${((t / 33) * W).toFixed(1)},${(v * H).toFixed(1)}`; });
  return d;
}

export default function GroupSignature({ routes, id, color }: { routes: GroupRoutes; id: number; color: string }) {
  const mine = routes.groups[String(id)];
  if (!mine) return null;
  return (
    <svg className="group-sig" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="This group's usual route down the page over its first minute, against everyone's in grey">
      <rect width={W} height={H} rx={4} fill="var(--canvas)" />
      <path d={line(routes.all)} fill="none" stroke="var(--d-neutral)" strokeWidth={1.2} />
      <path d={line(mine)} fill="none" stroke={color} strokeWidth={2.4} strokeLinejoin="round" />
    </svg>
  );
}
