import { type Address, type PublicClient, parseAbiItem, zeroAddress } from "viem";
import { DEP } from "./config";

const transfer = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
export const BURN = "0x000000000000000000000000000000000000dEaD" as Address;

export type Holder = { address: Address; balance: bigint; pct: number; label: string; kind: "vowfi" | "uniswap" | "burn" | "creator" | "wallet" };

/// Every holder of a token, rebuilt from its Transfer events since launch, with known addresses labelled.
/// Percentages are of the total supply. Burned tokens are listed separately so circulating supply is clear.
export async function loadHolders(
  c: PublicClient,
  o: { token: Address; launchBlock: bigint; totalSupply: bigint; vault: Address; creator: Address; auction?: Address; payTo?: Address[] },
) {
  const latest = await c.getBlockNumber();
  const logs = [];
  const STEP = 40_000n; // keep each request inside public RPC log-range limits
  for (let from = o.launchBlock; from <= latest; from += STEP) {
    const to = from + STEP - 1n > latest ? latest : from + STEP - 1n;
    logs.push(...(await c.getLogs({ address: o.token, event: transfer, fromBlock: from, toBlock: to })));
  }
  const bal = new Map<string, bigint>();
  for (const l of logs) {
    const { from, to, value } = l.args as { from: Address; to: Address; value: bigint };
    if (from !== zeroAddress) bal.set(from.toLowerCase(), (bal.get(from.toLowerCase()) ?? 0n) - value);
    bal.set(to.toLowerCase(), (bal.get(to.toLowerCase()) ?? 0n) + value);
  }
  const labels = new Map<string, [string, Holder["kind"]]>([
    [o.vault.toLowerCase(), ["Creator vault (sells only under the plan)", "vowfi"]],
    [DEP!.poolManager.toLowerCase(), ["Uniswap v4 pool", "uniswap"]],
    [DEP!.lbpStrategy.toLowerCase(), ["Uniswap launch strategy (pool reserve)", "uniswap"]],
    [DEP!.launcher.toLowerCase(), ["Uniswap Liquidity Launcher", "uniswap"]],
    [DEP!.liquidityLock.toLowerCase(), ["Vowfi liquidity lock", "vowfi"]],
    [BURN.toLowerCase(), ["Burned", "burn"]],
    [o.creator.toLowerCase(), ["Creator wallet", "creator"]],
  ]);
  if (o.auction) labels.set(o.auction.toLowerCase(), ["Uniswap auction (unclaimed or unsold)", "uniswap"]);
  for (const p of o.payTo ?? []) if (!labels.has(p.toLowerCase())) labels.set(p.toLowerCase(), ["Creator payout address", "creator"]);

  const holders: Holder[] = [...bal.entries()]
    .filter(([, b]) => b > 0n)
    .map(([a, b]) => {
      const [label, kind] = labels.get(a) ?? ["", "wallet" as const];
      return { address: a as Address, balance: b, pct: Number((b * 1_000_000n) / (o.totalSupply || 1n)) / 10_000, label, kind };
    })
    .sort((x, y) => (y.balance > x.balance ? 1 : y.balance < x.balance ? -1 : 0));

  const burned = holders.find((h) => h.kind === "burn")?.balance ?? 0n;
  const circulating = o.totalSupply - burned;
  const wallets = holders.filter((h) => h.kind === "wallet" || h.kind === "creator");
  const top = wallets[0];
  return {
    holders,
    burned,
    circulating,
    walletCount: wallets.length,
    topWalletBalance: top?.balance ?? 0n,
    // The largest single wallet, as a share of circulating supply (what traders care about).
    topWalletPctOfCirculating: top && circulating > 0n ? Number((top.balance * 1_000_000n) / circulating) / 10_000 : 0,
  };
}
