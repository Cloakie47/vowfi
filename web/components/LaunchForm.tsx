"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { parseUnits } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { vowEnsAbi, vowFactoryAbi } from "@/lib/abis";
import { DEP, DEPLOYMENT_NAME, POOL_FEE, POOL_TICK_SPACING } from "@/lib/config";
import { duration, pct } from "@/lib/format";
import { AUCTION_LENGTHS, buildLbpConfig } from "@/lib/launch";
import { pairOptions, parseQuote } from "@/lib/pairs";
import { useTx } from "@/lib/useTx";
import type { Plan } from "@/lib/vow";
import { PLAN_ROWS, fmt } from "./PlanTable";
import { TxStatus } from "./TxStatus";

// Which way is stricter for each setting. The tip is a free choice within the vault's own checks.
const STRICT: Partial<Record<keyof Plan, "lower" | "higher">> = {
  capBps: "lower",
  impactBps: "lower",
  notice: "higher",
  window: "higher",
  period: "higher",
  sliceGap: "higher",
  loosenDelay: "higher",
};

function range(key: keyof Plan, limit: number, plan: Plan): [number, number, number] {
  if (key === "tipBps") return [0, 100, 1];
  if (key === "window") return [limit, Math.max(limit, plan.period - plan.notice), Math.max(1, Math.round(limit / 20))];
  if (STRICT[key] === "lower") return [Math.min(10, limit), limit, Math.max(1, Math.round(limit / 50))];
  return [limit, limit * 12, Math.max(1, Math.round(limit / 20))];
}

export function LaunchForm() {
  const c = usePublicClient();
  const { address } = useAccount();
  const router = useRouter();
  const tx = useTx();

  const limits = useQuery({
    queryKey: ["limits", DEP?.factory],
    enabled: !!c && !!DEP,
    queryFn: () => c!.readContract({ address: DEP!.factory, abi: vowFactoryAbi, functionName: "planLimits" }),
  });

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState("");
  const [website, setWebsite] = useState("");
  const [supply, setSupply] = useState("100000000");
  const [creatorPct, setCreatorPct] = useState(10);
  const [blocks, setBlocks] = useState(100);
  const [pairKey, setPairKey] = useState("ETH");
  const [floor, setFloor] = useState("0.00000001");
  const [minRaise, setMinRaise] = useState("0.01");
  const pairs = pairOptions();
  const quote = pairs.find((p) => p.key === pairKey) ?? pairs[0];
  function pickPair(k: string) {
    const q = pairs.find((p) => p.key === k) ?? pairs[0];
    setPairKey(q.key);
    // Sensible starting values in the new currency.
    setFloor(q.native ? "0.00000001" : "0.00001");
    setMinRaise(q.native ? "0.01" : "100");
  }
  const [upfront, setUpfront] = useState(10);
  const [plan, setPlan] = useState<Plan | null>(null);

  useEffect(() => {
    if (limits.data && !plan) setPlan({ ...limits.data });
  }, [limits.data, plan]);

  const cleanLabel = label.trim().toLowerCase();
  const labelOk = !cleanLabel || /^[a-z0-9-]{3,32}$/.test(cleanLabel);
  const labelTaken = useQuery({
    queryKey: ["label", cleanLabel],
    enabled: !!c && !!DEP && !!cleanLabel && labelOk,
    queryFn: async () => {
      const r = await c!.readContract({ address: DEP!.ens, abi: vowEnsAbi, functionName: "resolverFor", args: [cleanLabel] });
      const code = await c!.getCode({ address: r });
      return !!code && code !== "0x";
    },
  });

  if (!DEP) return <p className="text-mute">Vowfi is not deployed on this network yet.</p>;
  if (!plan || !limits.data) return <p className="text-mute">Reading the safe limits from the factory...</p>;
  const L = limits.data;

  const ready = name && symbol && labelOk && !labelTaken.data && Number(supply) > 0 && address;

  async function launch() {
    if (!c || !address || !plan) return;
    const totalSupply = parseUnits(supply, 18);
    const creatorBps = Math.round(creatorPct * 100);
    const allocation = (totalSupply * BigInt(creatorBps)) / 10_000n;
    const token = await c.readContract({
      address: DEP!.factory, abi: vowFactoryAbi, functionName: "predictToken", args: [name, symbol],
    });
    const vault = quote.native
      ? await c.readContract({
        address: DEP!.factory, abi: vowFactoryAbi, functionName: "predictVault",
        args: [token, address, POOL_FEE, POOL_TICK_SPACING, allocation, cleanLabel, plan],
      })
      : await c.readContract({
        address: DEP!.factory, abi: vowFactoryAbi, functionName: "predictVaultQuoted",
        args: [token, address, POOL_FEE, POOL_TICK_SPACING, allocation, cleanLabel, plan, quote.address],
      });
    const now = await c.getBlockNumber();
    const startBlock = now + (DEPLOYMENT_NAME === "local" ? 2n : 5n);
    const lbpConfig = buildLbpConfig({
      token, vault, supply: totalSupply, startBlock, blocks,
      floorEthPerToken: Number(floor), minRaiseWei: parseQuote(minRaise, quote),
      upfrontBps: upfront * 100, quote,
    });
    const launchFee = await c.readContract({ address: DEP!.factory, abi: vowFactoryAbi, functionName: "LAUNCH_FEE" }).catch(() => 0n);
    const ok = await tx.send("Launch", {
      address: DEP!.factory, abi: vowFactoryAbi, functionName: "launch", value: launchFee,
      args: [
        {
          name, symbol, totalSupply, creatorBps, creator: address, label: cleanLabel,
          description, website, image, plan, lbpConfig,
          deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
        },
        "0x",
      ],
    });
    if (ok) router.push(`/t/${token}`);
  }

  const set = (k: keyof Plan, v: number) => setPlan({ ...plan, [k]: v });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-panel p-5 sm:p-7 md:grid-cols-2">
        <div className="md:col-span-2 flex items-start gap-3"><span className="display grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink text-sm font-semibold text-white">1</span><span><h2 className="display text-lg font-semibold">Token</h2><span className="block text-sm text-mute">Name, symbol, ENS name and how much goes to your vault.</span></span></div>
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Luna" /></Field>
        <Field label="Symbol"><input className="input" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} placeholder="LUNA" /></Field>
        <Field label="ENS name (optional)">
          <div className="flex items-center gap-2">
            <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="luna" />
            <span className="text-sm text-mute whitespace-nowrap">.vowfi.eth</span>
          </div>
          {!labelOk && <span className="text-xs text-danger">3 to 32 letters, numbers or dashes</span>}
          {labelTaken.data && <span className="text-xs text-danger">Already taken</span>}
        </Field>
        <Field label="Image URL (optional)"><input className="input" value={image} onChange={(e) => setImage(e.target.value)} /></Field>
        <Field label="Description"><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Website or post link"><input className="input" value={website} onChange={(e) => setWebsite(e.target.value)} /></Field>
        <Field label="Total supply"><input className="input" value={supply} onChange={(e) => setSupply(e.target.value.replace(/[^0-9]/g, ""))} /></Field>
        <Field label={`Creator share: ${creatorPct}% (into the vault, sold only under the plan)`}>
          <input type="range" min={1} max={20} value={creatorPct} onChange={(e) => setCreatorPct(Number(e.target.value))} className="w-full accent-vow" />
        </Field>
        <p className="text-xs text-mute md:col-span-2">
          Split: {creatorPct}% creator vault, 40% reserved for pool liquidity, {60 - creatorPct}% sold in the auction.
          Unsold auction tokens are burned, and your share shrinks to match how much of the auction sold.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-panel p-5 sm:p-7 md:grid-cols-3">
        <div className="md:col-span-3 flex items-start gap-3"><span className="display grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink text-sm font-semibold text-white">2</span><span><h2 className="display text-lg font-semibold">Uniswap auction</h2><span className="block text-sm text-mute">How the rest of the supply is sold and what the pool pairs with.</span></span></div>
        {pairs.length > 1 && (
          <div className="md:col-span-3 space-y-1">
            <span className="label">Pair: what your token trades against</span>
            <div className="flex flex-wrap gap-2">
              {pairs.map((p) => (
                <button key={p.key} type="button" onClick={() => pickPair(p.key)}
                  className={`rounded-lg border px-3 py-1.5 text-sm ${p.key === quote.key ? "border-vow bg-vow-soft font-medium text-vow-deep" : "border-line text-ink-2 hover:border-faint/50"}`}>
                  {symbol || "TOKEN"}/{p.symbol}
                </button>
              ))}
            </div>
            <p className="text-xs text-mute">
              Bids, the raise, the pool and your plan sales all use {quote.symbol}. Your token gets exactly one pool, locked
              forever{quote.native ? "" : `; buyers need ${quote.symbol} (test tokens on Sepolia)`}.
            </p>
          </div>
        )}
        <Field label="Length">
          <select className="input" value={blocks} onChange={(e) => setBlocks(Number(e.target.value))}>
            {AUCTION_LENGTHS.map((a) => <option key={a.blocks} value={a.blocks}>{a.label}</option>)}
          </select>
        </Field>
        <Field label={`Floor price (${quote.symbol} per token)`}><input className="input" value={floor} onChange={(e) => setFloor(e.target.value)} /></Field>
        <Field label={`Minimum raise (${quote.symbol})`}><input className="input" value={minRaise} onChange={(e) => setMinRaise(e.target.value)} /></Field>
        <Field label={`Creator gets ${upfront}% of the raise at once, ${100 - upfront}% seeds the pool`}>
          <input type="range" min={2} max={20} value={upfront} onChange={(e) => setUpfront(Number(e.target.value))} className="w-full accent-vow" />
        </Field>
        <p className="text-xs text-mute md:col-span-3">
          {(() => {
            const forSale = (Number(supply) * (60 - creatorPct)) / 100;
            const sellout = forSale * Number(floor || 0);
            return (
              <>
                <b>{forSale.toLocaleString()}</b> tokens are auctioned. Selling all of them at the floor raises{" "}
                <b>{sellout.toLocaleString(undefined, { maximumSignificantDigits: 3 })} {quote.symbol}</b>; anything unsold is burned, so
                the creator never ends up with more than their share.{" "}
              </>
            );
          })()}
          {100 - upfront}% of the raise goes into a Uniswap v4 pool whose LP position can never be withdrawn; less up front
          means a deeper pool, so plan sales sell more per window. Your own wallet may buy at most 5% of the auction.
          If the minimum is not met, bidders get their {quote.symbol} back.
        </p>
      </div>

      <div className="space-y-5 rounded-2xl border border-line bg-panel p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3"><span className="display grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink text-sm font-semibold text-white">3</span><span><h2 className="display text-lg font-semibold">Selling plan</h2><span className="block text-sm text-mute">The rules your vault follows. Buyers read these before they buy.</span></span></div>
          <button className="btn-ghost text-xs" onClick={() => setPlan({ ...L })}>Reset to limits</button>
        </div>
        <p className="text-sm text-mute">
          Sliders start at the factory's limits and only move stricter. After launch you can tighten at once; loosening waits{" "}
          {duration(plan.loosenDelay)} and never goes past the limit.
        </p>
        <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
          {PLAN_ROWS.map((r) => {
            const lim = Number(L[r.key]);
            const [min, max, step] = range(r.key, lim, plan);
            const v = Number(plan[r.key]);
            return (
              <label key={r.key} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className="text-mute">{r.label}</span>
                  <span className="font-medium">{fmt(r.kind, v)}</span>
                </div>
                <input type="range" min={min} max={max} step={step} value={Math.min(Math.max(v, min), max)}
                  onChange={(e) => set(r.key, Number(e.target.value))} className="w-full accent-vow" />
              </label>
            );
          })}
        </div>
        <p className="rounded-xl bg-vow-soft/60 px-4 py-3.5 text-sm leading-relaxed text-ink-2">
          In plain words: you can sell at most <b>{pct(plan.capBps)}</b> of your share every{" "}
          <b>{duration(plan.period)}</b>, announced <b>{duration(plan.notice)}</b> ahead, sold evenly over{" "}
          <b>{duration(plan.window)}</b>, each piece moving the price at most <b>{pct(plan.impactBps)}</b>. Anything
          announced that does not sell carries over to your next sale.
        </p>
      </div>

      <div className="sticky bottom-3 z-20 flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-panel/90 px-5 py-4 shadow-[0_12px_32px_-12px_rgba(15,27,51,0.25)] backdrop-blur">
        <span className="text-sm text-mute">One transaction. Launch fee 0.001 ETH plus gas, on Sepolia.</span>
        <button className="btn btn-lg ml-auto" disabled={!ready || tx.busy} onClick={launch}>
          {address ? "Launch token" : "Connect a wallet to launch"}
        </button>
        <TxStatus s={tx} />
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="space-y-1 block">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
