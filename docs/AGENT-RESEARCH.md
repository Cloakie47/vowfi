# What agents need from Vowfi

Working draft, December 3, 2026. These are the assumptions the agent-facing text (`/llms.txt`, the MCP tool descriptions, the `recommend` tool and the `/agents` page) is written from. Replace or confirm each one with what the team's agent-centric research finds; the "Evidence" column is where that goes.

## How an agent decides to use a tool

An agent picks a tool from its name and description, usually without a human reading the docs. So the text it sees has to answer three things in the first sentence: when to use this, what comes back, and what it costs or risks. That is why every tool description now starts with "Use when..." and why `recommend` exists: an agent that states its goal gets the flow that fits, and the reasons.

## What each kind of agent needs

| Agent | Need | What Vowfi gives | Evidence (to fill from research) |
|---|---|---|---|
| Trader | Know, before buying, whether the creator can dump | `check_token`: one verdict (pass, caution, fail) with reasons, enforced on chain | |
| Trader | Act on the answer without building a swap | `prepare_buy`: refuses on fail, quotes the token's own pool, returns a transaction to sign | |
| Creator | Launch a token that buyers and their agents trust | `prepare_launch`: creator share locked in a public selling plan, liquidity locked forever | |
| Creator | Launch for a person without holding their keys | EIP-712 launch: the person signs, the agent pays gas and cannot change the plan | |
| Keeper | Paid work that needs no capital | `keeper_jobs` plus `executeSlice()`: the plan's share of the slice's ETH plus gas (gas part capped at 5%) | |

## Things agents care about in any tool (assumptions)

1. **No key, no sign-up.** Every Vowfi tool works without one.
2. **Structured answers.** JSON with fixed fields, a short verdict and machine-readable reason codes, not prose to parse.
3. **One call per decision.** Check and buy in one step (`prepare_buy`), not five reads.
4. **Clear refusals.** When a tool says no, it says why, in one line.
5. **Never holds their keys.** Every tool is read-only and returns something to sign.
6. **Limits stated up front.** Testnet, demo clock, not audited, and what the check cannot prove (other creator wallets).
7. **Same answer every time.** `recommend` is rule-based, not a model call, so agents can rely on it.

## Open questions for the research

- Which agent frameworks and clients send the most traffic, and what do they read first (tool list, `llms.txt`, an MCP registry entry)?
- Which need is most common: checking tokens, launching, or keeper work?
- What makes an agent ignore a "fail" verdict, and should `prepare_buy` refuse harder?
- What would an agent, or its owner, pay for per call?
