# Uniswap developer feedback (Vowfi)

Vowfi launches creator tokens through the Uniswap Liquidity Launcher (CCA auction with the LBP strategy) into a Uniswap v4 pool with our own hook, and lets AI agents buy through V4Quoter and the Universal Router. Everything runs on Ethereum Sepolia. This is what helped and what slowed us down.

## What worked well

- **CCA as a fair launch.** One clearing price per block for everyone is exactly what a creator token needs. The bid validation hook let our factory cap the creator's own wallet at 5% of the auction without forking anything (`src/VowFactory.sol`, `validate`).
- **LBP strategy migration.** Raised ETH moving into a v4 pool automatically, with the LP position minted to a contract we choose, let us lock the position in a tiny contract that has no function to withdraw it (`src/VowLiquidityLock.sol`).
- **v4 hooks with dynamic fees.** `beforeSwap` returning an override fee let us charge 2% on sells only while a creator sale is announced or running, by reading the vault's state live (`src/VowHook.sol`, `feeFor`).
- **PoolManager unlock and swap.** The vault sells its plan pieces straight into its own pool with a hard price limit, no router needed (`src/VowVault.sol`, `executeSlice` and `unlockCallback`).
- **V4Quoter plus Universal Router.** Gave agents an exact quote and a ready transaction for the exact Vowfi pool (`web/lib/buy.ts`).

## Friction points

1. **Liquidity Launcher configuration encoding.** The LBP strategy config (auction parameters, migrator parameters, liquidity brackets) is nested ABI bytes with few complete examples. We built it by reading the contracts and testing on a Sepolia fork until launches stopped reverting. A full, copyable Sepolia example (token, auction, migration to a hooked v4 pool) would have saved a day.
2. **Predicting addresses before launch.** We need the token address before the launch transaction (the vault and ENS name depend on it). It comes from the UERC20 factory with the launcher's graffiti for our contract. This is not documented in one place.
3. **Finding the auction for a token after launch.** `registeredPoolIds` on the LBP strategy maps a pool to its auction only until migration, so we had to record the auction at launch time. A permanent token to auction lookup would help integrators.
4. **Unsold auction tokens.** Only the auction's tokens recipient can call `sweepUnsoldTokens`, once. That is correct, but it means the recipient must be a contract that knows to do it. Worth a line in the docs.
5. **Hooks on a launcher-created pool.** Our hook had to accept pool creation only from the launch strategy (`beforeInitialize`), plus the usual address mining for hook flags. The rules for which hook permissions the LBP migrator accepts are only discoverable by trial.
6. **Collecting fees from a locked position.** There is no explicit collect action in PositionManager; fees are collected with `DECREASE_LIQUIDITY` of zero followed by `TAKE_PAIR`. It works, but it is not obvious, and reviewers of a "locked liquidity" contract will look twice at any decrease call.
7. **V4Quoter is not a view function.** It has to be simulated with `eth_call`, which is easy to miss in TypeScript clients.
8. **Universal Router v4 swap encoding.** Commands, actions and params are three nested encodings. A small official TypeScript helper for "exact input single on a v4 pool with a hook" would remove most of the code in `web/lib/buy.ts`.
9. **Trading API on testnet.** We could only use it as an optional comparison quote. Agents on Sepolia need the direct V4Quoter path.

## What we would like next

- A complete Sepolia example repository for Liquidity Launcher plus CCA plus a hooked v4 pool.
- A documented, permanent token to auction to pool registry.
- A TypeScript helper for v4 swaps through the Universal Router with hooks and hookData.
