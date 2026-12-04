// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {VowVault} from "../src/VowVault.sol";
import {VowHook} from "../src/VowHook.sol";
import {VowLiquidityLock} from "../src/VowLiquidityLock.sol";
import {SimTrader} from "./VowAgents.t.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {VowForkTest} from "./VowFork.t.sol";

interface IPosLiq {
    function getPositionLiquidity(uint256 id) external view returns (uint128);
}

/// VowHook fee rule and fee collection from the locked liquidity, on a Sepolia fork.
contract VowHookFeesTest is VowForkTest {
    IPoolManager constant PM = IPoolManager(POOL_MANAGER);

    function _live() internal returns (address token, VowVault vault) {
        address auction;
        uint64 endBlock;
        (token, vault, auction, endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
    }
    address constant BURN = 0x000000000000000000000000000000000000dEaD;

    function _trader(PoolKey memory k, uint256 eth) internal returns (SimTrader t, uint256 tokens) {
        t = new SimTrader(PM);
        vm.deal(address(t), eth * 2);
        tokens = t.buy(k, eth);
    }

    function test_hook_sellingAheadOfASaleCostsMore() public {
        (address token, VowVault vault) = _live();
        PoolKey memory k = vault.poolKey();
        assertEq(address(k.hooks), address(hook), "Vowfi pool uses VowHook");
        (SimTrader t,) = _trader(k, 1 ether);
        uint256 tokens = IERC20(token).balanceOf(address(t)) / 4;
        assertEq(hook.feeFor(address(t), k, false), 10_000, "1% when no sale is announced");

        uint256 snap = vm.snapshotState();
        uint256 ethNoSale = t.sell(k, tokens);
        vm.revertToState(snap);

        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        assertEq(hook.feeFor(address(t), k, false), 20_000, "2% for other sellers once a sale is announced");
        assertEq(hook.feeFor(address(t), k, true), 10_000, "buys stay at 1%");
        assertEq(hook.feeFor(address(vault), k, false), 10_000, "the vault's own slices stay at 1%");
        uint256 ethDuringSale = t.sell(k, tokens);
        console2.log("sell before the announcement, ETH out (1e-9):", ethNoSale / 1e9);
        console2.log("same sell after the announcement, ETH out (1e-9):", ethDuringSale / 1e9);
        assertLt(ethDuringSale, ethNoSale * 9960 / 10_000, "at least 0.4% less ETH out (1% more fee, softened by price impact)");

        // The window ends: back to 1%.
        (,,, uint64 end,,,,) = vault.current();
        vm.warp(end + 1);
        assertEq(hook.feeFor(address(t), k, false), 10_000, "1% again after the window");
    }

    function test_lock_collectFeesPaysCreatorAndBurnsTokenSide() public {
        (address token, VowVault vault) = _live();
        PoolKey memory k = vault.poolKey();
        uint256 id = vault.lpTokenIdLocked();
        uint128 liqBefore = IPosLiq(POSITION_MANAGER).getPositionLiquidity(id);
        (SimTrader t, uint256 got) = _trader(k, 2 ether);
        t.sell(k, got / 2);

        uint256 creatorBefore = creator.balance;
        uint256 treasuryBefore = treasury.balance;
        uint256 burnBefore = IERC20(token).balanceOf(BURN);
        vm.prank(makeAddr("anyone"));
        (uint256 eth, uint256 tokens) = lock.collectFees(id);
        console2.log("fees collected: ETH (1e-9) to creator", eth / 1e9, "tokens burned", tokens / 1e18);
        assertGt(eth, 0, "buy fees in ETH");
        assertGt(tokens, 0, "sell fees in tokens");
        uint256 toTreasury = eth * lock.PROTOCOL_FEE_BPS() / 10_000;
        assertEq(lock.PROTOCOL_FEE_BPS(), 2000, "Vowfi takes 20%");
        assertEq(treasury.balance - treasuryBefore, toTreasury, "20% of the ETH fees go to the treasury");
        assertEq(creator.balance - creatorBefore, eth - toTreasury, "80% of the ETH fees go to the creator");
        assertEq(lock.ethFeesToTreasury(token), toTreasury);
        assertEq(IERC20(token).balanceOf(BURN) - burnBefore, tokens, "token fees are burned");
        assertEq(lock.ethFeesPaid(token), eth - toTreasury);
        assertEq(IPosLiq(POSITION_MANAGER).getPositionLiquidity(id), liqBefore, "liquidity untouched");

        (uint256 eth2,) = lock.collectFees(id);
        assertEq(eth2, 0, "nothing twice");
    }

    function test_lock_and_hook_cannotBeRepointed() public {
        vm.expectRevert(VowLiquidityLock.AlreadySet.selector);
        lock.setFactory(address(1));
        vm.expectRevert(VowHook.AlreadySet.selector);
        hook.setFactory(address(1));
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(VowHook.NotDeployer.selector);
        hook.setFactory(address(1));
    }

    function test_lock_rejectsPositionsItDoesNotHold() public {
        _live();
        vm.expectRevert(VowLiquidityLock.NotVowfiPosition.selector);
        lock.collectFees(1);
    }
}
