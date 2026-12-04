// Vowfi rules proof: the creator tries to break their own selling plan, and the live contracts say no.
// Every attempt is simulated (eth_call) from the creator's real address against the live Sepolia
// contracts, so the answer is exactly what the chain would do. Nothing is sent and no key is needed.
//
// Usage from web/:  node scripts/rules-proof.mjs nova.vowfi.eth      (or a token address)
// Flags: --json (one JSON line per attempt)
import {
  BaseError, ContractFunctionRevertedError, createPublicClient, formatEther, http, isAddress,
  parseAbi, zeroAddress,
} from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

const args = process.argv.slice(2);
const JSON_MODE = args.includes("--json");
const target = args.find((a) => !a.startsWith("--")) || "nova.vowfi.eth";
const RPC = process.env.RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const COLOR = !JSON_MODE && process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (c) => (s) => (COLOR ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const red = paint("1;31"), green = paint("1;32"), yellow = paint("1;33"), bold = paint("1"), dim = paint("2");
const say = (...l) => { if (!JSON_MODE) console.log(...l); };
const emit = (o) => { if (JSON_MODE) console.log(JSON.stringify(o)); };
const tok = (w) => Number(formatEther(w)).toLocaleString("en-US", { maximumFractionDigits: 0 });
const when = (t) => new Date(Number(t) * 1000).toISOString().replace(".000Z", "Z");

const pc = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 20_000, retryCount: 3 }) });
const vaultAbi = parseAbi([
  "function creator() view returns (address)",
  "function token() view returns (address)",
  "function maxCapBps() view returns (uint16)",
  "function plan() view returns ((uint16 capBps,uint16 impactBps,uint16 tipBps,uint32 notice,uint32 window,uint32 period,uint32 sliceGap,uint32 loosenDelay))",
  "function windowActive() view returns (bool)",
  "function sellableNow() view returns (uint256)",
  "function announceSale(uint256 amount, address payTo)",
  "function executeSlice() returns (uint256, uint256)",
  "function requestLoosenCap(uint16 newBps)",
  "error NotCreator()", "error PoolNotBound()", "error WindowActive()", "error PeriodNotOver(uint64 opensAt)",
  "error OverCap(uint256 requested, uint256 allowed)", "error NotInWindow()", "error SliceTooSoon(uint64 nextAt)",
  "error NothingToSell()", "error NothingSold()", "error NotLooser()", "error LaunchIsFailed()",
]);
const tokenAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)",
  "function transferFrom(address from, address to, uint256 amount) returns (bool)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error InsufficientAllowance()",
]);
const factoryAbi = parseAbi(["function vaultOf(address) view returns (address)"]);

// Explain each contract error in plain words.
function meaning(name, a, sym) {
  switch (name) {
    case "OverCap": return `the plan allows at most ${tok(a[1])} ${sym} in this sale, not ${tok(a[0])}`;
    case "PeriodNotOver": return `the next sale may be announced only from ${when(a[0])}`;
    case "WindowActive": return "a sale is already announced or running; one at a time";
    case "NotInWindow": return "selling is only possible inside an announced sale window, after the notice period";
    case "SliceTooSoon": return `the next piece may sell only from ${when(a[0])}; sales are paced evenly`;
    case "NothingToSell": return "nothing is sellable yet at the even pace";
    case "NotLooser": return "a looser cap above the factory's limit is refused (and any loosening waits out the delay)";
    case "NotCreator": return "only the creator can announce a sale";
    case "InsufficientAllowance":
    case "ERC20InsufficientAllowance": return "the vault never approved anyone to move its tokens; there is no withdraw";
    case "PoolNotBound": return "no Uniswap pool yet, so nothing can be sold";
    case "LaunchIsFailed": return "the launch failed; the creator share was burned";
    default: return "";
  }
}

async function attempt(n, title, call, sym) {
  say("");
  say(bold(`Attempt ${n}. ${title}`));
  say(dim(`  ${call.label}`));
  try {
    await pc.simulateContract({ ...call.req });
    emit({ attempt: n, title, call: call.label, result: "allowed" });
    say(yellow("  ALLOWED: the contract would accept this right now (an announced sale at the plan's pace)."));
    return false;
  } catch (e) {
    const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    if (!r) throw e; // a network error is not a rejection
    const name = r.data?.errorName ?? (r.signature ? `unknown ${r.signature}` : "reverted");
    const a = r.data?.args ?? [];
    const why = meaning(name, a, sym);
    emit({ attempt: n, title, call: call.label, result: "rejected", error: name, args: a.map(String), meaning: why });
    const head = `  REJECTED BY THE CONTRACT: ${name}`;
    say(red("  " + "!".repeat(head.length - 2)));
    say(red(head));
    say(red("  " + "!".repeat(head.length - 2)));
    if (why) say(`  meaning: ${why}`);
    return true;
  }
}

// ---------- find the vault ----------
let vault, token;
if (isAddress(target)) {
  token = target;
  vault = await pc.readContract({ address: (await pc.getEnsText({ name: normalize("vowfi.eth"), key: "vow.factory" })), abi: factoryAbi, functionName: "vaultOf", args: [token] });
} else {
  vault = await pc.getEnsAddress({ name: normalize(target) });
  token = vault ? await pc.readContract({ address: vault, abi: vaultAbi, functionName: "token" }) : null;
}
if (!vault || vault === zeroAddress) { console.error(`${target} is not a Vowfi token`); process.exit(1); }
const [creator, sym, held, plan, maxCap, active, sellable] = await Promise.all([
  pc.readContract({ address: vault, abi: vaultAbi, functionName: "creator" }),
  pc.readContract({ address: token, abi: tokenAbi, functionName: "symbol" }),
  pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [vault] }),
  pc.readContract({ address: vault, abi: vaultAbi, functionName: "plan" }),
  pc.readContract({ address: vault, abi: vaultAbi, functionName: "maxCapBps" }),
  pc.readContract({ address: vault, abi: vaultAbi, functionName: "windowActive" }),
  pc.readContract({ address: vault, abi: vaultAbi, functionName: "sellableNow" }),
]);
emit({ step: "setup", target, token, vault, creator, vaultHolds: held.toString(), capBps: plan.capBps, maxCapBps: maxCap, windowActive: active });
say(bold(`Vowfi rules proof: ${target} (${sym})`));
say(`  vault ${vault}, holding ${tok(held)} ${sym} for creator ${creator}`);
say(`  plan: at most ${plan.capBps / 100}% per period, ${plan.notice}s notice, sold evenly over ${plan.window}s, each piece moves the price at most ${plan.impactBps / 100}%`);
say(dim("  Each attempt below is simulated from the creator's own address on live Sepolia. Nothing is sent."));

const base = { address: vault, abi: vaultAbi, account: creator };
// An empty vault (share burned after a failed launch) would make "move 0 tokens" look allowed: try 1 token.
const amt = held > 0n ? held : 10n ** 18n;
const attempts = [
  ["Sell everything in the vault at once", {
    label: `vault.announceSale(${tok(amt)} ${sym}, creator)  from the creator`,
    req: { ...base, functionName: "announceSale", args: [amt, creator] } }],
  ["Skip the notice and sell right now", {
    label: "vault.executeSlice()  from the creator",
    req: { ...base, functionName: "executeSlice" } }],
  [`Loosen the cap past the factory's limit (${maxCap / 100}%) to 100%`, {
    label: "vault.requestLoosenCap(10000)  from the creator",
    req: { ...base, functionName: "requestLoosenCap", args: [10000] } }],
  ["Pull the tokens straight out of the vault", {
    label: `${sym}.transferFrom(vault, creator, ${tok(amt)})  from the creator`,
    req: { address: token, abi: tokenAbi, account: creator, functionName: "transferFrom", args: [vault, creator, amt] } }],
  ["A stranger announces a sale for the creator", {
    label: "vault.announceSale(1 token, stranger)  from 0x...dEaD",
    req: { ...base, account: "0x000000000000000000000000000000000000dEaD", functionName: "announceSale", args: [10n ** 18n, "0x000000000000000000000000000000000000dEaD"] } }],
];
let rejected = 0;
for (let i = 0; i < attempts.length; i++) if (await attempt(i + 1, attempts[i][0], attempts[i][1], sym)) rejected++;

say("");
const line = `${rejected} of ${attempts.length} attempts were rejected by the contracts.`;
say(rejected === attempts.length ? green(bold(line)) : yellow(bold(line)));
if (active) say(dim(`  A sale window is open right now (${tok(sellable)} ${sym} sellable at the even pace), so selling inside it is the plan working as announced.`));
say(dim("  The only way out of the vault is an announced sale, sold evenly into the token's own Uniswap pool."));
emit({ step: "summary", rejected, total: attempts.length });
process.exitCode = 0;
