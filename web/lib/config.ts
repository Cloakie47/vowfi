import type { Address } from "viem";
import deployments from "./deployments.json";

export type Deployment = {
  chainId: number;
  deployBlock: number;
  demoClock: boolean;
  factory: Address;
  ens: Address;
  ensRegistry: Address;
  liquidityLock: Address;
  launcher: Address;
  lbpStrategy: Address;
  poolManager: Address;
  positionManager: Address;
  poolHook: Address;
  universalRouter: Address;
  v4Quoter: Address;
  /// Stablecoins a creator may pick as the pool pair (from the ninth deployment on). Missing = ETH only.
  usdc?: Address;
  usdt?: Address;
};

const all = deployments as Record<string, Deployment>;
export const DEPLOYMENT_NAME =
  process.env.NEXT_PUBLIC_DEPLOYMENT ?? ("sepolia" in all ? "sepolia" : "local");
export const DEP: Deployment | undefined = all[DEPLOYMENT_NAME];

export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
/// Local click-testing only: an anvil fork with --auto-impersonate signs for this address.
export const DEV_ACCOUNT = (process.env.NEXT_PUBLIC_DEV_ACCOUNT || undefined) as Address | undefined;

export const ENS_PARENT = "vowfi.eth";
export const EXPLORER = "https://sepolia.etherscan.io";

// Launch defaults (same as script/DemoLaunch.s.sol)
export const POOL_FEE = 0x800000; // dynamic: VowHook sets 1%, or 2% for other sellers while a creator sale is announced or running
export const POOL_TICK_SPACING = 60;
export const LP_RESERVE_BPS = 4000n; // 40% of supply reserved for pool liquidity
export const LP_RATE = 8_000_000; // 80% of the raise goes into pool liquidity
export const PRICE_UNIT = 100_000_000n; // ETH pairs: auction prices move in steps of 1e-8 ETH per token (see lib/pairs.ts)
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as const; // Uniswap Permit2, same address on every chain
