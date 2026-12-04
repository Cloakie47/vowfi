"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { type Address, isAddress, parseEther, parseUnits, zeroAddress } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { vowVaultAbi } from "@/lib/abis";
import { ccaAbi, lbpStrategyAbi } from "@/lib/abis-extra";
import { DEP, EXPLORER, PRICE_UNIT } from "@/lib/config";
import { duration, eth, pct, q96ToEth, short, sqrtToEthPerToken, tokens } from "@/lib/format";
import { loadHolders } from "@/lib/holders";
import { type TokenData, bidHints, findLockedPosition, loadToken, myBids, sellableBeforeFloor, stageOf } from "@/lib/vow";
import { Avatar, Bar, StageTag } from "./ui";
import { useTx } from "@/lib/useTx";
import { prepareBuy, routerAbi } from "@/lib/buy";
import { vowLiquidityLockAbi } from "@/lib/abis";
import { TxStatus } from "./TxStatus";
import { PlanTable } from "./PlanTable";

export function TokenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return (
    <div className="mx-auto max-w-3xl rounded-2xl bg-white p-6 shadow-sm">
      <TokenDetail token={token} />
    </div>
  );
}

type Tab = "actions" | "plan" | "sales" | "ens" | "holders";

export function TokenDetail({ token, onClose }: { token: string; onClose?: () => void }) {
  const c = usePublicClient();
  const [tab, setTab] = useState<Tab>("actions");
  const q = useQuery({
    queryKey: ["token", token],
    enabled: !!c && !!DEP && isAddress(token),
    refetchInterval: 6_000,
    queryFn: () => loadToken(c!, token as Address),
  });
  const top = (
    <div className="-mx-6 -mt-6 mb-5 flex items-center gap-2 border-b border-zinc-100 px-5 py-3">
      {onClose && (
        <button onClick={onClose} className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100" aria-label="Close">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      )}
      <div className="ml-auto flex items-center gap-1">
        {onClose && (
          <Link href={`/t/${token}`} className="rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100">Open full page</Link>
        )}
        <a href={`${EXPLORER}/token/${token}`} target="_blank" rel="noreferrer" className="rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100">Explorer</a>
      </div>
    </div>
  );
  if (!isAddress(token)) return <>{top}<p className="text-red-600">Not a token address.</p></>;
  if (q.isLoading) return <>{top}<p className="text-zinc-500">Reading the chain...</p></>;
  if (q.error) return <>{top}<p className="text-red-600">Could not load: {String(q.error)}</p></>;
  if (!q.data) return <>{top}<p className="text-zinc-500">This token was not launched with Vowfi.</p></>;
  const d = q.data;
  const refresh = () => void q.refetch();
  const sales = d.history.announced.length + d.history.slices.length + d.history.expired.length;
  const stg = stageOf(d.poolBound, d.current, d.block.timestamp);

  return (
    <div>
      {top}
      <div className="flex items-center gap-3">
        <Avatar symbol={d.symbol} size={40} />
        <h1 className="text-2xl font-semibold tracking-tight">
          {d.name} <span className="font-normal text-zinc-500">${d.symbol}</span>
        </h1>
      </div>

      <dl className="mt-5 grid grid-cols-[150px_minmax(0,1fr)] items-center gap-y-3 text-sm">
        <dt className="text-zinc-500">Status</dt>
        <dd><StageTag stage={stg} /> <span className="ml-2 text-xs text-zinc-500">{stageText(d)}</span></dd>
        {d.ensName && (<><dt className="text-zinc-500">ENS name</dt><dd className="font-medium">{d.ensName}</dd></>)}
        <dt className="text-zinc-500">Creator</dt><dd><Addr a={d.creator} /></dd>
        <dt className="text-zinc-500">Vault</dt><dd><Addr a={d.vault} /></dd>
        <dt className="text-zinc-500">Launched</dt><dd>block {d.launchBlock.toString()}</dd>
        <dt className="text-zinc-500">Creator share sold</dt>
        <dd><Bar value={Number(d.totalSold) / Number(d.allocation)} /></dd>
        <dt className="text-zinc-500">Selling plan</dt>
        <dd>at most {pct(d.plan.capBps)} every {duration(d.plan.period)}, {duration(d.plan.notice)} notice</dd>
      </dl>

      <SafetyCard d={d} />

      <div className="mt-6 flex gap-5 border-b border-zinc-200 text-sm">
        {([
          ["actions", "Actions"],
          ["plan", "Plan"],
          ["sales", `Sales`],
          ["holders", "Holders"],
          ["ens", "ENS"],
        ] as [Tab, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`-mb-px border-b-2 pb-2.5 ${tab === k ? "border-blue-600 font-medium text-blue-600" : "border-transparent text-zinc-500 hover:text-zinc-800"}`}>
            {l}
            {k === "sales" && <span className="ml-1.5 rounded bg-zinc-100 px-1.5 text-xs text-zinc-400">{sales}</span>}
          </button>
        ))}
      </div>

      <div className="pt-5">
        {tab === "actions" && (
          <div className="space-y-6">
            <SalePanel d={d} onDone={refresh} />
            {d.auction && <AuctionPanel d={d} onDone={refresh} />}
            {d.poolBound && <BuyPanel d={d} onDone={refresh} />}
            {d.poolBound && <PoolPanel d={d} onDone={refresh} />}
            <CreatorPanel d={d} onDone={refresh} />
          </div>
        )}
        {tab === "plan" && (
          <div className="space-y-3">
            <PlanTable plan={d.plan} limits={d.limits} />
            {d.pendingCapBps > 0 && (
              <p className="text-sm text-amber-700">
                The creator asked to loosen the cap to {pct(d.pendingCapBps)}. It can apply after{" "}
                {new Date(Number(d.pendingCapAt) * 1000).toLocaleString()}.
              </p>
            )}
          </div>
        )}
        {tab === "sales" && <History d={d} />}
        {tab === "ens" && <EnsPanel d={d} />}
        {tab === "holders" && <HoldersPanel d={d} />}
      </div>
    </div>
  );
}

function Addr({ a }: { a: string }) {
  return (
    <a className="mono text-zinc-700 hover:text-blue-600" href={`${EXPLORER}/address/${a}`} target="_blank" rel="noreferrer">
      {short(a)}
    </a>
  );
}

function stageText(d: TokenData) {
  const a = d.auction;
  if (!d.poolBound && a) {
    if (d.block.number < a.startBlock) return "auction starts soon";
    if (d.block.number <= a.endBlock) return `${a.endBlock - d.block.number} blocks left in the auction`;
    if (!a.graduated) return "auction missed its minimum: bidders can take their ETH back";
    return "auction ended, pool not created yet";
  }
  return d.poolBound ? "Uniswap v4 pool, liquidity locked" : "";
}

function Check({ ok, children }: { ok: boolean | "info"; children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5 text-sm">
      <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] text-white ${
        ok === "info" ? "bg-zinc-400" : ok ? "bg-emerald-500" : "bg-red-500"}`}>
        {ok === "info" ? "i" : ok ? "\u2713" : "!"}
      </span>
      <span className="text-zinc-700">{children}</span>
    </li>
  );
}

function SafetyCard({ d }: { d: TokenData }) {
  const within = d.plan.capBps <= d.limits.capBps && d.plan.notice >= d.limits.notice;
  return (
    <div className="mt-5 rounded-xl bg-zinc-50 p-4">
      <div className="mb-2.5 flex items-center justify-between">
        <span className="text-sm font-medium">Safety card</span>
        <span className="text-xs text-zinc-500">read from the chain, block {d.block.number.toString()}</span>
      </div>
      <ul className="space-y-1.5">
        <Check ok={d.genuine}>Vault deployed by the Vowfi factory for this token</Check>
        <Check ok={true}>Vault has no owner, no withdraw and no upgrade function</Check>
        <Check ok={within}>Plan is within the safe limits</Check>
        <Check ok={true}>Pool liquidity is locked forever</Check>
        <Check ok={d.held <= d.allocation - d.totalSold}>
          Vault holds only the creator share ({tokens(d.held, 0)} {d.symbol}); {tokens(d.totalBurned, 0)} unsold tokens burned
        </Check>
        <Check ok={d.upfrontBps === 0 ? true : "info"}>
          Creator gets {pct(d.upfrontBps)} of the raise up front; {pct(10_000 - d.upfrontBps)} goes into the pool
        </Check>
        {d.auction && (
          <Check ok={d.auction.creatorBidWei === 0n ? true : "info"}>
            Creator wallet bid {eth(d.auction.creatorBidWei)} in its own auction (limit {eth(d.auction.creatorBidLimit)}, 5% of the auction)
          </Check>
        )}
        <Check ok={d.creatorHeld === 0n ? true : d.creatorHeld * 20n > d.totalSupply - d.totalBurned ? false : "info"}>
          Creator wallet holds {tokens(d.creatorHeld)} {d.symbol} outside the vault
          {d.creatorHeld > 0n && d.totalSupply > d.totalBurned
            ? ` (${(Number((d.creatorHeld * 1_000_000n) / (d.totalSupply - d.totalBurned)) / 10_000).toFixed(2)}% of supply)`
            : ""}
        </Check>
        {d.fees?.hooked && (
          <Check ok={true}>
            Pool runs VowHook: only Uniswap&apos;s launcher could create it; selling costs {d.fees.sellFeeBps / 100}% right now
          </Check>
        )}
        <Check ok="info">Wallets the creator never used here cannot be checked by anyone</Check>
      </ul>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}

function SalePanel({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const tx = useTx(onDone);
  const w = d.current;
  const now = d.block.timestamp;
  const live = w.end !== 0n && now >= w.start && now < w.end;
  const nextSliceAt = w.lastSlice === 0n ? w.start : w.lastSlice + BigInt(d.plan.sliceGap);
  const canSlice = live && now >= nextSliceAt && w.sold < w.amount;
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold">Creator vault</h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Stat label="Allocation" value={tokens(d.allocation, 0)} />
        <Stat label="In vault now" value={tokens(d.held, 0)} />
        <Stat label="Sold so far" value={tokens(d.totalSold, 0)} />
        <Stat label="Expired unsold" value={tokens(d.totalExpired, 0)} />
        <Stat label="Burned (unsold at launch)" value={tokens(d.totalBurned, 0)} />
        <Stat label="ETH paid to creator" value={eth(d.totalEthToCreator)} />
      </div>
      {w.end !== 0n && (
        <div className="rounded-lg border border-zinc-200 p-4 space-y-2 text-sm">
          <div className="flex flex-wrap gap-6">
            <Stat label={w.emergency ? "Emergency sale" : "Sale window"} value={`${tokens(w.amount, 0)} ${d.symbol}`} />
            <Stat label="Sold" value={tokens(w.sold, 0)} />
            <Stat
              label="Status"
              value={
                now < w.start
                  ? `Starts in ${duration(w.start - now)}`
                  : now < w.end
                    ? `Selling, ends in ${duration(w.end - now)}`
                    : "Ended"
              }
            />
            <Stat label="ETH goes to" value={<span className="mono">{short(w.payTo)}</span>} />
          </div>
          {d.pool && now < w.end && (() => {
            const can = sellableBeforeFloor(d.pool.liquidity, d.pool.sqrtP, w.maxSqrtPriceX96);
            const left = w.amount - w.sold;
            const share = left > 0n ? Number((can * 10_000n) / left) / 100 : 100;
            return (
              <p className="text-xs text-zinc-500">
                At today&apos;s pool depth about {tokens(can < left ? can : left, 0)} {d.symbol} can sell before the{" "}
                {pct(d.plan.floorBps)} price floor stops this window
                {can < left ? ` (${share.toFixed(1)}% of what is left). New buyers raise this.` : " (all of it)."}
              </p>
            );
          })()}
          {live && (
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button className="btn" disabled={!canSlice || tx.busy} onClick={() => tx.send("Sell slice", {
                address: d.vault, abi: vowVaultAbi, functionName: "executeSlice",
              })}>
                Sell next slice and earn the tip
              </button>
              {!canSlice && now < nextSliceAt && (
                <span className="text-xs text-zinc-500">Next slice in {duration(nextSliceAt - now)}</span>
              )}
              <span className="text-xs text-zinc-500">
                Anyone can do this. Tip: {pct(d.plan.tipBps)} of the ETH plus the keeper&apos;s gas at the base fee (at most 5%).
              </span>
            </div>
          )}
          <TxStatus s={tx} />
        </div>
      )}
      {d.vaultEth > 0n && (
        <div className="flex items-center gap-3 text-sm">
          <span className="text-zinc-500">Creator&apos;s launch share waiting in the vault: {eth(d.vaultEth)}</span>
          <button className="btn-ghost" disabled={tx.busy} onClick={() => tx.send("Release", {
            address: d.vault, abi: vowVaultAbi, functionName: "releaseProceeds",
          })}>
            Send to creator
          </button>
        </div>
      )}
    </div>
  );
}

function AuctionPanel({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const a = d.auction!;
  const { address } = useAccount();
  const c = usePublicClient();
  const tx = useTx(onDone);
  const [price, setPrice] = useState("");
  const [amount, setAmount] = useState("0.1");
  const bids = useQuery({
    queryKey: ["bids", a.address, address, d.block.number.toString()],
    enabled: !!c && !!address,
    queryFn: () => myBids(c!, a.address, address!, d.launchBlock),
  });
  const n = d.block.number;
  const live = n >= a.startBlock && n <= a.endBlock;
  const ended = n > a.endBlock;
  const blocksLeft = a.endBlock - n;
  const clearingEth = Number(a.clearingPrice) / 2 ** 96;
  const suggested = (clearingEth * 2).toPrecision(2);
  const steps = BigInt(Math.ceil(Number(price || suggested) * Number(PRICE_UNIT)));
  const maxPrice = a.tickSpacing * steps;
  const tooLow = maxPrice <= a.clearingPrice;

  /// Bids above the final price exit normally; bids at or below it were outbid or partly filled and need checkpoint hints.
  async function settle(b: { id: bigint; price: bigint }) {
    if (!a.graduated || b.price > a.clearingPrice) {
      return tx.send("Settle bid", { address: a.address, abi: ccaAbi, functionName: "exitBid", args: [b.id] });
    }
    let h = await bidHints(c!, a.address, b.price);
    if (h.lastCheckpointed <= a.endBlock) {
      if (!(await tx.send("Checkpoint", { address: a.address, abi: ccaAbi, functionName: "checkpoint" }))) return;
      h = await bidHints(c!, a.address, b.price);
    }
    return tx.send("Settle bid", {
      address: a.address, abi: ccaAbi, functionName: "exitPartiallyFilledBid", args: [b.id, h.lastFull, h.outbid],
    });
  }

  function bid() {
    const value = parseEther(amount);
    tx.send("Bid", {
      address: a.address, abi: ccaAbi, functionName: "submitBid",
      args: [maxPrice, value, address ?? zeroAddress, "0x"], value,
    });
  }

  /// Creates the pool (if nobody has yet), then connects the vault to the pool whose LP NFT the lock holds.
  async function createPool() {
    let id = await findLockedPosition(c!, d.token, a.endBlock);
    if (id === undefined) {
      const ok = await tx.send("Create pool", {
        address: DEP!.lbpStrategy, abi: lbpStrategyAbi, functionName: "migrate", args: [a.address],
      });
      if (!ok) return;
      id = await findLockedPosition(c!, d.token, a.endBlock);
    }
    if (id !== undefined) {
      await tx.send("Connect vault to pool", { address: d.vault, abi: vowVaultAbi, functionName: "bindPool", args: [id] });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold">Uniswap auction</h2>
        <a className="link text-xs" href={`${EXPLORER}/address/${a.address}`} target="_blank" rel="noreferrer">
          contract
        </a>
      </div>
      <p className="text-sm text-zinc-500">
        A Continuous Clearing Auction: everyone pays the same fair price per block, so there is nothing to snipe. Most
        of the raise then seeds a Uniswap v4 pool whose liquidity is locked.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Stat label="Clearing price" value={q96ToEth(a.clearingPrice)} />
        <Stat label="Floor price" value={q96ToEth(a.floorPrice)} />
        <Stat label="Raised" value={eth(a.raised)} />
        <Stat label="For sale" value={`${tokens(a.supply, 0)}`} />
        <Stat
          label="Timing"
          value={
            n < a.startBlock
              ? `Starts in ${a.startBlock - n} blocks`
              : live
                ? `${blocksLeft} blocks left (~${duration(Number(blocksLeft) * 12)})`
                : a.graduated
                  ? "Ended, reached its goal"
                  : "Ended"
          }
        />
      </div>
      {live && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="label">Max price, ETH per token</span>
            <input className="input w-48" placeholder={suggested} value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="label">ETH to spend</span>
            <input className="input w-32" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <button className="btn" disabled={tx.busy || !address || tooLow} onClick={bid}>
            Place bid
          </button>
          {tooLow && <span className="text-xs text-red-600">Max price must be above the clearing price</span>}
        </div>
      )}
      {ended && !d.poolBound && a.graduated && (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={tx.busy || n <= a.endBlock + 1n} onClick={createPool}>
            Create the Uniswap pool
          </button>
          <span className="text-xs text-zinc-500">Anyone can do this once the auction ends.</span>
        </div>
      )}
      {!!bids.data?.length && (
        <div className="space-y-2">
          <div className="label">Your bids</div>
          {bids.data.map((b) => (
            <div key={b.id.toString()} className="flex flex-wrap items-center gap-4 text-sm">
              <span>#{b.id.toString()}</span>
              <span>{eth(b.amount)}</span>
              <span className="text-zinc-500">max {q96ToEth(b.price)}</span>
              {ended && b.exitedBlock === 0n && (
                <button className="btn-ghost" disabled={tx.busy} onClick={() => settle(b)}>
                  {a.graduated ? "Settle bid" : "Take my ETH back"}
                </button>
              )}
              {ended && b.exitedBlock !== 0n && b.tokensFilled > 0n && (
                <button className="btn-ghost" disabled={tx.busy} onClick={() => tx.send("Claim", {
                  address: a.address, abi: ccaAbi, functionName: "claimTokens", args: [b.id],
                })}>
                  Claim {tokens(b.tokensFilled, 0)} {d.symbol}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {ended && a.held > 0n && (a.graduated ? d.poolBound : true) && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-zinc-500">{tokens(a.held, 0)} {d.symbol} still in the auction (unsold or unclaimed).</span>
          <button className="btn-ghost" disabled={tx.busy} onClick={() => tx.send("Burn unsold", {
            address: d.vault, abi: vowVaultAbi, functionName: "sweepAuction", args: [a.address],
          })}>
            Burn unsold tokens
          </button>
        </div>
      )}
      <TxStatus s={tx} />
    </div>
  );
}

function BuyPanel({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const c = usePublicClient();
  const tx = useTx(onDone);
  const [amt, setAmt] = useState("0.01");
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof prepareBuy>> | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function quote() {
    setErr("");
    setPlan(null);
    setBusy(true);
    try {
      setPlan(await prepareBuy(c!, { token: d.token, ethIn: amt }));
    } catch (e) {
      setErr(String((e as Error).message ?? e).split("\n")[0]);
    }
    setBusy(false);
  }
  return (
    <div className="space-y-3 rounded-xl border border-zinc-200 p-4">
      <h2 className="text-sm font-semibold">Buy through Uniswap, after the safety check</h2>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-32" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="ETH" />
        <span className="text-sm text-zinc-500">ETH</span>
        <button className="btn-ghost" disabled={busy} onClick={quote}>{busy ? "Checking..." : "Check and quote"}</button>
        {plan?.ok && (
          <button className="btn" disabled={tx.busy} onClick={() => tx.send("Buy", { abi: routerAbi, ...plan.call })}>
            Buy about {Number(plan.quote.tokensOut).toLocaleString("en-US", { maximumFractionDigits: 0 })} {d.symbol}
          </button>
        )}
      </div>
      {plan && (
        <p className="text-sm text-zinc-600">
          Safety check: <b>{plan.safety.verdict}</b>. {plan.safety.summary}{" "}
          {plan.ok
            ? `At least ${Number(plan.quote.minTokensOut).toLocaleString("en-US", { maximumFractionDigits: 0 })} ${d.symbol} (2% slippage). Quote from Uniswap's V4Quoter on this exact pool; the swap goes through the Uniswap Universal Router.`
            : plan.refused}
        </p>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
      <TxStatus s={tx} />
      <p className="text-xs text-zinc-500">Agents get the same thing from the MCP tool prepare_buy or GET /api/prepare-buy.</p>
    </div>
  );
}

function PoolPanel({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const p = sqrtToEthPerToken(d.sqrtP);
  const tx = useTx(onDone);
  const f = d.fees;
  return (
    <div className="flex flex-wrap items-center gap-6 rounded-xl border border-zinc-200 p-4">
      <Stat label="Pool price" value={p ? `${p.toPrecision(3)} ETH` : "-"} />
      <Stat label="Pool" value={f?.hooked ? "Uniswap v4 with VowHook, liquidity locked" : "Uniswap v4, liquidity locked"} />
      {f?.hooked && <Stat label="Fee now" value={`buy ${f.buyFeeBps / 100}%, sell ${f.sellFeeBps / 100}%`} />}
      {f && (
        <div className="w-full space-y-2 rounded-lg bg-zinc-50 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-6">
            <Stat label="Fees paid to the creator" value={eth(f.ethToCreator)} />
            <Stat label="Fees paid to Vowfi" value={eth(f.ethToTreasury)} />
            <Stat label="Fee tokens burned" value={tokens(f.tokensBurned)} />
            <button className="btn-ghost ml-auto" disabled={tx.busy} onClick={() => tx.send("Collect fees", {
              address: DEP!.liquidityLock, abi: vowLiquidityLockAbi, functionName: "collectFees", args: [f.lpTokenId],
            })}>
              Collect trading fees
            </button>
          </div>
          <p className="text-xs text-zinc-500">
            The pool&apos;s liquidity can never move. Its trading fees can: anyone can collect them; 80% of the ETH goes to the creator
            and 20% to Vowfi, so creators earn from trading instead of selling, and the token side is burned. Selling pays 2% instead
            of 1% while a creator sale is announced or running, so selling just ahead of a known sale costs more.
          </p>
          <TxStatus s={tx} />
        </div>
      )}
      {d.pool && <Stat label="Liquidity" value={d.pool.liquidity.toString()} />}
      {d.pool && (
        <div className="w-full space-y-1 text-xs text-zinc-500">
          <div>
            Pool ID <span className="mono break-all text-zinc-700">{d.pool.poolId}</span>
          </div>
          <div className="flex flex-wrap gap-4">
            <a className="link" href={`https://app.uniswap.org/explore/pools/ethereum_sepolia/${d.pool.poolId}`} target="_blank" rel="noreferrer">
              Pool on Uniswap
            </a>
            <a className="link" href={`${EXPLORER}/token/${d.token}`} target="_blank" rel="noreferrer">Token on Etherscan</a>
            <a className="link" href={`${EXPLORER}/address/${DEP!.poolManager}#events`} target="_blank" rel="noreferrer">
              Uniswap v4 PoolManager
            </a>
            <a className="link" href={`${EXPLORER}/address/${DEP!.liquidityLock}`} target="_blank" rel="noreferrer">
              Locked LP position (NFT held by the lock)
            </a>
          </div>
        </div>
      )}
      <a
        className="btn ml-auto"
        href={`https://app.uniswap.org/swap?chain=sepolia&inputCurrency=ETH&outputCurrency=${d.token}`}
        target="_blank"
        rel="noreferrer"
      >
        Trade on Uniswap
      </a>
    </div>
  );
}

function CreatorPanel({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const { address } = useAccount();
  const tx = useTx(onDone);
  const [amount, setAmount] = useState("");
  const [payTo, setPayTo] = useState("");
  const [cap, setCap] = useState("");
  if (!address || address.toLowerCase() !== d.creator.toLowerCase()) return null;

  const now = d.block.timestamp;
  const windowOpen = d.current.end !== 0n && now < d.current.end;
  const nextAt = d.nextNormalAnnounceAt;
  const waiting = nextAt > now;
  const payToArg = (payTo.trim() || zeroAddress) as Address;
  const payToOk = !payTo.trim() || isAddress(payTo.trim());

  const announce = (emergency: boolean) =>
    tx.send(emergency ? "Emergency sale" : "Announce sale", {
      address: d.vault, abi: vowVaultAbi, functionName: emergency ? "announceEmergency" : "announceSale",
      args: [parseUnits(amount || "0", 18), payToArg],
    });

  return (
    <div className="space-y-4 rounded-xl border border-blue-100 bg-blue-50/40 p-4">
      <h2 className="text-sm font-semibold">Creator controls</h2>
      {!d.poolBound ? (
        <p className="text-sm text-zinc-500">You can announce sales once the auction ends and the pool exists.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-zinc-500">
            Available for the next window: <b>{tokens(d.normalAllowance, 0)}</b> {d.symbol}.
            {waiting && ` Next window can be announced in ${duration(nextAt - now)}.`}
            {windowOpen && " A window is open now."}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="label">Amount ({d.symbol})</span>
              <div className="flex gap-2">
                <input className="input w-44" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <button className="btn-ghost" onClick={() => setAmount((Number(d.normalAllowance) / 1e18).toString())}>
                  Max
                </button>
              </div>
            </label>
            <label className="space-y-1 grow">
              <span className="label">Pay ETH to (optional, defaults to your wallet)</span>
              <input className="input" placeholder="0x..." value={payTo} onChange={(e) => setPayTo(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <button className="btn" disabled={tx.busy || !amount || !payToOk || windowOpen || waiting} onClick={() => announce(false)}>
              Announce sale ({duration(d.plan.notice)} notice)
            </button>
            <button className="btn-ghost" disabled={tx.busy || !amount || !payToOk || windowOpen} onClick={() => announce(true)}>
              Emergency sale (max {tokens(d.emergencyAllowance, 0)}, {duration(d.plan.emergencyNotice)} notice)
            </button>
          </div>
          <p className="text-xs text-zinc-500">
            The payout address is public and fixed for this window. Sale ETH can then move to a private balance (planned:
            Fairblock confidential USDC).
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3 border-t border-zinc-200 pt-4">
        <label className="space-y-1">
          <span className="label">New cap, % per window</span>
          <input className="input w-32" placeholder={String(d.plan.capBps / 100)} value={cap} onChange={(e) => setCap(e.target.value)} />
        </label>
        <button className="btn-ghost" disabled={tx.busy || !cap} onClick={() => tx.send("Tighten", {
          address: d.vault, abi: vowVaultAbi, functionName: "tightenCap", args: [Math.round(Number(cap) * 100)],
        })}>
          Tighten now
        </button>
        <button className="btn-ghost" disabled={tx.busy || !cap} onClick={() => tx.send("Request loosen", {
          address: d.vault, abi: vowVaultAbi, functionName: "requestLoosenCap", args: [Math.round(Number(cap) * 100)],
        })}>
          Loosen after {duration(d.plan.loosenDelay)} (max {pct(d.maxCapBps)})
        </button>
        {d.pendingCapBps > 0 && now >= d.pendingCapAt && (
          <button className="btn-ghost" disabled={tx.busy} onClick={() => tx.send("Apply", {
            address: d.vault, abi: vowVaultAbi, functionName: "applyLoosenCap",
          })}>
            Apply {pct(d.pendingCapBps)}
          </button>
        )}
      </div>
      <TxStatus s={tx} />
    </div>
  );
}

function History({ d }: { d: TokenData }) {
  const rows = [
    ...d.history.announced.map((e) => ({
      block: e.blockNumber, key: `${e.transactionHash}-a`, tx: e.transactionHash,
      text: `${e.args.emergency ? "Emergency sale" : "Sale"} #${e.args.windowId} announced: ${tokens(e.args.amount, 0)} ${d.symbol}, ETH to ${short(e.args.payTo)}`,
    })),
    ...d.history.slices.map((e) => ({
      block: e.blockNumber, key: `${e.transactionHash}-s`, tx: e.transactionHash,
      text: `Slice sold: ${tokens(e.args.tokensSold, 0)} ${d.symbol} for ${eth(e.args.ethToCreator)} to ${short(e.args.payTo)}, keeper ${short(e.args.keeper)} tipped ${eth(e.args.tip, 6)}`,
    })),
    ...d.history.expired.map((e) => ({
      block: e.blockNumber, key: `${e.transactionHash}-x`, tx: e.transactionHash,
      text: `Window #${e.args.windowId} closed: ${tokens(e.args.unsold, 0)} unsold tokens expired`,
    })),
  ].sort((x, y) => Number(y.block - x.block));
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold">Sale history</h2>
      {!rows.length && <p className="text-sm text-zinc-500">No sales yet.</p>}
      {rows.map((r) => (
        <div key={r.key} className="flex gap-3 text-sm">
          <span className="text-zinc-400 mono">#{r.block.toString()}</span>
          <span>{r.text}</span>
          <a className="link text-xs ml-auto" href={`${EXPLORER}/tx/${r.tx}`} target="_blank" rel="noreferrer">
            tx
          </a>
        </div>
      ))}
    </div>
  );
}

function HoldersPanel({ d }: { d: TokenData }) {
  const c = usePublicClient();
  const q = useQuery({
    queryKey: ["holders", d.token, d.block.number.toString()],
    enabled: !!c,
    queryFn: () => loadHolders(c!, {
      token: d.token, launchBlock: d.launchBlock, totalSupply: d.totalSupply, vault: d.vault, creator: d.creator,
      auction: d.auction?.address, payTo: d.history.announced.map((e) => e.args.payTo as Address),
    }),
  });
  if (!q.data) return <p className="text-sm text-zinc-500">{q.error ? String(q.error) : "Reading every transfer since launch..."}</p>;
  const h = q.data;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-6 text-sm">
        <Stat label="Total supply" value={tokens(d.totalSupply, 0)} />
        <Stat label="Burned" value={tokens(h.burned, 0)} />
        <Stat label="Circulating" value={tokens(h.circulating, 0)} />
        <Stat label="Wallets holding" value={h.walletCount} />
        <Stat label="Largest wallet" value={`${h.topWalletPctOfCirculating}% of circulating`} />
      </div>
      <p className="text-xs text-zinc-500">
        Built from every transfer since launch. It is an open market: anyone can hold any amount. Contracts are labelled;
        everything else is a wallet.
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-zinc-500">
            <th className="py-1.5 font-normal">#</th><th className="font-normal">Holder</th>
            <th className="text-right font-normal">Balance</th><th className="text-right font-normal">% of supply</th>
          </tr>
        </thead>
        <tbody>
          {h.holders.slice(0, 25).map((x, i) => (
            <tr key={x.address} className="border-t border-zinc-100">
              <td className="py-1.5 text-zinc-400">{i + 1}</td>
              <td>
                <Addr a={x.address} />
                {x.label && (
                  <span className={`ml-2 tag ${x.kind === "creator" ? "bg-amber-50 text-amber-700" : x.kind === "burn" ? "bg-zinc-100 text-zinc-500" : "bg-blue-50 text-blue-700"}`}>
                    {x.label}
                  </span>
                )}
              </td>
              <td className="text-right">{tokens(x.balance, 0)}</td>
              <td className="text-right font-medium">{x.pct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EnsPanel({ d }: { d: TokenData }) {
  const tx = useTx();
  if (!d.ens) return null;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold">ENS records</h2>
        <span className="text-blue-600 text-sm">{d.ensName}</span>
        <a className="link text-xs" href={`https://sepolia.app.ens.domains/${d.ensName}`} target="_blank" rel="noreferrer">
          open in ENS
        </a>
      </div>
      <p className="text-xs text-zinc-500">
        Only the vault can write the vow.* records. Agents can read the plan from the name alone.
      </p>
      <dl className="space-y-1.5 text-sm">
        {Object.entries(d.ens.records).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[110px_1fr] gap-3">
            <dt className="mono text-zinc-500">{k}</dt>
            <dd className="mono break-all">{v || "-"}</dd>
          </div>
        ))}
      </dl>
      <button className="btn-ghost" disabled={tx.busy} onClick={() => tx.send("Refresh ENS", {
        address: d.vault, abi: vowVaultAbi, functionName: "publish",
      })}>
        Refresh records
      </button>
      <TxStatus s={tx} />
      <p className="text-xs text-zinc-400">
        <Link href="/agents" className="link">How agents use this</Link>
      </p>
    </div>
  );
}
