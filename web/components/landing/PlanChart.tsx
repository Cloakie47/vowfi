/**
 * The hero: what the creator's share does over four weeks under the default Vowfi plan
 * (10% per 7 days, 24h notice, sold evenly over 48h), drawn against the same share with no plan.
 * Pure SVG, server rendered, in two sizes (phone and wider) so labels stay legible.
 * One draw-in animation on load; reduced motion shows the final state.
 */

const DAYS = 28;
// Sale cycles: notice [s, s+1], selling [s+1, s+3], one every 7 days.
const CYCLES = [0, 7, 14, 21];

type Size = { W: number; H: number; pad: { l: number; r: number; t: number; b: number }; slices: number; compact: boolean };
const WIDE: Size = { W: 720, H: 300, pad: { l: 44, r: 16, t: 18, b: 34 }, slices: 12, compact: false };
const PHONE: Size = { W: 340, H: 250, pad: { l: 34, r: 8, t: 22, b: 28 }, slices: 6, compact: true };

function Chart({ s, id }: { s: Size; id: string }) {
  const { W, H, pad } = s;
  const x = (d: number) => pad.l + (d / DAYS) * (W - pad.l - pad.r);
  const y = (p: number) => pad.t + (1 - p / 100) * (H - pad.t - pad.b);

  let level = 100;
  const pts: [number, number][] = [[0, 100]];
  for (const c of CYCLES) {
    pts.push([c + 1, level]);
    level -= 10;
    pts.push([c + 3, level]);
  }
  pts.push([DAYS, level]);
  const vow = pts.map(([d, p], i) => `${i ? "L" : "M"}${x(d).toFixed(1)} ${y(p).toFixed(1)}`).join(" ");
  // No plan: the whole share leaves in one afternoon on day one.
  const dump = `M${x(0)} ${y(100)} L${x(0.55)} ${y(100)} C${x(0.62)} ${y(100)} ${x(0.66)} ${y(8)} ${x(0.78)} ${y(0)} L${x(DAYS)} ${y(0)}`;
  const slices = CYCLES.flatMap((c) => Array.from({ length: s.slices }, (_, i) => c + 1 + (i + 0.5) * (2 / s.slices)));
  const tick = s.compact ? "text-[10px]" : "text-[11px]";

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-labelledby={`${id}-t ${id}-d`}>
      <title id={`${id}-t`}>Creator share left in the vault over four weeks</title>
      <desc id={`${id}-d`}>
        Under the Vowfi plan the share falls by at most 10% a week, each sale announced a day ahead and sold evenly over
        two days, leaving 60% after four weeks. With no plan the whole share can be sold in one afternoon.
      </desc>

      {[0, 25, 50, 75, 100].filter((p) => !s.compact || p % 50 === 0).map((p) => (
        <g key={p}>
          <line x1={pad.l} x2={W - pad.r} y1={y(p)} y2={y(p)} stroke="var(--color-line)" strokeDasharray={p === 0 ? undefined : "2 4"} />
          <text x={pad.l - 8} y={y(p) + 4} textAnchor="end" className={`fill-faint tabular-nums ${tick}`}>{p}%</text>
        </g>
      ))}
      {[0, 7, 14, 21, 28].map((d) => (
        <text key={d} x={x(d)} y={H - 9} textAnchor={d === 0 ? "start" : d === DAYS ? "end" : "middle"} className={`fill-faint ${tick}`}>
          {d === 0 ? (s.compact ? "Day 0" : "Launch") : s.compact ? `${d}` : `Day ${d}`}
        </text>
      ))}

      {CYCLES.map((c) => (
        <g key={c}>
          <rect x={x(c)} y={pad.t} width={x(c + 1) - x(c)} height={H - pad.t - pad.b} fill="var(--color-notice)" opacity="0.12" />
          <rect x={x(c + 1)} y={pad.t} width={x(c + 3) - x(c + 1)} height={H - pad.t - pad.b} fill="var(--color-vow)" opacity="0.08" />
        </g>
      ))}
      {slices.map((d, i) => (
        <line key={i} x1={x(d)} x2={x(d)} y1={y(0) - 6} y2={y(0)} stroke="var(--color-vow)" strokeWidth="1.5" opacity="0.7" />
      ))}

      <path d={dump} fill="none" stroke="var(--color-faint)" strokeWidth="2" strokeDasharray="5 5" />
      {!s.compact && <text x={x(1.1)} y={y(4) - 6} className="fill-mute text-[12px]">No plan: sold in an afternoon</text>}

      <path d={vow} fill="none" stroke="var(--color-vow)" strokeWidth={s.compact ? 2.5 : 3} strokeLinejoin="round" strokeLinecap="round"
        pathLength={1} className="plan-draw" />
      <circle cx={x(DAYS)} cy={y(60)} r="4.5" fill="var(--color-vow)" className="plan-dot" />
      <text x={x(DAYS) - 4} y={s.compact ? y(60) + 22 : y(60) - 12} textAnchor="end" className={`plan-dot fill-ink font-semibold ${s.compact ? "text-[12px]" : "text-[13px]"}`}>
        60% still locked
      </text>
    </svg>
  );
}

export function PlanChart() {
  return (
    <figure className="relative">
      <div className="sm:hidden"><Chart s={PHONE} id="plan-phone" /></div>
      <div className="hidden sm:block"><Chart s={WIDE} id="plan-wide" /></div>

      <figcaption className="mt-4 grid gap-x-6 gap-y-2 text-[13px] text-mute sm:flex sm:flex-wrap">
        <span className="inline-flex items-center gap-2"><span className="h-[3px] w-5 shrink-0 rounded bg-vow" />Vowfi plan, at the fastest pace it allows</span>
        <span className="inline-flex items-center gap-2"><span className="w-5 shrink-0 border-t-2 border-dashed border-faint" />Same share, no plan: sold in an afternoon</span>
        <span className="inline-flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-sm bg-notice/25" />24 hour notice</span>
        <span className="inline-flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-sm bg-vow/15" />48 hour sale, sold in even pieces</span>
      </figcaption>

      <style>{`
        .plan-draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: plan-draw 1.8s cubic-bezier(.45,.05,.25,1) .25s forwards; }
        .plan-dot { opacity: 0; animation: plan-fade .4s ease-out 1.9s forwards; }
        @keyframes plan-draw { to { stroke-dashoffset: 0; } }
        @keyframes plan-fade { to { opacity: 1; } }
      `}</style>
    </figure>
  );
}
