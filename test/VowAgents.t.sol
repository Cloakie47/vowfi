// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {VowVault} from "../src/VowVault.sol";
import {VowFactory} from "../src/VowFactory.sol";
import {VowForkTest, ILBPStrategy} from "./VowFork.t.sol";

interface ICCAFull {
    function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes calldata hookData)
        external
        payable
        returns (uint256);
    function checkpoint() external;
    function isGraduated() external view returns (bool);
    function clearingPrice() external view returns (uint256);
    function currencyRaised() external view returns (uint256);
    function exitBid(uint256 bidId) external;
    function exitPartiallyFilledBid(uint256 bidId, uint64 lastFullyFilledCheckpointBlock, uint64 outbidBlock) external;
    function claimTokens(uint256 bidId) external;
    function sweepUnsoldTokens() external;
    function sweepCurrency() external;
}

/// A trader agent's wallet: swaps ETH <-> token directly on the Uniswap v4 PoolManager.
contract SimTrader is IUnlockCallback {
    using StateLibrary for IPoolManager;

    IPoolManager immutable pm;

    constructor(IPoolManager p) {
        pm = p;
    }

    receive() external payable {}

    function buy(PoolKey memory k, uint256 ethIn) external returns (uint256) {
        return abi.decode(pm.unlock(abi.encode(k, true, ethIn)), (uint256));
    }

    function sell(PoolKey memory k, uint256 tokensIn) external returns (uint256) {
        return abi.decode(pm.unlock(abi.encode(k, false, tokensIn)), (uint256));
    }

    function unlockCallback(bytes calldata d) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        (PoolKey memory k, bool isBuy, uint256 amt) = abi.decode(d, (PoolKey, bool, uint256));
        BalanceDelta delta = pm.swap(
            k,
            IPoolManager.SwapParams({
                zeroForOne: isBuy,
                amountSpecified: -int256(amt),
                sqrtPriceLimitX96: isBuy ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        uint256 out;
        if (isBuy) {
            pm.settle{value: uint128(-delta.amount0())}();
            out = uint128(delta.amount1());
            pm.take(k.currency1, address(this), out);
        } else {
            pm.sync(k.currency1);
            IERC20(Currency.unwrap(k.currency1)).transfer(address(pm), uint128(-delta.amount1()));
            pm.settle();
            out = uint128(delta.amount0());
            pm.take(k.currency0, address(this), out);
        }
        return abi.encode(out);
    }
}

/// Market simulation: several creator agents, bidder agents, trader agents and keeper agents using
/// Vowfi against the real Uniswap and ENS contracts on an Ethereum Sepolia fork. Prints the numbers
/// (`forge test --mc VowAgents -vv`) that the product decisions in docs/SIMULATION.md are based on.
contract VowAgentsTest is VowForkTest {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    struct L {
        string name;
        address creator;
        address token;
        VowVault vault;
        address auction;
        uint64 endBlock;
    }

    uint256 constant STEP = (uint256(1) << 96) / 1e8; // one auction price step = 1e-8 ETH per token
    IPoolManager constant PM = IPoolManager(POOL_MANAGER);

    mapping(address => mapping(uint64 => uint256)) clearingAt; // auction => block => clearing price
    mapping(address => uint64[]) cpBlocks;

    // ------------------------------------------------------------ helpers

    function _launchAs(
        string memory name,
        address who,
        VowVault.Plan memory plan,
        uint256 floorSteps,
        uint128 minRaise,
        string memory label,
        bool viaBot
    ) internal returns (L memory l) {
        l.name = name;
        l.creator = who;
        l.token = factory.predictToken(name, name);
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vaultAddr = factory.predictVault(l.token, who, FEE, TICK_SPACING, allocation, label, plan);
        uint64 start = uint64(vm.getBlockNumber() + 1);
        l.endBlock = start + AUCTION_BLOCKS;
        bytes memory cfg = _cfg(l.token, vaultAddr, start, floorSteps, minRaise);
        VowFactory.LaunchParams memory p = VowFactory.LaunchParams({
            name: name,
            symbol: name,
            totalSupply: SUPPLY,
            creatorBps: CREATOR_BPS,
            creator: who,
            label: label,
            description: "sim",
            website: "",
            image: "",
            plan: plan,
            lbpConfig: cfg,
            deadline: vm.getBlockTimestamp() + 1 hours
        });
        bytes memory sig;
        if (viaBot) {
            (, uint256 pk) = makeAddrAndKey(name);
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, factory.launchDigest(p, factory.nonces(who)));
            sig = abi.encodePacked(r, s, v);
        } else {
            vm.deal(who, who.balance + 0.001 ether);
            vm.prank(who);
        }
        vm.recordLogs();
        uint256 g = gasleft();
        (, address vault) = factory.launch{value: 0.001 ether}(p, sig);
        console2.log("  gas launch", name, g - gasleft());
        l.vault = VowVault(payable(vault));
        l.auction = _findAuction(l.token);
    }

    function _cfg(address token, address vault, uint64 start, uint256 floorSteps, uint128 minRaise)
        internal
        view
        returns (bytes memory)
    {
        (bytes memory base,,) = _config(token, vault);
        (MigratorParametersLike memory mp, bytes memory apRaw) = abi.decode(base, (MigratorParametersLike, bytes));
        AuctionParametersLike memory ap = abi.decode(apRaw, (AuctionParametersLike));
        ap.startBlock = start;
        ap.endBlock = start + AUCTION_BLOCKS;
        ap.claimBlock = ap.endBlock;
        ap.floorPrice = STEP * floorSteps;
        ap.requiredCurrencyRaised = minRaise;
        mp.migrationBlock = ap.endBlock + 1;
        return abi.encode(mp, abi.encode(ap));
    }

    function _bid(L memory l, address who, uint256 eth, uint256 maxSteps) internal returns (uint256 id) {
        vm.deal(who, who.balance + eth);
        vm.prank(who);
        try ICCAFull(l.auction).submitBid{value: eth}(STEP * maxSteps, uint128(eth), who, "") returns (uint256 i) {
            id = i;
        } catch (bytes memory err) {
            console2.log("  bid REJECTED", l.name, "max steps", maxSteps);
            console2.log("    clearing steps now", ICCAFull(l.auction).clearingPrice() / STEP);
            console2.logBytes4(bytes4(err));
            id = type(uint256).max;
        }
    }

    function _checkpoint(L memory l) internal {
        ICCAFull(l.auction).checkpoint();
        uint64 b = uint64(vm.getBlockNumber());
        clearingAt[l.auction][b] = ICCAFull(l.auction).clearingPrice();
        cpBlocks[l.auction].push(b);
    }

    /// Exit a bid the way a bidder agent would: plain exit first, then the partial-fill exit with hints.
    function _settleBid(L memory l, address who, uint256 id, uint256 maxSteps) internal returns (string memory how) {
        if (id == type(uint256).max) return "no bid";
        uint256 ethBefore = who.balance;
        uint256 tokBefore = IERC20(l.token).balanceOf(who);
        (bool ok,) = l.auction.call(abi.encodeCall(ICCAFull.exitBid, (id)));
        how = "exitBid";
        if (!ok) {
            (uint64 lastFull, uint64 outbid) = _hints(l.auction, STEP * maxSteps);
            (ok,) = l.auction.call(abi.encodeCall(ICCAFull.exitPartiallyFilledBid, (id, lastFull, outbid)));
            how = ok ? "exitPartiallyFilledBid" : "STUCK";
        }
        if (ok && ICCAFull(l.auction).isGraduated()) {
            (bool c,) = l.auction.call(abi.encodeCall(ICCAFull.claimTokens, (id)));
            if (!c) how = string.concat(how, " + claim FAILED");
        }
        console2.log("   ", how);
        console2.log("     refund wei", who.balance - ethBefore, "tokens", (IERC20(l.token).balanceOf(who) - tokBefore) / 1e18);
    }

    function _hints(address auction, uint256 maxPrice) internal view returns (uint64 lastFull, uint64 outbid) {
        uint64[] storage bs = cpBlocks[auction];
        for (uint256 i; i < bs.length; i++) {
            uint256 cp = clearingAt[auction][bs[i]];
            if (cp < maxPrice) lastFull = bs[i];
            if (cp > maxPrice && outbid == 0) outbid = bs[i];
        }
    }

    function _price(L memory l) internal view returns (uint160 sqrtP) {
        (sqrtP,,,) = PM.getSlot0(l.vault.poolKey().toId());
    }

    /// Tokens per 1 ETH at the pool price.
    function _tokensPerEth(uint160 sqrtP) internal pure returns (uint256) {
        return Math.mulDiv(uint256(sqrtP), uint256(sqrtP), uint256(1) << 192);
    }

    function _moveBps(uint160 a, uint160 b) internal pure returns (uint256) {
        uint256 pa = _tokensPerEth(a);
        uint256 pb = _tokensPerEth(b);
        return pa > pb ? (pa - pb) * 10_000 / pa : (pb - pa) * 10_000 / pa;
    }

    function _endAuction(L memory l) internal {
        vm.roll(l.endBlock + 1);
        _checkpoint(l);
        console2.log(l.name);
        console2.log("  graduated", ICCAFull(l.auction).isGraduated());
        console2.log("  raised wei", ICCAFull(l.auction).currencyRaised());
        console2.log("  clearing price (1e-8 ETH steps)", ICCAFull(l.auction).clearingPrice() / STEP);
        console2.log("  auction tokens left unsold", IERC20(l.token).balanceOf(l.auction) / 1e18);
    }

    function _sweep(L memory l) internal {
        (bool ok,) = l.auction.call(abi.encodeCall(ICCAFull.sweepUnsoldTokens, ()));
        assertFalse(ok, "only the vault (tokens recipient) may sweep");
        uint256 before = l.vault.totalBurned();
        l.vault.sweepAuction(l.auction); // anyone can trigger it; the vault burns what arrives
        console2.log("  unsold auction tokens swept and burned", (l.vault.totalBurned() - before) / 1e18);
        console2.log("  tokens still in auction after claims", IERC20(l.token).balanceOf(l.auction) / 1e18);
    }

    function _migrate(L memory l) internal {
        _sweep(l);
        uint256 g = gasleft();
        ILBPStrategy(LBP_STRATEGY).migrate(l.auction);
        console2.log("  gas migrate", g - gasleft());
        g = gasleft();
        _bind(l.vault);
        console2.log("  gas bindPool", g - gasleft());
        console2.log("  burned at bind (unsold + leftover)", l.vault.totalBurned() / 1e18);
        uint256 vaultTokens = IERC20(l.token).balanceOf(address(l.vault));
        console2.log("  vault tokens after migrate", vaultTokens / 1e18, "allocation", l.vault.allocation() / 1e18);
        assertEq(vaultTokens, l.vault.allocation(), "vault holds exactly the creator share");
        console2.log("  vault ETH (creator up-front share) wei", address(l.vault).balance);
        console2.log("  pool tokens per ETH", _tokensPerEth(_price(l)));
        console2.log("  pool liquidity", PM.getLiquidity(l.vault.poolKey().toId()));
    }

    /// What a trader agent checks before buying: genuine launch, plan, next sale.
    function _traderCheck(L memory l) internal view returns (bool) {
        bool genuine = factory.isGenuine(l.token, address(l.vault));
        VowVault.Plan memory p = l.vault.plan();
        (uint128 amt,, uint64 start,,,,,) = l.vault.current();
        bool creatorHoldsNone = IERC20(l.token).balanceOf(l.creator) == 0;
        bool ok = genuine && creatorHoldsNone && p.capBps <= l.vault.maxCapBps();
        console2.log("  trader check", l.name, ok ? "BUY OK" : "SKIP");
        console2.log("    cap bps", p.capBps, "pending sale tokens", uint256(amt) / 1e18);
        console2.log("    sale window opens at", start);
        return ok;
    }

    /// Keepers run every due slice of the current window; traders act in between.
    function _runWindow(L memory l, address[2] memory keepers, SimTrader noise) internal {
        (uint128 amount,, uint64 start, uint64 end,,,,) = l.vault.current();
        vm.warp(start);
        uint256 slices;
        uint256 blockedFloor;
        uint256 i;
        while (vm.getBlockTimestamp() < end) {
            address k = keepers[i % 2];
            uint160 before = _price(l);
            vm.prank(k);
            uint256 g = gasleft();
            try l.vault.executeSlice() returns (uint256 sold, uint256 ethOut) {
                uint256 used = g - gasleft();
                slices++;
                console2.log("   slice", slices);
                console2.log("     tokens sold", sold / 1e18, "eth out wei", ethOut);
                console2.log("     price move bps", _moveBps(before, _price(l)), "gas", used);
            } catch (bytes memory err) {
                if (bytes4(err) == VowVault.BelowPriceFloor.selector) blockedFloor++;
                else if (bytes4(err) != VowVault.SliceTooSoon.selector) {
                    console2.log("   slice reverted, selector");
                    console2.logBytes(err);
                    break;
                }
            }
            // A competing keeper tries right after and must be refused.
            vm.prank(keepers[(i + 1) % 2]);
            try l.vault.executeSlice() {
                console2.log("   !! second keeper sold in the same gap");
            } catch {}
            // Some buying in between, like a live market.
            if (address(noise) != address(0) && i % 2 == 0) noise.buy(l.vault.poolKey(), 0.02 ether);
            vm.warp(vm.getBlockTimestamp() + l.vault.plan().sliceGap);
            vm.roll(vm.getBlockNumber() + 3);
            i++;
        }
        (, uint128 sold,,,,,,) = l.vault.current();
        console2.log("  window result: slices", slices, "blocked by floor", blockedFloor);
        console2.log("  sold tokens", uint256(sold) / 1e18, "of", uint256(amount) / 1e18);
        console2.log("  keeper tips wei", keepers[0].balance, keepers[1].balance);
    }

    // ------------------------------------------------------------ the simulation

    function test_sim_marketDay() public {
        address alice = makeAddr("creator-alice");
        (address botCreator,) = makeAddrAndKey("BOLT");
        address carol = makeAddr("creator-carol");
        address[6] memory bidders = [
            makeAddr("bidder-1"), makeAddr("bidder-2"), makeAddr("bidder-3"),
            makeAddr("bidder-4"), makeAddr("bidder-5"), makeAddr("bidder-6")
        ];

        console2.log("== 1. Creator agents launch");
        // Alice: default plan, site defaults (floor 1e-6 ETH per token, min raise 0.01 ETH), ENS name.
        L memory a = _launchAs("LUNA", alice, _plan(), 100, 0.01 ether, "luna", false);
        // Bolt: an AI creator agent with a stricter plan, launched by a launch bot that pays gas.
        VowVault.Plan memory strict = _plan();
        strict.capBps = 200;
        strict.emergencyBps = 100;
        L memory b = _launchAs("BOLT", botCreator, strict, 1, 0.01 ether, "bolt", true);
        // Carol: asks for a 5 ETH minimum that the market will not meet.
        L memory c = _launchAs("DUD", carol, _plan(), 100, 5 ether, "", false);

        console2.log("== 2. Bidder agents");
        uint256[6] memory amt = [uint256(0.05 ether), 0.2 ether, 0.5 ether, 1 ether, 1.5 ether, 0.3 ether];
        uint256[6] memory steps = [uint256(150), 300, 120, 1000, 200, 110];
        // BOLT floor is 1 step (sells out at 5 ETH); these bids total 14.2 ETH, so the price rises and low bids lose.
        uint256[6] memory stepsB = [uint256(2), 50, 3, 6, 4, 2];
        uint256[6] memory idsA;
        uint256[6] memory idsB;
        uint256[6] memory idsC;
        for (uint256 blk; blk < AUCTION_BLOCKS; blk += 10) {
            vm.roll(vm.getBlockNumber() + 10);
            uint256 who = blk / 10;
            if (who < 6) {
                idsA[who] = _bid(a, bidders[who], amt[who], steps[who]);
                idsB[who] = _bid(b, bidders[who], amt[who] * 4, stepsB[who]);
                idsC[who] = _bid(c, bidders[who], amt[who] / 10, steps[who]);
            }
            _checkpoint(a);
            _checkpoint(b);
            _checkpoint(c);
        }

        console2.log("== 3. Auctions end");
        _endAuction(a);
        _endAuction(b);
        _endAuction(c);

        console2.log("== 4. Bidders settle");
        for (uint256 i; i < 6; i++) {
            console2.log("  bidder", i + 1, "max steps", steps[i]);
            _settleBid(a, bidders[i], idsA[i], steps[i]);
            _settleBid(b, bidders[i], idsB[i], stepsB[i]);
            _settleBid(c, bidders[i], idsC[i], steps[i]);
        }

        console2.log("== 5. Pools");
        _migrate(a);
        _migrate(b);
        (bool ok,) = LBP_STRATEGY.call(abi.encodeCall(ILBPStrategy.migrate, (c.auction)));
        console2.log("  failed auction migrate succeeded?", ok);
        (ok,) = address(c.vault).call(abi.encodeCall(VowVault.bindPool, (uint256(1))));
        console2.log("  failed auction bindPool succeeded?", ok);
        _sweep(c);
        console2.log("  failed auction burned", c.vault.totalBurned() / 1e18);
        vm.roll(factory.failAfterBlock(c.token) + 1);
        c.vault.closeFailedLaunch();
        assertEq(IERC20(c.token).balanceOf(address(c.vault)), 0, "failed launch: creator share burned");
        console2.log("  failed auction closed: creator ETH", carol.balance, "vault tokens", IERC20(c.token).balanceOf(address(c.vault)) / 1e18);

        console2.log("== 6. Trader agents check, then buy");
        SimTrader[4] memory traders;
        for (uint256 i; i < 4; i++) {
            traders[i] = new SimTrader(PM);
            vm.deal(address(traders[i]), 5 ether);
        }
        for (uint256 i; i < 4; i++) {
            if (_traderCheck(a)) traders[i].buy(a.vault.poolKey(), 0.05 ether * (i + 1));
            if (_traderCheck(b)) traders[i].buy(b.vault.poolKey(), 0.05 ether * (i + 1));
        }
        console2.log("  LUNA tokens per ETH after buys", _tokensPerEth(_price(a)));

        console2.log("== 7. Creator up-front share and first plan sale (LUNA)");
        a.vault.releaseProceeds();
        console2.log("  alice got wei", alice.balance);
        uint256 cap = a.vault.normalAllowance();
        address fresh = makeAddr("alice-payout-1");
        vm.prank(alice);
        uint256 g = gasleft();
        a.vault.announceSale(cap, fresh);
        console2.log("  gas announceSale", g - gasleft());
        _traderCheck(a);
        address[2] memory keepers = [makeAddr("keeper-1"), makeAddr("keeper-2")];
        _runWindow(a, keepers, traders[0]);
        console2.log("  payout address got wei", fresh.balance);

        console2.log("== 8. Second window after the period (LUNA)");
        vm.warp(a.vault.nextNormalAnnounceAt());
        uint256 cap2 = a.vault.normalAllowance();
        vm.prank(alice);
        a.vault.announceSale(cap2, address(0));
        console2.log("  expired so far", a.vault.totalExpired() / 1e18);
        _runWindow(a, keepers, SimTrader(payable(address(0))));

        console2.log("== 9. BOLT emergency sale while a whale dumps");
        uint256 eAmt = b.vault.emergencyAllowance();
        address boltPayout = makeAddr("bolt-payout");
        vm.prank(botCreator);
        b.vault.announceEmergency(eAmt, boltPayout);
        (,, uint64 eStart,,,,,) = b.vault.current();
        vm.warp(eStart);
        uint256 whaleTokens = IERC20(b.token).balanceOf(address(traders[3]));
        uint160 p0 = _price(b);
        traders[3].sell(b.vault.poolKey(), whaleTokens);
        console2.log("  whale sold all, price move bps", _moveBps(p0, _price(b)));
        _runWindow(b, keepers, SimTrader(payable(address(0))));
        console2.log("  normal allowance after emergency", b.vault.normalAllowance() / 1e18);

        console2.log("== 10. Totals");
        console2.log("  LUNA sold", a.vault.totalSold() / 1e18, "expired", a.vault.totalExpired() / 1e18);
        console2.log("  LUNA ETH to creator wei", a.vault.totalEthToCreator());
        console2.log("  BOLT sold", b.vault.totalSold() / 1e18, "ETH to creator wei", b.vault.totalEthToCreator());
        assertEq(IERC20(a.token).balanceOf(alice), 0, "creator never holds tokens");
        assertEq(IERC20(b.token).balanceOf(botCreator), 0, "creator never holds tokens");
    }
}

// Local copies of the launch structs so the config can be edited field by field.
struct PoolParametersLike {
    uint24 fee;
    int24 tickSpacing;
    address hook;
}

struct MigratorParametersLike {
    address token;
    address currency;
    uint64 migrationBlock;
    uint128 reservedTokenAmountForLP;
    address recipient;
    address positionRecipient;
    PoolParametersLike poolParameters;
    bytes positionDefinitions;
    bytes lpAllocationSchedule;
}

struct AuctionParametersLike {
    address currency;
    address tokensRecipient;
    address fundsRecipient;
    uint64 startBlock;
    uint64 endBlock;
    uint64 claimBlock;
    uint256 tickSpacing;
    address validationHook;
    uint256 floorPrice;
    uint128 requiredCurrencyRaised;
    bytes auctionStepsData;
}
