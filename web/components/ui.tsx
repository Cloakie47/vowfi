"use client";

import { useEffect, useState } from "react";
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

const HUES: [string, string][] = [
  ["#ff7ab6", "#c2378a"],
  ["#ffb35c", "#d9721a"],
  ["#4fd8a4", "#12805c"],
  ["#5cc4ff", "#1f6fb8"],
  ["#a08bff", "#5b3fd1"],
  ["#7d9bff", "#2b54f5"],
];

export function hueFor(symbol: string) {
  return HUES[[...symbol].reduce((a, ch) => a + ch.charCodeAt(0), 0) % HUES.length];
}

export function Avatar({ symbol, size = 32 }: { symbol: string; size?: number }) {
  const [a, b] = hueFor(symbol);
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_1px_2px_rgba(15,27,51,0.2)]"
      style={{ width: size, height: size, fontSize: size * 0.36, background: `linear-gradient(140deg, ${a}, ${b})` }}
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

/// Seconds since epoch, ticking once a second (client only; starts at 0 on the server render).
export function useNow() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

/// "Sale starts in 1:42" / "Sale ends in 3:10", from an announced window.
export function WindowCountdown({ start, end, className = "" }: { start: bigint; end: bigint; className?: string }) {
  const now = useNow();
  if (!now || end === 0n) return null;
  const s = Number(start);
  const e = Number(end);
  if (now >= e) return null;
  const before = now < s;
  return (
    <span className={`tabular-nums ${className}`}>
      {before ? "Sale starts in " : "Sale ends in "}
      <span className="font-semibold">{clock(before ? s - now : e - now)}</span>
    </span>
  );
}
