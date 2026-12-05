import {
  type Address,
  type PublicClient,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  zeroAddress,
} from "viem";
import { namehash } from "viem/ens";
import { vowFactoryAbi, vowVaultAbi, vowEnsAbi, vowLiquidityLockAbi, vowHookAbi } from "./abis";
import { ccaAbi, erc20Abi, poolManagerAbi, positionManagerAbi, resolverAbi } from "./abis-extra";
import { DEP } from "./config";
import { dnsDecode } from "./format";
import { quoteFor } from "./pairs";

export type Plan = {
  capBps: number;
  impactBps: number;
  tipBps: number;
  notice: number;
  window: number;
  period: number;
  sliceGap: number;
  loosenDelay: number;
};

type WindowTuple = readonly [bigint, bigint, bigint, bigint, bigint, Address];
/// `current()` is a public struct getter, so viem returns a tuple. Name its fields.
export function toWindow(w: WindowTuple) {
  const [amount, sold, start, end, lastSlice, payTo] = w;
  return { amount, sold, start, end, lastSlice, payTo };
}

/// Tokens the plan allows to have sold by time `now`: the sale runs at an even pace across the window,
/// one piece per slice gap (same rule as VowVault.sellableNow).
export function paceAllowed(w: ReturnType<typeof toWindow>, plan: Plan, now: bigint) {
  if (w.end === 0n || now < w.start) return 0n;
  const length = w.end - w.start;
  const elapsed = now - w.start + BigInt(plan.sliceGap);
  return elapsed >= length ? w.amount : (w.amount * elapsed) / length;
}

export async function listTokens(c: PublicClient): Promise<Address[]> {
  const f = DEP!.factory;
  const n = await c.readContract({ address: f, abi: vowFactoryAbi, functionName: "tokenCount" });
  const ids = Array.from({ length: Number(n) }, (_, i) => BigInt(i));
  const out = await Promise.all(
    ids.map((i) => c.readContract({ address: f, abi: vowFactoryAbi, functionName: "allTokens", args: [i] })),
  );
  return out.reverse(); // newest first
}

export async function findAuction(c: PublicClient, token: Address, vault: Address, launchBlock: bigint) {
  const logs = await c.getLogs({
    address: token,
    event: erc20Abi[4],
    fromBlock: launchBlock,
    toBlock: launchBlock,
  });
  const skip = new Set([zeroAddress, vault, DEP!.lbpStrategy, DEP!.launcher].map((a) => a.toLowerCase()));
  const hit = logs.find((l) => l.args.to && !skip.has(l.args.to.toLowerCase()));
  return hit?.args.to as Address | undefined;
}

export async function poolSqrtPrice(c: PublicClient, vault: Address) {
  return (await poolState(c, vault)).sqrtP;
}

/// Reads the v4 pool's price and active liquidity straight from the PoolManager (Pool.State: slot0 at +0, liquidity at +3).
export async function poolState(c: PublicClient, vault: Address) {
  const key = await c.readContract({ address: vault, abi: vowVaultAbi, functionName: "poolKey" });
  const id = keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
  const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [id, 6n]));
  const read = (s: `0x${string}`) =>
    c.readContract({ address: DEP!.poolManager, abi: poolManagerAbi, functionName: "extsload", args: [s] });
  const liqSlot = `0x${(BigInt(slot) + 3n).toString(16).padStart(64, "0")}` as const;
  const [w0, w3] = await Promise.all([read(slot), read(liqSlot)]);
  return { poolId: id, key, sqrtP: BigInt(w0) & ((1n << 160n) - 1n), liquidity: BigInt(w3) & ((1n << 128n) - 1n) };
}

/// Most tokens one sale piece can sell at today's pool depth while moving the price at most impactBps.
/// Token as currency1 (ETH pairs): selling raises sqrtPrice; amount1 = L * (sqrtB - sqrtA) / 2^96.
/// Token as currency0 (some stablecoin pairs): selling lowers it; amount0 = L * 2^96 * (sqrtA - sqrtB) / (sqrtA * sqrtB).
export function maxPerPiece(liquidity: bigint, sqrtP: bigint, impactBps: number, tokenIs0 = false) {
  if (tokenIs0) {
    const minSqrt = (sqrtP * BigInt(10_000 - impactBps)) / 10_000n;
    if (minSqrt === 0n) return 0n;
    return ((liquidity << 96n) * (sqrtP - minSqrt)) / sqrtP / minSqrt;
  }
  const maxSqrt = (sqrtP * BigInt(10_000 + impactBps)) / 10_000n;
  return (liquidity * (maxSqrt - sqrtP)) >> 96n;
}

/// The Uniswap v4 position NFT the launch minted to the Vowfi lock for this token, if the pool exists yet.
/// The vault only binds to this position's pool, so a pool someone else created cannot be used.
export async function findLockedPosition(c: PublicClient, token: Address, fromBlock: bigint) {
  const logs = await c.getContractEvents({
    address: DEP!.positionManager, abi: positionManagerAbi, eventName: "Transfer",
    args: { from: zeroAddress, to: DEP!.liquidityLock }, fromBlock,
  });
  for (const l of logs.reverse()) {
    const [key] = await c.readContract({
      address: DEP!.positionManager, abi: positionManagerAbi, functionName: "getPoolAndPositionInfo", args: [l.args.id!],
    });
    const t = token.toLowerCase();
    if (key.currency1.toLowerCase() === t || key.currency0.toLowerCase() === t) return l.args.id!;
  }
  return undefined;
}

/// Checkpoint hints for exiting a bid whose max price is at or below the final clearing price.
export async function bidHints(c: PublicClient, auction: Address, maxPrice: bigint) {
  const a = { address: auction, abi: ccaAbi } as const;
  let b = await c.readContract({ ...a, functionName: "lastCheckpointedBlock" });
  const list: { block: bigint; price: bigint }[] = [];
  while (b !== 0n && list.length < 500) {
    const cp = await c.readContract({ ...a, functionName: "checkpoints", args: [b] });
    list.unshift({ block: b, price: cp[0] });
    b = cp[4];
  }
  let lastFull = 0n;
  let outbid = 0n;
  for (const cp of list) {
    if (cp.price < maxPrice) lastFull = cp.block;
    if (cp.price > maxPrice && outbid === 0n) outbid = cp.block;
  }
  return { lastFull, outbid, lastCheckpointed: list.at(-1)?.block ?? 0n };
}

/// Profile records the creator may write on the token's name (VowEns.CREATOR_KEYS). Not checked by Vowfi.
export const PROFILE_KEYS = ["avatar", "description", "url", "com.twitter", "xyz.farcaster"] as const;
export type Profile = Record<(typeof PROFILE_KEYS)[number], string>;

export async function ensText(c: PublicClient, label: string, dns: `0x${string}`, keys: string[]) {
  const resolver = await c.readContract({
    address: DEP!.ens,
    abi: vowEnsAbi,
    functionName: "resolverFor",
    args: [label],
  });
  const node = namehash(`${label}.vowfi.eth`);
  const out: Record<string, string> = {};
  await Promise.all(
    keys.map(async (k) => {
      try {
        const data = encodeFunctionData({ abi: resolverAbi, functionName: "text", args: [node, k] });
        const raw = await c.readContract({ address: resolver, abi: resolverAbi, functionName: "resolve", args: [dns, data] });
        out[k] = decodeFunctionResult({ abi: resolverAbi, functionName: "text", data: raw });
      } catch {
        out[k] = "";
      }
    }),
  );
  return { resolver, records: out };
}

export type Stage = "auction" | "trading" | "announced" | "selling";

export function stageOf(poolBound: boolean, w: ReturnType<typeof toWindow>, now: bigint): Stage {
  if (!poolBound) return "auction";
  if (w.end !== 0n && now < w.start) return "announced";
  if (w.end !== 0n && now < w.end) return "selling";
  return "trading";
}

export async function loadSummary(c: PublicClient, token: Address, now: bigint) {
  const f = DEP!.factory;
  const vault = await c.readContract({ address: f, abi: vowFactoryAbi, functionName: "vaultOf", args: [token] });
  const v = { address: vault, abi: vowVaultAbi } as const;
  const [name, symbol, held, cur, poolBound, totalSold, ensName, allocation, plan, creator] = await Promise.all([
    c.readContract({ address: token, abi: erc20Abi, functionName: "name" }),
    c.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    c.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [vault] }),
    c.readContract({ ...v, functionName: "current" }),
    c.readContract({ ...v, functionName: "poolBound" }),
    c.readContract({ ...v, functionName: "totalSold" }),
    c.readContract({ ...v, functionName: "ensName" }),
    c.readContract({ ...v, functionName: "creatorShare" }).catch(() => c.readContract({ ...v, functionName: "allocation" })),
    c.readContract({ ...v, functionName: "plan" }),
    c.readContract({ ...v, functionName: "creator" }),
  ]);
  const quoteAddr = await c.readContract({ ...v, functionName: "quote" }).catch(() => zeroAddress); // older vaults are ETH only
  const current = toWindow(cur);
  return {
    token, vault, name, symbol, held, current, poolBound, totalSold, allocation, plan, creator, quote: quoteFor(quoteAddr),
    ens: dnsDecode(ensName), stage: stageOf(poolBound, current, now),
  };
}

export type Summary = Awaited<ReturnType<typeof loadSummary>>;

export async function loadAll(c: PublicClient) {
  const [list, block] = await Promise.all([listTokens(c), c.getBlock()]);
  const items = await Promise.all(list.map((t) => loadSummary(c, t, block.timestamp)));
  return { items, now: block.timestamp };
}

export async function loadToken(c: PublicClient, token: Address) {
  const f = DEP!.factory;
  const [vault, launchBlock, limits, upfrontBps] = await Promise.all([
    c.readContract({ address: f, abi: vowFactoryAbi, functionName: "vaultOf", args: [token] }),
    c.readContract({ address: f, abi: vowFactoryAbi, functionName: "launchBlock", args: [token] }),
    c.readContract({ address: f, abi: vowFactoryAbi, functionName: "planLimits" }),
    c.readContract({ address: f, abi: vowFactoryAbi, functionName: "upfrontBps", args: [token] }),
  ]);
  if (vault === zeroAddress) return null;
  const v = { address: vault, abi: vowVaultAbi } as const;
  const block = await c.getBlock();
  const [
    name, symbol, totalSupply, held, vaultEth, creator, allocation, plan, current, poolBound,
    totalSold, carryOver, totalEthToCreator, windowsOpened, normalAllowance, sellableNow,
    nextNormalAnnounceAt, maxCapBps, pendingCapBps, pendingCapAt, ensNameRaw, genuine, totalBurned,
  ] = await Promise.all([
    c.readContract({ address: token, abi: erc20Abi, functionName: "name" }),
    c.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    c.readContract({ address: token, abi: erc20Abi, functionName: "totalSupply" }),
    c.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [vault] }),
    Promise.resolve(0n), // replaced below by the vault's balance in its pair currency
    c.readContract({ ...v, functionName: "creator" }),
    c.readContract({ ...v, functionName: "creatorShare" }).catch(() => c.readContract({ ...v, functionName: "allocation" })),
    c.readContract({ ...v, functionName: "plan" }),
    c.readContract({ ...v, functionName: "current" }),
    c.readContract({ ...v, functionName: "poolBound" }),
    c.readContract({ ...v, functionName: "totalSold" }),
    c.readContract({ ...v, functionName: "carryOver" }),
    c.readContract({ ...v, functionName: "totalEthToCreator" }),
    c.readContract({ ...v, functionName: "windowsOpened" }),
    c.readContract({ ...v, functionName: "normalAllowance" }),
    c.readContract({ ...v, functionName: "sellableNow" }),
    c.readContract({ ...v, functionName: "nextNormalAnnounceAt" }),
    c.readContract({ ...v, functionName: "maxCapBps" }),
    c.readContract({ ...v, functionName: "pendingCapBps" }),
    c.readContract({ ...v, functionName: "pendingCapAt" }),
    c.readContract({ ...v, functionName: "ensName" }),
    c.readContract({ address: f, abi: vowFactoryAbi, functionName: "isGenuine", args: [token, vault] }),
    c.readContract({ ...v, functionName: "totalBurned" }),
  ]);
  // Added in the sixth deployment; older vaults have neither. The pair (quote) came with the ninth.
  const [launchFailed, totalEthToTreasury, quoteAddr, tokenIs0] = await Promise.all([
    c.readContract({ ...v, functionName: "launchFailed" }).catch(() => false),
    c.readContract({ ...v, functionName: "totalEthToTreasury" }).catch(() => 0n),
    c.readContract({ ...v, functionName: "quote" }).catch(() => zeroAddress),
    c.readContract({ ...v, functionName: "tokenIsCurrency0" }).catch(() => false),
  ]);
  const quote = quoteFor(quoteAddr);
  void vaultEth;
  // The creator's up-front share waiting in the vault, in the pair currency (named vaultEth for history).
  const vaultQuote = quote.native
    ? await c.getBalance({ address: vault })
    : await c.readContract({ address: quote.address, abi: erc20Abi, functionName: "balanceOf", args: [vault] });
  const creatorHeld = await c.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [creator] });

  // The auction
  const auctionAddr = await findAuction(c, token, vault, launchBlock);
  let auction = null;
  if (auctionAddr) {
    const a = { address: auctionAddr, abi: ccaAbi } as const;
    const [startBlock, endBlock, floorPrice, tickSpacing, clearingPrice, raised, graduated, supply, unsold] = await Promise.all([
      c.readContract({ ...a, functionName: "startBlock" }),
      c.readContract({ ...a, functionName: "endBlock" }),
      c.readContract({ ...a, functionName: "floorPrice" }),
      c.readContract({ ...a, functionName: "tickSpacing" }),
      c.readContract({ ...a, functionName: "clearingPrice" }),
      c.readContract({ ...a, functionName: "currencyRaised" }),
      c.readContract({ ...a, functionName: "isGraduated" }),
      c.readContract({ ...a, functionName: "totalSupply" }),
      c.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [auctionAddr] }),
    ]);
    const [creatorBidWei, creatorBidLimit] = await Promise.all([
      c.readContract({ address: f, abi: vowFactoryAbi, functionName: "creatorBidWei", args: [auctionAddr] }),
      c.readContract({ address: f, abi: vowFactoryAbi, functionName: "creatorBidLimit", args: [auctionAddr] }),
    ]);
    auction = {
      address: auctionAddr, startBlock, endBlock, floorPrice, tickSpacing, clearingPrice, raised, graduated, supply,
      held: unsold, creatorBidWei, creatorBidLimit,
    };
  }

  const pool = poolBound ? await poolState(c, vault) : undefined;
  // Trading fees: VowHook sets them per swap; the lock collects them (ETH to the creator, tokens burned).
  let fees: {
    lpTokenId: bigint; ethToCreator: bigint; ethToTreasury: bigint; tokensBurned: bigint; hooked: boolean; sellFeeBps: number; buyFeeBps: number;
  } | undefined;
  if (pool) {
    const lock = { address: DEP!.liquidityLock, abi: vowLiquidityLockAbi } as const;
    const hook = { address: DEP!.poolHook, abi: vowHookAbi } as const;
    const [lpTokenId, ethToCreator, tokensBurned, active, baseFee, windowFee, ethToTreasury] = await Promise.all([
      c.readContract({ ...v, functionName: "lpTokenIdLocked" }),
      c.readContract({ ...lock, functionName: "ethFeesPaid", args: [token] }).catch(() => 0n),
      c.readContract({ ...lock, functionName: "tokenFeesBurned", args: [token] }).catch(() => 0n),
      c.readContract({ ...v, functionName: "windowActive" }),
      c.readContract({ ...hook, functionName: "BASE_FEE" }),
      c.readContract({ ...hook, functionName: "WINDOW_SELL_FEE" }),
      c.readContract({ ...lock, functionName: "ethFeesToTreasury", args: [token] }).catch(() => 0n),
    ]);
    const hooked = pool.key.hooks.toLowerCase() === DEP!.poolHook?.toLowerCase();
    // Hook fees are in hundredths of a basis point (10000 = 1%).
    const base = Number(baseFee) / 100, win = Number(windowFee) / 100;
    fees = { lpTokenId, ethToCreator, ethToTreasury, tokensBurned, hooked, buyFeeBps: base, sellFeeBps: hooked && active ? win : base };
  }
  const sqrtP = pool?.sqrtP;

  // History
  const [announced, slices, closed] = await Promise.all([
    c.getContractEvents({ ...v, eventName: "SaleAnnounced", fromBlock: launchBlock }),
    c.getContractEvents({ ...v, eventName: "SliceExecuted", fromBlock: launchBlock }),
    c.getContractEvents({ ...v, eventName: "WindowClosed", fromBlock: launchBlock }),
  ]);

  const ensName = dnsDecode(ensNameRaw);
  const label = ensName ? ensName.split(".")[0] : "";
  const VOW_KEYS = ["vow.plan", "vow.next", "vow.record", "vow.vault"];
  const all = label ? await ensText(c, label, ensNameRaw, [...VOW_KEYS, ...PROFILE_KEYS]) : null;
  const ens = all ? { resolver: all.resolver, records: Object.fromEntries(VOW_KEYS.map((k) => [k, all.records[k] ?? ""])) } : null;
  const profile = all ? (Object.fromEntries(PROFILE_KEYS.map((k) => [k, all.records[k] ?? ""])) as Profile) : null;

  return {
    token, vault, launchBlock, limits, upfrontBps, block: { number: block.number, timestamp: block.timestamp },
    name, symbol, totalSupply, held, vaultEth: vaultQuote, quote, tokenIs0, creator, creatorHeld, allocation, plan, current: toWindow(current), poolBound,
    totalSold, carryOver, totalBurned, totalEthToCreator, windowsOpened, normalAllowance, sellableNow,
    nextNormalAnnounceAt, maxCapBps, pendingCapBps, pendingCapAt, ensName, ensNameRaw, label, ens, profile, genuine, launchFailed, totalEthToTreasury,
    auction, sqrtP, pool, fees, history: { announced, slices, closed },
  };
}

export type TokenData = NonNullable<Awaited<ReturnType<typeof loadToken>>>;

export async function myBids(c: PublicClient, auction: Address, owner: Address, fromBlock: bigint) {
  const logs = await c.getContractEvents({
    address: auction,
    abi: ccaAbi,
    eventName: "BidSubmitted",
    args: { owner },
    fromBlock,
  });
  return Promise.all(
    logs.map(async (l) => {
      const b = await c.readContract({ address: auction, abi: ccaAbi, functionName: "bids", args: [l.args.id!] });
      return { id: l.args.id!, price: b[3], amount: l.args.amount!, exitedBlock: b[2], tokensFilled: b[6] };
    }),
  );
}
