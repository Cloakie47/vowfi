"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAccount } from "wagmi";
import { DEP } from "@/lib/config";
import { duration, pct, short, tokens } from "@/lib/format";
import { useLaunches } from "@/lib/useLaunches";
import type { Stage, Summary } from "@/lib/vow";
import { Avatar, hueFor, STAGES, StageTag, WindowCountdown } from "./ui";
import { useOnboarding } from "./Onboarding";

const ORDER: Stage[] = ["selling", "announced", "auction", "trading"];
type Filter = "all" | Stage;

const VIEWS = {
  all: { title: "Explore launches", intro: "Every Vowfi token, read live from Sepolia. Each creator's share sits in a vault with no owner and sells only under its public plan." },
  mine: { title: "My tokens", intro: "Tokens launched from your connected wallet." },
  keeper: { title: "Keeper jobs", intro: "Sales running now. Anyone can run the piece that is due and earn the tip." },
} as const;

function sharePct(t: Summary) {
  return Number(t.allocation) ? Number(t.totalSold) / Number(t.allocation) : 0;
}

function TokenCard({ t }: { t: Summary }) {
  const [a, b] = hueFor(t.symbol);
  const sold = sharePct(t);
  const live = t.stage === "selling" || t.stage === "announced";
  return (
    <Link href={`/t/${t.token}`}
      className="group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-[0_1px_2px_rgba(15,27,51,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:border-ink/15 hover:shadow-[0_14px_34px_-14px_rgba(15,27,51,0.25)]">
      <div className="relative h-20 overflow-hidden" style={{ background: `linear-gradient(120deg, ${a}33, ${b}14 60%, transparent)` }}>
        <div className="absolute -right-8 -top-10 h-32 w-32 rounded-full opacity-40 blur-2xl transition-opacity group-hover:opacity-70" style={{ background: a }} aria-hidden />
        <div className="absolute right-3 top-3"><StageTag stage={t.stage} /></div>
      </div>
      <div className="-mt-8 flex flex-1 flex-col px-5 pb-5">
        <div className="w-fit rounded-full bg-panel p-1 shadow-sm ring-1 ring-line"><Avatar symbol={t.symbol} size={48} /></div>
        <div className="mt-3 flex items-baseline gap-2">
          <h3 className="display truncate text-xl font-semibold">{t.name}</h3>
          <span className="text-sm text-faint">${t.symbol}</span>
        </div>
        <div className="mt-0.5 truncate text-xs text-mute">{t.ens || short(t.token)}</div>

        <div className="mt-4 flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-md bg-paper px-2 py-1 text-ink-2">At most {pct(t.plan.capBps)} per {duration(t.plan.period)}</span>
          <span className="rounded-md bg-paper px-2 py-1 text-ink-2">{duration(t.plan.notice)} notice</span>
          <span className="rounded-md bg-paper px-2 py-1 text-ink-2">{t.symbol}/{t.quote.symbol}</span>
        </div>

        <div className="mt-auto pt-5">
          {live && t.current.end !== 0n ? (
            <div className={`mb-3 rounded-lg px-3 py-2 text-xs ${t.stage === "selling" ? "bg-vow-soft text-vow-deep" : "bg-notice-soft text-[#8a5a0b]"}`}>
              <WindowCountdown start={t.current.start} end={t.current.end} />
              <span className="block opacity-80">{tokens(t.current.amount, 0)} {t.symbol} announced, {tokens(t.current.sold, 0)} sold</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between text-xs">
            <span className="text-mute">Creator share sold</span>
            <span className="font-medium tabular-nums text-ink">{(sold * 100).toFixed(sold > 0 && sold < 0.1 ? 1 : 0)}%</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line-soft">
            <div className="h-full rounded-full" style={{ width: `${Math.max(sold * 100, sold > 0 ? 2 : 0)}%`, background: `linear-gradient(90deg, ${a}, ${b})` }} />
          </div>
          <div className="mt-1.5 text-[11px] tabular-nums text-faint">{tokens(t.held, 0)} of {tokens(t.allocation, 0)} still in the vault</div>
        </div>
      </div>
    </Link>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-panel px-5 py-4">
      <div className="flex items-center gap-2 text-xs text-mute">
        {tone && <span className={`h-1.5 w-1.5 rounded-full ${tone}`} aria-hidden />}
        {label}
      </div>
      <div className="display mt-1.5 text-3xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-faint">{hint}</div>}
    </div>
  );
}

function GridSkeleton() {
  return (
    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Reading launches from the chain">
      {[0, 1, 2].map((i) => (
        <div key={i} className="overflow-hidden rounded-2xl border border-line bg-panel">
          <div className="skeleton h-20 rounded-none" />
          <div className="space-y-3 p-5">
            <span className="skeleton block h-12 w-12 rounded-full" />
            <span className="skeleton block h-5 w-1/2" />
            <span className="skeleton block h-3 w-1/3" />
            <span className="skeleton block h-6 w-full" />
            <span className="skeleton block h-2 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Empty({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-faint/40 bg-panel/60 px-6 py-14 text-center">
      <p className="display text-xl font-semibold">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-mute">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

const loadingNum = (w = "w-10") => <span className={`skeleton inline-block h-8 ${w} align-middle`} />;

export function Board() {
  const params = useSearchParams();
  const router = useRouter();
  const { address } = useAccount();
  const q = useLaunches();
  const { open: openGuide } = useOnboarding();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<"grid" | "list">("grid");
  const view = (params.get("view") ?? "all") as keyof typeof VIEWS;
  const v = VIEWS[view] ?? VIEWS.all;

  const all = useMemo(() => q.data?.items ?? [], [q.data]);
  const scoped = useMemo(() => {
    let items = all;
    if (view === "mine") items = address ? items.filter((t) => t.creator.toLowerCase() === address.toLowerCase()) : [];
    if (view === "keeper") items = items.filter((t) => t.stage === "selling");
    return items;
  }, [all, view, address]);
  const counts = Object.fromEntries(ORDER.map((st) => [st, scoped.filter((t) => t.stage === st).length])) as Record<Stage, number>;
  const s = search.trim().toLowerCase();
  const items = scoped
    .filter((t) => filter === "all" || t.stage === filter)
    .filter((t) => !s || t.name.toLowerCase().includes(s) || t.symbol.toLowerCase().includes(s) || t.ens.toLowerCase().includes(s) || t.token.toLowerCase() === s)
    .sort((x, y) => ORDER.indexOf(x.stage) - ORDER.indexOf(y.stage));

  const live = all.filter((t) => t.stage === "selling" || t.stage === "announced").length;
  const auctions = all.filter((t) => t.stage === "auction").length;
  const avgSold = all.length ? all.reduce((a, t) => a + sharePct(t), 0) / all.length : 0;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="display text-4xl font-semibold sm:text-[2.75rem]">{v.title}</h1>
          <p className="mt-2 leading-relaxed text-mute">{v.intro}</p>
        </div>
        {view === "all" && <button onClick={() => openGuide("nav")} className="btn-ghost">New here? Take the tour</button>}
      </div>

      {view === "all" && (
        <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Tokens launched" value={q.data ? all.length : loadingNum()} hint="on this deployment" />
          <Stat label="Sales live or announced" tone="bg-vow" value={q.data ? live : loadingNum()} hint="watch one play out" />
          <Stat label="Auctions running" tone="bg-auction" value={q.data ? auctions : loadingNum()} hint="bid on Uniswap's auction" />
          <Stat label="Creator share sold" tone="bg-trade" value={q.data ? `${(avgSold * 100).toFixed(1)}%` : loadingNum("w-16")} hint="average across tokens" />
        </div>
      )}

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, symbol or ENS" aria-label="Search tokens"
            className="input h-10 rounded-xl pl-9" />
        </div>
        <div className="-mx-1 flex max-w-full gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]" role="tablist" aria-label="Filter by stage">
          {(["all", ...ORDER] as Filter[]).map((f) => {
            const n = f === "all" ? scoped.length : counts[f];
            const on = filter === f;
            return (
              <button key={f} onClick={() => setFilter(f)} role="tab" aria-selected={on}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ${
                  on ? "border-ink bg-ink text-white" : "border-line bg-panel text-ink-2 hover:border-ink/25"}`}>
                {f !== "all" && <span className={`h-1.5 w-1.5 rounded-full ${STAGES[f].dot}`} aria-hidden />}
                {f === "all" ? "All" : STAGES[f].label}
                {q.data && <span className={`tabular-nums ${on ? "text-white/60" : "text-faint"}`}>{n}</span>}
              </button>
            );
          })}
        </div>
        <div className="ml-auto hidden rounded-lg border border-line bg-panel p-0.5 text-sm sm:inline-flex" aria-label="Layout">
          {(["grid", "list"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m}
              className={`rounded-md px-3 py-1.5 capitalize transition-colors ${mode === m ? "bg-ink font-medium text-white" : "text-mute hover:text-ink"}`}>
              {m}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6">
        {!DEP && <Empty title="Vowfi isn't deployed on this network" body="Switch the site to the Sepolia deployment to see launches." />}
        {q.isLoading && <GridSkeleton />}
        {q.error && (
          <div className="rounded-2xl border border-danger/20 bg-[#fbecec] p-5 text-sm">
            <p className="font-medium text-danger">Couldn&apos;t read launches from Sepolia.</p>
            <p className="mt-1 break-words text-ink-2">{String(q.error)}</p>
            <button onClick={() => void q.refetch()} className="btn-ghost mt-3">Try again</button>
          </div>
        )}
        {q.data && view === "mine" && !address && (
          <Empty title="Connect a wallet to see your tokens" body="Tokens whose creator is your connected address show here." />
        )}
        {q.data && view === "mine" && address && !scoped.length && (
          <Empty title="You haven't launched a token yet" body="One transaction creates the token, its vault and plan, a Uniswap auction and an ENS name."
            action={<Link href="/launch" className="btn">Launch a token</Link>} />
        )}
        {q.data && view === "keeper" && !scoped.length && (
          <Empty title="No sale is running right now" body="When a creator's announced sale opens, it shows here. Anyone can run the piece that is due and earn the tip."
            action={<Link href="/app" className="btn-ghost">Explore launches</Link>} />
        )}
        {q.data && scoped.length > 0 && !items.length && (
          <Empty title="Nothing matches" body="Try another name, or clear the stage filter."
            action={<button onClick={() => { setFilter("all"); setSearch(""); }} className="btn-ghost">Clear filters</button>} />
        )}

        {q.data && items.length > 0 && (mode === "grid" ? (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((t) => <TokenCard key={t.token} t={t} />)}
            {view === "all" && filter === "all" && !s && (
              <Link href="/launch" className="group flex min-h-[18rem] flex-col items-center justify-center rounded-2xl border border-dashed border-faint/50 bg-panel/50 p-6 text-center transition-colors hover:border-vow/50 hover:bg-vow-soft/30">
                <span className="grid h-12 w-12 place-items-center rounded-full bg-vow text-2xl text-white shadow-[0_8px_24px_-6px_rgba(43,84,245,0.6)] transition-transform group-hover:scale-105" aria-hidden>+</span>
                <span className="display mt-4 text-lg font-semibold">Launch a token</span>
                <span className="mt-1 max-w-[16rem] text-sm text-mute">Pick a selling plan buyers can verify before they buy.</span>
              </Link>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-panel">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-mute">
                <tr className="border-b border-line-soft">
                  <th className="px-5 py-3 font-medium">Token</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Plan</th>
                  <th className="px-5 py-3 text-right font-medium">In vault</th>
                  <th className="px-5 py-3 text-right font-medium">Share sold</th>
                </tr>
              </thead>
              <tbody>
                {items.map((t) => (
                  <tr key={t.token} onClick={() => router.push(`/t/${t.token}`)} className="cursor-pointer border-b border-line-soft last:border-0 hover:bg-paper">
                    <td className="px-5 py-3">
                      <Link href={`/t/${t.token}`} className="flex items-center gap-3">
                        <Avatar symbol={t.symbol} size={30} />
                        <span><span className="font-medium">{t.name}</span> <span className="text-faint">${t.symbol}</span><span className="block text-xs text-mute">{t.ens}</span></span>
                      </Link>
                    </td>
                    <td className="px-5 py-3"><StageTag stage={t.stage} /></td>
                    <td className="px-5 py-3 text-ink-2">{pct(t.plan.capBps)} per {duration(t.plan.period)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{tokens(t.held, 0)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{(sharePct(t) * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}
