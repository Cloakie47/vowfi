import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/Logo";
import { PlanChart } from "@/components/landing/PlanChart";
import { LiveLaunches } from "@/components/landing/LiveLaunches";
import { CopyCommand } from "@/components/landing/CopyCommand";

const REPO = "https://github.com/Cloakie47/vowfi";
const MCP_URL = "https://vowfi-five.vercel.app/api/mcp";

const STEPS = [
  {
    title: "Token and vault",
    body: "The token is created and the creator's share is minted straight into a vault with no owner, no withdraw and no upgrade. The selling plan is part of the creator's signature, so a launch bot can't swap it.",
  },
  {
    title: "Uniswap auction",
    body: "The rest goes to Uniswap's Continuous Clearing Auction, which sets one clearing price per block. The creator's own wallet can buy at most 5% of it.",
  },
  {
    title: "Pool with locked liquidity",
    body: "When the auction ends, 80 to 98% of the raise seeds a Uniswap v4 pool. The LP position goes to a lock contract that can collect fees but has no way to move the liquidity.",
  },
  {
    title: "Share sized to demand",
    body: "The creator keeps the same fraction of their share as the fraction of the auction that sold. If half sells, half their share is burned with the unsold tokens.",
  },
  {
    title: "Sales only under the plan",
    body: "Each sale is announced 24 hours ahead, then sold in even pieces over 48 hours, at most 10% of the share per 7 days. Anyone can run a due piece and earn a small tip.",
  },
];

const ATTEMPTS = [
  { attempt: "Sell the whole share at once", error: "OverCap", rule: "A sale can be at most 10% of the creator's share, plus announced leftovers." },
  { attempt: "Sell without giving notice", error: "NotInWindow", rule: "Selling only happens inside a window announced 24 hours earlier." },
  { attempt: "Loosen the cap to 100%", error: "NotLooser", rule: "Tightening is instant. Loosening waits 30 days and can never pass the factory's limit." },
  { attempt: "Move tokens out of the vault", error: "InsufficientAllowance", rule: "The vault never approves anyone to move its tokens, the creator included." },
  { attempt: "Announce a sale as a stranger", error: "NotCreator", rule: "Only the creator can announce, and only to a payout address fixed in the sale." },
];

const FEES = [
  { fee: "Trading", amount: "1% per trade, 2% on sells during a creator sale", note: "80% of the fee's ETH side goes to the creator, 20% to Vowfi. The token side is burned." },
  { fee: "Raise", amount: "2% of a successful raise", note: "Taken from the creator's up-front share. Nothing if the auction fails." },
  { fee: "Creator sales", amount: "2% of each planned sale", note: "Vowfi earns when the creator sells under the plan, not for locking." },
  { fee: "Launch", amount: "0.001 ETH", note: "Paid once, in the launch transaction." },
];

const LIMITS = [
  { title: "It checks rules, not price", body: "A token can pass every check and still lose value. There is no price floor on purpose." },
  { title: "Other wallets are still possible", body: "Vowfi caps the creator's known wallet and labels the addresses it knows. Nobody can prove a creator has no other wallets, so token pages list every holder." },
  { title: "Testnet, not audited", body: "Everything runs on Ethereum Sepolia with test ETH and a sped-up demo clock: 24 hours of notice is 2 minutes, and 7 days is 10 minutes." },
  { title: "ENS points, the contracts decide", body: "The test deployer owns vowfi.eth and could re-point names, but can't touch a vault, pool or plan. Agents verify against the factory." },
];

function Section({ id, title, intro, children, className = "" }: { id?: string; title: string; intro?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} className={`scroll-mt-20 px-5 py-20 sm:px-8 md:py-28 ${className}`}>
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <h2 className="display text-3xl font-semibold leading-[1.1] sm:text-[2.6rem]">{title}</h2>
          {intro && <p className="mt-4 text-[17px] leading-relaxed text-mute">{intro}</p>}
        </div>
        <div className="mt-12">{children}</div>
      </div>
    </section>
  );
}

export default function Landing() {
  return (
    <div className="bg-paper text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-panel focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-line/70 bg-paper/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 sm:px-8">
          <Logo href="/" />
          <nav className="hidden items-center gap-6 text-sm text-ink-2 md:flex" aria-label="Page">
            <a href="#how" className="hover:text-ink">How it works</a>
            <a href="#rules" className="hover:text-ink">Rules</a>
            <a href="#fees" className="hover:text-ink">Fees</a>
            <a href="#agents" className="hover:text-ink">For agents</a>
            <a href={REPO} target="_blank" rel="noreferrer" className="hover:text-ink">GitHub</a>
          </nav>
          <Link href="/app" className="btn ml-auto">Open the app</Link>
        </div>
      </header>

      <main id="main">
        {/* Hero */}
        <section className="px-5 pt-14 pb-20 sm:px-8 md:pt-20 md:pb-28">
          <div className="mx-auto max-w-6xl">
            <p className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs font-medium text-ink-2">
              <span className="h-1.5 w-1.5 rounded-full bg-trade" aria-hidden />
              Live on Ethereum Sepolia. Test ETH only.
            </p>
            <h1 className="display mt-6 max-w-4xl text-[2.6rem] font-semibold leading-[1.02] sm:text-6xl lg:text-[4.6rem]">
              The creator signs a selling plan. The contracts hold them to it.
            </h1>
            <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
              <p className="max-w-2xl text-lg leading-relaxed text-mute">
                Vowfi launches tokens through a Uniswap auction and locks the creator&apos;s share in a vault with no owner.
                It can sell at most 10% a week, announced a day ahead and sold evenly over two days. Anyone can read the
                plan before they buy.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link href="/app" className="btn btn-lg">Open the app</Link>
                <Link href="/launch" className="btn-ghost btn-lg">Launch a token</Link>
              </div>
            </div>

            <div className="mt-14 rounded-2xl border border-line bg-panel p-5 sm:p-8">
              <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[15px] font-semibold">Creator share left in the vault</h2>
                <p className="text-[13px] text-mute">Default plan, first four weeks after the auction</p>
              </div>
              <PlanChart />
            </div>
          </div>
        </section>

        {/* How it works */}
        <Section
          id="how"
          title="One transaction sets up the whole launch"
          intro="The creator calls the factory once. Everything below is created together and checked against the factory's limits, so no tokens reach the creator outside the plan."
          className="border-t border-line bg-panel"
        >
          <ol className="grid gap-x-10 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative border-t border-ink pt-5">
                <span className="display text-sm font-semibold text-vow tabular-nums">Step {i + 1}</span>
                <h3 className="mt-2 text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 leading-relaxed text-mute">{s.body}</p>
              </li>
            ))}
            <li className="flex flex-col justify-between rounded-xl bg-paper p-6">
              <p className="leading-relaxed text-ink-2">
                Every token also gets an ENS name like <span className="font-mono text-[13px]">hodl.vowfi.eth</span>. Only
                its vault can write the <span className="font-mono text-[13px]">vow.*</span> records, which it updates as
                sales happen.
              </p>
              <Link href="/launch" className="link mt-5 text-sm font-medium">See the launch form</Link>
            </li>
          </ol>
        </Section>

        {/* Rules */}
        <Section
          id="rules"
          title="Try to break it"
          intro="These are the moves a creator might make to sell early or all at once. Each one is simulated from the real caller against the live contracts, and each is rejected with the contract's own error."
        >
          <div className="overflow-hidden rounded-2xl border border-line bg-panel">
            <div className="hidden grid-cols-[1fr_auto_1.4fr] gap-6 border-b border-line bg-paper/60 px-6 py-3 text-xs font-medium text-mute md:grid">
              <span>The creator tries to</span>
              <span className="w-48">Contract response</span>
              <span>The rule</span>
            </div>
            <ul>
              {ATTEMPTS.map((a) => (
                <li key={a.error} className="grid gap-2 border-b border-line-soft px-6 py-5 last:border-0 md:grid-cols-[1fr_auto_1.4fr] md:items-center md:gap-6">
                  <span className="font-medium">{a.attempt}</span>
                  <span className="w-fit md:w-48">
                    <span className="inline-flex items-center gap-2 rounded-md bg-[#fbecec] px-2 py-1 font-mono text-[12.5px] text-danger">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                      {a.error}
                    </span>
                  </span>
                  <span className="text-[15px] leading-relaxed text-mute">{a.rule}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-5 max-w-3xl text-sm leading-relaxed text-mute">
            The same five tests run live on every token page and at <span className="font-mono text-[13px] text-ink-2">GET /api/proof/&lt;token&gt;</span>.
            They show these five rules hold. They don&apos;t show that no other attack exists.{" "}
            <a href={`${REPO}/blob/main/deployments/rules-proof-run.txt`} target="_blank" rel="noreferrer" className="link">Read a full run</a>
          </p>
        </Section>

        {/* Live */}
        <Section
          title="Tokens running the plan now"
          intro="Read from the Sepolia factory as you load this page. Open one to see its plan, sale history, holders and the five tests."
          className="border-t border-line bg-panel"
        >
          <Suspense fallback={null}>
            <LiveLaunches />
          </Suspense>
          <Link href="/app" className="btn-ghost mt-8">See every launch</Link>
        </Section>

        {/* Fees */}
        <Section
          id="fees"
          title="Fees are constants in the contracts"
          intro="None of them can change after deployment, and none is taken from the creator's locked tokens."
        >
          <dl className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2">
            {FEES.map((f) => (
              <div key={f.fee} className="bg-panel p-6">
                <dt className="text-sm text-mute">{f.fee}</dt>
                <dd className="mt-1">
                  <span className="display block text-2xl font-semibold">{f.amount}</span>
                  <span className="mt-2 block text-[15px] leading-relaxed text-mute">{f.note}</span>
                </dd>
              </div>
            ))}
          </dl>
        </Section>

        {/* Agents */}
        <section id="agents" className="scroll-mt-20 bg-ink px-5 py-20 text-white sm:px-8 md:py-28">
          <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start">
            <div>
              <h2 className="display text-3xl font-semibold leading-[1.1] sm:text-[2.6rem]">Built so agents can check before they buy</h2>
              <p className="mt-4 text-[17px] leading-relaxed text-white/70">
                An agent needs one name, <span className="font-mono text-[15px] text-white">vowfi.eth</span>. Its ENS records point to
                a read-only MCP server and the factory to verify against. No API key, no permission.
              </p>
              <ul className="mt-8 space-y-4 text-[15px] leading-relaxed text-white/75">
                <li><span className="font-medium text-white">Trader agents</span> call <span className="font-mono text-[13px]">check_token</span> and get pass, caution or fail with reasons, then <span className="font-mono text-[13px]">prepare_buy</span> for a Uniswap transaction to sign.</li>
                <li><span className="font-medium text-white">Keeper agents</span> run due sale pieces with <span className="font-mono text-[13px]">executeSlice()</span> and earn the tip.</li>
                <li><span className="font-medium text-white">Creator agents</span> launch for a person who signs the request. The bot pays gas but can&apos;t change the plan.</li>
              </ul>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/agents" className="inline-flex items-center rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink hover:bg-white/90">Agent guide</Link>
                <a href="/llms.txt" className="inline-flex items-center rounded-lg border border-white/20 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/10">llms.txt</a>
              </div>
            </div>
            <div className="min-w-0 space-y-4">
              <CopyCommand label="Add to Claude Code" text={`claude mcp add --transport http vowfi ${MCP_URL}`} />
              <CopyCommand label="Any MCP client" text={`{ "mcpServers": { "vowfi": { "type": "http", "url": "${MCP_URL}" } } }`} />
              <CopyCommand label="Or plain HTTP" text={`GET /api/check/hodl.vowfi.eth\nGET /api/prepare-buy?token=<address>&amountIn=0.01`} />
            </div>
          </div>
        </section>

        {/* Limits */}
        <Section
          title="What Vowfi doesn't promise"
          intro="Vowfi makes the creator's selling rules easier to inspect and harder to break. It doesn't tell you a token is safe."
        >
          <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
            {LIMITS.map((l) => (
              <div key={l.title} className="border-l-2 border-notice pl-5">
                <h3 className="font-semibold">{l.title}</h3>
                <p className="mt-1.5 leading-relaxed text-mute">{l.body}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* Closing */}
        <section className="px-5 pb-24 sm:px-8">
          <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 rounded-2xl border border-line bg-panel p-8 sm:p-12 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="display text-2xl font-semibold sm:text-3xl">Read a plan before you buy.</h2>
              <p className="mt-2 text-mute">Every live token, its vault and its rules, straight from the chain.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/app" className="btn btn-lg">Open the app</Link>
              <Link href="/launch" className="btn-ghost btn-lg">Launch a token</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line px-5 py-10 text-sm text-mute sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <Logo href="/" />
            <span>Built for the ETHGlobal Agentic Markets hackathon.</span>
          </div>
          <nav className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Footer">
            <Link href="/app" className="hover:text-ink">App</Link>
            <Link href="/agents" className="hover:text-ink">For agents</Link>
            <a href="/llms.txt" className="hover:text-ink">llms.txt</a>
            <a href={REPO} target="_blank" rel="noreferrer" className="hover:text-ink">GitHub</a>
            <a href="https://sepolia.etherscan.io" target="_blank" rel="noreferrer" className="hover:text-ink">Sepolia Etherscan</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
