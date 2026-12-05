// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {VowVault} from "../src/VowVault.sol";
import {VowFactory} from "../src/VowFactory.sol";
import {VowHook} from "../src/VowHook.sol";
import {
    MigratorParameters,
    AuctionParameters,
    PoolParameters,
    PositionDefinition,
    LiquidityAllocationBracket
} from "../src/interfaces/IUniswapLaunch.sol";
import {VowForkTest, ICCA, ILBPStrategy} from "./VowFork.t.sol";

interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// A creator can pick USDC or USDT instead of ETH as the token's one pool pair. Runs the real Uniswap
/// auction, migration and v4 pool on a Sepolia fork, for both token orders (a stablecoin can sort before
/// or after the token, which flips the sell direction).
contract VowStablePairsTest is VowForkTest {
    using StateLibrary for IPoolManager;

    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    // Price step 1e-18 stablecoin units per token wei = 0.000001 dollars per token (6 vs 18 decimals).
    uint256 constant Q_TICK = (uint256(1) << 96) / 1e18;

    /// Token name whose address sorts on the wanted side of `quote`.
    function _nameFor(address quote, bool tokenFirst) internal view returns (string memory name, address token) {
        for (uint256 i; i < 200; i++) {
            name = string.concat("Stable", vm.toString(i));
            token = factory.predictToken(name, "STB");
            if ((token < quote) == tokenFirst) return (name, token);
        }
        revert("no name found");
    }

    function _configQ(address token, address vault, address quote)
        internal
        view
        returns (bytes memory lbpConfig, uint64 endBlock)
    {
        uint64 startBlock = uint64(block.number + 1);
        endBlock = startBlock + AUCTION_BLOCKS;
        AuctionParameters memory ap = AuctionParameters({
            currency: quote,
            tokensRecipient: vault,
            fundsRecipient: LBP_STRATEGY,
            startBlock: startBlock,
            endBlock: endBlock,
            claimBlock: endBlock,
            tickSpacing: Q_TICK,
            validationHook: address(factory),
            floorPrice: Q_TICK * 10, // 0.00001 dollars per token
            requiredCurrencyRaised: 1_000e6, // 1,000 dollars
            auctionStepsData: abi.encodePacked(bytes8(uint64((uint64(1e7 / AUCTION_BLOCKS) << 40) | AUCTION_BLOCKS)))
        });
        LiquidityAllocationBracket[] memory brackets = new LiquidityAllocationBracket[](1);
        brackets[0] = LiquidityAllocationBracket({lowerThreshold: 0, rate: 8_000_000});
        MigratorParameters memory mp = MigratorParameters({
            token: token,
            currency: quote,
            migrationBlock: endBlock + 1,
            reservedTokenAmountForLP: SUPPLY * 40 / 100,
            recipient: vault,
            positionRecipient: address(lock),
            poolParameters: PoolParameters({fee: FEE, tickSpacing: TICK_SPACING, hook: address(hook)}),
            positionDefinitions: abi.encode(new PositionDefinition[](0)),
            lpAllocationSchedule: abi.encode(brackets)
        });
        lbpConfig = abi.encode(mp, abi.encode(ap));
    }

    function _launchQ(address quote, bool tokenFirst)
        internal
        returns (address token, VowVault vault, address auction, uint64 endBlock)
    {
        string memory name;
        (name, token) = _nameFor(quote, tokenFirst);
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vaultAddr = factory.predictVaultQuoted(token, creator, FEE, TICK_SPACING, allocation, "", _plan(), quote);
        bytes memory cfg;
        (cfg, endBlock) = _configQ(token, vaultAddr, quote);
        VowFactory.LaunchParams memory p = _params(name, cfg);
        vm.recordLogs();
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        (address t, address v) = factory.launch{value: LAUNCH_FEE}(p, "");
        assertEq(t, token, "token address");
        assertEq(v, vaultAddr, "vault address");
        vault = VowVault(payable(v));
        auction = _findAuction(token);
        assertEq(vault.quote(), quote, "vault quote");
        assertEq(vault.tokenIsCurrency0(), tokenFirst, "token order");
        assertEq(factory.quoteOf(token), quote, "factory records the pair");
    }

    function _params(string memory name, bytes memory cfg) internal view returns (VowFactory.LaunchParams memory) {
        return VowFactory.LaunchParams({
            name: name,
            symbol: "STB",
            totalSupply: SUPPLY,
            creatorBps: CREATOR_BPS,
            creator: creator,
            label: "",
            description: "",
            website: "",
            image: "",
            plan: _plan(),
            lbpConfig: cfg,
            deadline: block.timestamp + 1 hours
        });
    }

    function _bidQ(address auction, address quote, address who, uint128 amount, uint256 maxSteps) internal returns (uint256 id) {
        deal(quote, who, amount);
        vm.startPrank(who);
        // USDT's approve returns nothing, so call it low level.
        (bool ok,) = quote.call(abi.encodeWithSelector(IERC20.approve.selector, PERMIT2, type(uint256).max));
        require(ok, "approve");
        IPermit2(PERMIT2).approve(quote, auction, type(uint160).max, type(uint48).max);
        id = ICCA(auction).submitBid(Q_TICK * maxSteps, amount, who, "");
        vm.stopPrank();
    }

    function _priceQuotePerToken(VowVault vault) internal view returns (uint256) {
        PoolKey memory k = vault.poolKey();
        (uint160 sqrtP,,,) = IPoolManager(POOL_MANAGER).getSlot0(PoolIdLibrary.toId(k));
        uint256 p = uint256(sqrtP) * uint256(sqrtP) >> 96; // currency1 per currency0, Q96
        return vault.tokenIsCurrency0() ? p : (uint256(1) << 192) / p;
    }

    function _fullFlow(address quote, bool tokenFirst) internal {
        (address token, VowVault vault, address auction, uint64 endBlock) = _launchQ(quote, tokenFirst);
        vm.roll(block.number + 2);
        _bidQ(auction, quote, bidder, 5_000e6, 1000);
        vm.roll(endBlock + 1);
        ICCA(auction).checkpoint();
        assertTrue(ICCA(auction).isGraduated(), "graduated");
        ILBPStrategy(LBP_STRATEGY).migrate(auction);
        _bind(vault);
        assertTrue(vault.poolBound(), "bound");

        PoolKey memory k = vault.poolKey();
        assertEq(Currency.unwrap(tokenFirst ? k.currency0 : k.currency1), token, "token side");
        assertEq(Currency.unwrap(tokenFirst ? k.currency1 : k.currency0), quote, "quote side");

        // The up-front share and Vowfi's raise fee are paid in the stablecoin.
        assertGt(IERC20(quote).balanceOf(treasury), 0, "raise fee in stablecoin");
        uint256 upfront = IERC20(quote).balanceOf(address(vault));
        assertGt(upfront, 0, "up-front share");
        vault.releaseProceeds();
        assertEq(IERC20(quote).balanceOf(creator), upfront, "creator paid up front");

        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowVault.OverCap.selector, cap + 1, cap));
        vault.announceSale(cap + 1, address(0));
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        vm.expectRevert(VowVault.NotInWindow.selector);
        vault.executeSlice();

        // During the sale window a stranger selling pays 2%, a buyer 1%, the vault 1%.
        bool sellDir = tokenFirst;
        assertEq(hook.feeFor(address(this), k, sellDir), hook.WINDOW_SELL_FEE(), "sell fee in window");
        assertEq(hook.feeFor(address(this), k, !sellDir), hook.BASE_FEE(), "buy fee");
        assertEq(hook.feeFor(address(vault), k, sellDir), hook.BASE_FEE(), "vault fee");

        vm.warp(block.timestamp + 121);
        uint256 priceBefore = _priceQuotePerToken(vault);
        uint256 treasuryBefore = IERC20(quote).balanceOf(treasury);
        uint256 creatorBefore = IERC20(quote).balanceOf(creator);
        uint256 heldBefore = IERC20(token).balanceOf(address(vault));
        vm.prank(keeper);
        (uint256 sold, uint256 out) = vault.executeSlice();
        assertGt(sold, 0, "sold");
        assertGt(out, 0, "stablecoin received");
        assertEq(heldBefore - IERC20(token).balanceOf(address(vault)), sold, "tokens left only by the sale");
        uint256 toCreator = IERC20(quote).balanceOf(creator) - creatorBefore;
        uint256 tip = IERC20(quote).balanceOf(keeper);
        uint256 fee = IERC20(quote).balanceOf(treasury) - treasuryBefore;
        assertGt(toCreator, 0, "creator paid in stablecoin");
        assertGt(tip, 0, "keeper tipped in stablecoin");
        assertEq(fee, out * vault.SALE_FEE_BPS() / 10_000, "2% sale fee");
        assertEq(toCreator + tip + fee, out, "creator, keeper and fee add up");
        assertEq(address(vault).balance, 0, "no ETH involved");

        // The piece moved the price down, by at most the plan's 2% (plus rounding).
        uint256 priceAfter = _priceQuotePerToken(vault);
        assertLt(priceAfter, priceBefore, "selling lowers the price");
        assertGe(priceAfter * 10_000, priceBefore * 9_799, "at most 2% per piece");

        // Fees from the locked position: the token side (the vault paid its 1% in tokens) is burned.
        uint256 burnedBefore = IERC20(token).balanceOf(lock.BURN());
        (, uint256 tokens) = lock.collectFees(vault.lpTokenIdLocked());
        assertGt(tokens, 0, "token fees");
        assertEq(IERC20(token).balanceOf(lock.BURN()) - burnedBefore, tokens, "token fees burned");
    }

    function test_usdc_tokenAfterQuote_fullFlow() public {
        _fullFlow(USDC, false);
    }

    function test_usdc_tokenBeforeQuote_fullFlow() public {
        _fullFlow(USDC, true);
    }

    function test_usdt_tokenAfterQuote_fullFlow() public {
        _fullFlow(USDT, false);
    }

    function test_usdt_tokenBeforeQuote_fullFlow() public {
        _fullFlow(USDT, true);
    }

    function test_creatorBidCap_countsInStablecoin() public {
        (,, address auction,) = _launchQ(USDC, false);
        vm.roll(block.number + 2);
        uint256 max = factory.creatorBidLimit(auction);
        assertGt(max, 0);
        _bidQ(auction, USDC, creator, uint128(max), 1000);
        deal(USDC, creator, 1e6);
        vm.prank(creator);
        vm.expectRevert();
        ICCA(auction).submitBid(Q_TICK * 1000, 1e6, creator, "");
    }

    function test_launch_rejectsUnlistedCurrency() public {
        address dai = makeAddr("notAllowedStable");
        (string memory name, address token) = _nameFor(dai, false);
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vaultAddr = factory.predictVaultQuoted(token, creator, FEE, TICK_SPACING, allocation, "", _plan(), dai);
        (bytes memory cfg,) = _configQ(token, vaultAddr, dai);
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowFactory.BadConfig.selector, "currency must be ETH, USDC or USDT"));
        factory.launch{value: LAUNCH_FEE}(_params(name, cfg), "");
    }

    function test_launch_rejectsAuctionInADifferentCurrency() public {
        (string memory name, address token) = _nameFor(USDC, false);
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vaultAddr = factory.predictVaultQuoted(token, creator, FEE, TICK_SPACING, allocation, "", _plan(), USDC);
        (bytes memory cfg,) = _configQ(token, vaultAddr, USDC);
        (MigratorParameters memory mp, bytes memory init) = abi.decode(cfg, (MigratorParameters, bytes));
        AuctionParameters memory ap = abi.decode(init, (AuctionParameters));
        ap.currency = USDT; // pool in USDC, auction in USDT
        cfg = abi.encode(mp, abi.encode(ap));
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowFactory.BadConfig.selector, "auction currency"));
        factory.launch{value: LAUNCH_FEE}(_params(name, cfg), "");
    }

    /// An ETH-launched token cannot get a USDC pool through the hook, and a USDC-launched token cannot get an ETH one.
    function test_hook_refusesAPairTheVaultWasNotLaunchedWith() public {
        (address ethToken,,,) = _launch();
        (address usdcToken,,,) = _launchQ(USDC, false);
        uint160 p = uint160(1) << 96;
        vm.startPrank(LBP_STRATEGY);
        vm.expectRevert();
        IPoolManager(POOL_MANAGER).initialize(_key(USDC, ethToken), p);
        vm.expectRevert();
        IPoolManager(POOL_MANAGER).initialize(_key(address(0), usdcToken), p);
        vm.expectRevert();
        IPoolManager(POOL_MANAGER).initialize(_key(USDT, usdcToken), p);
        // Control: the pair each vault was launched with is accepted, with the same fee, spacing and caller.
        IPoolManager(POOL_MANAGER).initialize(_key(address(0), ethToken), p);
        IPoolManager(POOL_MANAGER).initialize(_key(USDC, usdcToken), p);
        vm.stopPrank();
    }

    function _key(address a, address b) internal view returns (PoolKey memory) {
        (address c0, address c1) = a < b ? (a, b) : (b, a);
        return PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: FEE,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(hook))
        });
    }
}
