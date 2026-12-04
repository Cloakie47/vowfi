# How Vowfi compares to today's token launches

Research of December 3, 2026, read together with our simulation data ([SIMULATION.md](SIMULATION.md)).

## Where today's launches fail

| Launch style | What it fixes | What it leaves open |
|---|---|---|
| pump.fun and other bonding curves | Launching is fast and anyone can do it | Solidus Labs classed about 98.6% of tokens as rugs or pump and dumps (pump.fun disputes this). Creators can sell whenever they like. Developer-funded sniper wallets are common |
| Clanker, Zora, Base creator coins | Liquidity is locked and creators earn fees | The creator's supply has no rules. Snipers took about $1.3M on the Jesse coin |
| Doppler (a Uniswap v4 hook) | Good price discovery | Nothing about how the creator sells later |
| Uniswap CCA and Liquidity Launcher | One clearing price per block, which reduces first-mover and timing advantages | Nothing about the team's tokens after launch |
| Virtuals Genesis | Developer vesting and a "Dev Lock" | Opt-in, and the developer can sell everything when the lock ends |
| Team.Finance, UNCX, Streamflow locks | Time locks | One unlock day means one big sale. The lockers themselves were hacked (Team.Finance lost $14.5M) |

## What Vowfi adds

- The creator share can only be sold under a public plan: announced ahead, capped per window, sold in small slices with a price floor. There is never one unlock day.
- The vault has no owner, no withdraw function and no migration function, so the kind of hole Team.Finance had does not exist.
- It keeps CCA's fair launch price and adds rules for after the launch, plus an ENS name that agents can read.

## Our drawbacks, most serious first, and fixes

| # | Drawback | Fix now (Dec 4) | Fix later |
|---|---|---|---|
| 1 | The creator can bid in the auction from other wallets and then sell those tokens freely | **Built:** it is an open market, so we do not block buyers. The factory is the auction's validation hook and caps the creator's own wallet at 5% of the auction, and every token page and `check_token` list all holders with labels and percentages | Gated bids (proof of personhood or an attestation) |
| 2 | 20% of the raise goes to the creator on day one with no conditions | **Built:** the creator picks 0 to 20%; it is recorded on chain (`factory.upfrontBps`) and shown on the safety card | **Built (Dec 3):** pool trading fees go to the creator (`lock.collectFees`), so creators can earn from trading instead of selling. Later: stream the up-front share |
| 3 | In thin pools the price floor stops sales after 3 to 4% of the window | Show "sellable per window" at launch and publish it in ENS (`vow.risk`) | Send part of the pool fees back into liquidity |
| 4 | Traders can sell ahead of a known sale window, and slices can be sandwiched up to 2% | **Built (Dec 3):** VowHook charges other sellers 1% instead of 0.3% while a sale is announced or running; the vault's slices pay 0.3%. Tested: the same sell got 0.54% less ETH | Sell slices only into incoming buys (hook-matched), or TWAP slices |
| 5 | A keeper can trade around its own slice | The tip cap limits this | Same as 4 |
| 6 | Who sets the factory's safe limits | Show in the UI that they are fixed at deployment | None |
| 7 | Gas: launch costs 10.7M and live bids 1.2M to 1.6M | Note it | Deploy vaults as clones, run on Base or Unichain |
| 8 | The demo clock (2 minutes stands in for 48 hours) | Label it everywhere (done) | Real clock on a later deployment |

## Making it agent friendly

**Built:** a hosted MCP server at `https://vowfi-five.vercel.app/api/mcp` with `check_token`, `prepare_buy` (safety check, then a Uniswap V4Quoter quote and a Universal Router transaction), `list_launches`, `keeper_jobs` and `prepare_launch`, the same as plain HTTP endpoints, and a keeper bot (`web/scripts/keeper.mjs`). `prepare_launch` returns EIP-712 data that matches the contract's own `launchDigest` (checked by `web/scripts/check-prepare.mjs`).

Ideas from the research:

- A `vow.policy` record and a single JSON check that returns a yes/no verdict with reasons.
- An MCP server with `check_token`, `next_windows` (for keepers) and `prepare_launch` (returns an EIP-712 payload for a creator agent to sign).
- Optionally, a paid x402 endpoint for the check. Token-safety MCP tools already charge about $0.003 per call.
- The vault already emits events for every state change, so agents can subscribe instead of polling.

## Sources

[Solidus Labs](https://www.soliduslabs.com/reports/solana-rug-pulls-pump-dumps-crypto-compliance), [Pine Analytics](https://pineanalytics.substack.com/p/exit-liquidity-machines), [DL News on the Jesse snipers](https://dlnews.com/articles/defi/how-snipers-scooped-over-1m-from-base-creator-jesse-token/), [Uniswap CCA](https://blog.uniswap.org/continuous-clearing-auctions), [CCA technical documentation](https://github.com/Uniswap/continuous-clearing-auction/blob/main/docs/TechnicalDocumentation.md), [Liquidity Launchpad](https://developers.uniswap.org/docs/liquidity/liquidity-launchpad/overview), [Team.Finance rekt](https://rekt.news/teamfinance-rekt), [Streamflow](https://streamflow.finance/blog/token-locks-explained).

The 98.6% figure is a classification of token patterns, not confirmed rugs.
