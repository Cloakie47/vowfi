# Vowfi

Launch a token with a selling plan everyone can verify.

Live demo (Ethereum Sepolia testnet): https://vowfi-five.vercel.app

## What it does

A creator, human or AI agent, launches a token through Uniswap's Continuous Clearing Auction. In the same transaction:

- The creator's share (for example 10%) is minted straight into a **vault with no owner**. It can only be sold under a public plan: at most 10% per 7 days, announced 24 hours ahead, sold evenly over 48 hours, each piece moving the price at most 2%. Announced tokens that do not sell carry over to the next sale.
- The rest goes to the auction. 80 to 100% of the raise seeds a **Uniswap v4 pool** whose liquidity is locked forever; the creator picks how much (2 to 20%) they take up front, and the page shows it.
- The pool runs **VowHook**, our Uniswap v4 hook. Only Uniswap's launcher can create a Vowfi pool. Trades pay 1%. Selling pays 2% while the creator has a sale announced or running, so selling just ahead of a known sale costs more.
- The pool's **trading fees** can be collected by anyone: 80% of the ETH goes to the creator and 20% to Vowfi, so creators can earn from trading instead of selling, and the token side is burned. The liquidity itself never moves.
- The creator keeps the same share of their allocation as the share of the auction that sold: if half the auction sells, they keep half, and the rest is burned with the unsold tokens. So the creator always ends up at the percentage they chose, never more.
- If an auction fails and no pool is ever created, anyone can burn the whole creator share after a grace period, so a failed launch never leaves tokens behind.

## How Vowfi earns

Vowfi earns when tokens trade and when creators cash out. Every fee is a constant in the contracts, so nobody can change it after deployment, and no fee is ever taken from the creator's locked tokens.

| Fee | Amount | Where in the code |
|---|---|---|
| Trading | 1% per trade (2% for sells during an announced sale): 80% of the ETH side to the creator, 20% to Vowfi | `VowHook`, `VowLiquidityLock.PROTOCOL_FEE_BPS` |
| Raise | 2% of a successful raise, from the creator's up-front share; nothing if the auction fails | `VowVault.RAISE_FEE_BPS` |
| Creator sales | 2% of the ETH from each planned sale | `VowVault.SALE_FEE_BPS` |
| Launch | 0.001 ETH | `VowFactory.LAUNCH_FEE` |

The creator's share stays free and locked: Vowfi earns from it every time the creator sells under the plan, instead of charging for it up front.
- Unsold auction tokens and leftover pool tokens are **burned**, so the vault never holds more than the creator's share.
- The token gets an **ENS name** such as `luna.vowfi.eth`. Its `vow.*` records can only be written by the vault, so any agent can read the plan from the name.

Creators get steady, announced income and cannot be called a rug for following their plan. Traders and their agents can check every rule on chain before they buy.

## Rules the contracts enforce

- The vault has no owner, no withdraw and no upgrade function. Tokens leave only by plan sales into the pool, and only into the pool whose LP NFT the lock holds.
- Each sale is sold at an even pace across its 48 hours: a keeper can never sell ahead of the clock, so nothing is front-loaded.
- There is no price floor (prices move in every market), but each piece moves the price at most 2%.
- Announced tokens that do not sell carry over to the creator's next sale. Allowance the creator never announced does not build up, so holding for months never unlocks one big dump.
- The creator picks a plan at launch. It must be at least as strict as the factory's safe limits, and the plan is part of the creator's signature, so a launch bot cannot swap it.
- Tightening is instant. Loosening waits (30 days in production) and never goes past the safe limit.
- Each sale fixes a public payout address. Only ETH is paid out, never tokens.
- It is an open market, so anyone may buy. The creator's own wallet may buy at most 5% of its auction (a Uniswap CCA validation hook enforced by the factory), and every token page lists all holders with labels and percentages, so concentration is visible to everyone.
- Buyer agents get a checked buy in one call: `prepare_buy` (MCP) or `/api/prepare-buy` runs the safety check, quotes the exact Vowfi pool on Uniswap's V4Quoter and returns a Universal Router transaction to sign.
- Anyone can sell the due piece and earn a tip (a share of the ETH plus their gas at the base fee, capped at 5%), so keeper agents compete to run the plan.

## How agents take part

Connect any MCP client to the hosted server (read-only, no key):

```
claude mcp add --transport http vowfi https://vowfi-five.vercel.app/api/mcp
```

Tools: `recommend` (say your goal, get the flow that fits and why), `check_token` (verdict pass, caution or fail with reasons, plan, next sale, pool, holders), `list_launches`, `keeper_jobs` and `prepare_launch` (a ready launch transaction or EIP-712 payload for the creator to sign). The same data is plain HTTP at `/api/recommend?goal=...`, `/api/check/<token>`, `/api/launches`, `/api/keeper` and `POST /api/prepare-launch`. A keeper bot ships as `web/scripts/keeper.mjs`. Agents and LLMs can read the whole guide as plain text at [`/llms.txt`](https://vowfi-five.vercel.app/llms.txt) and [`/llms-full.txt`](https://vowfi-five.vercel.app/llms-full.txt); what we assume agents need is in [docs/AGENT-RESEARCH.md](docs/AGENT-RESEARCH.md).

- **Trader agents** read `factory.vaultOf(token)`, `vault.plan()`, `vault.current()` or the ENS text records before buying.
- **Keeper agents** call `vault.executeSlice()` when a window is open and earn the tip.
- **Creator agents** launch for a person who signs the launch request (EIP-712); the bot pays gas but cannot change the plan.

## Testnet and honest limits

- Runs on **Ethereum Sepolia** with test ETH only. Not audited. Not for real money.
- The live deployment uses a **demo clock**: 24 hours of notice is 2 minutes, a 48 hour sale is 5 minutes and 7 days is 10 minutes, so a demo fits in minutes. The site says so on every page.
- Vowfi can only check wallets it knows about (the creator wallet and payout addresses). Nobody can prove a creator has no other wallets.
- Planned, not built: moving creator earnings to a private Fairblock balance after a sale.
- Nobody can stop a creator from buying with unrelated wallets in an open market; Vowfi caps the known wallet and shows every holder instead.

## Tested with agents

`test/VowAgents.t.sol` simulates creator, bidder, trader and keeper agents against the real Uniswap and ENS contracts on a Sepolia fork. `web/scripts/agents-live.mjs` runs the same roles with funded test wallets on Sepolia. `test/VowHookFees.t.sol` checks the hook's fee rule and fee collection. `test/VowCreatorAttacks.t.sol` tries 14 things a bad creator might do (sell early, dump a sale at once, bank allowance for one big dump, pull liquidity, sell into a drop, pump the price, bind the vault to a pool they control). What we measured and what we changed because of it is in [docs/SIMULATION.md](docs/SIMULATION.md).

## How to check it on Uniswap

Every token page shows the pool ID, the token and the locked LP position, with links to Etherscan. The pool lives in the Uniswap v4 PoolManager (`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` on Sepolia). The LP position is an NFT held by `VowLiquidityLock`, which has no function to move it or its liquidity; it can only collect the position's trading fees.

## Partner technology

- **Uniswap:** Liquidity Launcher, Continuous Clearing Auction (with the factory as its bid validation hook), LBP strategy, a v4 pool with our own hook (VowHook, dynamic fees), v4 PositionManager fee collection, V4Quoter and the Universal Router for agent buys. Plan sales swap directly through the v4 PoolManager. The Uniswap Trading API is used for a comparison quote when `UNISWAP_API_KEY` is set.
- **ENS:** ENSv2 on Sepolia. Vowfi owns a subregistry under `vowfi.eth` and gives each name its own resolver where only the vault may write `vow.*` keys.

## Code

- `src/VowFactory.sol` launches the token, vault, auction and ENS name in one transaction and checks the auction config so no token reaches the creator outside the plan.
- `src/VowVault.sol` holds the creator share and runs the selling plan.
- `src/VowEns.sol` creates `<label>.vowfi.eth` with vault-only records.
- `src/VowLiquidityLock.sol` holds the pool position forever and collects its fees (ETH to the creator, tokens burned).
- `src/VowHook.sol` is the Uniswap v4 hook on every Vowfi pool.
- `web/lib/buy.ts` builds checked buys through Uniswap.
- `test/VowFork.t.sol` runs everything against the real Uniswap and ENS contracts on a Sepolia fork.
- `web/` is the Next.js site (wagmi and viem).

Deployed addresses are in `deployments/sepolia.json`.

## Run it

```
forge test                      # fork tests and the agent simulation against Ethereum Sepolia
cd web
npm install
npm run dev                     # http://localhost:3000
```

Deploy your own copy (needs a test wallet key in `.env` as `PRIVATE_KEY`, never committed):

```
forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --slow --private-key $PRIVATE_KEY
PHASE=commit   forge script script/RegisterEns.s.sol --rpc-url sepolia --broadcast --private-key $PRIVATE_KEY
PHASE=register forge script script/RegisterEns.s.sol --rpc-url sepolia --broadcast --private-key $PRIVATE_KEY
node web/scripts/gen-abis.mjs
```

Built for the ETHGlobal Agentic Markets hackathon.
