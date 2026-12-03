import type { Stage } from "@/lib/vow";

export const STAGES: Record<Stage, { label: string; cls: string; dot: string }> = {
  auction: { label: "Auction", cls: "bg-pink-50 text-pink-700", dot: "bg-pink-500" },
  announced: { label: "Sale announced", cls: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  selling: { label: "Selling now", cls: "bg-blue-50 text-blue-700", dot: "bg-blue-500" },
  trading: { label: "Trading", cls: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
};

export function StageTag({ stage }: { stage: Stage }) {
  const s = STAGES[stage];
  return <span className={`tag ${s.cls}`}>{s.label}</span>;
}

const HUES = ["bg-rose-500", "bg-orange-500", "bg-emerald-600", "bg-sky-600", "bg-violet-600", "bg-amber-500"];
export function Avatar({ symbol, size = 32 }: { symbol: string; size?: number }) {
  const h = HUES[[...symbol].reduce((a, ch) => a + ch.charCodeAt(0), 0) % HUES.length];
  return (
    <span
      className={`${h} inline-grid shrink-0 place-items-center rounded-full font-semibold text-white`}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {symbol.slice(0, 2)}
    </span>
  );
}

/// Small progress ring like a task board: share of the creator allocation already sold.
export function Ring({ value }: { value: number }) {
  const r = 7;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500 tabular-nums">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <circle cx="9" cy="9" r={r} fill="none" stroke="#e4e4e7" strokeWidth="2.5" />
        <circle cx="9" cy="9" r={r} fill="none" stroke="#2563eb" strokeWidth="2.5" strokeLinecap="round"
          strokeDasharray={`${v * c} ${c}`} transform="rotate(-90 9 9)" />
      </svg>
      {Math.round(v * 100)}%
    </span>
  );
}

export function Bar({ value }: { value: number }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <span className="flex items-center gap-3">
      <span className="h-1.5 w-40 rounded-full bg-zinc-200">
        <span className="block h-1.5 rounded-full bg-blue-500" style={{ width: `${v * 100}%` }} />
      </span>
      <span className="text-xs text-zinc-500 tabular-nums">{(v * 100).toFixed(1)}%</span>
    </span>
  );
}
