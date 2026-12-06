"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type Address, isAddress, parseUnits, zeroAddress } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { vowVaultAbi } from "@/lib/abis";
import { ccaAbi, lbpStrategyAbi, MIGRATE_GAS } from "@/lib/abis-extra";
import { DEP, EXPLORER } from "@/lib/config";
import { compact, duration, pct, short, tokens } from "@/lib/format";
import { money, parseQuote, poolPrice, q96Price, q96ToNumber, stepsPerUnit } from "@/lib/pairs";
import { permit2Steps } from "@/lib/permit2";
import { loadHolders } from "@/lib/holders";
import { type Stage, type Summary, type TokenData, bidHints, findLockedPosition, loadToken, myBids, maxPerPiece, stageOf } from "@/lib/vow";
import { Avatar, Bar, hueFor, StageTag, WindowCountdown } from "./ui";
import { useTx } from "@/lib/useTx";
import { prepareBuy, routerAbi } from "@/lib/buy";
import { vowLiquidityLockAbi } from "@/lib/abis";
import { TxStatus } from "./TxStatus";
import { PlanTable } from "./PlanTable";
import { rulesProof } from "@/lib/proof";
import { type Profile, PROFILE_KEYS } from "@/lib/vow";
import { hasProfile, imageUrl, linkUrl, socials, validateProfile } from "@/lib/profile";
import { encodeFunctionData, parseAbi } from "viem";

export function TokenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return <TokenDetail token={token} />;
}

type Tab = "actions" | "plan" | "sales" | "tests" | "ens" | "holders";

/// Name, symbol and stage from the launches list the explore page already loaded, so the header paints at once
/// while the full token read (which can take a while on a public RPC) finishes.
function useCachedSummary(token: string): Summary | undefined {
  const qc = useQueryClient();
  const data = qc.getQueryData<{ items: Summary[] }>(["launches", DEP?.factory]);
  return data?.items.find((t) => t.token.toLowerCase() === token.toLowerCase());
}

function Crumbs({ token }: { token: string }) {
  return (
    <div className="mb-5 flex items-center justify-between gap-3 text-sm">
      <Link href="/app" className="inline-flex items-center gap-1.5 text-mute hover:text-ink">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m15 18-6-6 6-6" /></svg>
        All launches
      </Link>
      <a href={`${EXPLORER}/token/${token}`} target="_blank" rel="noreferrer" className="rounded-lg px-2.5 py-1.5 text-mute hover:bg-line-soft hover:text-ink">
        View on Etherscan
      </a>
    </div>
  );
}

function Hero({ name, symbol, ens, stage, pair, note, pic, children }: {
  name: string; symbol: string; ens?: string; stage?: Stage; pair?: string; note?: string; pic?: string | null; children?: React.ReactNode;
}) {
  const [a, b] = hueFor(symbol);
  return (
    <section className="relative overflow-hidden rounded-3xl border border-line bg-panel">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-36" style={{ background: `linear-gradient(115deg, ${a}38, ${b}12 55%, transparent)` }} aria-hidden />
      <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full opacity-30 blur-3xl" style={{ background: a }} aria-hidden />
      <div className="relative px-5 pb-6 pt-8 sm:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="w-fit rounded-full bg-panel p-1.5 shadow-sm ring-1 ring-line">
            <SafeImage src={pic ?? null} className="h-16 w-16 rounded-full object-cover" fallback={<Avatar symbol={symbol} size={64} />} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="display text-3xl font-semibold sm:text-4xl">
              {name} <span className="font-normal text-faint">${symbol}</span>
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              {stage && <StageTag stage={stage} />}
              {ens && <span className="rounded-md bg-paper px-2 py-1 font-medium text-ink-2">{ens}</span>}
              {pair && <span className="rounded-md bg-paper px-2 py-1 text-ink-2">{pair}</span>}
              {note && <span className="text-mute">{note}</span>}
            </div>
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-paper/80 px-4 py-3.5">
      <div className="text-xs text-mute">{label}</div>
      <div className="display mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{value}</div>
      {sub && <div className="mt-1 text-xs text-faint">{sub}</div>}
    </div>
  );
}

export function TokenDetail({ token }: { token: string; onClose?: () => void }) {
  const c = usePublicClient();
  const [tab, setTab] = useState<Tab>("actions");
  const cached = useCachedSummary(token);
  const q = useQuery({
    queryKey: ["token", token],
    enabled: !!c && !!DEP && isAddress(token),
    refetchInterval: 6_000,
    queryFn: () => loadToken(c!, token as Address),
  });

  if (!isAddress(token))
    return (
      <div className="mx-auto max-w-3xl">
        <Crumbs token={token} />
        <div className="rounded-2xl border border-line bg-panel p-6 text-sm">
          <p className="font-medium">That isn&apos;t a token address.</p>
          <Link href="/app" className="link mt-3 inline-block">See Vowfi launches</Link>
        </div>
      </div>
    );
  if (q.isLoading)
    return (
      <div className="mx-auto max-w-6xl">
        <Crumbs token={token} />
        {cached ? (
          <Hero name={cached.name} symbol={cached.symbol} ens={cached.ens} stage={cached.stage} pair={`${cached.symbol}/${cached.quote.symbol}`}>
            <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Creator share" value={tokens(cached.allocation, 0)} />
              <Tile label="Still in the vault" value={tokens(cached.held, 0)} />
              <Tile label="Sold so far" value={tokens(cached.totalSold, 0)} />
              <Tile label="Selling plan" value={`${pct(cached.plan.capBps)} / ${duration(cached.plan.period)}`} sub={`${duration(cached.plan.notice)} notice`} />
            </div>
          </Hero>
        ) : (
          <div className="rounded-3xl border border-line bg-panel p-8"><TokenSkeleton /></div>
        )}
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="skeleton h-80 rounded-2xl" />
          <div className="skeleton h-80 rounded-2xl" />
        </div>
        <p className="mt-4 text-xs text-faint">Reading the vault, plan, pool and history from Sepolia. Public RPCs can take a few seconds.</p>
      </div>
    );
  if (q.error)
    return (
      <div className="mx-auto max-w-3xl">
        <Crumbs token={token} />
        <div className="rounded-2xl border border-danger/20 bg-[#fbecec] p-5 text-sm">
          <p className="font-medium text-danger">Couldn&apos;t read this token from Sepolia.</p>
          <p className="mt-1 break-words text-ink-2">{String(q.error)}</p>
          <button onClick={() => void q.refetch()} className="btn-ghost mt-3">Try again</button>
        </div>
      </div>
    );
  if (!q.data)
    return (
      <div className="mx-auto max-w-3xl">
        <Crumbs token={token} />
        <div className="rounded-2xl border border-line bg-panel p-6 text-sm">
          <p className="font-medium">This token wasn&apos;t launched with Vowfi.</p>
          <p className="mt-1 text-mute">The factory has no vault for it, so there is no selling plan to check.</p>
          <Link href="/app" className="link mt-3 inline-block">See Vowfi launches</Link>
        </div>
      </div>
    );
  const d = q.data;
  const refresh = () => void q.refetch();
  const sales = d.history.announced.length + d.history.slices.length + d.history.closed.length;
  const stg = stageOf(d.poolBound, d.current, d.block.timestamp);
  const soldShare = Number(d.allocation) ? Number(d.totalSold) / Number(d.allocation) : 0;

  return (
    <div className="mx-auto max-w-6xl">
      <Crumbs token={token} />
      <Hero name={d.name} symbol={d.symbol} ens={d.ensName} stage={stg} pair={`${d.symbol}/${d.quote.symbol}`} note={stageText(d)}
        pic={d.profile ? imageUrl(d.profile.avatar) : null}>
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Creator share" value={tokens(d.allocation, 0)} sub={`${d.symbol}, locked in the vault`} />
          <Tile label="Still in the vault" value={tokens(d.held, 0)} sub={`${tokens(d.totalBurned, 0)} unsold burned at launch`} />
          <Tile label="Sold so far" value={`${(soldShare * 100).toFixed(1)}%`} sub={<span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-line"><span className="block h-full rounded-full bg-vow" style={{ width: `${Math.min(100, soldShare * 100)}%` }} /></span>} />
          <Tile label="Selling plan" value={`${pct(d.plan.capBps)} / ${duration(d.plan.period)}`} sub={`${duration(d.plan.notice)} notice, ${duration(d.plan.window)} sale`} />
        </div>
        {d.current.end !== 0n && (stg === "announced" || stg === "selling") && (
          <div className={`mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-4 py-3 text-sm ${stg === "selling" ? "bg-vow-soft text-vow-deep" : "bg-notice-soft text-[#8a5a0b]"}`}>
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${stg === "selling" ? "bg-vow" : "bg-notice"}`} />
              <span className={`relative inline-flex h-2 w-2 rounded-full ${stg === "selling" ? "bg-vow" : "bg-notice"}`} />
            </span>
            <span className="font-medium">{stg === "selling" ? "Creator sale running" : "Creator sale announced"}</span>
            <span>{tokens(d.current.amount, 0)} {d.symbol}, {tokens(d.current.sold, 0)} sold</span>
            <WindowCountdown start={d.current.start} end={d.current.end} className="ml-auto" />
          </div>
        )}
      </Hero>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="min-w-0">
          <ProjectCard d={d} onSaved={refresh} />

          <div className="mt-2 -mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="tablist" aria-label="Token sections">
            {([
              ["actions", "Trade & act"],
              ["plan", "Plan"],
              ["sales", "Sales"],
              ["tests", "Tests"],
              ["holders", "Holders"],
              ["ens", "ENS"],
            ] as [Tab, string][]).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} role="tab" aria-selected={tab === k}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm transition-colors ${
                  tab === k ? "bg-ink font-medium text-white shadow-sm" : "text-mute hover:bg-line-soft hover:text-ink"}`}>
                {l}
                {k === "sales" && <span className={`rounded-full px-1.5 text-xs tabular-nums ${tab === k ? "bg-white/15 text-white" : "bg-line-soft text-faint"}`}>{sales}</span>}
              </button>
            ))}
          </div>

          <div className="mt-4 rounded-2xl border border-line bg-panel p-5 sm:p-6">
            {tab === "actions" && (
              <div className="space-y-8">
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
                  <p className="text-sm text-[#8a5a0b]">
                    The creator asked to loosen the cap to {pct(d.pendingCapBps)}. It can apply after{" "}
                    {new Date(Number(d.pendingCapAt) * 1000).toLocaleString()}.
                  </p>
                )}
              </div>
            )}
            {tab === "sales" && <History d={d} />}
            {tab === "tests" && <RulesProof d={d} />}
            {tab === "ens" && <EnsPanel d={d} />}
            {tab === "holders" && <HoldersPanel d={d} />}
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24">
          <SafetyCard d={d} onTests={() => setTab("tests")} />
          <div className="rounded-2xl border border-line bg-panel p-5 text-sm">
            <div className="mb-3 font-medium">On chain</div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5">
              <dt className="text-mute">Creator</dt><dd className="text-right"><Addr a={d.creator} /></dd>
              <dt className="text-mute">Vault</dt><dd className="text-right"><Addr a={d.vault} /></dd>
              <dt className="text-mute">Token</dt><dd className="text-right"><Addr a={d.token} /></dd>
              <dt className="text-mute">Launched</dt><dd className="text-right tabular-nums text-ink-2">block {d.launchBlock.toString()}</dd>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Addr({ a }: { a: string }) {
  return (
    <a className="mono text-ink-2 hover:text-vow" href={`${EXPLORER}/address/${a}`} target="_blank" rel="noreferrer">
      {short(a)}
    </a>
  );
}

function stageText(d: TokenData) {
  const a = d.auction;
  if (!d.poolBound && a) {
    if (d.block.number < a.startBlock) return "auction starts soon";
    if (d.block.number <= a.endBlock) return `${a.endBlock - d.block.number} blocks left in the auction`;
    if (!a.graduated) return `auction missed its minimum: bidders can take their ${d.quote.symbol} back`;
    return "auction ended, pool not created yet";
  }
  return d.poolBound ? "Uniswap v4 pool, liquidity locked" : "";
}

function TokenSkeleton() {
  return (
    <div aria-busy="true" aria-label="Reading the token from the chain">
      <div className="flex items-center gap-3">
        <span className="skeleton h-10 w-10 rounded-full" />
        <span className="skeleton h-7 w-56" />
      </div>
      <div className="mt-6 grid grid-cols-[150px_minmax(0,1fr)] gap-y-4">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="contents">
            <span className="skeleton h-3.5 w-24" />
            <span className="skeleton h-3.5" style={{ width: `${40 + ((i * 17) % 45)}%` }} />
          </div>
        ))}
      </div>
      <div className="skeleton mt-6 h-40 w-full rounded-xl" />
      <p className="mt-4 text-xs text-faint">Reading the vault, plan and pool from Sepolia.</p>
    </div>
  );
}

function Check({ ok, children }: { ok: boolean | "info"; children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5 text-sm">
      <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] text-white ${
        ok === "info" ? "bg-faint" : ok ? "bg-trade" : "bg-danger"}`}>
        {ok === "info" ? "i" : ok ? "\u2713" : "!"}
      </span>
      <span className="text-ink-2">{children}</span>
    </li>
  );
}

function SafetyCard({ d, onTests }: { d: TokenData; onTests: () => void }) {
  const within = d.plan.capBps <= d.limits.capBps && d.plan.notice >= d.limits.notice;
  return (
    <div className="rounded-2xl border border-line bg-panel p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Rules check</span>
        <span className="text-xs text-mute">read from the chain, block {d.block.number.toString()}</span>
      </div>
      <ul className="space-y-1.5">
        <Check ok={d.genuine}>Vault deployed by the Vowfi factory for this token</Check>
        <Check ok={true}>Vault has no owner, no withdraw and no upgrade function</Check>
        <Check ok={within}>Plan is within the factory's limits</Check>
        <Check ok={true}>Pool LP position is locked: no withdraw, only fee collection</Check>
        <Check ok={d.held <= d.allocation - d.totalSold}>
          Vault holds only the creator share ({tokens(d.held, 0)} {d.symbol}); {tokens(d.totalBurned, 0)} unsold tokens burned
        </Check>
        <Check ok={d.upfrontBps === 0 ? true : "info"}>
          Creator gets {pct(d.upfrontBps)} of the raise up front; {pct(10_000 - d.upfrontBps)} goes into the pool
        </Check>
        {d.auction && (
          <Check ok={d.auction.creatorBidWei === 0n ? true : "info"}>
            Creator wallet bid {money(d.auction.creatorBidWei, d.quote)} in its own auction (limit {money(d.auction.creatorBidLimit, d.quote)}, 5% of the auction)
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
        <Check ok="info">
          Want proof? The{" "}
          <button onClick={onTests} className="text-vow hover:underline">Tests tab</button>{" "}
          tries five ways to break the plan, live against the contracts
        </Check>
      </ul>
    </div>
  );
}

/// Live proof: the page asks the chain what happens if the creator tries to break the plan (simulated calls, nothing sent).
function RulesProof({ d }: { d: TokenData }) {
  const client = usePublicClient();
  const q = useQuery({
    queryKey: ["proof", d.vault, d.block.number.toString()],
    enabled: !!client,
    placeholderData: (prev) => prev, // keep the list (and any open test) while the next block's answer loads
    queryFn: () => rulesProof(client!, {
      vault: d.vault, token: d.token, creator: d.creator, symbol: d.symbol, held: d.held, maxCapBps: Number(d.maxCapBps),
    }),
  });
  const rejected = q.data?.filter((a) => a.result === "rejected").length ?? 0;
  return (
    <div className="rounded-xl bg-paper p-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Five live enforcement tests</span>
        {q.data && (
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${rejected === q.data.length ? "bg-red-600 text-white" : "bg-amber-100 text-amber-800"}`}>
            {rejected} of {q.data.length} rejected
          </span>
        )}
      </div>
      <p className="mb-2.5 text-xs text-mute">
        The creator tries to break the plan; the contracts refuse. Simulated live on Sepolia, nothing is sent. Tap a test for details.
      </p>
      {q.isLoading && <p className="text-sm text-mute">Asking the contracts...</p>}
      {q.error && <p className="text-sm text-mute">Could not reach the chain right now. Try again in a moment.</p>}
      <ul className="divide-y divide-line">
        {q.data?.map((a) => (
          <li key={a.title}>
            <details className="group py-1.5">
              <summary className="flex cursor-pointer list-none items-center gap-2.5 text-sm [&::-webkit-details-marker]:hidden">
                <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white ${a.result === "rejected" ? "bg-red-500" : "bg-amber-500"}`}>
                  {a.result === "rejected" ? "×" : "!"}
                </span>
                <span className="min-w-0 flex-1 text-ink-2">{a.title}</span>
                <span className={`mono shrink-0 text-xs ${a.result === "rejected" ? "text-danger" : "text-amber-700"}`}>
                  {a.result === "rejected" ? a.error : "allowed"}
                </span>
                <span className="shrink-0 text-xs text-faint transition group-open:rotate-90">&rsaquo;</span>
              </summary>
              <div className="mt-1.5 mb-1 ml-6.5 space-y-1 text-xs">
                <div className="mono break-all text-faint">{a.call}</div>
                {a.meaning && <div className="text-ink-2">{a.meaning}</div>}
                {a.evidence && <div className="text-mute">{a.evidence}</div>}
              </div>
            </details>
          </li>
        ))}
      </ul>
      {q.data && (
        <p className="mt-2.5 text-xs text-faint">
          These five rules hold; this is not proof that no other attack exists. Run them yourself:{" "}
          <span className="mono break-all">node scripts/rules-proof.mjs {d.ensName || d.token}</span>
        </p>
      )}
    </div>
  );
}

/// A creator-supplied picture: shown only if it loads, otherwise the fallback (never a broken image).
function SafeImage({ src, className, fallback }: { src: string | null; className: string; fallback: React.ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" referrerPolicy="no-referrer" className={className} onError={() => setFailed(src)} />;
}

const profileResolverAbi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function multicall(bytes[] data) returns (bytes[])",
]);

/// The creator's own project details (ENS profile records on the token's name), shown before anyone buys.
/// Written only by the creator's wallet; Vowfi does not check them.
function ProjectCard({ d, onSaved }: { d: TokenData; onSaved: () => void }) {
  const { address } = useAccount();
  const [editing, setEditing] = useState(false);
  const isCreator = !!address && address.toLowerCase() === d.creator.toLowerCase();
  if (!d.profile || !d.ens) return null;
  const p = d.profile;
  const pic = imageUrl(p.avatar);
  const link = linkUrl(p.url);
  const social = socials(p);
  const empty = !hasProfile(p);
  if (empty && !isCreator) {
    return <p className="mt-4 text-xs text-faint">The creator has not added project details yet.</p>;
  }
  return (
    <div className="mt-4 rounded-xl border border-line p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-semibold">About this project</span>
        <span className="text-xs text-faint">written by the creator, not checked by Vowfi</span>
      </div>
      {empty ? (
        <p className="text-sm text-mute">No project details yet. Buyers see this before they buy.</p>
      ) : (
        <div className="flex gap-4">
          <SafeImage src={pic} className="h-20 w-20 shrink-0 rounded-lg object-cover" fallback={null} />
          <div className="min-w-0 space-y-1.5 text-sm">
            {p.description && <p className="whitespace-pre-line break-words text-ink-2">{p.description}</p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {link && <a className="link" href={link} target="_blank" rel="noopener noreferrer nofollow">{new URL(link).host}</a>}
              {social.map((s) => <a key={s.href} className="link" href={s.href} target="_blank" rel="noopener noreferrer nofollow">{s.label}</a>)}
            </div>
          </div>
        </div>
      )}
      {isCreator && !editing && (
        <button className="btn-ghost mt-3" onClick={() => setEditing(true)}>{empty ? "Add project details" : "Edit project details"}</button>
      )}
      {isCreator && editing && <ProfileEditor d={d} onDone={() => { setEditing(false); onSaved(); }} />}
    </div>
  );
}

const PROFILE_LABELS: Record<(typeof PROFILE_KEYS)[number], string> = {
  avatar: "Picture link (https:// or ipfs://)",
  description: "Description",
  url: "Project link (https://)",
  "com.twitter": "X handle",
  "xyz.farcaster": "Farcaster handle",
};

function ProfileEditor({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const [form, setForm] = useState<Profile>({ ...d.profile! });
  const [err, setErr] = useState<string | null>(null);
  const tx = useTx(onDone);
  const changed = PROFILE_KEYS.filter((k) => form[k].trim() !== d.profile![k]);
  function save() {
    const v = validateProfile(form);
    setErr(v);
    if (v || !changed.length) return;
    const calls = changed.map((k) => encodeFunctionData({ abi: profileResolverAbi, functionName: "setText", args: [d.ensNameRaw, k, form[k].trim()] }));
    void tx.send("Save project details", { address: d.ens!.resolver, abi: profileResolverAbi, functionName: "multicall", args: [calls] });
  }
  return (
    <div className="mt-3 space-y-2">
      {PROFILE_KEYS.map((k) => (
        <label key={k} className="block text-xs text-mute">
          {PROFILE_LABELS[k]}
          {k === "description" ? (
            <textarea className="input mt-1 w-full" rows={3} maxLength={500} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
          ) : (
            <input className="input mt-1 w-full" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
          )}
        </label>
      ))}
      <p className="text-xs text-faint">Saved on {d.ensName} in one transaction from your wallet. Only you can change these; the selling plan records stay vault-only.</p>
      {err && <p className="text-xs text-danger">{err}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={tx.busy || !changed.length} onClick={save}>Save {changed.length ? `(${changed.length})` : ""}</button>
        <button className="btn-ghost" disabled={tx.busy} onClick={onDone}>Cancel</button>
      </div>
      <TxStatus s={tx} />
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
  const canSlice = live && now >= nextSliceAt && w.sold < w.amount && d.sellableNow > 0n;
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold">Creator vault</h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Stat label="Creator share" value={tokens(d.allocation, 0)} />
        <Stat label="In vault now" value={tokens(d.held, 0)} />
        <Stat label="Sold so far" value={tokens(d.totalSold, 0)} />
        <Stat label="Carried over to next sale" value={tokens(d.carryOver, 0)} />
        <Stat label="Burned (unsold at launch)" value={tokens(d.totalBurned, 0)} />
        <Stat label={`${d.quote.symbol} paid to creator`} value={money(d.totalEthToCreator, d.quote)} />
      </div>
      {w.end !== 0n && (
        <div className="rounded-lg border border-line p-4 space-y-2 text-sm">
          <div className="flex flex-wrap gap-6">
            <Stat label="Sale" value={`${tokens(w.amount, 0)} ${d.symbol}`} />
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
            <Stat label={`${d.quote.symbol} goes to`} value={<span className="mono">{short(w.payTo)}</span>} />
          </div>
          {now < w.end && (() => {
            const length = w.end - w.start;
            const perHour = length > 0n ? (w.amount * 3600n) / length : 0n;
            const piece = d.pool ? maxPerPiece(d.pool.liquidity, d.pool.sqrtP, d.plan.impactBps, d.tokenIs0) : null;
            return (
              <p className="text-xs text-mute">
                Sold evenly over {duration(length)}: about {tokens(perHour, 0)} {d.symbol} per hour, never ahead of
                that pace. Each piece moves the price at most {pct(d.plan.impactBps)}
                {piece !== null ? ` (about ${tokens(piece, 0)} ${d.symbol} per piece at today's depth)` : ""}. What does
                not sell carries over to the creator&apos;s next sale.
                {live && ` Due now: ${tokens(d.sellableNow, 0)} ${d.symbol}.`}
              </p>
            );
          })()}
          {live && (
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button className="btn" disabled={!canSlice || tx.busy} onClick={() => tx.send("Sell slice", {
                address: d.vault, abi: vowVaultAbi, functionName: "executeSlice",
              })}>
                Sell the next piece and earn the tip
              </button>
              {!canSlice && now < nextSliceAt && (
                <span className="text-xs text-mute">Next piece in {duration(nextSliceAt - now)}</span>
              )}
              <span className="text-xs text-mute">
                Anyone can do this. Tip: {pct(d.plan.tipBps)} of the {d.quote.symbol} plus the keeper&apos;s gas{d.quote.native ? " at the base fee" : " (a fixed 0.50)"} (at most 5%).
              </span>
            </div>
          )}
          <TxStatus s={tx} />
        </div>
      )}
      {d.vaultEth > 0n && (
        <div className="flex items-center gap-3 text-sm">
          <span className="text-mute">Creator&apos;s launch share waiting in the vault: {money(d.vaultEth, d.quote)}</span>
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
  const q = d.quote;
  const clearing = q96ToNumber(a.clearingPrice, q);
  const suggested = (clearing * 2).toPrecision(2);
  const steps = BigInt(Math.ceil(Number(price || suggested) * Number(stepsPerUnit(q))));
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

  async function bid() {
    const value = parseQuote(amount, q);
    if (!q.native) {
      // Stablecoin auctions take the bid through Permit2: approve once, then bid with no ETH attached.
      for (const s of await permit2Steps(c!, q.address, q.symbol, a.address, value, address)) {
        if (!(await tx.send(s.label, s))) return;
      }
    }
    tx.send("Bid", {
      address: a.address, abi: ccaAbi, functionName: "submitBid",
      args: [maxPrice, value, address ?? zeroAddress, "0x"], value: q.native ? value : 0n,
    });
  }

  /// Creates the pool (if nobody has yet), then connects the vault to the pool whose LP NFT the lock holds.
  async function createPool() {
    let id = await findLockedPosition(c!, d.token, a.endBlock);
    if (id === undefined) {
      // Uniswap's strategy catches a failed pool creation and returns the funds instead, so a low gas limit
      // ends the launch without a pool. Always send enough.
      const ok = await tx.send("Create pool", {
        address: DEP!.lbpStrategy, abi: lbpStrategyAbi, functionName: "migrate", args: [a.address],
      }, MIGRATE_GAS);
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
      <p className="text-sm text-mute">
        A Continuous Clearing Auction: everyone pays the same clearing price per block, which reduces first-mover and timing advantages. Most
        of the raise then seeds a Uniswap v4 pool whose liquidity is locked.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Stat label="Clearing price" value={q96Price(a.clearingPrice, q)} />
        <Stat label="Floor price" value={q96Price(a.floorPrice, q)} />
        <Stat label="Raised" value={money(a.raised, q)} />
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
            <span className="label">Max price, {q.symbol} per token</span>
            <input className="input w-48" placeholder={suggested} value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="label">{q.symbol} to spend</span>
            <input className="input w-32" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <button className="btn" disabled={tx.busy || !address || tooLow} onClick={bid}>
            Place bid
          </button>
          {tooLow && <span className="text-xs text-danger">Max price must be above the clearing price</span>}
        </div>
      )}
      {ended && !d.poolBound && a.graduated && (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={tx.busy || n <= a.endBlock + 1n} onClick={createPool}>
            Create the Uniswap pool
          </button>
          <span className="text-xs text-mute">Anyone can do this once the auction ends.</span>
        </div>
      )}
      {!!bids.data?.length && (
        <div className="space-y-2">
          <div className="label">Your bids</div>
          {bids.data.map((b) => (
            <div key={b.id.toString()} className="flex flex-wrap items-center gap-4 text-sm">
              <span>#{b.id.toString()}</span>
              <span>{money(b.amount, q)}</span>
              <span className="text-mute">max {q96Price(b.price, q)}</span>
              {ended && b.exitedBlock === 0n && (
                <button className="btn-ghost" disabled={tx.busy} onClick={() => settle(b)}>
                  {a.graduated ? "Settle bid" : `Take my ${q.symbol} back`}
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
      {ended && a.held > 0n && (
        <p className="text-sm text-mute">
          {tokens(a.held, 0)} {d.symbol} still in the auction (unsold or unclaimed). Unsold tokens are burned when the pool is
          bound, and the creator keeps only the same share of their allocation as the share of the auction that sold.
        </p>
      )}
      <TxStatus s={tx} />
    </div>
  );
}

function BuyPanel({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const c = usePublicClient();
  const tx = useTx(onDone);
  const q = d.quote;
  const { address } = useAccount();
  const [amt, setAmt] = useState(q.native ? "0.01" : "25");
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof prepareBuy>> | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function quote() {
    setErr("");
    setPlan(null);
    setBusy(true);
    try {
      setPlan(await prepareBuy(c!, { token: d.token, amountIn: amt, buyer: address }));
    } catch (e) {
      setErr(String((e as Error).message ?? e).split("\n")[0]);
    }
    setBusy(false);
  }
  return (
    <div className="space-y-3 rounded-xl border border-line p-4">
      <h2 className="text-sm font-semibold">Buy through Uniswap, after the Vowfi check</h2>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-32" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder={q.symbol} />
        <span className="text-sm text-mute">{q.symbol}</span>
        <button className="btn-ghost" disabled={busy} onClick={quote}>{busy ? "Checking..." : "Check and quote"}</button>
        {plan?.ok && (
          <button className="btn" disabled={tx.busy} onClick={async () => {
            for (const s of plan.approvalCalls) if (!(await tx.send(s.label, s))) return;
            await tx.send("Buy", { abi: routerAbi, ...plan.call });
          }}>
            Buy about {Number(plan.quote.tokensOut).toLocaleString("en-US", { maximumFractionDigits: 0 })} {d.symbol}
          </button>
        )}
      </div>
      {plan && (
        <p className="text-sm text-ink-2">
          Vowfi check: <b>{plan.safety.verdict}</b>. {plan.safety.summary}{" "}
          {plan.ok
            ? `At least ${Number(plan.quote.minTokensOut).toLocaleString("en-US", { maximumFractionDigits: 0 })} ${d.symbol} (2% slippage). Quote from Uniswap's V4Quoter on this exact pool; the swap goes through the Uniswap Universal Router.`
            : plan.refused}
        </p>
      )}
      {err && <p className="text-sm text-danger">{err}</p>}
      <TxStatus s={tx} />
      <p className="text-xs text-mute">Agents get the same thing from the MCP tool prepare_buy or GET /api/prepare-buy.</p>
    </div>
  );
}

function PoolPanel({ d, onDone }: { d: TokenData; onDone: () => void }) {
  const p = poolPrice(d.sqrtP, d.quote, d.tokenIs0);
  const tx = useTx(onDone);
  const f = d.fees;
  return (
    <div className="flex flex-wrap items-center gap-6 rounded-xl border border-line p-4">
      <Stat label="Pool price" value={p ? `${p.toPrecision(3)} ${d.quote.symbol}` : "-"} />
      <Stat label="Pair" value={`${d.symbol}/${d.quote.symbol}`} />
      <Stat label="Pool" value={f?.hooked ? "Uniswap v4 with VowHook, liquidity locked" : "Uniswap v4, liquidity locked"} />
      {f?.hooked && <Stat label="Fee now" value={`buy ${f.buyFeeBps / 100}%, sell ${f.sellFeeBps / 100}%`} />}
      {f && (
        <div className="w-full space-y-2 rounded-lg bg-paper p-3 text-sm">
          <div className="flex flex-wrap items-center gap-6">
            <Stat label="Fees paid to the creator" value={money(f.ethToCreator, d.quote)} />
            <Stat label="Fees paid to Vowfi" value={money(f.ethToTreasury, d.quote)} />
            <Stat label="Fee tokens burned" value={tokens(f.tokensBurned)} />
            <button className="btn-ghost ml-auto" disabled={tx.busy} onClick={() => tx.send("Collect fees", {
              address: DEP!.liquidityLock, abi: vowLiquidityLockAbi, functionName: "collectFees", args: [f.lpTokenId],
            })}>
              Collect trading fees
            </button>
          </div>
          <p className="text-xs text-mute">
            The pool&apos;s liquidity can never move. Its trading fees can: anyone can collect them; 80% of the {d.quote.symbol} goes to the creator
            and 20% to Vowfi, so creators earn from trading instead of selling, and the token side is burned. Selling pays 2% instead
            of 1% while a creator sale is announced or running, so selling just ahead of a known sale costs more.
          </p>
          <TxStatus s={tx} />
        </div>
      )}
      {d.pool && <Stat label="Active liquidity (L)" value={compact(d.pool.liquidity)} />}
      {d.pool && (
        <div className="w-full space-y-1 text-xs text-mute">
          <div>
            Pool ID <span className="mono break-all text-ink-2">{d.pool.poolId}</span>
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
        href={`https://app.uniswap.org/swap?chain=sepolia&inputCurrency=${d.quote.native ? "ETH" : d.quote.address}&outputCurrency=${d.token}`}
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

  const announce = () =>
    tx.send("Announce sale", {
      address: d.vault, abi: vowVaultAbi, functionName: "announceSale",
      args: [parseUnits(amount || "0", 18), payToArg],
    });

  return (
    <div className="space-y-4 rounded-xl border border-vow/20 bg-vow-soft/40 p-4">
      <h2 className="text-sm font-semibold">Creator controls</h2>
      {!d.poolBound ? (
        <p className="text-sm text-mute">You can announce sales once the auction ends and the pool exists.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-mute">
            Available for your next sale: <b>{tokens(d.normalAllowance, 0)}</b> {d.symbol}
            {d.carryOver > 0n && ` (includes ${tokens(d.carryOver, 0)} carried over)`}.
            {waiting && ` Next sale can be announced in ${duration(nextAt - now)}.`}
            {windowOpen && " A sale is running now."} Holding is fine: nothing forces you to sell.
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
              <span className="label">Pay {d.quote.symbol} to (optional, defaults to your wallet)</span>
              <input className="input" placeholder="0x..." value={payTo} onChange={(e) => setPayTo(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <button className="btn" disabled={tx.busy || !amount || !payToOk || windowOpen || waiting} onClick={announce}>
              Announce sale ({duration(d.plan.notice)} notice, sold over {duration(d.plan.window)})
            </button>
          </div>
          <p className="text-xs text-mute">
            The payout address is public and fixed for this sale. Sale proceeds can then move to a private balance (planned:
            Fairblock confidential USDC).
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
        <label className="space-y-1">
          <span className="label">New cap, % per sale</span>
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
      text: `Sale #${e.args.windowId} announced: ${tokens(e.args.amount, 0)} ${d.symbol}, ${d.quote.symbol} to ${short(e.args.payTo)}`,
    })),
    ...d.history.slices.map((e) => ({
      block: e.blockNumber, key: `${e.transactionHash}-s`, tx: e.transactionHash,
      text: `Piece sold: ${tokens(e.args.tokensSold, 0)} ${d.symbol} for ${money(e.args.ethToCreator, d.quote)} to ${short(e.args.payTo)}, keeper ${short(e.args.keeper)} tipped ${money(e.args.tip, d.quote, 6)}`,
    })),
    ...d.history.closed.map((e) => ({
      block: e.blockNumber, key: `${e.transactionHash}-x`, tx: e.transactionHash,
      text: `Sale #${e.args.windowId} closed: ${tokens(e.args.sold, 0)} sold, ${tokens(e.args.carriedOver, 0)} carried over to the next sale`,
    })),
  ].sort((x, y) => Number(y.block - x.block));
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold">Sale history</h2>
      {!rows.length && <p className="text-sm text-mute">No sales yet.</p>}
      {rows.map((r) => (
        <div key={r.key} className="flex gap-3 text-sm">
          <span className="text-faint mono">#{r.block.toString()}</span>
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
  if (!q.data) return <p className="text-sm text-mute">{q.error ? String(q.error) : "Reading every transfer since launch..."}</p>;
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
      <p className="text-xs text-mute">
        Built from every transfer since launch. It is an open market: anyone can hold any amount. Contracts are labelled;
        everything else is a wallet.
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-mute">
            <th className="py-1.5 font-normal">#</th><th className="font-normal">Holder</th>
            <th className="text-right font-normal">Balance</th><th className="text-right font-normal">% of supply</th>
          </tr>
        </thead>
        <tbody>
          {h.holders.slice(0, 25).map((x, i) => (
            <tr key={x.address} className="border-t border-line-soft">
              <td className="py-1.5 text-faint">{i + 1}</td>
              <td>
                <Addr a={x.address} />
                {x.label && (
                  <span className={`ml-2 tag ${x.kind === "creator" ? "bg-amber-50 text-amber-700" : x.kind === "burn" ? "bg-line-soft text-mute" : "bg-vow-soft text-vow-deep"}`}>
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
        <span className="text-vow text-sm">{d.ensName}</span>
        <a className="link text-xs" href={`https://sepolia.app.ens.domains/${d.ensName}`} target="_blank" rel="noreferrer">
          open in ENS
        </a>
      </div>
      <p className="text-xs text-mute">
        Only the vault can write the vow.* records. Agents can read the plan from the name alone.
      </p>
      <dl className="space-y-1.5 text-sm">
        {Object.entries(d.ens.records).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[110px_1fr] gap-3">
            <dt className="mono text-mute">{k}</dt>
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
      <p className="text-xs text-faint">
        <Link href="/agents" className="link">How agents use this</Link>
      </p>
    </div>
  );
}
