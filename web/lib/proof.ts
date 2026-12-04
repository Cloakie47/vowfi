import { type Address, BaseError, ContractFunctionRevertedError, type PublicClient, parseAbi } from "viem";
import { vowVaultAbi } from "./abis";

/// The creator tries to break their own plan; the live contracts say no. Every attempt is an eth_call from the
/// creator's real address (or a stranger's), so the answer is exactly what the chain would do. Nothing is sent.
/// Used by the token page, GET /api/proof/<token> and web/scripts/rules-proof.mjs (same five attempts).

const tokenAbi = parseAbi([
  "function transferFrom(address from, address to, uint256 amount) returns (bool)",
  "error InsufficientAllowance()",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
]);
const STRANGER = "0x000000000000000000000000000000000000dEaD" as Address;

export type ProofAttempt = {
  title: string;
  call: string;
  result: "rejected" | "allowed";
  error: string | null;
  args: string[];
  meaning: string;
};

const fmt = (w: bigint) => (Number(w / 10n ** 14n) / 10_000).toLocaleString("en-US", { maximumFractionDigits: 0 });
const when = (t: bigint) => new Date(Number(t) * 1000).toISOString().replace(".000Z", "Z");

function meaning(name: string, a: readonly unknown[], sym: string) {
  switch (name) {
    case "OverCap": return `The plan allows at most ${fmt(a[1] as bigint)} ${sym} in this sale, not ${fmt(a[0] as bigint)}.`;
    case "PeriodNotOver": return `The next sale may be announced only from ${when(a[0] as bigint)}.`;
    case "WindowActive": return "A sale is already announced or running; one at a time.";
    case "NotInWindow": return "Selling is only possible inside an announced sale window, after the notice period.";
    case "SliceTooSoon": return `The next piece may sell only from ${when(a[0] as bigint)}; sales are paced evenly.`;
    case "NothingToSell": return "Nothing is sellable yet at the even pace.";
    case "NotLooser": return "A cap above the factory's limit is refused, and any loosening waits out the delay.";
    case "NotCreator": return "Only the creator can announce a sale.";
    case "InsufficientAllowance":
    case "ERC20InsufficientAllowance": return "The vault never approved anyone to move its tokens; there is no withdraw.";
    case "PoolNotBound": return "No Uniswap pool yet, so nothing can be sold.";
    case "LaunchIsFailed": return "The launch failed; the creator share was burned.";
    default: return "";
  }
}

export async function rulesProof(
  c: PublicClient,
  t: { vault: Address; token: Address; creator: Address; symbol: string; held: bigint; maxCapBps: number },
): Promise<ProofAttempt[]> {
  const base = { address: t.vault, abi: vowVaultAbi, account: t.creator } as const;
  // An empty vault (share burned after a failed launch) would make "move 0 tokens" look allowed: try 1 token.
  const amt = t.held > 0n ? t.held : 10n ** 18n;
  const list = [
    {
      title: "Sell everything in the vault at once",
      call: `vault.announceSale(${fmt(amt)} ${t.symbol}, creator) from the creator`,
      run: () => c.simulateContract({ ...base, functionName: "announceSale", args: [amt, t.creator] }),
    },
    {
      title: "Skip the notice and sell right now",
      call: "vault.executeSlice() from the creator",
      run: () => c.simulateContract({ ...base, functionName: "executeSlice" }),
    },
    {
      title: `Loosen the cap past the factory's limit (${t.maxCapBps / 100}%) to 100%`,
      call: "vault.requestLoosenCap(10000) from the creator",
      run: () => c.simulateContract({ ...base, functionName: "requestLoosenCap", args: [10000] }),
    },
    {
      title: "Pull the tokens straight out of the vault",
      call: `${t.symbol}.transferFrom(vault, creator, ${fmt(amt)}) from the creator`,
      run: () => c.simulateContract({ address: t.token, abi: tokenAbi, account: t.creator, functionName: "transferFrom", args: [t.vault, t.creator, amt] }),
    },
    {
      title: "A stranger announces a sale",
      call: "vault.announceSale(1 token, stranger) from 0x...dEaD",
      run: () => c.simulateContract({ ...base, account: STRANGER, functionName: "announceSale", args: [10n ** 18n, STRANGER] }),
    },
  ];
  const out: ProofAttempt[] = [];
  for (const a of list) {
    try {
      await a.run();
      out.push({ title: a.title, call: a.call, result: "allowed", error: null, args: [], meaning: "Allowed right now: an announced sale is running at the plan's even pace." });
    } catch (e) {
      const r = e instanceof BaseError ? (e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null) : null;
      if (!r) throw e; // a network error is not a rejection
      const name = r.data?.errorName ?? (r.signature ? `unknown ${r.signature}` : "reverted");
      const args = (r.data?.args ?? []) as readonly unknown[];
      out.push({ title: a.title, call: a.call, result: "rejected", error: name, args: args.map(String), meaning: meaning(name, args, t.symbol) });
    }
  }
  return out;
}
