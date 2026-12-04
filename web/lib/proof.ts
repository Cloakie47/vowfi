import { type Address, BaseError, ContractFunctionRevertedError, type PublicClient, parseAbi } from "viem";
import { vowVaultAbi } from "./abis";

/// Five live enforcement tests: five specific attempts to break the plan, run against the live contracts. They show
/// these five rules hold right now; they do not prove that no other attack exists. Every attempt is an eth_call from the
/// creator's real address (or a stranger's), so the answer is exactly what the chain would do. Nothing is sent.
/// Used by the token page, GET /api/proof/<token> and web/scripts/rules-proof.mjs (same five attempts).

const tokenAbi = parseAbi([
  "function transferFrom(address from, address to, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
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
  /// Facts read before the attempt that show the rejection comes from the intended rule, not a setup problem.
  evidence?: string;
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
    case "ERC20InsufficientAllowance": return "The creator tried to move tokens out of the vault directly. The contract rejected the transfer because the vault does not grant that allowance.";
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
  // Evidence for the direct-transfer test: the creator has no allowance, and the vault holds the tokens, so the
  // allowance rule is what blocks it. Control: the same transfer sent by the vault itself would go through.
  const [allowance, control] = await Promise.all([
    c.readContract({ address: t.token, abi: tokenAbi, functionName: "allowance", args: [t.vault, t.creator] }),
    c.simulateContract({ address: t.token, abi: tokenAbi, account: t.vault, functionName: "transfer", args: [t.creator, amt] })
      .then(() => true, () => false),
  ]);
  const transferEvidence = `Read first: allowance(vault, creator) = ${fmt(allowance)} ${t.symbol}; vault balance = ${fmt(t.held)} ${t.symbol}. ` +
    (control
      ? "Control: the same transfer sent by the vault itself would succeed, so only the missing allowance stops the creator. The vault's code never grants one; its tokens leave only through plan sales into the pool or burns."
      : t.held === 0n
        ? "The vault is empty (the share was burned), so there is nothing to move either way."
        : "Control call could not be simulated; the rejection still names the allowance rule.");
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
      out.push({
        title: a.title, call: a.call, result: "rejected", error: name, args: args.map(String), meaning: meaning(name, args, t.symbol),
        ...(a.call.includes("transferFrom") ? { evidence: transferEvidence } : {}),
      });
    }
  }
  return out;
}
