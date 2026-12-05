import { type Address, type PublicClient, maxUint160, maxUint256, parseAbi } from "viem";
import { PERMIT2 } from "./config";

/// Uniswap's auction and Universal Router take stablecoins through Permit2: the payer approves Permit2 once
/// for the stablecoin, then lets the spender (the auction or the router) use it through Permit2.
/// approve is declared without a return value so tokens that return nothing (USDT) work too.
export const tokenApproveAbi = parseAbi([
  "function approve(address spender, uint256 amount)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);
export const permit2Abi = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);

const MAX_EXPIRY = 2 ** 48 - 1;

export type ApprovalStep = { label: string; address: Address; abi: typeof tokenApproveAbi | typeof permit2Abi; functionName: "approve"; args: readonly unknown[] };

/// The approvals still missing for `owner` to pay `amount` of `token` to `spender`. With no owner, both steps.
export async function permit2Steps(c: PublicClient, token: Address, symbol: string, spender: Address, amount: bigint, owner?: Address) {
  const steps: ApprovalStep[] = [];
  const [erc20Allowance, p2] = owner
    ? await Promise.all([
      c.readContract({ address: token, abi: tokenApproveAbi, functionName: "allowance", args: [owner, PERMIT2] }),
      c.readContract({ address: PERMIT2, abi: permit2Abi, functionName: "allowance", args: [owner, token, spender] }),
    ])
    : [0n, [0n, 0, 0] as const];
  if (erc20Allowance < amount) {
    steps.push({ label: `Approve ${symbol} for Permit2`, address: token, abi: tokenApproveAbi, functionName: "approve", args: [PERMIT2, maxUint256] });
  }
  const now = Math.floor(Date.now() / 1000);
  if (p2[0] < amount || Number(p2[1]) <= now) {
    steps.push({ label: `Allow ${symbol} through Permit2`, address: PERMIT2, abi: permit2Abi, functionName: "approve", args: [token, spender, maxUint160, MAX_EXPIRY] });
  }
  return steps;
}
