import { parseAbi } from "viem";

export const erc20Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

// Uniswap Continuous Clearing Auction v2.1.0 (functions checked against the live Sepolia contract)
export const ccaAbi = parseAbi([
  "function token() view returns (address)",
  "function startBlock() view returns (uint64)",
  "function endBlock() view returns (uint64)",
  "function claimBlock() view returns (uint64)",
  "function floorPrice() view returns (uint256)",
  "function tickSpacing() view returns (uint256)",
  "function clearingPrice() view returns (uint256)",
  "function currencyRaised() view returns (uint256)",
  "function isGraduated() view returns (bool)",
  "function totalSupply() view returns (uint256)",
  "function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes hookData) payable returns (uint256)",
  "function checkpoint()",
  "function exitBid(uint256 bidId)",
  "function exitPartiallyFilledBid(uint256 bidId, uint64 lastFullyFilledCheckpointBlock, uint64 outbidBlock)",
  "function lastCheckpointedBlock() view returns (uint64)",
  "function checkpoints(uint64 blockNumber) view returns (uint256 clearingPrice, uint256 currencyRaisedAtClearingPriceQ96_X7, uint256 cumulativeMpsPerPrice, uint24 cumulativeMps, uint64 prev, uint64 next)",
  "function claimTokens(uint256 bidId)",
  "function bids(uint256) view returns (uint64 startBlock, uint24 startCumulativeMps, uint64 exitedBlock, uint256 maxPrice, address owner, uint256 amountQ96, uint256 tokensFilled)",
  "event BidSubmitted(uint256 indexed id, address indexed owner, uint256 price, uint128 amount)",
]);

export const lbpStrategyAbi = parseAbi(["function migrate(address initializer)"]);
/// Gas for migrate: pool creation runs inside a try/catch, so too little gas recovers the funds without a pool.
export const MIGRATE_GAS = 8_000_000n;

export const poolManagerAbi = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

export const resolverAbi = parseAbi([
  "function resolve(bytes name, bytes data) view returns (bytes)",
  "function text(bytes32 node, string key) view returns (string)",
]);

export const positionManagerAbi = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 indexed id)",
  "function getPoolAndPositionInfo(uint256 tokenId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, uint256 info)",
]);
