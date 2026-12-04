# Vowfi

A token launch where the creator's selling rules are enforced by smart contracts.

Live demo on Ethereum Sepolia (test ETH only): https://vowfi-five.vercel.app

## Why we built it

When someone launches a token, buyers usually have to trust that the creator won't sell a big part of their allocation at once. Say a creator holds 10% of supply and sells all of it into a thin pool in one afternoon. The price drops before most holders notice.

We wanted the creator's selling plan to be part of the launch itself: fixed in the contracts, public, and readable before anyone buys. Vowfi doesn't tell buyers a token is safe. It makes the creator's selling rules easier to inspect and harder to break.

Vowfi checks rules, not price: a token can pass every check and still lose value.

## How it works

- The token launches through Uniswap's Continuous Clearing Auction (CCA). The creator's share goes into a vault with no owner.
- The vault sells only under the plan the creator signed at launch: at most 10% of the share per 7 days, announced 24 hours ahead, sold evenly over 48 hours.
- 80 to 98% of the raise seeds a Uniswap v4 pool. The LP position goes to a lock contract that has no withdraw function.
- Our v4 hook charges 1% on trades, and 2% on sells while a creator sale is announced or running.
- Each token gets an ENS name such as `nova.vowfi.eth`. Only the vault can write its `vow.*` records.
- An agent can find Vowfi through `vowfi.eth`, check a token by name, verify the answer on chain and prepare a buy.

## Proof on Sepolia

| Claim | Evidence |
|---|---|
| The creator cannot sell everything at once | `OverCap`, in [deployments/rules-proof-run.txt](deployments/rules-proof-run.txt) |
| The creator cannot skip the notice | `NotInWindow`, same file |
| The creator cannot loosen the cap past the limit | `NotLooser`, same file |
| The creator cannot move tokens out of the vault directly | `InsufficientAllowance`, same file (allowance 0, vault holds the full share, control transfer by the vault succeeds) |
| A stranger cannot announce a sale | `NotCreator`, same file |
| An agent finds Vowfi through ENS | step 1 of [deployments/trader-agent-run.txt](deployments/trader-agent-run.txt) |
| The agent refuses tokens and explains why | LUNA `launch_failed`, a non-Vowfi token `not_vowfi`, FLUX `concentration`, same file |
| The agent buys through Uniswap | NOVA buy, [tx 0x987a23f6...](https://sepolia.etherscan.io/tx/0x987a23f6cd55da4bf18cfc21328b0c5d77b9fdacac6411f5b2b1bc9387c5e5ae) |
| A name is checked against the factory | `ens_mismatch` in [`web/lib/check.ts#L27`](web/lib/check.ts#L27) |

The five enforcement tests run live on every token page too, and at `GET /api/proof/<token>`. They cover these five rules. They do not show that no other attack exists.

## What happens at launch

One transaction, through `VowFactory.launch`:

- The creator's share (for example 10% of supply) is minted into the vault.
- The rest goes to the CCA. The creator picks how much of the raise they take up front (2 to 20%), and the token page shows it.
- When the auction ends, Uniswap's LBP strategy creates the v4 pool. Only that strategy can create a Vowfi pool (`VowHook.beforeInitialize`).
- The creator keeps the same share of their allocation as the share of the auction that sold. If half the auction sells, they keep half of their allocation, and the rest is burned with the unsold auction tokens.
- If the auction fails and no pool is ever created, anyone can burn the whole creator share after a grace period.

## Rules the contracts enforce

- The vault has no owner, no withdraw and no upgrade function. Tokens leave it only as plan sales into the token's own pool, or to the burn address. The vault never approves anyone to move its tokens.
- A sale is sold at an even pace across its 48 hours. A keeper cannot sell ahead of the clock.
- Each piece is a swap with a price limit 2% from the pool's spot price in the same transaction. There is no price floor (see the threat model below).
- Announced tokens that don't sell carry over to the next sale. Allowance that was never announced does not build up, so waiting months does not unlock one big sale.
- The plan is part of the creator's signature, so a launch bot cannot swap it. It must be at least as strict as the factory's limits.
- Tightening the plan is instant. Loosening waits 30 days in production and can never pass the factory's limit.
- Each sale fixes a public payout address. Only ETH is paid out.
- The creator's own wallet may buy at most 5% of its auction. The factory enforces this as the CCA's bid validation hook.
- Anyone can run the piece that is due and earn a tip (a share of the ETH plus gas at the base fee, capped at 5%), so keepers have a reason to run each piece on time.

## Using Vowfi with an agent

Agents can start from one ENS name, `vowfi.eth`. Its records follow ENSIP-26: `agent-endpoint[mcp]` (our MCP server), `agent-context` (what the verifier checks and its reason codes), `agent-endpoint[web]`, plus `vow.factory` and the other contract addresses. Tokens are `<label>.vowfi.eth`, and their address record is the token's vault.

Add the hosted MCP server (read-only, no key) to Claude Code:

```bash
claude mcp add --transport http vowfi https://vowfi-five.vercel.app/api/mcp
```

Or to any client's MCP config file:

```json
{ "mcpServers": { "vowfi": { "type": "http", "url": "https://vowfi-five.vercel.app/api/mcp" } } }
```

`check_token` and `prepare_buy` take a token address or a name such as `nova.vowfi.eth`. A name is resolved through ENS and then checked on chain: the name's vault must equal `factory.vaultOf(vow.token)`, or the check fails with `ens_mismatch`.

An agent that wants to buy can call `prepare_buy` (MCP) or `/api/prepare-buy`. It runs the Vowfi check, quotes the Vowfi pool on Uniswap's V4Quoter and returns a Universal Router transaction to sign.

**Trader agent demo** ([`web/scripts/trader-agent.mjs`](web/scripts/trader-agent.mjs)). It starts from names only and finds the verifier through `vowfi.eth`. For each token it asks the verifier, re-checks the answer with the factory address it read from ENS, and then says who decided:

- Vowfi's rules, when the verdict is `fail`;
- its own rules, for warnings it chose to avoid, such as `concentration`;
- the contract, when the buy reverts in simulation before sending.

If a token meets its rules, it buys through Uniswap. Output of a live run: [deployments/trader-agent-run.txt](deployments/trader-agent-run.txt). Add `--json` for one JSON line per step.

**Five live enforcement tests** ([`web/scripts/rules-proof.mjs`](web/scripts/rules-proof.mjs), also on every token page). The creator tries to sell everything at once, sell without notice, loosen the cap past the limit and move tokens out of the vault, and a stranger tries to announce a sale. Each call is simulated from the real caller's address against the live contracts, and each is rejected with the contract's own error.

Other tools: `recommend` (describe your goal, get the flow that fits), `list_launches`, `keeper_jobs` and `prepare_launch` (a launch transaction or an EIP-712 payload for the creator to sign). The same data is plain HTTP at `/api/recommend?goal=...`, `/api/check/<token>`, `/api/proof/<token>`, `/api/launches`, `/api/keeper` and `POST /api/prepare-launch`. A keeper bot is in `web/scripts/keeper.mjs`. The full guide for agents is plain text at [`/llms.txt`](https://vowfi-five.vercel.app/llms.txt) and [`/llms-full.txt`](https://vowfi-five.vercel.app/llms-full.txt). Our notes on what agents need are in [docs/AGENT-RESEARCH.md](docs/AGENT-RESEARCH.md).

Agent roles:

- **Trader agents** read `factory.vaultOf(token)`, `vault.plan()`, `vault.current()` or the ENS records before buying.
- **Keeper agents** call `vault.executeSlice()` when a window is open and earn the tip.
- **Creator agents** launch for a person who signs the launch request (EIP-712). The bot pays gas but cannot change the plan.

## Uniswap

What we use: the Liquidity Launcher, the CCA (with our factory as its bid validation hook), the LBP strategy, a v4 pool with our own hook (dynamic fees), PositionManager fee collection, and V4Quoter with the Universal Router for agent buys. Plan sales swap directly through the v4 PoolManager. With `UNISWAP_API_KEY` set, the Trading API adds a comparison quote.

Code:

- Launch through the Liquidity Launcher (create the token, distribute to the CCA with the LBP strategy): [`src/VowFactory.sol#L231`](src/VowFactory.sol#L231), multicall at [`#L298`](src/VowFactory.sol#L298)
- CCA bid validation hook (creator wallet capped at 5%): [`src/VowFactory.sol#L388`](src/VowFactory.sol#L388)
- Finding the auction through the LBP strategy's `registeredPoolIds`: [`src/VowFactory.sol#L326`](src/VowFactory.sol#L326)
- v4 hook, only the launch strategy may create the pool: [`src/VowHook.sol#L67`](src/VowHook.sol#L67)
- v4 hook dynamic fee from the vault's live sale state: [`src/VowHook.sol#L76`](src/VowHook.sol#L76) and [`#L86`](src/VowHook.sol#L86)
- The vault sells plan pieces straight into its pool (PoolManager unlock and swap with a price limit): [`src/VowVault.sol#L360`](src/VowVault.sol#L360), [`#L391`](src/VowVault.sol#L391)
- Even pace: [`src/VowVault.sol#L233`](src/VowVault.sol#L233). Sweeping unsold auction tokens: [`#L461`](src/VowVault.sol#L461)
- Locked LP position, fees collected through PositionManager (80% of the ETH to the creator, 20% to Vowfi): [`src/VowLiquidityLock.sol#L74`](src/VowLiquidityLock.sol#L74), [`#L87`](src/VowLiquidityLock.sol#L87)
- Agent buys, V4Quoter quote and Universal Router transaction: [`web/lib/buy.ts#L34`](web/lib/buy.ts#L34)
- Fork tests against the real Uniswap contracts on Sepolia: [`test/VowFork.t.sol`](test/VowFork.t.sol), [`test/VowHookFees.t.sol`](test/VowHookFees.t.sol)
- Developer feedback: [FEEDBACK.md](FEEDBACK.md)

### Verifying the Uniswap pool

Every token page shows the pool ID, the token and the locked LP position, with Etherscan links. The pool lives in the Uniswap v4 PoolManager (`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` on Sepolia). The LP position is an NFT held by `VowLiquidityLock`, which has no function to move the NFT or remove its liquidity. It can only collect the position's trading fees.

## ENS

What we use: ENSv2 on Sepolia. `vowfi.eth` is the name of the Vowfi verifier agent, with ENSIP-26 agent records. Under it, Vowfi owns a subregistry and gives each token name its own resolver. Role-based permissions on that resolver let only the vault write the `vow.*` records, which it updates as sales happen. Agents use the name to find Vowfi and to read a token's plan, then confirm it against the factory.

Code:

- Token names with per-key write roles for the vault and the creator: [`src/VowEns.sol#L107`](src/VowEns.sol#L107)
- The vault writes its records: [`src/VowVault.sol#L499`](src/VowVault.sol#L499)
- `vowfi.eth` agent records (ENSIP-26): [`script/AgentRecords.s.sol`](script/AgentRecords.s.sol)
- A name is verified against the factory: [`web/lib/check.ts#L27`](web/lib/check.ts#L27)
- Agent discovery demo: [`web/scripts/trader-agent.mjs`](web/scripts/trader-agent.mjs)
- Enforcement tests: [`web/lib/proof.ts`](web/lib/proof.ts), [`web/scripts/rules-proof.mjs`](web/scripts/rules-proof.mjs)

## How Vowfi earns

Every fee is a constant in the contracts and cannot be changed after deployment. No fee is taken from the creator's locked tokens.

| Fee | Amount | Where in the code |
|---|---|---|
| Trading | 1% per trade (2% on sells during an announced sale). 80% of the ETH side to the creator, 20% to Vowfi | `VowHook`, `VowLiquidityLock.PROTOCOL_FEE_BPS` |
| Raise | 2% of a successful raise, from the creator's up-front share. Nothing if the auction fails | `VowVault.RAISE_FEE_BPS` |
| Creator sales | 2% of the ETH from each planned sale | `VowVault.SALE_FEE_BPS` |
| Launch | 0.001 ETH | `VowFactory.LAUNCH_FEE` |

We don't charge to lock the creator's share. Vowfi takes its fee when the creator sells under the plan. Creators also receive trading fees if their token trades. The token side of collected fees is burned.

## Testnet status and limitations

- Runs on Ethereum Sepolia with test ETH only. Not audited. Not for real money.
- The live deployment uses a demo clock: 24 hours of notice is 2 minutes, a 48 hour sale is 5 minutes and 7 days is 10 minutes. The site says so on every page.
- Token pages list every holder found in the token's transfer history. Vowfi labels the addresses it knows (vault, pool, lock, creator wallet, payout addresses). It cannot tell who owns any other wallet, so nobody can prove a creator has no other wallets.
- Anyone can buy in an open market, including a creator using unrelated wallets. Vowfi caps the known creator wallet and shows the holders instead.
- The concentration warning compares the largest ordinary wallet with total supply minus burned tokens (so the pool and vault count in the total, but never as the largest wallet).
- The CCA's single clearing price per block reduces first-mover and timing advantages. It does not remove MEV.
- The contracts enforce the plan. ENS names the token and the Vowfi agent, shows the plan and points agents to where they can check it. The test deployer wallet owns `vowfi.eth`, so it could re-point the names or edit the `vowfi.eth` records, but it cannot touch a vault, a pool or a plan. Agents should verify with `factory.vaultOf`, as the check tool does.
- A creator may write profile records (`description`, `url`, socials) on their token's name. Treat those as untrusted text. Only the `vow.*` records are written by the vault.
- Anyone can launch a token with any free label, so a name like `auditor.vowfi.eth` is just a token. Trust comes from the factory, not the label.

### Price limit threat model

- Each plan piece is a swap through the PoolManager with a price limit 2% from the pool's spot price in the same transaction, before the 1% trading fee. If the pool is too thin, the piece sells what it can and the rest stays due. A piece that sells nothing reverts.
- Anyone can run a piece, so an attacker could push the price down first, run the piece, then buy back. During a creator sale, a sandwich of the same size costs the attacker the 2% sell fee plus the 1% buy fee, while the piece moves the price at most 2%, so under these fees it loses money. What remains is griefing: paying at least 3% of one's own size to make one piece sell lower.
- There is no price floor on purpose. Over a 48 hour sale with no buyers at all, the pieces together could move the price a lot. The even pace and the 10% weekly cap limit how much is sold.

## Built and planned

| | Status |
|---|---|
| Launch, vault, selling plan, hook fees, LP lock, fee collection | Built, live on Sepolia |
| ENS token names with vault-written records, `vowfi.eth` agent records | Built, live on Sepolia |
| MCP server, HTTP API, trader agent, keeper bot, enforcement tests | Built, live |
| Store a reference price at announcement and skip a piece if the price drifted too far | Planned, not built |
| Move creator earnings to a private Fairblock balance after a sale | Planned, not built |

## Tests

- `test/VowFork.t.sol` runs everything against the real Uniswap and ENS contracts on a Sepolia fork.
- `test/VowAgents.t.sol` simulates creator, bidder, trader and keeper agents on the same fork. `web/scripts/agents-live.mjs` runs those roles with funded test wallets on Sepolia.
- `test/VowHookFees.t.sol` checks the hook's fee rule and fee collection.
- `test/VowCreatorAttacks.t.sol` tries 14 things a bad creator might do: sell early, dump a sale at once, bank allowance for one big sale, pull liquidity, sell into a drop, pump the price, bind the vault to a pool they control.

What we measured and what we changed because of it is in [docs/SIMULATION.md](docs/SIMULATION.md).

## Code map

- `src/VowFactory.sol` launches the token, vault, auction and ENS name in one transaction, and checks the auction config so no tokens reach the creator outside the plan.
- `src/VowVault.sol` holds the creator share and runs the selling plan.
- `src/VowEns.sol` creates `<label>.vowfi.eth` with vault-only records.
- `src/VowLiquidityLock.sol` holds the pool position and collects its fees (ETH to the creator and Vowfi, tokens burned).
- `src/VowHook.sol` is the Uniswap v4 hook on every Vowfi pool.
- `web/lib/buy.ts` builds checked buys through Uniswap.
- `web/` is the Next.js site (wagmi and viem).

Deployed addresses are in `deployments/sepolia.json`.

## Run it

```bash
# fork tests and the agent simulation against Ethereum Sepolia
forge test

# the site, at http://localhost:3000
cd web
npm install
npm run dev
```

Try the agent and the enforcement tests from `web/` (no key needed; without `TRADER_KEY` the agent stops before sending):

```bash
node scripts/trader-agent.mjs luna.vowfi.eth flux.vowfi.eth nova.vowfi.eth
node scripts/rules-proof.mjs nova.vowfi.eth
```

Deploy your own copy (needs a test wallet key in `.env` as `PRIVATE_KEY`, never committed):

```bash
forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --slow --private-key $PRIVATE_KEY
PHASE=commit   forge script script/RegisterEns.s.sol --rpc-url sepolia --broadcast --private-key $PRIVATE_KEY
PHASE=register forge script script/RegisterEns.s.sol --rpc-url sepolia --broadcast --private-key $PRIVATE_KEY
node web/scripts/gen-abis.mjs
```

## Feedback and AI use

- Uniswap developer feedback: [FEEDBACK.md](FEEDBACK.md)
- How we used AI tools and what we checked ourselves: [AI_USAGE.md](AI_USAGE.md)

Built for the ETHGlobal Agentic Markets hackathon.
