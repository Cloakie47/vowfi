"use client";

import Link from "next/link";
import { useState } from "react";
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

function Card({ t, onOpen }: { t: Summary; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="w-full rounded-xl border border-zinc-200 bg-white p-3.5 text-left shadow-sm transition hover:border-zinc-300 hover:shadow">
      <div className="flex items-center justify-between">
        <StageTag stage={t.stage} />
        <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-500">{t.symbol}/{t.quote.symbol}</span>
      </div>
      <div className="mt-2 font-medium">{t.name} <span className="font-normal text-zinc-400">${t.symbol}</span></div>
      <div className="mt-0.5 truncate text-xs text-zinc-500">
        {t.ens || short(t.token)}. Sells at most {pct(t.plan.capBps)} every {duration(t.plan.period)}.
      </div>
      {t.current.end !== 0n && t.stage !== "trading" && (
        <div className="mt-2 rounded-lg bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-600">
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

  let items = q.data?.items ?? [];
  if (view === "mine") items = address ? items.filter((t) => t.creator.toLowerCase() === address.toLowerCase()) : [];
  if (view === "keeper") items = items.filter((t) => t.stage === "selling");

  return (
    <div>
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{VIEWS[view] ?? VIEWS.all}</h1>
          <div className="mt-3 flex gap-5 text-sm">
            {(["board", "list"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)}
                className={`-mb-px border-b-2 pb-2 capitalize ${mode === m ? "border-blue-600 font-medium text-blue-600" : "border-transparent text-zinc-500"}`}>
                {m}
              </button>
            ))}
          </div>
        </div>
        <p className="ml-auto max-w-md pb-2 text-sm text-zinc-500">
          Each creator&apos;s share sits in a vault with no owner and sells only under its public plan.
        </p>
      </div>

      {!DEP && <p className="mt-6 text-zinc-500">Vowfi is not deployed on this network yet.</p>}
      {q.isLoading && <p className="mt-6 text-zinc-500">Reading the chain...</p>}
      {q.error && <p className="mt-6 text-red-600">Could not load launches: {String(q.error)}</p>}
      {view === "mine" && !address && <p className="mt-6 text-zinc-500">Connect a wallet to see tokens you launched.</p>}

      {q.data && mode === "board" && (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((col) => {
            const list = items.filter((t) => t.stage === col);
            return (
              <section key={col} className="rounded-2xl bg-zinc-200/50 p-3">
                <div className="mb-3 flex items-center gap-2 px-1">
                  <span className={`h-2 w-2 rounded-full ${STAGES[col].dot}`} />
                  <span className="text-sm font-medium">{STAGES[col].label}</span>
                  <span className="rounded bg-white px-1.5 text-xs text-zinc-500">{list.length}</span>
                </div>
                <div className="space-y-3">
                  {list.map((t) => <Card key={t.token} t={t} onOpen={() => setOpen(t.token)} />)}
                  {!list.length && <p className="px-1 py-6 text-center text-xs text-zinc-400">Nothing here</p>}
                  {col === "auction" && (
                    <Link href="/launch" className="block rounded-lg px-1 py-1.5 text-sm text-zinc-500 hover:text-zinc-800">+ Launch a token</Link>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {q.data && mode === "list" && (
        <div className="mt-5 overflow-x-auto rounded-2xl border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr className="border-b border-zinc-100">
                <th className="px-4 py-2.5 font-medium">Token</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Plan</th>
                <th className="px-4 py-2.5 text-right font-medium">In vault</th>
                <th className="px-4 py-2.5 text-right font-medium">Sold</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.token} onClick={() => setOpen(t.token)} className="cursor-pointer border-b border-zinc-50 last:border-0 hover:bg-zinc-50">
                  <td className="px-4 py-2.5"><span className="flex items-center gap-2.5"><Avatar symbol={t.symbol} size={24} />{t.name}<span className="text-zinc-400">{t.ens}</span></span></td>
                  <td className="px-4 py-2.5"><StageTag stage={t.stage} /></td>
                  <td className="px-4 py-2.5 text-zinc-600">{pct(t.plan.capBps)} per {duration(t.plan.period)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{tokens(t.held, 0)}</td>
                  <td className="px-4 py-2.5 text-right"><Ring value={Number(t.totalSold) / Number(t.allocation)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!items.length && <p className="p-6 text-center text-sm text-zinc-500">No launches yet.</p>}
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-40 flex justify-end bg-zinc-900/20" onClick={() => setOpen(null)}>
          <div className="h-full w-full max-w-[600px] overflow-y-auto rounded-l-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <TokenDetail token={open} onClose={() => { setOpen(null); router.refresh(); }} />
          </div>
        </div>
      )}
    </div>
  );
}
