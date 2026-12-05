import { type Address, type PublicClient, encodeAbiParameters, encodeFunctionData, keccak256, parseUnits } from "viem";
import { vowFactoryAbi } from "./abis";
import { DEP, POOL_FEE, POOL_TICK_SPACING } from "./config";
import { buildLbpConfig } from "./launch";
import { pairByKey, parseQuote } from "./pairs";
import type { Plan } from "./vow";

export type PrepareInput = {
  creator: Address;
  name: string;
  symbol: string;
  label?: string;
  description?: string;
  website?: string;
  image?: string;
  totalSupply?: string; // whole tokens, default 100,000,000
  creatorPct?: number; // 1 to 20, default 10
  auctionBlocks?: number; // must divide 10,000,000; default 100
  pair?: string; // "ETH" (default), "USDC" or "USDT": what the token trades against in its one locked pool
  floorPerToken?: number; // floor price in the pair currency; default 1e-8 ETH or 0.00001 USDC/USDT
  minRaise?: string; // minimum raise in the pair currency; default 0.01 ETH or 100 USDC/USDT
  floorEthPerToken?: number; // older name for floorPerToken (ETH pairs)
  minRaiseEth?: string; // older name for minRaise (ETH pairs)
  upfrontPct?: number; // 2 to 20, default 10 (Vowfi's 2% raise fee comes out of it)
  plan?: Partial<Plan>; // stricter than the limits; missing fields use the limits
};

const PLAN_TYPE = {
  type: "tuple",
  components: [
    { name: "capBps", type: "uint16" }, { name: "impactBps", type: "uint16" }, { name: "tipBps", type: "uint16" },
    { name: "notice", type: "uint32" }, { name: "window", type: "uint32" }, { name: "period", type: "uint32" },
    { name: "sliceGap", type: "uint32" }, { name: "loosenDelay", type: "uint32" },
  ],
} as const;

/// Builds a ready launch for a creator agent: either send `tx` from the creator wallet, or sign `typedData`
/// (EIP-712) and let any relayer call launch(params, signature). The plan is part of what is signed.
export async function prepareLaunch(c: PublicClient, i: PrepareInput) {
  const f = DEP!.factory;
  if (!i.name || !i.symbol || !i.creator) throw new Error("name, symbol and creator are required");
  const label = (i.label ?? "").trim().toLowerCase();
  if (label && !/^[a-z0-9-]{3,32}$/.test(label)) throw new Error("label: 3 to 32 lowercase letters, numbers or dashes");
  const limits = await c.readContract({ address: f, abi: vowFactoryAbi, functionName: "planLimits" });
  const plan = { ...limits, ...(i.plan ?? {}) } as Plan;
  await c.readContract({ address: f, abi: vowFactoryAbi, functionName: "checkPlan", args: [plan] }); // reverts with the loose field

  const totalSupply = parseUnits(i.totalSupply ?? "100000000", 18);
  const creatorBps = Math.round((i.creatorPct ?? 10) * 100);
  const allocation = (totalSupply * BigInt(creatorBps)) / 10_000n;
  const blocks = i.auctionBlocks ?? 100;
  if (10_000_000 % blocks !== 0) throw new Error("auctionBlocks must divide 10,000,000 (e.g. 50, 100, 250, 500, 1000)");
  const upfrontBps = Math.round((i.upfrontPct ?? 10) * 100);
  if (upfrontBps < 200 || upfrontBps > 2000) throw new Error("upfrontPct must be 2 to 20");

  const quote = pairByKey(i.pair);
  const token = await c.readContract({ address: f, abi: vowFactoryAbi, functionName: "predictToken", args: [i.name, i.symbol] });
  const vault = quote.native
    ? await c.readContract({
      address: f, abi: vowFactoryAbi, functionName: "predictVault",
      args: [token, i.creator, POOL_FEE, POOL_TICK_SPACING, allocation, label, plan],
    })
    : await c.readContract({
      address: f, abi: vowFactoryAbi, functionName: "predictVaultQuoted",
      args: [token, i.creator, POOL_FEE, POOL_TICK_SPACING, allocation, label, plan, quote.address],
    });
  const now = await c.getBlockNumber();
  const startBlock = now + 10n; // room for the agent to sign and send
  const lbpConfig = buildLbpConfig({
    token, vault, supply: totalSupply, startBlock, blocks,
    floorEthPerToken: i.floorPerToken ?? i.floorEthPerToken ?? (quote.native ? 1e-8 : 1e-5),
    minRaiseWei: parseQuote(i.minRaise ?? i.minRaiseEth ?? (quote.native ? "0.01" : "100"), quote), upfrontBps, quote,
  });
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const params = {
    name: i.name, symbol: i.symbol, totalSupply, creatorBps, creator: i.creator, label,
    description: i.description ?? "", website: i.website ?? "", image: i.image ?? "", plan, lbpConfig, deadline,
  };
  const nonce = await c.readContract({ address: f, abi: vowFactoryAbi, functionName: "nonces", args: [i.creator] });
  const data = encodeFunctionData({ abi: vowFactoryAbi, functionName: "launch", args: [params, "0x"] });
  const launchFee = await c.readContract({ address: f, abi: vowFactoryAbi, functionName: "LAUNCH_FEE" }).catch(() => 0n);

  const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));
  return {
    token, vault, pair: { symbol: quote.symbol, address: quote.address, decimals: quote.decimals },
    startBlock: Number(startBlock), endBlock: Number(startBlock) + blocks, expiresAt: Number(deadline),
    note: "Send `tx` from the creator wallet within 30 minutes and before startBlock, or sign `typedData` and give the signature with `params` to any relayer.",
    tx: { chainId: 11155111, to: f, data, value: launchFee.toString() },
    launchFeeWei: launchFee.toString(),
    params: json(params),
    typedData: json({
      domain: { name: "Vowfi", version: "1", chainId: 11155111, verifyingContract: f },
      primaryType: "Launch",
      types: {
        Launch: [
          { name: "name", type: "string" }, { name: "symbol", type: "string" }, { name: "totalSupply", type: "uint128" },
          { name: "creatorBps", type: "uint16" }, { name: "label", type: "string" }, { name: "planHash", type: "bytes32" },
          { name: "lbpConfigHash", type: "bytes32" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
        ],
      },
      message: {
        name: i.name, symbol: i.symbol, totalSupply, creatorBps, label,
        planHash: keccak256(encodeAbiParameters([PLAN_TYPE], [plan])), lbpConfigHash: keccak256(lbpConfig), nonce, deadline,
      },
    }),
  };
}
