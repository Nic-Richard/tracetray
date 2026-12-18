import { useEffect } from "react";
import { Link, useLocation } from "react-router";
import { useSite } from "../state/site";

function Example({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel example">
      <div className="panel-head"><h2>{title}</h2><div className="end"><span className="example-tag">Example, not your data</span></div></div>
      {children}
    </section>
  );
}

const flow = (
  <svg viewBox="0 0 320 130" role="img" aria-label="Example: journeys flowing from a home page to product pages, then the cart, with some leaving at each step">
    <path className="ribbon" d="M10,14 C70,14 70,14 130,14 L130,58 C70,58 70,58 10,58Z" />
    <path className="ribbon" d="M10,64 C70,64 70,86 130,86 L130,100 C70,100 70,78 10,78Z" />
    <path className="ribbon out" d="M10,84 C70,84 70,108 130,108 L130,120 C70,120 70,96 10,96Z" />
    <path className="ribbon" d="M140,14 C200,14 200,14 250,14 L250,30 C200,30 200,30 140,30Z" />
    <path className="ribbon out" d="M140,34 C200,34 200,70 250,70 L250,92 C200,92 200,56 140,56Z" />
    {[[10, 14, 44, "Home"], [10, 64, 32, ""], [130, 14, 44, "Products"], [130, 86, 14, "Cart"], [250, 14, 16, "Checkout"], [250, 70, 22, "Left"]].map(([x, y, h, label], i) => (
      <g key={i}><rect x={x as number} y={y as number} width={7} height={h as number} rx={2} fill={label === "Left" ? "var(--d-neutral)" : "var(--ink)"} />{label && <text x={(x as number) + 12} y={(y as number) + 12}>{label}</text>}</g>
    ))}
  </svg>
);

const goal = (
  <svg viewBox="0 0 320 130" role="img" aria-label="Example: a goal rate drawn week by week with a shaded range">
    <path d="M20,60 L80,52 L140,66 L200,48 L260,56 L300,50 L300,92 L260,98 L200,90 L140,108 L80,92 L20,100Z" fill="var(--goal)" fillOpacity="0.16" />
    <path d="M20,80 L80,72 L140,88 L200,68 L260,76 L300,70" fill="none" stroke="var(--goal)" strokeWidth="2.5" strokeLinejoin="round" />
    {[[20, 80], [80, 72], [140, 88], [200, 68], [260, 76]].map(([x, y]) => <circle key={x} cx={x} cy={y} r={4.5} fill="var(--goal)" stroke="var(--panel)" strokeWidth="2" />)}
    <circle cx={300} cy={70} r={4.5} fill="var(--panel)" stroke="var(--goal)" strokeWidth="2" />
    <line x1="20" x2="300" y1="40" y2="40" stroke="var(--muted)" strokeDasharray="4 4" /><text x="22" y="34">target</text>
  </svg>
);

const groups = (
  <svg viewBox="0 0 320 130" role="img" aria-label="Example: visits drawn as dots, grouped by how people behaved">
    {Array.from({ length: 42 }, (_, i) => <circle key={i} cx={20 + (i % 7) * 12} cy={112 - Math.floor(i / 7) * 12} r={4} fill="var(--d1)" fillOpacity="0.8" />)}
    {Array.from({ length: 16 }, (_, i) => <circle key={i} cx={200 + (i % 5) * 12} cy={112 - Math.floor(i / 5) * 12} r={4} fill="var(--d2)" fillOpacity="0.8" />)}
    <text x="20" y="24">Skimmers 72%</text><text x="200" y="64">Readers 28%</text>
  </svg>
);

/** What a site with no visits yet sees: a live wait for the first visit and labelled examples of what will fill the screen. */
export default function FirstVisit() {
  const { reloadPages } = useSite();
  const { search } = useLocation();
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) reloadPages(); }, 6000);
    return () => clearInterval(id);
  }, [reloadPages]);

  return (
    <div className="content first-visit">
      <section className="panel waiting-panel">
        <h1>Waiting for the first visit</h1>
        <p>Add the tracking snippet from Setup to your site. This screen fills in by itself once a visit has finished.</p>
        <p><Link className="btn primary" to={{ pathname: "/setup", search }}>Get the snippet</Link></p>
      </section>
      <div className="examples">
        <Example title="Where visitors go">{flow}</Example>
        <Example title="Your goal, week by week">{goal}</Example>
        <Example title="Who visits">{groups}</Example>
      </div>
    </div>
  );
}
