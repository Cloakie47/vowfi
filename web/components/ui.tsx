import type { Stage } from "@/lib/vow";

export const STAGES: Record<Stage, { label: string; cls: string; dot: string }> = {
  auction: { label: "Auction", cls: "bg-auction-soft text-[#9c2a6e]", dot: "bg-auction" },
  announced: { label: "Sale announced", cls: "bg-notice-soft text-[#8a5a0b]", dot: "bg-notice" },
  selling: { label: "Selling now", cls: "bg-vow-soft text-vow-deep", dot: "bg-vow" },
  trading: { label: "Trading", cls: "bg-trade-soft text-trade", dot: "bg-trade" },
};

export function StageTag({ stage }: { stage: Stage }) {
  const s = STAGES[stage];
  return (
    <span className={`tag ${s.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

const HUES = ["bg-[#c2378a]", "bg-[#d9721a]", "bg-[#12805c]", "bg-[#1f7fb8]", "bg-[#5b3fd1]", "bg-[#2b54f5]"];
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
    <span className="inline-flex items-center gap-1.5 text-xs text-mute tabular-nums">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <circle cx="9" cy="9" r={r} fill="none" stroke="var(--color-line)" strokeWidth="2.5" />
        <circle cx="9" cy="9" r={r} fill="none" stroke="var(--color-vow)" strokeWidth="2.5" strokeLinecap="round"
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
      <span className="h-1.5 w-40 rounded-full bg-line">
        <span className="block h-1.5 rounded-full bg-vow" style={{ width: `${v * 100}%` }} />
      </span>
      <span className="text-xs text-mute tabular-nums">{(v * 100).toFixed(1)}%</span>
    </span>
  );
}
