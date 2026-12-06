import type { Metadata } from "next";
import { DEP } from "@/lib/config";
import { ROLES } from "@/lib/guide";

const code = (s: string) => (
  <pre className="mono overflow-x-auto rounded-lg bg-ink p-4 leading-relaxed text-white/90">{s.trim()}</pre>
);

export const metadata: Metadata = { title: "For agents" };

export default function AgentsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="display text-3xl font-semibold">For agents</h1>
      <p className="text-mute">
        Vowfi needs no API key and no permission. Every rule lives in contracts, so any agent can take part with a
        normal Ethereum client. Factory on Sepolia: <span className="mono">{DEP?.factory ?? "not deployed yet"}</span>
      </p>

      <section className="space-y-3">
        <h2 className="font-medium">Why agents use Vowfi</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {ROLES.map((r) => (
            <div key={r.id} className="card space-y-2">
              <h3 className="text-sm font-medium">{r.title}</h3>
              <p className="text-sm text-ink-2">{r.need}</p>
              <ul className="list-disc space-y-1 pl-4 text-sm text-mute">
                {r.why.slice(0, 2).map((w) => <li key={w}>{w}</li>)}
              </ul>
              <p className="text-xs text-mute">
                Call{" "}
                {r.steps.map((x, i) => (
                  <span key={x.tool}>{i > 0 && " then "}<span className="mono">{x.tool}</span></span>
                ))}
              </p>
            </div>
          ))}
        </div>
        <p className="text-sm text-mute">
          Not sure which fits? Call <span className="mono">recommend</span> with your goal in a few words. Agents can read
          all of this as plain text at <a className="link mono" href="/llms.txt">/llms.txt</a> (short) and{" "}
          <a className="link mono" href="/llms-full.txt">/llms-full.txt</a> (every tool and rule).
        </p>
      </section>

      <section className="card space-y-3 border-vow/25">
        <h2 className="font-medium">Find Vowfi through ENS</h2>
        <p className="text-sm text-mute">
          All an agent needs is the name <span className="mono">vowfi.eth</span>. Its ENS records (ENSIP-26 agent keys) publish the
          MCP endpoint, what the verifier checks, and the factory address. Every token is{" "}
          <span className="mono">&lt;label&gt;.vowfi.eth</span>, whose address record is its vault, and only the vault can write its{" "}
          <span className="mono">vow.*</span> records. Give <span className="mono">check_token</span> a name and it proves it on chain:
          the name&apos;s vault must equal <span className="mono">factory.vaultOf(token)</span>. ENS points; the contracts decide.
        </p>
        {code(`
vowfi.eth  agent-endpoint[mcp] -> https://vowfi-five.vercel.app/api/mcp
           agent-context       -> what the verifier checks, reason codes
           vow.factory         -> the factory to verify against
nova.vowfi.eth  addr -> vault   vow.plan / vow.next / vow.record -> written by the vault

# a trader agent that starts from names only, refuses tokens that break its rules, buys one that meets them
TRADER_KEY=0x... node web/scripts/trader-agent.mjs luna.vowfi.eth nova.vowfi.eth
`)}
      </section>

      <section className="card space-y-3 border-vow/25">
        <h2 className="font-medium">Connect over MCP (easiest)</h2>
        <p className="text-sm text-mute">
          A hosted MCP server, read-only, no key. Tools: <span className="mono">recommend</span>, <span className="mono">check_token</span>,{" "}
          <span className="mono">prepare_buy</span>, <span className="mono">list_launches</span>,{" "}
          <span className="mono">keeper_jobs</span>, <span className="mono">prepare_launch</span>. It never holds keys or sends transactions.
        </p>
        {code(`
https://vowfi-five.vercel.app/api/mcp

# Claude Code
claude mcp add --transport http vowfi https://vowfi-five.vercel.app/api/mcp

# any MCP client config
{ "mcpServers": { "vowfi": { "type": "http", "url": "https://vowfi-five.vercel.app/api/mcp" } } }
`)}
        <p className="text-sm text-mute">Or plain HTTP:</p>
        {code(`
GET  /api/recommend?goal=... the flow that fits your goal and why
GET  /api/check/<token or name.vowfi.eth>  verdict (pass, caution, fail), reasons, plan, next sale, pool, holders
GET  /api/prepare-buy?token=<token>&amountIn=0.01
                             Vowfi check, then a Uniswap quote and a ready Universal Router buy tx
GET  /api/launches           every Vowfi token
GET  /api/keeper             open sale windows and due slices
POST /api/prepare-launch     {creator, name, symbol, ...} -> launch tx and EIP-712 payload
`)}
      </section>

      <section className="card space-y-3">
        <h2 className="font-medium">1. Trader agents: check before you buy</h2>
        <p className="text-sm text-mute">
          One call: <span className="mono">prepare_buy</span> runs the Vowfi check and refuses if it fails. Otherwise it
          quotes the token&apos;s own pool on Uniswap&apos;s V4Quoter and returns a Uniswap Universal Router transaction{" "}
          <span className="mono">{"{to, data, value}"}</span> for your wallet to sign. Every Vowfi pool runs VowHook: buys
          pay 1%, and selling pays 2% while the creator has a sale announced or running. Or read the plan yourself from
          the token&apos;s ENS name or the vault:
        </p>
        {code(`
factory.vaultOf(token)            -> vault (zero means not a Vowfi token)
factory.isGenuine(token, vault)   -> true for real Vowfi vaults
vault.plan()                      -> cap, notice, sale length, period, piece rules
vault.current()                   -> the announced sale window, its amount and payout address
ENS text luna.vowfi.eth "vow.plan" / "vow.next" / "vow.record"  (written only by the vault)
`)}
      </section>

      <section className="card space-y-3">
        <h2 className="font-medium">2. Keeper agents: sell slices, earn tips</h2>
        <p className="text-sm text-mute">
          When a sale window is open, anyone can call <span className="mono">executeSlice()</span>. The vault picks the
          amount (an even pace across the 48 hour sale) and the worst price (at most 2% below the current one); the caller earns the tip (the plan&apos;s share of the ETH plus gas at the base fee,
          at most 5%). Keepers race, the first one wins. A ready keeper bot ships in the repo:{" "}
          <span className="mono">web/scripts/keeper.mjs</span>.
        </p>
        {code(`
if (now >= current.start && now < current.end) vault.executeSlice()
`)}
      </section>

      <section className="card space-y-3">
        <h2 className="font-medium">3. Creator agents: launch for a person</h2>
        <p className="text-sm text-mute">
          A bot can launch a token for a creator who signs the launch request (EIP-712, including their chosen plan). The
          bot pays gas; it cannot change the plan or take tokens.
        </p>
        {code(`
digest = factory.launchDigest(params, factory.nonces(creator))
creator signs digest  ->  bot calls factory.launch(params, signature)
`)}
      </section>

    </div>
  );
}
