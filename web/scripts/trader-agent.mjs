// Vowfi trader agent demo: an outside agent that knows nothing about Vowfi except a name.
// It finds the Vowfi verifier through ENS, asks it about each token, checks the answer on chain,
// applies its own rules, and only then buys through Uniswap.
//
// Usage from web/ (test wallet only; never a real key):
//   TRADER_KEY=0x... node scripts/trader-agent.mjs luna.vowfi.eth 0x...someToken nova.vowfi.eth
// Options: RPC_URL, MCP_URL (testing only), BUY_ETH (default 0.001), AVOID (reason codes to refuse, default "sale_window,concentration").
import { createPublicClient, createWalletClient, http, isAddress, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

const RPC = process.env.RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const BUY_ETH = process.env.BUY_ETH || "0.001";
const AVOID = (process.env.AVOID || "sale_window,concentration").split(",").filter(Boolean);
const targets = process.argv.slice(2);
if (!targets.length) throw new Error("give token names or addresses, e.g. nova.vowfi.eth");

const pc = createPublicClient({ chain: sepolia, transport: http(RPC) });
const account = process.env.TRADER_KEY ? privateKeyToAccount(process.env.TRADER_KEY) : null;
const wc = account ? createWalletClient({ account, chain: sepolia, transport: http(RPC) }) : null;
const out = (o) => console.log(JSON.stringify(o));

// 1. Discovery: the only thing the agent knows is the ENS name vowfi.eth.
const text = (key) => pc.getEnsText({ name: normalize("vowfi.eth"), key });
const [ensMcp, factory, context] = await Promise.all([text("agent-endpoint[mcp]"), text("vow.factory"), text("agent-context")]);
const mcp = process.env.MCP_URL || ensMcp; // MCP_URL only for testing a local server
out({ step: "discover", name: "vowfi.eth", mcp, factory, context: context?.slice(0, 90) + "..." });
if (!mcp || !factory || !isAddress(factory)) throw new Error("vowfi.eth does not publish an MCP endpoint and factory");

let id = 0;
async function tool(name, args) {
  const res = await fetch(mcp, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result.structuredContent;
}

const factoryAbi = parseAbi(["function vaultOf(address token) view returns (address)"]);
const vaultAbi = parseAbi(["function creatorShare() view returns (uint256)", "function totalSold() view returns (uint256)"]);

for (const target of targets) {
  // 2. Ask the verifier.
  const report = await tool("check_token", { token: target });
  const codes = report.reasons.map((r) => r.code);
  out({ step: "check", target, verdict: report.verdict, codes });

  // 3. Do not trust the answer: verify it on chain with the factory found through ENS.
  let onchain = { vowfiVault: null };
  if (report.token && isAddress(report.token)) {
    const vault = await pc.readContract({ address: factory, abi: factoryAbi, functionName: "vaultOf", args: [report.token] });
    onchain = { vowfiVault: /^0x0+$/.test(vault) ? null : vault };
    if (onchain.vowfiVault) {
      const [share, sold] = await Promise.all([
        pc.readContract({ address: vault, abi: vaultAbi, functionName: "creatorShare" }),
        pc.readContract({ address: vault, abi: vaultAbi, functionName: "totalSold" }),
      ]);
      onchain.creatorShareLeft = (share - sold).toString();
    }
    if (report.ensProof && report.ensProof.vault.toLowerCase() !== String(onchain.vowfiVault).toLowerCase()) {
      out({ step: "decide", target, decision: "refuse", codes: ["ens_vault_mismatch_onchain"] });
      continue;
    }
  }

  // 4. The agent's own rules.
  const hit = codes.filter((c) => AVOID.includes(c));
  if (report.verdict === "fail" || !onchain.vowfiVault || hit.length) {
    const why = report.verdict === "fail" ? report.reasons.filter((r) => r.level === "fail").map((r) => r.code) : hit.length ? hit : ["no_vowfi_vault"];
    out({ step: "decide", target, decision: "refuse", codes: why, onchain });
    continue;
  }
  out({ step: "decide", target, decision: "buy", ethIn: BUY_ETH, onchain });

  // 5. Get a checked Uniswap buy and sign it.
  const buy = await tool("prepare_buy", { token: target, ethIn: BUY_ETH, buyer: account?.address, slippagePct: 3 });
  if (!buy.ok) {
    out({ step: "buy", target, decision: "refuse", reason: buy.refused });
    continue;
  }
  out({ step: "quote", target, tokensOut: buy.quote?.tokensOut ?? buy.quote, router: buy.tx.to });
  if (!wc) {
    out({ step: "buy", target, note: "no TRADER_KEY set, not sending" });
    continue;
  }
  if (Number(buy.tx.chainId) !== sepolia.id) throw new Error("wrong chain in prepared tx");
  const hash = await wc.sendTransaction({ to: buy.tx.to, data: buy.tx.data, value: BigInt(buy.tx.value) });
  const r = await pc.waitForTransactionReceipt({ hash });
  out({ step: "bought", target, tx: hash, status: r.status, gasUsed: r.gasUsed.toString() });
}
