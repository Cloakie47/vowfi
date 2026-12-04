# How we used AI tools

ETHGlobal asks teams to say where and how AI tools were used. This is our account.

## Tools

- **Claude Code** (Anthropic's Claude), used in the terminal throughout the project. Commits it helped write carry a `Co-Authored-By: Claude` line, so `git log` shows which ones.
- **Claude subagents** inside Claude Code, used to review the README, the product rules and outside feedback from different angles before we decided what to change.
- Outside reviewers' notes, some of them written with AI chat tools, were read and filtered by us. We took only the points we agreed with.

## What the AI wrote

Most of the code and text was drafted by Claude Code from our instructions:

- the Solidity contracts (`src/`), tests (`test/`) and deploy scripts (`script/`);
- the Next.js site, the MCP server and HTTP API (`web/`);
- the agent scripts (`web/scripts/trader-agent.mjs`, `rules-proof.mjs`, `keeper.mjs`, `agents-live.mjs`);
- the docs, including this README and FEEDBACK.md.

## What we decided and did

- The product: a creator token whose selling is limited by contracts, launched on Uniswap, named and read through ENS, usable by agents.
- The rules. For example, after testing the first plan (5% per 30 days with a price floor) we judged it too strict for creators and chose the current one: 10% per 7 days, 24 hours of notice, an even 48 hour sale, a 2% limit per piece, no floor, carry-over of announced tokens, and no emergency lane.
- The fees and who pays them.
- Which outside feedback to act on and which to skip.
- Every merge to `main` and every publish of the live site. Nothing is merged without passing CI (contract tests and the web build).

## How we checked the output

- Fork tests run every contract against the real Uniswap and ENS contracts on a Sepolia fork (`forge test`).
- `test/VowCreatorAttacks.t.sol` tries 14 attacks a bad creator might use.
- Live runs on Sepolia with test wallets: launches, auctions, plan sales, fee collection, the trader agent's decisions and buy, and the five enforcement tests. Their outputs are saved in `deployments/`.
- When a live run showed a problem, we fixed the cause and ran it again. For example, the trader agent once reported a burned creator share as still locked; it now reads the vault's real balance.

## Timeline

The first commit is dated December 3, 2026, during the hackathon. Two people commit to the repository: Cloakie47 and growthmindset, who adds work through pull requests that the other reviews.
