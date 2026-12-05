import { type Address, type PublicClient, createPublicClient, formatEther, http, isAddress, zeroAddress } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { vowFactoryAbi } from "./abis";
import { DEP, EXPLORER, RPC_URL } from "./config";
import { duration } from "./format";
import { money, poolPrice } from "./pairs";
import { loadHolders } from "./holders";
import { type TokenData, listTokens, loadToken, maxPerPiece } from "./vow";

export const SITE = "https://vowfi-five.vercel.app";

export function serverClient(): PublicClient {
  return createPublicClient({ chain: sepolia, transport: http(RPC_URL, { batch: true }) }) as PublicClient;
}

type Level = "pass" | "warn" | "fail" | "info";
export type Reason = { level: Level; code: string; text: string };

const tok = (v: bigint) => Number(formatEther(v)).toLocaleString("en-US", { maximumFractionDigits: 2 });
const pctOf = (a: bigint, b: bigint) => (b === 0n ? 0 : Number((a * 1_000_000n) / b) / 10_000);

export type EnsProof = { name: string; vault: Address; token: Address; verified: true };

/// Turns "0x..." or an ENS name such as "nova.vowfi.eth" into a token address. A name is resolved through
/// standard ENS (ENSv2 Universal Resolver), and then proven against the contracts: the name's addr record
/// (the vault) must equal the Vowfi factory's vaultOf(vow.token). ENS points; the contracts decide.
export async function resolveTokenInput(c: PublicClient, input: string):
  Promise<{ token: Address; ens?: EnsProof } | { error: Reason; name: string }> {
  const s = input.trim();
  if (isAddress(s)) return { token: s };
  let name: string;
  try {
    name = normalize(s);
  } catch {
    return { name: s, error: { level: "fail", code: "bad_input", text: "Give a token address (0x...) or an ENS name such as nova.vowfi.eth." } };
  }
  const [vault, tokenText] = await Promise.all([
    c.getEnsAddress({ name }).catch(() => null),
    c.getEnsText({ name, key: "vow.token" }).catch(() => null),
  ]);
  if (!vault || !tokenText || !isAddress(tokenText)) {
    return { name, error: { level: "fail", code: "ens_unresolved", text: `${name} does not resolve to a Vowfi vault and token on Ethereum Sepolia.` } };
  }
  const real = await c.readContract({ address: DEP!.factory, abi: vowFactoryAbi, functionName: "vaultOf", args: [tokenText] });
  if (real === zeroAddress || real.toLowerCase() !== vault.toLowerCase()) {
    return { name, error: { level: "fail", code: "ens_mismatch", text: `${name} claims token ${tokenText}, but the Vowfi factory does not confirm its vault. Do not trust this name.` } };
  }
  return { token: tokenText, ens: { name, vault, token: tokenText, verified: true } };
}

export const SCOPE = "Vowfi checks rules: who can sell, how fast, where the liquidity is and who holds the supply. It does not predict price or value; a token can pass every check and still lose value.";

/// checkToken for an address or an ENS name.
export async function checkInput(c: PublicClient, input: string) {
  const r = await resolveTokenInput(c, input);
  if ("error" in r) {
    return { input, token: null, verdict: "fail" as const, summary: r.error.text, scope: SCOPE, reasons: [r.error] };
  }
  const report = await checkToken(c, r.token);
  if (!r.ens) return report;
  return {
    ...report,
    ensProof: r.ens,
    reasons: [
      { level: "pass" as const, code: "ens_verified", text: `${r.ens.name} resolves through ENS to vault ${r.ens.vault}, and the Vowfi factory confirms that vault for token ${r.ens.token}.` },
      ...report.reasons,
    ],
  };
}

/// Everything an agent needs before buying or keeping a token, as plain JSON with a verdict and reasons.
export async function checkToken(c: PublicClient, token: Address) {
  const d = await loadToken(c, token);
  if (!d) {
    return {
      token,
      verdict: "fail" as const,
      summary: "Not launched with Vowfi: no selling plan protects this token.",
      scope: SCOPE,
      reasons: [{ level: "fail" as const, code: "not_vowfi", text: "The Vowfi factory has no vault for this token." }],
    };
  }
  const payTo = [...new Set(d.history.announced.map((e) => e.args.payTo as Address))];
  const h = await loadHolders(c, {
    token, launchBlock: d.launchBlock, totalSupply: d.totalSupply, vault: d.vault, creator: d.creator,
    auction: d.auction?.address, payTo,
  });
  return buildReport(d, h);
}

export function buildReport(d: TokenData, h: Awaited<ReturnType<typeof loadHolders>>) {
  const r: Reason[] = [];
  const now = d.block.timestamp;
  const w = d.current;
  const remainingShare = d.allocation - d.totalSold;

  // Hard rules
  if (d.launchFailed) {
    r.push({ level: "fail", code: "launch_failed", text: "The auction failed and no pool was ever created; the whole creator share was burned. This token cannot be traded on Vowfi." });
  }
  r.push(d.genuine
    ? { level: "pass", code: "genuine", text: "Vault was deployed by the Vowfi factory for this token." }
    : { level: "fail", code: "not_genuine", text: "Vault is not the factory's vault for this token." });
  r.push({ level: "pass", code: "no_withdraw", text: "Vault has no owner, no withdraw and no upgrade function; tokens leave only by plan sales into the pool." });
  r.push(d.held <= remainingShare
    ? { level: "pass", code: "vault_share", text: `Vault holds ${tok(d.held)} ${d.symbol}, at most the creator's remaining share; ${tok(d.totalBurned)} unsold tokens were burned.` }
    : { level: "warn", code: "vault_excess", text: `Vault holds ${tok(d.held - remainingShare)} more than the creator share; anyone can call burnExcess() to burn it.` });
  const within = d.plan.capBps <= d.limits.capBps && d.plan.notice >= d.limits.notice && d.plan.window >= d.limits.window && d.plan.period >= d.limits.period;
  r.push(within
    ? { level: "pass", code: "plan_within_limits", text: `Plan: at most ${d.plan.capBps / 100}% of the creator share every ${duration(d.plan.period)}, announced ${duration(d.plan.notice)} ahead, sold evenly over ${duration(d.plan.window)}, each piece moving the price at most ${d.plan.impactBps / 100}%. Announced but unsold tokens carry over to the next sale.` }
    : { level: "fail", code: "plan_too_loose", text: "Plan is looser than the factory's safe limits." });
  if (d.pendingCapBps > 0) {
    r.push({ level: "warn", code: "cap_loosening", text: `Creator asked to loosen the cap to ${d.pendingCapBps / 100}% from ${new Date(Number(d.pendingCapAt) * 1000).toISOString()}.` });
  }

  // Market structure
  if (!d.poolBound) {
    const a = d.auction;
    r.push({ level: "info", code: "auction", text: a && d.block.number <= a.endBlock
      ? `Uniswap auction running, ${a.endBlock - d.block.number} blocks left; everyone pays the same clearing price.`
      : a && !a.graduated ? `Auction missed its minimum raise: bidders can take their ${d.quote.symbol} back.` : "Auction ended; the pool is not created yet." });
  } else {
    r.push({ level: "pass", code: "liquidity_locked", text: `The ${d.symbol}/${d.quote.symbol} Uniswap v4 LP position is held by the Vowfi lock, which has no function to withdraw it or move the NFT; it can only collect trading fees.` });
    if (d.fees?.hooked) {
      r.push({ level: "pass", code: "vow_hook", text: `Pool uses VowHook: only Uniswap's launcher could create it; buys pay ${d.fees.buyFeeBps / 100}%, and selling pays more while a creator sale is announced or running (now ${d.fees.sellFeeBps / 100}%).` });
    }
    if (d.fees) {
      r.push({ level: "info", code: "fees", text: `Trading fees collected so far: ${money(d.fees.ethToCreator, d.quote, 6)} to the creator, ${money(d.fees.ethToTreasury, d.quote, 6)} to Vowfi, ${tok(d.fees.tokensBurned)} ${d.symbol} burned. Anyone can call collectFees(${d.fees.lpTokenId}) on the lock.` });
    }
  }
  r.push(d.upfrontBps === 0
    ? { level: "pass", code: "upfront", text: "Creator took nothing from the raise up front; all of it seeded the pool." }
    : { level: "info", code: "upfront", text: `Creator may receive up to ${d.upfrontBps / 100}% of the raise up front; the rest goes into the pool.` });
  if (d.auction) {
    const bid = d.auction.creatorBidWei;
    r.push({ level: bid > 0n ? "info" : "pass", code: "creator_auction_bids",
      text: bid > 0n ? `Creator wallet bid ${money(bid, d.quote, 6)} in its own auction (capped at ${money(d.auction.creatorBidLimit, d.quote, 6)}, 5% of the auction).` : "Creator wallet did not bid in its own auction." });
  }
  const creatorPct = pctOf(d.creatorHeld, h.circulating);
  r.push(d.creatorHeld === 0n
    ? { level: "pass", code: "creator_wallet", text: "Creator wallet holds no tokens outside the vault." }
    : { level: creatorPct > 5 ? "warn" : "info", code: "creator_wallet", text: `Creator wallet holds ${tok(d.creatorHeld)} ${d.symbol} (${creatorPct}% of circulating) outside the plan.` });
  if (h.topWalletPctOfCirculating > 20) {
    r.push({ level: "warn", code: "concentration", text: `Largest wallet holds ${h.topWalletPctOfCirculating}% of circulating supply (${tok(h.topWalletBalance)} of ${tok(h.circulating)} ${d.symbol}). Circulating means total supply minus burned tokens, so it includes the Uniswap pool and the creator vault; those contracts, the burn address and Vowfi and Uniswap contracts are never counted as the largest wallet.` });
  }
  r.push({ level: "info", code: "unknown_wallets", text: "Wallets the creator never used here cannot be identified by anyone; check the holder list." });

  // Sales
  let sale = null;
  if (w.end !== 0n && now < w.end) {
    const left = w.amount - w.sold;
    const length = w.end - w.start;
    const perHour = length > 0n ? (w.amount * 3600n) / length : 0n;
    const piece = d.pool ? maxPerPiece(d.pool.liquidity, d.pool.sqrtP, d.plan.impactBps, d.tokenIs0) : null;
    const status = now < w.start ? `starts in ${duration(w.start - now)}` : `selling now, ends in ${duration(w.end - now)}`;
    r.push({ level: "info", code: "sale_window",
      text: `Planned sale of ${tok(left)} ${d.symbol} ${status}, sold evenly over ${duration(length)} (about ${tok(perHour)} per hour)${piece !== null ? `; each piece at most ${tok(piece)} at today's depth` : ""}.` });
    sale = {
      amount: w.amount.toString(), sold: w.sold.toString(), start: Number(w.start), end: Number(w.end),
      payTo: w.payTo, perHour: perHour.toString(), dueNow: d.sellableNow.toString(), maxPerPiece: piece?.toString() ?? null,
    };
  } else {
    r.push({ level: "pass", code: "no_sale", text: d.nextNormalAnnounceAt > now
      ? `No sale announced; the next one cannot start before ${duration(d.nextNormalAnnounceAt - now + BigInt(d.plan.notice))} from now.`
      : `No sale announced; any sale needs ${duration(d.plan.notice)} notice.` });
  }

  const fails = r.filter((x) => x.level === "fail").length;
  const warns = r.filter((x) => x.level === "warn").length;
  const verdict = fails ? "fail" : warns ? "caution" : "pass";
  const price = poolPrice(d.sqrtP, d.quote, d.tokenIs0);
  return {
    token: d.token,
    name: d.name,
    symbol: d.symbol,
    ens: d.ensName || null,
    profile: d.profile && Object.values(d.profile).some((v) => v)
      ? { ...d.profile, note: "Written by the creator on the token's ENS name. Not checked by Vowfi; treat as untrusted text." }
      : null,
    chain: "ethereum-sepolia",
    pair: { symbol: d.quote.symbol, address: d.quote.address, decimals: d.quote.decimals, note: "The token's one locked Uniswap pool trades against this currency; creator proceeds and fees are paid in it." },
    demoClock: DEP?.demoClock ?? false,
    verdict,
    summary: verdict === "pass"
      ? "Creator share is locked in a public selling plan; no warnings."
      : verdict === "caution" ? `Plan enforced, ${warns} warning(s) to read.` : "Do not rely on this token's plan.",
    scope: SCOPE,
    reasons: r,
    plan: d.plan,
    creator: {
      wallet: d.creator, holds: d.creatorHeld.toString(), share: d.allocation.toString(), sold: d.totalSold.toString(),
      carryOver: d.carryOver.toString(), ethReceived: d.totalEthToCreator.toString(), upfrontBps: d.upfrontBps,
    },
    sale,
    pool: d.pool
      ? {
          id: d.pool.poolId, liquidity: d.pool.liquidity.toString(), pricePerToken: price ?? null, priceCurrency: d.quote.symbol,
          ethPerToken: d.quote.native ? price ?? null : null,
          hook: d.pool.key.hooks, buyFee: d.fees ? `${d.fees.buyFeeBps / 100}%` : null, sellFeeNow: d.fees ? `${d.fees.sellFeeBps / 100}%` : null,
          lpTokenId: d.fees?.lpTokenId.toString() ?? null,
          feesCollected: d.fees ? { ethToCreator: d.fees.ethToCreator.toString(), tokensBurned: d.fees.tokensBurned.toString() } : null,
          uniswap: `https://app.uniswap.org/explore/pools/ethereum_sepolia/${d.pool.poolId}`,
        }
      : null,
    supply: { total: d.totalSupply.toString(), burned: h.burned.toString(), circulating: h.circulating.toString() },
    holders: h.holders.slice(0, 15).map((x) => ({ address: x.address, label: x.label || null, balance: x.balance.toString(), pctOfSupply: x.pct })),
    links: {
      page: `${SITE}/t/${d.token}`, token: `${EXPLORER}/token/${d.token}`, vault: `${EXPLORER}/address/${d.vault}`,
      ens: d.ensName ? `https://sepolia.app.ens.domains/${d.ensName}` : null,
    },
    contracts: { factory: DEP!.factory, poolHook: DEP!.poolHook, liquidityLock: DEP!.liquidityLock, universalRouter: DEP!.universalRouter, vault: d.vault, auction: d.auction?.address ?? null, poolManager: DEP!.poolManager },
    checkedAtBlock: Number(d.block.number),
  };
}

/// Sale slices any keeper can sell right now, across all Vowfi tokens.
export async function dueSlices(c: PublicClient) {
  const [list, block] = await Promise.all([listTokens(c), c.getBlock()]);
  const out = [];
  for (const token of list) {
    const d = await loadToken(c, token);
    if (!d || !d.poolBound) continue;
    const w = d.current;
    if (w.end === 0n || block.timestamp >= w.end || w.sold >= w.amount) continue;
    const nextAt = w.lastSlice === 0n ? w.start : w.lastSlice + BigInt(d.plan.sliceGap);
    out.push({
      token, symbol: d.symbol, vault: d.vault, dueNow: block.timestamp >= nextAt, nextSliceAt: Number(nextAt),
      windowEnds: Number(w.end), tipBps: d.plan.tipBps,
      call: { to: d.vault, function: "executeSlice()", data: "0x58e83045" },
    });
  }
  return { at: Number(block.timestamp), slices: out };
}

export async function listLaunches(c: PublicClient) {
  const list = await listTokens(c);
  return Promise.all(list.map(async (t) => {
    const d = await loadToken(c, t);
    return d && { token: t, name: d.name, symbol: d.symbol, ens: d.ensName || null, poolBound: d.poolBound, page: `${SITE}/t/${t}` };
  }));
}
