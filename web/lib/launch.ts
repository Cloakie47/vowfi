import { type Address, type Hex, encodeAbiParameters, encodePacked } from "viem";
import { DEP, LP_RESERVE_BPS, POOL_FEE, POOL_TICK_SPACING, PRICE_UNIT } from "./config";
import { ETH_QUOTE, type Quote, stepsPerUnit, tickQ96 } from "./pairs";

const Q96 = 1n << 96n;
export const TICK_Q96 = Q96 / PRICE_UNIT; // ETH pairs; see tickQ96(quote) for any pair

const auctionParams = {
  type: "tuple",
  components: [
    { name: "currency", type: "address" },
    { name: "tokensRecipient", type: "address" },
    { name: "fundsRecipient", type: "address" },
    { name: "startBlock", type: "uint64" },
    { name: "endBlock", type: "uint64" },
    { name: "claimBlock", type: "uint64" },
    { name: "tickSpacing", type: "uint256" },
    { name: "validationHook", type: "address" },
    { name: "floorPrice", type: "uint256" },
    { name: "requiredCurrencyRaised", type: "uint128" },
    { name: "auctionStepsData", type: "bytes" },
  ],
} as const;

const migratorParams = {
  type: "tuple",
  components: [
    { name: "token", type: "address" },
    { name: "currency", type: "address" },
    { name: "migrationBlock", type: "uint64" },
    { name: "reservedTokenAmountForLP", type: "uint128" },
    { name: "recipient", type: "address" },
    { name: "positionRecipient", type: "address" },
    {
      name: "poolParameters",
      type: "tuple",
      components: [
        { name: "fee", type: "uint24" },
        { name: "tickSpacing", type: "int24" },
        { name: "hook", type: "address" },
      ],
    },
    { name: "positionDefinitions", type: "bytes" },
    { name: "lpAllocationSchedule", type: "bytes" },
  ],
} as const;

/// Auction length must divide 10,000,000 so each block sells an equal share.
export const AUCTION_LENGTHS = [
  { blocks: 50, label: "50 blocks (about 10 minutes)" },
  { blocks: 100, label: "100 blocks (about 20 minutes)" },
  { blocks: 250, label: "250 blocks (about 50 minutes)" },
  { blocks: 500, label: "500 blocks (about 1.7 hours)" },
  { blocks: 1000, label: "1,000 blocks (about 3.3 hours)" },
  { blocks: 5000, label: "5,000 blocks (about 17 hours)" },
];

/// Same layout as script/DemoLaunch.s.sol and the fork tests: abi.encode(MigratorParameters, abi.encode(AuctionParameters))
export function buildLbpConfig(o: {
  token: Address;
  vault: Address;
  supply: bigint;
  startBlock: bigint;
  blocks: number;
  floorEthPerToken: number; // floor price in the pair currency per token (named for ETH, kept for older callers)
  minRaiseWei: bigint; // minimum raise in the pair currency's smallest unit
  quote?: Quote; // the pool pair; default ETH
  upfrontBps: number; // share of the raise the creator gets at once (200 to 2000; Vowfi's 2% raise fee comes out of it); the rest seeds the pool
}): Hex {
  const dep = DEP!;
  const endBlock = o.startBlock + BigInt(o.blocks);
  const mps = BigInt(10_000_000 / o.blocks);
  const step = (mps << 40n) | BigInt(o.blocks);
  const q = o.quote ?? ETH_QUOTE;
  const tick = tickQ96(q);
  const floorSteps = BigInt(Math.max(1, Math.round(o.floorEthPerToken * Number(stepsPerUnit(q)))));
  const auction = encodeAbiParameters(
    [auctionParams],
    [
      {
        currency: q.address,
        tokensRecipient: o.vault,
        fundsRecipient: dep.lbpStrategy,
        startBlock: o.startBlock,
        endBlock,
        claimBlock: endBlock,
        tickSpacing: tick,
        validationHook: dep.factory, // the factory caps the creator wallet's own bids
        floorPrice: tick * floorSteps,
        requiredCurrencyRaised: o.minRaiseWei,
        auctionStepsData: encodePacked(["uint64"], [step]),
      },
    ],
  );
  const brackets = encodeAbiParameters(
    [{ type: "tuple[]", components: [{ name: "lowerThreshold", type: "uint128" }, { name: "rate", type: "uint24" }] }],
    [[{ lowerThreshold: 0n, rate: (10_000 - o.upfrontBps) * 1000 }]],
  );
  const positions = encodeAbiParameters(
    [
      {
        type: "tuple[]",
        components: [
          { name: "offsetLower", type: "int24" },
          { name: "offsetUpper", type: "int24" },
          { name: "weight", type: "uint24" },
          { name: "overridePositionRecipient", type: "address" },
        ],
      },
    ],
    [[]],
  );
  return encodeAbiParameters(
    [migratorParams, { type: "bytes" }],
    [
      {
        token: o.token,
        currency: q.address,
        migrationBlock: endBlock + 1n,
        reservedTokenAmountForLP: (o.supply * LP_RESERVE_BPS) / 10_000n,
        recipient: o.vault,
        positionRecipient: dep.liquidityLock,
        poolParameters: { fee: POOL_FEE, tickSpacing: POOL_TICK_SPACING, hook: dep.poolHook },
        positionDefinitions: positions,
        lpAllocationSchedule: brackets,
      },
      auction,
    ],
  );
}
