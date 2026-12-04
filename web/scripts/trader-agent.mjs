// Vowfi trader agent demo: an outside agent that knows nothing about Vowfi except a name.
// It finds the Vowfi verifier through ENS, asks it about each token, checks the answer on chain,
// applies its own rules, explains every decision, and only then buys through Uniswap.
// Vowfi checks rules (who can sell, how fast, where the liquidity is). It does not predict price:
// a token can pass every check and still lose value.
//
// Usage from web/ (test wallet only; never a real key):
//   node scripts/trader-agent.mjs luna.vowfi.eth 0x...someToken nova.vowfi.eth
//   $env:TRADER_KEY="0x..."; node scripts/trader-agent.mjs nova.vowfi.eth     (sends the buy)
// Flags: --json (one JSON line per step, for logs and other programs)
// Options: RPC_URL, MCP_URL (testing only), BUY_ETH (default 0.001), AVOID (reason codes to refuse,
// default "sale_window,concentration"), NO_COLOR.
import {
  BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, decodeErrorResult, formatEther,
  http, isAddress, parseAbi, parseEther,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

const args = process.argv.slice(2);
const JSON_MODE = args.includes("--json");
const targets = args.filter((a) => !a.startsWith("--"));
const RPC = process.env.RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const BUY_ETH = process.env.BUY_ETH || "0.001";
const AVOID = (process.env.AVOID ?? "sale_window,concentration").split(",").map((s) => s.trim()).filter(Boolean);
if (!targets.length) {
  console.error("Give token names or addresses, for example: node scripts/trader-agent.mjs nova.vowfi.eth");
  process.exit(2);
}

// ---------- output ----------
const COLOR = !JSON_MODE && process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const red = paint("1;31"), green = paint("1;32"), yellow = paint("1;33"), dim = paint("2"), bold = paint("1");
const say = (...l) => { if (!JSON_MODE) console.log(...l); };
const emit = (o) => { if (JSON_MODE) console.log(JSON.stringify(o)); };
const short = (a) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : "none");
const tokens = (wei) => Number(formatEther(BigInt(wei))).toLocaleString("en-US", { maximumFractionDigits: 0 });
function banner(text, color) {
  const line = "#".repeat(text.length + 8);
  say(color(line)); say(color(`##  ${text}  ##`)); say(color(line));
}

// ---------- reliability ----------
async function retry(what, fn, tries = 3) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      if (e?.noRetry || i === tries) break;
      say(dim(`  (${what} failed, retry ${i}/${tries - 1}: ${String(e?.shortMessage ?? e?.message ?? e).split("\n")[0]})`));
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
  throw last;
}

const pc = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 20_000, retryCount: 3 }) });
const account = process.env.TRADER_KEY ? privateKeyToAccount(process.env.TRADER_KEY) : null;
const wc = account ? createWalletClient({ account, chain: sepolia, transport: http(RPC, { timeout: 20_000 }) }) : null;

const factoryAbi = parseAbi(["function vaultOf(address token) view returns (address)"]);
const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);
// Errors a buy can hit on the way through Universal Router and the Vowfi pool.
const buyErrorsAbi = parseAbi([
  "error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)",
  "error TransactionDeadlinePassed()",
  "error ExecutionFailed(uint256 commandIndex, bytes message)",
  "error WrappedError(address target, bytes4 selector, bytes reason, bytes details)",
  "error PriceLimitAlreadyExceeded(uint160 sqrtPriceCurrentX96, uint160 sqrtPriceLimitX96)",
  "error PoolNotInitialized()",
  "error Error(string)",
]);

// ---------- 1. discovery through ENS ----------
const text = (key) => retry(`ENS ${key}`, () => pc.getEnsText({ name: normalize("vowfi.eth"), key }));
let mcp, factory, context;
try {
  const [ensMcp, f, ctx] = await Promise.all([text("agent-endpoint[mcp]"), text("vow.factory"), text("agent-context")]);
  mcp = process.env.MCP_URL || ensMcp;
  factory = f;
  context = ctx;
} catch (e) {
  banner("STOP: could not read vowfi.eth from ENS", red);
  say(String(e?.shortMessage ?? e?.message ?? e));
  process.exit(1);
}
emit({ step: "discover", name: "vowfi.eth", mcp, factory, context: context ? context.slice(0, 90) + "..." : null });
say(bold("Step 1. Find Vowfi through ENS (the agent only knows the name vowfi.eth)"));
say(`  agent-endpoint[mcp] = ${mcp}${process.env.MCP_URL ? dim("  (overridden by MCP_URL for testing)") : ""}`);
say(`  vow.factory         = ${factory}`);
say(`  agent-context       = ${dim((context ?? "").slice(0, 90) + "...")}`);
say(`  my rules: refuse any Vowfi "fail"; also refuse these warnings: ${AVOID.join(", ") || "none"}; buy ${BUY_ETH} ETH`);
if (!mcp || !factory || !isAddress(factory)) {
  banner("STOP: vowfi.eth does not publish an MCP endpoint and a factory", red);
  process.exit(1);
}

let id = 0;
async function tool(name, toolArgs) {
  return retry(`MCP ${name}`, async () => {
    const res = await fetch(mcp, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: toolArgs } }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
    const j = await res.json();
    if (j.error) throw new Error(`MCP error: ${j.error.message}`);
    if (j.result?.isError) {
      const err = new Error(`${name} answered with an error: ${j.result.content?.[0]?.text ?? "unknown"}`);
      err.noRetry = true;
      throw err;
    }
    if (!j.result?.structuredContent) throw new Error(`${name} returned no result`);
    return j.result.structuredContent;
  });
}

function revertReason(e) {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r?.data?.errorName) return `${r.data.errorName}(${(r.data.args ?? []).map(String).join(", ")})`;
    const raw = e.walk((x) => typeof x?.data === "string" && x.data.startsWith("0x"))?.data;
    if (raw && raw.length >= 10) {
      try { const d = decodeErrorResult({ abi: buyErrorsAbi, data: raw }); return `${d.errorName}(${(d.args ?? []).map(String).join(", ")})`; } catch { return `unknown error ${raw.slice(0, 10)}`; }
    }
    return e.shortMessage;
  }
  return String(e?.message ?? e);
}

// ---------- 2 to 5, per token ----------
const results = [];
for (const target of targets) {
  say("");
  say(bold(`==== ${target} ${"=".repeat(Math.max(4, 60 - target.length))}`));
  const row = { target, verdict: "-", decision: "refuse", decidedBy: "", why: "" };
  try {
    // 2. Ask the verifier.
    const report = await tool("check_token", { token: target });
    const reasons = report.reasons ?? [];
    const fails = reasons.filter((r) => r.level === "fail");
    const warns = reasons.filter((r) => r.level === "warn");
    const passes = reasons.filter((r) => r.level === "pass");
    row.verdict = report.verdict;
    emit({ step: "check", target, verdict: report.verdict, fail: fails.map((r) => r.code), warn: warns.map((r) => r.code), pass: passes.map((r) => r.code) });
    const vColor = report.verdict === "pass" ? green : report.verdict === "caution" ? yellow : red;
    say(`Step 2. Ask Vowfi (check_token): verdict ${vColor(report.verdict.toUpperCase())}. ${dim(report.summary ?? "")}`);
    for (const r of fails) say(`  ${red("FAIL")} ${r.code}: ${r.text}`);
    for (const r of warns) say(`  ${yellow("WARN")} ${r.code}: ${r.text}`);
    if (passes.length) say(`  ${green("PASS")} ${passes.length} checks: ${dim(passes.map((r) => r.code).join(", "))}`);

    // 3. Do not trust the answer: verify it on chain with the factory found through ENS.
    let vowfiVault = null;
    let creatorLeft = null;
    if (report.token && isAddress(report.token)) {
      const vault = await retry("factory.vaultOf", () => pc.readContract({ address: factory, abi: factoryAbi, functionName: "vaultOf", args: [report.token] }));
      vowfiVault = /^0x0+$/.test(vault) ? null : vault;
      if (vowfiVault) {
        // What the vault really holds now (after any burn), not what the plan once allowed.
        creatorLeft = await retry("vault balance", () => pc.readContract({ address: report.token, abi: erc20Abi, functionName: "balanceOf", args: [vowfiVault] }));
      }
    }
    const ensVault = report.ensProof?.vault ?? null;
    const ensMatches = !ensVault || (vowfiVault && ensVault.toLowerCase() === vowfiVault.toLowerCase());
    emit({ step: "verify", target, token: report.token ?? null, vowfiVault, ensVault, ensMatches, creatorTokensLeft: creatorLeft?.toString() ?? null });
    if (report.token && isAddress(report.token)) say(`Step 3. Check it myself on chain: factory.vaultOf(${short(report.token)}) = ${vowfiVault ? vowfiVault : red("no Vowfi vault")}`);
    else say(`Step 3. Check it myself on chain: ${red("no token address to check")}`);
    if (ensVault) say(`  ENS name points to vault ${short(ensVault)}: ${ensMatches ? green("matches the factory") : red("DOES NOT MATCH the factory")}`);
    if (creatorLeft !== null) say(`  creator tokens held by the vault now: ${tokens(creatorLeft)}`);

    // 4. Decide, and say who decided.
    let why;
    if (!ensMatches) {
      row.decidedBy = "on-chain check"; why = [{ code: "ens_vault_mismatch_onchain", text: "The ENS name's vault is not the factory's vault for this token." }];
    } else if (report.verdict === "fail") {
      row.decidedBy = "Vowfi rules (verdict fail)"; why = fails;
    } else if (!vowfiVault) {
      row.decidedBy = "on-chain check"; why = [{ code: "no_vowfi_vault", text: "The factory has no vault for this token." }];
    } else {
      const hit = warns.filter((r) => AVOID.includes(r.code));
      if (hit.length) { row.decidedBy = `my own rule (AVOID=${AVOID.join(",")})`; why = hit; }
    }
    if (why) {
      row.why = why.map((r) => r.code).join(", ");
      emit({ step: "decide", target, decision: "refuse", decidedBy: row.decidedBy, why });
      banner(`REFUSE ${target}`, red);
      say(`  decided by: ${row.decidedBy}`);
      for (const r of why) say(`  because ${r.code}: ${r.text}`);
      if (row.decidedBy.startsWith("my own rule")) say(dim("  (Vowfi did not fail this token; it warned. Refusing is this agent's choice.)"));
      results.push(row);
      continue;
    }
    row.decision = "buy"; row.decidedBy = "all checks met my rules";
    emit({ step: "decide", target, decision: "buy", ethIn: BUY_ETH, ignoredWarnings: warns.map((r) => r.code) });
    say(green(`Step 4. Decision: BUY ${BUY_ETH} ETH`) + ` because Vowfi said ${report.verdict} and none of my refuse codes appeared${warns.length ? ` (warnings I accept: ${warns.map((r) => r.code).join(", ")})` : ""}.`);
    say(dim("  This checks the rules, not the price: the token can still lose value."));

    // 5. Get a checked Uniswap buy, simulate it, then sign it.
    const buy = await tool("prepare_buy", { token: target, ethIn: BUY_ETH, buyer: account?.address, slippagePct: 3 });
    if (!buy.ok) {
      row.decision = "refuse"; row.decidedBy = "prepare_buy"; row.why = buy.refused;
      emit({ step: "buy", target, decision: "refuse", reason: buy.refused });
      banner(`NO BUY: ${buy.refused}`, red);
      results.push(row);
      continue;
    }
    if (Number(buy.tx.chainId) !== sepolia.id) throw new Error("prepared transaction is for the wrong chain");
    if (buy.tx.value !== parseEther(BUY_ETH).toString()) throw new Error("prepared transaction spends a different amount than asked");
    emit({ step: "quote", target, tokensOut: buy.quote.tokensOut, minTokensOut: buy.quote.minTokensOut, router: buy.tx.to });
    say(`Step 5. Uniswap quote (V4Quoter, exact Vowfi pool): ${tokens(parseEther(buy.quote.tokensOut))} tokens for ${BUY_ETH} ETH, at least ${tokens(parseEther(buy.quote.minTokensOut))} after 3% slippage`);
    say(`  router ${buy.tx.to} (Universal Router)`);
    if (!wc) {
      emit({ step: "buy", target, note: "no TRADER_KEY set, not sending" });
      say(yellow("  No TRADER_KEY set: stopping before sending (dry run)."));
      row.why = "dry run, not sent";
      results.push(row);
      continue;
    }
    const value = BigInt(buy.tx.value);
    const bal = await pc.getBalance({ address: account.address });
    if (bal < value + parseEther("0.0005")) throw new Error(`test wallet ${short(account.address)} has ${formatEther(bal)} ETH, not enough for ${BUY_ETH} plus gas`);
    try {
      await pc.call({ account: account.address, to: buy.tx.to, data: buy.tx.data, value });
    } catch (e) {
      const reason = revertReason(e);
      row.decision = "refuse"; row.decidedBy = "contract (simulation)"; row.why = reason;
      emit({ step: "buy", target, decision: "rejected_by_contract", reason });
      banner(`BUY REJECTED BY THE CONTRACT: ${reason}`, red);
      say("  Nothing was sent. The simulation of the exact transaction reverted.");
      results.push(row);
      continue;
    }
    const hash = await wc.sendTransaction({ to: buy.tx.to, data: buy.tx.data, value });
    say(`  sent ${hash}, waiting...`);
    const r = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
    emit({ step: "bought", target, tx: hash, status: r.status, gasUsed: r.gasUsed.toString() });
    if (r.status !== "success") {
      row.decision = "refuse"; row.decidedBy = "contract (on chain)"; row.why = `reverted, tx ${hash}`;
      banner(`BUY REVERTED ON CHAIN: ${hash}`, red);
    } else {
      row.why = `tx ${hash}`;
      banner(`BOUGHT ${target}`, green);
      say(`  https://sepolia.etherscan.io/tx/${hash}`);
    }
    results.push(row);
  } catch (e) {
    row.decision = "error"; row.decidedBy = "agent stopped safely"; row.why = String(e?.shortMessage ?? e?.message ?? e).split("\n")[0];
    emit({ step: "error", target, error: row.why });
    banner(`ERROR, NOTHING BOUGHT: ${row.why}`, red);
    results.push(row);
  }
}

// ---------- summary ----------
say("");
say(bold("Summary"));
const pad = (s, n) => String(s).padEnd(n);
say(`  ${pad("token", 46)} ${pad("vowfi", 8)} ${pad("decision", 9)} decided by / why`);
for (const r of results) {
  const d = r.decision === "buy" ? green(pad("BUY", 9)) : red(pad(r.decision.toUpperCase(), 9));
  say(`  ${pad(r.target, 46)} ${pad(r.verdict, 8)} ${d} ${r.decidedBy}${r.why ? `: ${r.why}` : ""}`);
}
emit({ step: "summary", results });
process.exitCode = results.some((r) => r.decision === "error") ? 1 : 0;
