// Writes project profiles (description, link, picture) on the demo tokens' ENS names, from each token's
// creator test wallet. Test wallets only: keys come from ../.env.agents (never committed, never printed).
// Usage from web/:  node scripts/demo-profiles.mjs [label ...]   (no labels: all demo tokens)
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const SITE = "https://vowfi-five.vercel.app";
const env = Object.fromEntries(
  readFileSync(new URL("../../.env.agents", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => l.trim().split("=")),
);
const dep = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
const accounts = Object.keys(env).filter((k) => k.startsWith("CREATOR_") && k.endsWith("_KEY")).map((k) => privateKeyToAccount(env[k]));

const PROFILES = {
  nova: {
    avatar: `${SITE}/demo/nova.svg`,
    description: "Demo creator token for the Vowfi walkthrough on Sepolia. Its auction sold out and the creator's share sells only under the public plan: at most 10% per week, announced ahead, sold evenly.",
    url: `${SITE}/agents`,
  },
  flux: {
    avatar: `${SITE}/demo/flux.svg`,
    description: "Demo creator token on Sepolia. Only 40% of its auction sold, so the creator kept 40% of their allocation and the rest was burned. One bidder holds a large share, which the Vowfi check flags.",
    url: `${SITE}/agents`,
  },
  hodl: {
    avatar: `${SITE}/demo/hodl.svg`,
    description: "Buy and hold. A 21,000,000 supply demo token launched on Sepolia for the final Vowfi test run: its auction filled, the pool was created and locked, and the creator's share sells only under the public plan.",
    url: `${SITE}/agents`,
  },
  luna: {
    avatar: `${SITE}/demo/luna.svg`,
    description: "Demo token whose auction failed on Sepolia. No pool was created and the creator's share was burned, so the Vowfi check returns fail.",
    url: `${SITE}/agents`,
  },
};

const pc = createPublicClient({ chain: sepolia, transport: http(RPC) });
const ensAbi = parseAbi(["function resolverFor(string label) view returns (address)"]);
const vaultAbi = parseAbi(["function creator() view returns (address)", "function ensName() view returns (bytes)"]);
const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)", "function multicall(bytes[] data) returns (bytes[])"]);

const only = process.argv.slice(2);
for (const [label, profile] of Object.entries(PROFILES).filter(([l]) => !only.length || only.includes(l))) {
  const vault = await pc.getEnsAddress({ name: normalize(`${label}.vowfi.eth`) });
  const [creator, name, resolver] = await Promise.all([
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "creator" }),
    pc.readContract({ address: vault, abi: vaultAbi, functionName: "ensName" }),
    pc.readContract({ address: dep.ens, abi: ensAbi, functionName: "resolverFor", args: [label] }),
  ]);
  const account = accounts.find((a) => a.address.toLowerCase() === creator.toLowerCase());
  if (!account) { console.log(`${label}: creator ${creator} is not one of our test wallets, skipped`); continue; }
  const calls = Object.entries(profile).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, k, v] }));
  const wc = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
  const { request } = await pc.simulateContract({ account, address: resolver, abi: resolverAbi, functionName: "multicall", args: [calls] });
  const hash = await wc.writeContract(request);
  const r = await pc.waitForTransactionReceipt({ hash });
  console.log(`${label}.vowfi.eth profile: ${r.status} ${hash}`);
}
