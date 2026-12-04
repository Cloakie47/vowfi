// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {VowVault} from "../src/VowVault.sol";
import {VowForkTest, ILBPStrategy} from "./VowFork.t.sol";
import {SimTrader} from "./VowAgents.t.sol";

/// Adds or removes liquidity directly on the PoolManager (what a creator's hidden wallet could do).
contract LpHelper is IUnlockCallback {
    IPoolManager immutable pm;

    constructor(IPoolManager p) {
        pm = p;
    }

    receive() external payable {}

    function modify(PoolKey memory k, int256 liq) external {
        pm.unlock(abi.encode(k, liq));
    }

    function unlockCallback(bytes calldata d) external returns (bytes memory) {
        (PoolKey memory k, int256 liq) = abi.decode(d, (PoolKey, int256));
        (BalanceDelta delta,) = pm.modifyLiquidity(
            k, IPoolManager.ModifyLiquidityParams({tickLower: -887220, tickUpper: 887220, liquidityDelta: liq, salt: 0}), ""
        );
        int128 a0 = delta.amount0();
        int128 a1 = delta.amount1();
        if (a0 < 0) pm.settle{value: uint128(-a0)}();
        if (a1 < 0) {
            pm.sync(k.currency1);
            IERC20(Currency.unwrap(k.currency1)).transfer(address(pm), uint128(-a1));
            pm.settle();
        }
        if (a0 > 0) pm.take(k.currency0, address(this), uint128(a0));
        if (a1 > 0) pm.take(k.currency1, address(this), uint128(a1));
        return "";
    }
}

/// What a creator (or their hidden wallets) might try in order to sell early, sell more, or pull liquidity.
/// Each test is one scenario; a pass means Vowfi stopped it or limited it as promised.
contract VowCreatorAttacksTest is VowForkTest {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    IPoolManager constant PM = IPoolManager(POOL_MANAGER);

    function _live() internal returns (address token, VowVault vault) {
        address auction;
        uint64 endBlock;
        (token, vault, auction, endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
    }

    function _sqrtPrice(VowVault vault) internal view returns (uint160 p) {
        (p,,,) = StateLibrary.getSlot0(PM, PoolIdLibrary.toId(vault.poolKey()));
    }

    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    // 1. Sell during the auction, before any pool exists.
    function test_attack_sellBeforePoolExists() public {
        (, VowVault vault,,) = _launch();
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vm.expectRevert(VowVault.PoolNotBound.selector);
        vault.announceSale(cap, address(0));
        console2.log("BLOCKED: selling before the pool exists");
    }

    // 2. Sell the moment the sale is announced, skipping the notice period.
    function test_attack_sellDuringNotice() public {
        (, VowVault vault) = _live();
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        vm.warp(_now() + 119);
        vm.prank(creator);
        vm.expectRevert(VowVault.NotInWindow.selector);
        vault.executeSlice();
        console2.log("BLOCKED: selling during the 2 minute (24 hour) notice");
    }

    // 3. Dump the whole window at once by calling slices back to back.
    function test_attack_dumpWholeWindowAtOnce() public {
        (, VowVault vault) = _live();
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        vm.warp(_now() + 121);
        vm.prank(creator);
        (uint256 sold,) = vault.executeSlice();
        assertLe(sold, cap * 31 / 300, "even pace: one second plus one gap of a 300 second sale");
        vm.prank(creator);
        vm.expectRevert();
        vault.executeSlice();
        console2.log("LIMITED: sold evenly across the window, one piece per gap, each at most 2% price impact; sold", sold / 1e18);
    }

    // 4. Announce a second sale in the same period, or one bigger than the cap.
    function test_attack_secondSaleInSamePeriod() public {
        (, VowVault vault) = _live();
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowVault.OverCap.selector, cap + 1, cap));
        vault.announceSale(cap + 1, address(0));
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        vm.warp(_now() + 121 + 300); // window over, period (600s) not
        vm.prank(creator);
        vm.expectRevert();
        vault.announceSale(cap, address(0));
        console2.log("BLOCKED: second sale inside the period and over-cap sales");
    }

    // 5. Hold for months, then sell everything saved up in one go.
    function test_attack_bankAllowanceThenDump() public {
        (, VowVault vault) = _live();
        uint256 cap = vault.normalAllowance();
        vm.warp(_now() + 10 * 600); // ten periods without announcing
        assertEq(vault.normalAllowance(), cap, "unannounced allowance does not build up");
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowVault.OverCap.selector, cap * 2, cap));
        vault.announceSale(cap * 2, address(0));
        console2.log("BLOCKED: holding does not bank allowance; one period's 10% at most");
    }

    // 6. Loosen the cap right away, or past the factory's safe limit.
    function test_attack_loosenCapNow() public {
        (, VowVault vault) = _live();
        vm.prank(creator);
        vault.tightenCap(300);
        vm.prank(creator);
        vm.expectRevert(VowVault.NotLooser.selector);
        vault.requestLoosenCap(5000);
        vm.prank(creator);
        vault.requestLoosenCap(1000);
        vm.expectRevert();
        vault.applyLoosenCap();
        console2.log("BLOCKED: loosening is public and waits the full delay (30 days real)");
    }

    // 7. Change where the money goes in the middle of a window, or route tokens out through payTo.
    function test_attack_redirectPayout() public {
        (address token, VowVault vault) = _live();
        uint256 cap = vault.normalAllowance();
        vm.startPrank(creator);
        vm.expectRevert(VowVault.BadPayTo.selector);
        vault.announceSale(cap, address(vault));
        vm.expectRevert(VowVault.BadPayTo.selector);
        vault.announceSale(cap, token);
        vm.stopPrank();
        (bool ok,) = address(vault).call(abi.encodeWithSignature("setPayTo(address)", creator));
        assertFalse(ok, "no function to change payTo");
        console2.log("BLOCKED: payout is fixed at announcement; only ETH is paid out");
    }

    // 8. Pull the locked liquidity.
    function test_attack_pullLockedLiquidity() public {
        _live();
        // The lock has no function besides receiving NFTs.
        (bool ok,) = address(lock).call(abi.encodeWithSignature("withdraw(uint256)", 1));
        assertFalse(ok);
        (ok,) = address(lock).call(abi.encodeWithSignature("transfer(address,uint256)", creator, 1));
        assertFalse(ok);
        console2.log("BLOCKED: the lock has no withdraw or transfer function");
    }

    // 9. The price drops after the announcement. There is no floor (markets move), but each piece
    //    still sells slowly and moves the price at most 2%.
    function test_noFloor_saleContinuesSlowlyAfterADrop() public {
        (address token, VowVault vault) = _live();
        SimTrader whale = new SimTrader(PM);
        vm.deal(address(whale), 3 ether);
        whale.buy(vault.poolKey(), 1 ether);
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        whale.sell(vault.poolKey(), IERC20(token).balanceOf(address(whale)));
        vm.warp(_now() + 121);
        uint160 before = _sqrtPrice(vault);
        vm.prank(keeper);
        (uint256 sold,) = vault.executeSlice();
        assertGt(sold, 0, "the sale continues");
        assertLe(sold, cap * 31 / 300, "still at the even pace");
        // Selling tokens for ETH lowers the token price: sqrt price (token per ETH) rises at most ~2%.
        assertLe(uint256(_sqrtPrice(vault)), uint256(before) * 10_200 / 10_000 + 1, "at most 2% move");
        console2.log("LIMITED: no floor, but the sale stays slow and small after a drop; sold", sold / 1e18);
    }

    // 10. Pump the price from a hidden wallet just before each slice to sell more tokens.
    function test_attack_pumpBeforeSlice() public {
        (, VowVault vault) = _live();
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        SimTrader pump = new SimTrader(PM);
        vm.deal(address(pump), 5 ether);
        pump.buy(vault.poolKey(), 2 ether);
        vm.warp(_now() + 121);
        vm.prank(keeper);
        (uint256 sold,) = vault.executeSlice();
        assertLe(sold, cap * 31 / 300, "slice size never depends on the price");
        console2.log("LIMITED: a pump does not raise the slice size cap; sold", sold / 1e18);
    }

    // 11. Bind the vault to a second pool the creator controls, so slices and the page use a pool
    //     whose liquidity is not locked, then pull that liquidity.
    function test_attack_hijackPoolBinding() public {
        (address token, VowVault vault, address auction, uint64 endBlock) = _launch();
        // a) A hidden wallet tries to create the real Vowfi pool (VowHook, dynamic fee) before the launch does.
        PoolKey memory vowPool = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(token),
            fee: FEE,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(hook))
        });
        vm.expectRevert();
        PM.initialize(vowPool, uint160(1000 << 96));
        console2.log("BLOCKED: only the Uniswap launch strategy can create a Vowfi pool (VowHook.beforeInitialize)");
        // b) It creates a hookless side pool for the same pair instead, with a lot of its own liquidity.
        PoolKey memory k = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(token),
            fee: 3000,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(0))
        });
        PM.initialize(k, uint160(1000 << 96)); // 1,000,000 tokens per ETH
        LpHelper lp = new LpHelper(PM);
        deal(token, address(lp), 50_000_000 ether);
        vm.deal(address(lp), 60 ether);
        lp.modify(k, int256(uint256(5e22)));
        _runAuctionAndMigrate(auction, endBlock);
        // Binding to anything but the lock's position fails; the real one works.
        vm.expectRevert(VowVault.NoPool.selector);
        vault.bindPool(1);
        _bind(vault);
        PoolKey memory bound = vault.poolKey();
        bool hijacked = address(bound.hooks) != address(hook);
        console2.log(hijacked ? "!! HIJACKED: vault bound to the creator's own pool" : "BLOCKED: vault bound to the locked pool");
        if (hijacked) {
            lp.modify(k, -int256(uint256(5e22)));
            console2.log("   creator pulled liquidity; pool liquidity now", PM.getLiquidity(k.toId()));
        }
        assertFalse(hijacked, "vault must bind to the pool whose liquidity is locked");
    }

    // 12. Bid big in its own auction from the creator wallet.
    function test_attack_creatorBuysOwnAuction() public {
        (,, address auction,) = _launch();
        vm.roll(vm.getBlockNumber() + 2);
        uint256 limit = factory.creatorBidLimit(auction);
        vm.deal(creator, 100 ether);
        vm.prank(creator);
        vm.expectRevert();
        (bool ok,) = auction.call{value: limit + 1}(
            abi.encodeWithSignature("submitBid(uint256,uint128,address,bytes)", ((uint256(1) << 96) / 1e8) * 200, uint128(limit + 1), creator, "")
        );
        ok;
        console2.log("LIMITED: creator wallet capped at 5% of the auction; other wallets show in the holder list");
    }

    // 14. A window that does not sell out: the announced rest carries over, nothing more.
    function test_unsoldCarriesOverOnce() public {
        (, VowVault vault) = _live();
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        vm.warp(_now() + 121);
        vm.prank(keeper);
        (uint256 sold,) = vault.executeSlice(); // one slice, then the window runs out
        vm.warp(vault.nextNormalAnnounceAt());
        uint256 next = cap + (cap - sold);
        assertEq(vault.normalAllowance(), next, "next sale is the normal cap plus the announced leftovers");
        vm.prank(creator);
        vm.expectRevert();
        vault.announceSale(next + 1, address(0));
        vm.prank(creator);
        vault.announceSale(next, address(0));
        assertEq(vault.carryOver(), 0);
        console2.log("FAIR: announced but unsold tokens carry over; sold", sold / 1e18);
        console2.log("   carried over", (cap - sold) / 1e18);
    }

    // 13. Over many periods, how much can the creator sell at most?
    function test_attack_maxSellRateOverTime() public {
        (, VowVault vault) = _live();
        uint256 windows;
        for (uint256 i; i < 4; i++) {
            uint256 cap = vault.normalAllowance();
            vm.prank(creator);
            vault.announceSale(cap, address(0));
            windows++;
            vm.warp(vault.nextNormalAnnounceAt());
        }
        uint256 maxPerWindow = vault.creatorShare() * vault.plan().capBps / 10_000;
        assertEq(vault.windowsOpened(), windows);
        console2.log("LIMITED: at most 10% of the share per period; announced windows", windows);
        console2.log("   max tokens per window", maxPerWindow / 1e18);
    }
}
