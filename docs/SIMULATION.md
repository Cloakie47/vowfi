# Agent simulation: what we measured and what we changed

Two runs, December 3, 2026.

1. **Fork simulation** (`test/VowAgents.t.sol`, run with `forge test --mt test_sim -vv`). The real Uniswap and ENS contracts on an Ethereum Sepolia fork, with these agents:
   - 3 creator agents: one launches directly, one through a launch bot that pays gas using the creator's signature, and one whose minimum raise the market does not reach.
   - 6 bidder agents.
   - 4 trader agents that check the safety rules before buying.
   - 2 keeper agents competing for sale slices.
   - 1 whale who dumps the token.
2. **Live run on Sepolia** (`web/scripts/agents-live.mjs`). 8 funded test wallets play creators, bidders and keepers against the deployed contracts. The output is in `deployments/live-run.txt`.

## What the data showed

| Finding | Data | Change |
|---|---|---|
| With the old default floor, auctions sold almost nothing, and the creator vault ended up holding about 89% of the supply instead of 10% | LUNA (1B supply, floor 1e-6 ETH): 3.55 ETH raised, 0.7% of auction tokens sold, vault held 497M tokens (allocation 100M) | **Contract:** the vault now burns everything above the creator share (`bindPool`, `burnExcess`, `sweepAuction`). After the change the vault holds exactly 100M, and 893M unsold tokens were burned. **Site:** defaults changed to 100M supply and the lowest floor, and the form shows the ETH needed to sell out |
| Unsold auction tokens were stuck | Only the tokens recipient (the vault) may call `sweepUnsoldTokens` | **Contract:** `vault.sweepAuction(auction)`, callable by anyone; it burns what arrives |
| Outbid and partly filled bidders could not get their ETH back through the site | Oversubscribed auction (14.2 ETH bid for 5 ETH of tokens): 2 of 6 bidders needed `exitPartiallyFilledBid`; the site only called `exitBid` | **Site:** reads the auction's checkpoint list and passes the right hints |
| Bids at or below the clearing price fail | 1 of 18 bids reverted with `BidMustBeAboveClearingPrice` | **Site:** the bid button is disabled with a message until the price is above clearing |
| Keepers lost money on every slice | Tip was 0.1% of about 0.033 ETH (0.000033 ETH); a slice costs about 350k gas | **Contract:** tip = plan share + keeper gas at the base fee (300k gas), capped at 5% of the slice |
| Slices were expensive | 352k gas per slice, much of it rewriting all 5 ENS records | **Contract:** a slice now rewrites only `vow.next` and `vow.record`, which brought it down to 271k gas (23% less) |
| In thin pools the price floor, not the cap, limits a window (earlier plan; selling plan v2 removed the floor) | LUNA pool (2.8 ETH of liquidity): each slice was capped at 2% price impact (about 25k tokens), and the 10% floor stopped the window after 4.2% (first window) and 2.8% (second) of the announced amount. BOLT pool (12.8 ETH): the full emergency sale sold at 0.15% impact per slice | **Site:** the sale panel shows how many tokens can sell before the floor at today's pool depth. This is the plan working as designed: it protects buyers |
| A failed auction (minimum not reached) | All bidders got a full refund with `exitBid`. The vault keeps the creator share and has no pool | **Site:** shows "auction missed its minimum: bidders can take their ETH back"; "Create pool" is hidden; anyone can burn the rest |
| Rule checks held | Over-cap announcement, a non-creator announcement, a sale during the notice period, a second keeper inside the slice gap, the creator holding tokens outside the vault, a relayer swapping the signed plan: all refused | none needed |

## Gas (fork, Sepolia contracts)

| Step | Gas |
|---|---|
| Launch (token, vault, auction, ENS name) | 10.7M (9.3M without an ENS name) |
| Bid | 313k |
| Create pool (`migrate`) | 560k to 580k |
| Bind pool (includes burning the excess) | 280k to 340k |
| Announce sale | 445k |
| Sale slice | 271k (was 352k) |

## Not changed, noted

- Launch gas is high because one transaction deploys the token, the vault, the auction and an ENS name with its own resolver. That is fine on testnet and on L2s; on mainnet it would need a cheaper vault (a clone).
- Pool depth decides how fast a creator can sell. A creator who wants steady income should raise more in the auction, or accept slower sales.

## Live run on Sepolia (second deployment, December 3)

8 funded test wallets (2 creators, 4 bidders, 2 keepers), full log in `deployments/live-run-v2.txt`:

- **LUNA:** raised 0.68 ETH, an oversubscribed auction that cleared at 2 steps. A partly filled bidder settled through `exitPartiallyFilledBid` with the site's hints and got 0.021 ETH back. 12.8M unsold tokens were burned, and the vault kept exactly the 10M creator share.
- **BOLT:** raised 0.15 ETH, undersubscribed. 76.5M tokens were burned.
- **Refused, as they should be:** an announcement over the cap, an announcement by a non-creator, and a slice during the notice period.
- **Keepers:** the two keepers raced every 30 seconds and the loser was refused each time. Both windows sold in full (500k LUNA, 200k BOLT), and both keepers ended slightly up on gas.
- **Live gas:** first slice 978k (cold storage and ENS), later slices 345k to 405k. Announcing a sale costs 1.25M, creating the pool 1.6M to 1.7M, and binding the pool 0.69M. Bids cost 1.2M to 1.6M, which is the Uniswap auction contract's own cost.

## Third deployment: what changed after this report

- The factory is now the auction's validation hook. The creator's own wallet may buy at most 5% of its auction; everyone else is free, because it is an open market. Tested in `test_creatorWalletBidIsCapped_othersAreNot`.
- The creator chooses the up-front share (0 to 20% of the raise), and it is recorded as `factory.upfrontBps(token)`.
- Holder list on every token page and in `check_token`, with labels for the vault, pool, auction, burn address, creator wallet and payout addresses.
- A hosted MCP server and HTTP API, plus a keeper bot.

## Creator abuse scenarios (`test/VowCreatorAttacks.t.sol`)

What a creator, or their hidden wallets, might try. Updated for selling plan v2 (10% per 7 days, 24 hours notice, sold evenly over 48 hours, no floor, announced leftovers carry over). Run with `forge test --mc VowCreatorAttacksTest -vv`. All 14 pass on a Sepolia fork against the real Uniswap contracts.

| # | The creator tries to | Result |
|---|---|---|
| 1 | Sell during the auction, before a pool exists | Blocked (`PoolNotBound`) |
| 2 | Sell as soon as the sale is announced | Blocked until the notice ends (24 hours real, 2 minutes demo) |
| 3 | Dump the whole sale at once | Limited: sold at an even pace across 48 hours, one piece per gap, each at most 2% price impact |
| 4 | Announce a second sale in the same period, or one over the cap | Blocked |
| 5 | Hold for months, then sell everything saved up | Blocked: allowance never announced does not build up; one period's 10% at most |
| 6 | Loosen the cap right away, or above the safe limit | Blocked: public request and a full delay (30 days real) |
| 7 | Redirect the payout mid-window, or pay out to the vault or the token | Blocked: payout is fixed at announcement; only ETH is paid out |
| 8 | Pull the locked liquidity | Blocked: the lock has no withdraw or transfer function |
| 9 | Keep selling after the price drops | Allowed on purpose (no floor: prices move in every market), but still at the slow even pace, each piece at most 2% price impact |
| 10 | Pump the price before a slice to sell more | Limited: slice size does not depend on price |
| 11 | **Create its own pool for the token first, so the vault binds to it, then pull that liquidity** | **Was possible; now blocked.** The vault now binds only to the pool of the LP NFT held by the lock (`bindPool(lpTokenId)`). Found by this test and fixed in the fourth deployment |
| 12 | Buy a large share of its own auction | Limited: its own wallet may buy at most 5% of the auction; other wallets are visible in the holder list |
| 13 | Sell faster over many periods | Limited: at most 10% of the share per 7 days |
| 14 | Sell the unsold part of a sale later | Fair: announced but unsold tokens carry over to the next sale (normal cap plus that leftover, once) |

### If a sale or an auction does not sell out

- **Sale:** the unsold part carries over when the sale closes (`carryOver`, event `WindowClosed`). The next sale can only open after the period and needs fresh notice; it may include the normal 10% plus that leftover. Allowance the creator never announced does not carry over.
- **Auction under its goal:** if the minimum raise is reached, unsold tokens are burned and the pool is seeded with what was raised. If it is not reached, every bidder takes their ETH back with `exitBid`, no pool is made, the creator gets no ETH, and everything except the creator share is burned.

## Fifth deployment: Uniswap hook, fee collection and checked buys (December 3)

- **VowHook** is the Uniswap v4 hook on every Vowfi pool (dynamic fee). Uniswap's live Liquidity Launcher accepted it, and only the launch strategy can create a Vowfi pool, so the pool-hijack attack (#11 above) is now impossible from the start.
- **Fee rule, live:** a trader sold 200,000 LUNA while a sale was announced; Uniswap's own Swap event shows the 1% fee. The vault's own slices paid 0.3%, and after the window the sell fee went back to 0.3%. On the fork, the same sell got 0.54% less ETH once a sale was announced.
- **Fee collection, live:** `lock.collectFees` paid the creator 0.00003 ETH (0.3% of a 0.01 ETH buy) and burned 3,500 LUNA, which is exactly 1% of the trader's 200,000 plus 0.3% of the vault's 500,000. Pool liquidity was unchanged.
- **Checked buy, live:** `/api/prepare-buy` gave a "pass" verdict and a V4Quoter quote of 491,864.53 LUNA for 0.01 ETH; the returned Universal Router transaction, sent from a test wallet, delivered exactly that amount (232,799 gas).
- **Full agent run** (`deployments/live-run-v6.log`): both auctions graduated, two partly filled bidders got their extra ETH back, unsold tokens were burned, each vault kept exactly 10M, the over-cap creator bid, the over-cap announcement, the stranger's announcement and the early slice were all refused, keepers sold the whole LUNA window and 66% of the BOLT window before its price floor, and both keepers ended slightly up.
- **Site stages checked on the token page:** Auction, Sale announced, Selling now, Trading.

## Sixth deployment, live (December 4, 2026): revenue model

Factory `0x40B53639E97E901ED3b4B4fCAf938bc33a67983a`, pool hook `0xe1cFB25Dd17B443acCE44244B3F3a6F2D7fC2080`, liquidity lock `0xa241D22Ea9cb8Ec757f42a8f12929C73E436cdDa`. Demo tokens LUNA `0x7371B2c7819D35970aDB648843A3159a051C14F1` and BOLT `0xA486Ff36a93aD68B640F6e34106B147642413D21`. Full log: `deployments/live-run-v7.log`.

- Both auctions graduated (LUNA raised 0.215 ETH, BOLT 0.2 ETH). Unsold tokens were burned and each vault kept exactly its 10M creator share. Three bidder wallets had run out of test ETH, so their bids failed; the auctions still cleared.
- The 0.001 ETH launch fee was paid on both launches.
- Raise fee: binding each pool took 2% of the raise before the creator was paid (LUNA about 0.0043 ETH).
- Sale fee: keepers sold both 500,000-token windows in slices; each slice paid 2% of its ETH to the treasury. LUNA's vault has paid 0.0044 ETH to Vowfi in total.
- Over-cap announcements, a stranger's announcement and a sale during the notice period were all refused, as before.
- `collectFees` burned 5,000 tokens per pool (the 1% fee on the vault's 500,000 sold). No buys happened in this run, so there was no ETH fee to split.

## Eighth deployment, live (December 4, 2026): selling plan v2

Factory `0x2a7100FcAa522f73A6B76F3Dad5F200fc7923e97`, vowfi.eth re-pointed to registry `0xB2D984BFEbf1a163Ff6A7501a983Bd9e55d514a8`. Rules: 10% of the creator share per 7 days, 24 hours notice, sold evenly over 48 hours, at most 2% price move per piece, no price floor, announced leftovers carry over (demo clock: 2 minutes notice, 5 minute sale, 10 minute period). The seventh deployment (creator share scaled by auction sell-through) was never published; that rule is part of this one.

Full agent run (`deployments/live-run-v10.log`), demo tokens NOVA `0x1D29f80507aB03257FB360E06DbE0794133c0301` and FLUX `0xF7E7F7017B1014ec669Cf8DAFf5059B37c407CC6`:
- NOVA sold out its auction (0.91 ETH raised), so the creator keeps the full 10M share. FLUX sold 40% of its auction, so the creator keeps 4M of 10M and the rest was burned.
- The over-cap creator bid, the over-cap announcement, the stranger's announcement and the early sale during the notice were all refused.
- Keepers sold the sales at the even pace: NOVA 980,000 of 1,000,000 (98%), FLUX 344,000 of 400,000 (86%).
- The unsold parts carried over: NOVA's next sale may be 1,020,000 (1M plus 20k), FLUX's 456,000 (400k plus 56k).
- Vowfi revenue: the 2% raise fee and 2% sale fee went to the treasury (0.0186 ETH from NOVA, 0.0041 ETH from FLUX).

An earlier attempt with LUNA and BOLT (`deployments/live-run-v9.log`) failed because the bidder test wallets had run out of ETH: no bids met the minimum, so both auctions failed. They remain on the site as real failed launches.

## Ninth deployment, live (December 5, 2026): ETH, USDC or USDT pairs

Factory `0x6B69e2AA1baC1bE207D14A04DF8163aD5D687f6c`, vowfi.eth re-pointed to registry `0xc0379852EAeeA8aEAC8f5dbfA22c65802B5eF569`. A creator now picks the pool pair at launch: ETH, Circle's Sepolia USDC or a Sepolia test USDT. Bids, trading fees, creator proceeds and keeper tips are paid in that currency.

Demo run (`deployments/demo-v9.txt`): HODL on an ETH pair (0.07 ETH raised) and DDOG on a USDC pair (390 USDC raised). Bidders got test USDC by swapping test ETH on Uniswap v3 Sepolia, bid through Permit2, and bought after the pools went live (20 USDC bought 1,874,272 DDOG).

Two earlier attempts on this code were left unpublished (`deployments/sepolia-v9.json`, `sepolia-v10.json`). In the first, the run script bid before the auctions opened. The second showed a real risk: Uniswap's LBP strategy creates the pool inside a try/catch, so a `migrate` call with an estimated gas limit can take the cheaper failure path, which returns the raise to the vault and ends the launch without a pool. The site and scripts now always send `migrate` with at least 8,000,000 gas.
