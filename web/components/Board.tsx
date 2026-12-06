"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAccount } from "wagmi";
import { DEP } from "@/lib/config";
import { duration, pct, short, tokens } from "@/lib/format";
import { useLaunches } from "@/lib/useLaunches";
import type { Stage, Summary } from "@/lib/vow";
import { TokenDetail } from "./TokenView";
import { Avatar, Ring, STAGES, StageTag } from "./ui";

const COLUMNS: Stage[] = ["auction", "announced", "selling", "trading"];
const VIEWS = { all: "Launches", mine: "My tokens", keeper: "Keeper jobs" } as const;
const INTROS: Record<string, string> = {
  all: "Each creator's share sits in a vault with no owner and sells only under its public plan.",
  mine: "Tokens launched from your connected wallet.",
  keeper: "Sales running now. Anyone can run the piece that is due and earn the tip.",
};
const EMPTY: Record<Stage, string> = {
  auction: "No auction running",
  announced: "No sale announced",
  selling: "No sale running",
  trading: "No tokens trading yet",
};

function BoardSkeleton() {
  return (
    <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" aria-label="Reading launches from the chain">
      {COLUMNS.map((c) => (
        <div key={c} className="rounded-2xl bg-[#dfe3ea]/60 p-3">
          <div className="skeleton mb-3 h-4 w-24 bg-white/70" />
          <div className="space-y-3 rounded-xl bg-panel p-3.5">
            <span className="skeleton block h-4 w-20" />
            <span className="skeleton block h-4 w-3/4" />
            <span className="skeleton block h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Card({ t, onOpen }: { t: Summary; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="w-full rounded-xl border border-line bg-panel p-3.5 text-left transition-colors hover:border-ink/25">
      <div className="flex items-center justify-between">
        <StageTag stage={t.stage} />
        <span className="rounded bg-line-soft px-1.5 py-0.5 text-[11px] text-mute">{t.symbol}/{t.quote.symbol}</span>
      </div>
      <div className="mt-2 font-medium">{t.name} <span className="font-normal text-faint">${t.symbol}</span></div>
      <div className="mt-0.5 truncate text-xs text-mute">
        {t.ens || short(t.token)}. Sells at most {pct(t.plan.capBps)} every {duration(t.plan.period)}.
      </div>
      {t.current.end !== 0n && t.stage !== "trading" && (
        <div className="mt-2 rounded-lg bg-paper px-2.5 py-1.5 text-xs text-ink-2">
          Window: {tokens(t.current.amount, 0)} {t.symbol}, {tokens(t.current.sold, 0)} sold
        </div>
      )}
      <div className="mt-3 flex items-center justify-between">
        <Avatar symbol={t.symbol} size={24} />
        <Ring value={Number(t.totalSold) / Number(t.allocation)} />
      </div>
    </button>
  );
}

export function Board() {
  const params = useSearchParams();
  const router = useRouter();
  const { address } = useAccount();
  const q = useLaunches();
  const [open, setOpen] = useState<string | null>(null);
  const [mode, setMode] = useState<"board" | "list">("board");
  const view = (params.get("view") ?? "all") as keyof typeof VIEWS;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  let items = q.data?.items ?? [];
  if (view === "mine") items = address ? items.filter((t) => t.creator.toLowerCase() === address.toLowerCase()) : [];
  if (view === "keeper") items = items.filter((t) => t.stage === "selling");

  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="display text-3xl font-semibold">{VIEWS[view] ?? VIEWS.all}</h1>
          <p className="mt-1.5 max-w-xl text-sm text-mute">{INTROS[view] ?? INTROS.all}</p>
        </div>
        <div className="ml-auto inline-flex rounded-lg border border-line bg-panel p-0.5 text-sm" role="tablist" aria-label="Layout">
          {(["board", "list"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} role="tab" aria-selected={mode === m}
              className={`rounded-md px-3 py-1.5 capitalize transition-colors ${mode === m ? "bg-ink font-medium text-white" : "text-mute hover:text-ink"}`}>
              {m}
            </button>
          ))}
        </div>
      </div>

      {!DEP && <p className="mt-6 text-mute">Vowfi isn&apos;t deployed on this network yet.</p>}
      {q.isLoading && <BoardSkeleton />}
      {q.error && (
        <div className="mt-6 rounded-xl border border-danger/20 bg-[#fbecec] p-4 text-sm">
          <p className="font-medium text-danger">Couldn&apos;t read launches from Sepolia.</p>
          <p className="mt-1 break-words text-ink-2">{String(q.error)}</p>
          <button onClick={() => void q.refetch()} className="btn-ghost mt-3">Try again</button>
        </div>
      )}
      {view === "mine" && !address && (
        <div className="mt-6 rounded-xl border border-line bg-panel p-5 text-sm">
          <p className="font-medium">Connect a wallet to see tokens you launched.</p>
          <p className="mt-1 text-mute">Only tokens whose creator is your connected address show here.</p>
        </div>
      )}
      {view === "keeper" && q.data && !items.length && (
        <div className="mt-6 rounded-xl border border-line bg-panel p-5 text-sm">
          <p className="font-medium">No sale is running right now.</p>
          <p className="mt-1 text-mute">When a creator&apos;s announced sale opens, its pieces show here. Anyone can run a due piece and earn the tip.</p>
        </div>
      )}

      {q.data && mode === "board" && (
        <div className="mt-5 grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((col) => {
            const list = items.filter((t) => t.stage === col);
            return (
              <section key={col} className={`rounded-2xl bg-[#dfe3ea]/60 p-3 ${!list.length && items.length ? "max-sm:hidden" : ""}`}>
                <div className="mb-3 flex items-center gap-2 px-1">
                  <span className={`h-2 w-2 rounded-full ${STAGES[col].dot}`} />
                  <span className="text-sm font-medium">{STAGES[col].label}</span>
                  <span className="rounded bg-panel px-1.5 text-xs tabular-nums text-mute">{list.length}</span>
                </div>
                <div className="space-y-3">
                  {list.map((t) => <Card key={t.token} t={t} onOpen={() => setOpen(t.token)} />)}
                  {!list.length && <p className="rounded-lg border border-dashed border-faint/40 px-3 py-5 text-center text-xs text-faint">{EMPTY[col]}</p>}
                  {col === "auction" && (
                    <Link href="/launch" className="block rounded-lg px-1 py-1.5 text-sm text-mute hover:text-ink">+ Launch a token</Link>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {q.data && mode === "list" && (
        <div className="mt-5 overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-mute">
              <tr className="border-b border-line-soft">
                <th className="px-4 py-2.5 font-medium">Token</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Plan</th>
                <th className="px-4 py-2.5 text-right font-medium">In vault</th>
                <th className="px-4 py-2.5 text-right font-medium">Sold</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.token} onClick={() => setOpen(t.token)} className="cursor-pointer border-b border-line-soft last:border-0 hover:bg-paper">
                  <td className="px-4 py-2.5"><span className="flex items-center gap-2.5"><Avatar symbol={t.symbol} size={24} />{t.name}<span className="text-faint">{t.ens}</span></span></td>
                  <td className="px-4 py-2.5"><StageTag stage={t.stage} /></td>
                  <td className="px-4 py-2.5 text-ink-2">{pct(t.plan.capBps)} per {duration(t.plan.period)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{tokens(t.held, 0)}</td>
                  <td className="px-4 py-2.5 text-right"><Ring value={Number(t.totalSold) / Number(t.allocation)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!items.length && <p className="p-6 text-center text-sm text-mute">No launches yet.</p>}
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-40 flex justify-end bg-ink/25" onClick={() => setOpen(null)}
          role="dialog" aria-modal="true" aria-label="Token details">
          <div className="h-full w-full max-w-[640px] overflow-y-auto bg-panel p-6 shadow-2xl sm:rounded-l-2xl" onClick={(e) => e.stopPropagation()}>
            <TokenDetail token={open} onClose={() => { setOpen(null); router.refresh(); }} />
          </div>
        </div>
      )}
    </div>
  );
}
