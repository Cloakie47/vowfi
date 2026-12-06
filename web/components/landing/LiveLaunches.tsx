"use client";

import Link from "next/link";
import { duration, pct, tokens } from "@/lib/format";
import { useLaunches } from "@/lib/useLaunches";
import { Avatar, StageTag } from "../ui";

/// Live tokens read straight from the Sepolia factory, the same data the app's board uses.
export function LiveLaunches() {
  const q = useLaunches();
  const items = (q.data?.items ?? []).slice(0, 6);

  if (q.error)
    return (
      <p className="rounded-xl border border-line bg-panel p-5 text-sm text-mute">
        Couldn&apos;t reach Sepolia just now. <Link href="/app" className="link">Open the app</Link> to try again.
      </p>
    );

  if (!q.data)
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading live tokens">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-xl border border-line bg-panel p-4">
            <div className="flex items-center gap-3">
              <span className="skeleton h-9 w-9 rounded-full" />
              <span className="flex-1 space-y-2"><span className="skeleton block h-3.5 w-2/3" /><span className="skeleton block h-3 w-1/3" /></span>
            </div>
            <span className="skeleton mt-4 block h-3 w-4/5" />
          </div>
        ))}
      </div>
    );

  if (!items.length)
    return (
      <p className="rounded-xl border border-line bg-panel p-5 text-sm text-mute">
        No tokens on this deployment yet. <Link href="/launch" className="link">Launch the first one</Link>.
      </p>
    );

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((t) => {
        const sold = Number(t.allocation) ? Number(t.totalSold) / Number(t.allocation) : 0;
        return (
          <Link key={t.token} href={`/t/${t.token}`}
            className="group rounded-xl border border-line bg-panel p-4 transition-colors hover:border-ink/25">
            <div className="flex items-center gap-3">
              <Avatar symbol={t.symbol} size={36} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-ink">{t.name} <span className="font-normal text-faint">${t.symbol}</span></div>
                <div className="truncate text-xs text-mute">{t.ens || `${t.symbol}/${t.quote.symbol}`}</div>
              </div>
              <StageTag stage={t.stage} />
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
              <div>
                <dt className="text-faint">Plan</dt>
                <dd className="mt-0.5 text-ink-2">{pct(t.plan.capBps)} per {duration(t.plan.period)}</dd>
              </div>
              <div>
                <dt className="text-faint">Creator share sold</dt>
                <dd className="mt-0.5 tabular-nums text-ink-2">{Math.round(sold * 100)}% <span className="text-faint">of {tokens(t.allocation, 0)}</span></dd>
              </div>
            </dl>
          </Link>
        );
      })}
    </div>
  );
}
