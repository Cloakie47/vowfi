// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {VowVault} from "../src/VowVault.sol";
import {VowFactory} from "../src/VowFactory.sol";
import {VowForkTest} from "./VowFork.t.sol";

/// Vowfi's revenue (launch fee, raise fee, sale fee) and the failed-launch burn.
/// The trading fee split (80% creator, 20% Vowfi) is tested in VowHookFees.t.sol.
contract VowRevenueTest is VowForkTest {
    address constant BURN = 0x000000000000000000000000000000000000dEaD;

    function test_launchFee_goesToTreasury_andMustBeExact() public {
        uint256 before = treasury.balance;
        _launch();
        assertEq(treasury.balance - before, factory.LAUNCH_FEE(), "0.001 ETH per launch");
        assertEq(factory.LAUNCH_FEE(), 0.001 ether);
    }

    function test_raiseFee_isTwoPercentOfTheRaise_takenBeforeTheCreatorCanBePaid() public {
        (address token, VowVault vault, address auction, uint64 endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);

        uint256 upfront = address(vault).balance;
        assertGt(upfront, 0, "up-front share arrived");
        // Nobody can pay the creator before the pool is bound (which takes the fee first).
        vm.expectRevert(VowVault.PoolNotBound.selector);
        vault.releaseProceeds();

        uint256 before = treasury.balance;
        _bind(vault);
        uint256 fee = treasury.balance - before;
        uint256 up = factory.upfrontBps(token);
        assertEq(fee, upfront * vault.RAISE_FEE_BPS() / up, "2% of the raise");
        assertTrue(vault.raiseFeeTaken());
        // The fee is 2% of the whole raise: the up-front share is `up` bps of it.
        uint256 raise = upfront * 10_000 / up;
        assertApproxEqAbs(fee, raise * 200 / 10_000, 1e6);

        uint256 creatorBefore = creator.balance;
        vault.releaseProceeds();
        assertEq(creator.balance - creatorBefore, upfront - fee, "the creator gets the rest");
        assertEq(vault.totalEthToTreasury(), fee);
    }

    function test_saleFee_twoPercentOfEachSlice() public {
        (, VowVault vault, address auction, uint64 endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
        uint256 amount = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(amount, address(0));
        vm.warp(block.timestamp + vault.plan().notice + 1);

        uint256 before = treasury.balance;
        vm.prank(keeper);
        (, uint256 ethOut) = vault.executeSlice();
        assertGt(ethOut, 0);
        assertEq(treasury.balance - before, ethOut * 200 / 10_000, "2% of the slice's ETH");
    }

    function test_failedLaunch_burnsTheWholeCreatorShare() public {
        (address token, VowVault vault,,) = _launch();
        uint256 afterBlock = factory.failAfterBlock(token);
        assertGt(afterBlock, 0);

        // Too early: the auction and its grace period are not over.
        vm.expectRevert(abi.encodeWithSelector(VowVault.NotFailedYet.selector, afterBlock));
        vault.closeFailedLaunch();

        // No bids, no pool. After the grace period anyone can close it.
        vm.roll(afterBlock + 1);
        uint256 share = IERC20(token).balanceOf(address(vault));
        vm.prank(makeAddr("anyone"));
        vault.closeFailedLaunch();
        assertTrue(vault.launchFailed());
        assertEq(IERC20(token).balanceOf(address(vault)), 0, "creator share burned");
        assertGe(IERC20(token).balanceOf(BURN), share);

        // It can never be revived or sold.
        vm.expectRevert(VowVault.LaunchIsFailed.selector);
        vault.bindPool(1);
        vm.prank(creator);
        vm.expectRevert(VowVault.PoolNotBound.selector);
        vault.announceSale(1, address(0));
    }

    function test_successfulLaunch_cannotBeClosedAsFailed() public {
        (address token, VowVault vault, address auction, uint64 endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
        vm.roll(factory.failAfterBlock(token) + 1);
        vm.expectRevert(VowVault.AlreadyBound.selector);
        vault.closeFailedLaunch();
    }

    function test_creatorShare_scalesWithTheShareOfTheAuctionThatSold() public {
        (address token, VowVault vault, address auction, uint64 endBlock) = _launch();
        assertEq(factory.auctionOf(token), auction, "factory recorded the real auction");
        assertEq(vault.creatorShare(), vault.allocation(), "full share until the pool is bound");
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);

        uint256 supply = IAuctionTotal(auction).totalSupply();
        uint256 unsold = vault.auctionUnsold();
        assertGt(unsold, 0, "this auction did not sell out");
        uint256 expected = vault.allocation() * (supply - unsold) / supply;
        assertEq(vault.creatorShare(), expected, "creator keeps the same fraction that sold");
        assertLt(vault.creatorShare(), vault.allocation());
        assertEq(IERC20(token).balanceOf(address(vault)), expected, "the rest of the share was burned");
        assertEq(vault.normalAllowance(), expected * vault.plan().capBps / 10_000, "limits use the new share");

        // Nobody else can sweep the auction: only the vault is its tokens recipient.
        (bool ok,) = auction.call(abi.encodeWithSignature("sweepUnsoldTokens()"));
        assertFalse(ok);
    }
}

interface IAuctionTotal {
    function totalSupply() external view returns (uint128);
}
