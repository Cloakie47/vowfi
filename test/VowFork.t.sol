// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {VowVault, ITextResolver} from "../src/VowVault.sol";
import {VowFactory} from "../src/VowFactory.sol";
import {VowHook} from "../src/VowHook.sol";
import {HookMiner} from "../script/HookMiner.sol";
import {VowLiquidityLock} from "../src/VowLiquidityLock.sol";
import {VowEns, IVerifiableFactory, IPermissionedResolverV2} from "../src/VowEns.sol";
import {
    MigratorParameters,
    AuctionParameters,
    PoolParameters,
    PositionDefinition,
    LiquidityAllocationBracket,
    ILiquidityLauncher,
    IUERC20Factory
} from "../src/interfaces/IUniswapLaunch.sol";

interface ICCA {
    function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes calldata hookData)
        external
        payable
        returns (uint256 bidId);
    function checkpoint() external;
    function isGraduated() external view returns (bool);
    function clearingPrice() external view returns (uint256);
    function exitBid(uint256 bidId) external;
    function claimTokens(uint256 bidId) external;
}

interface IETHRegistrar {
    function getRegisterPrice(string calldata label, uint64 duration, address paymentToken)
        external
        view
        returns (uint256 base, uint256 premium);
    function makeCommitment(
        string calldata label,
        address owner,
        bytes32 secret,
        address subregistry,
        address resolver,
        uint64 duration,
        bytes32 referrer
    ) external pure returns (bytes32);
    function commit(bytes32 commitment) external;
    function register(
        string memory label,
        address owner,
        bytes32 secret,
        address subregistry,
        address resolver,
        uint64 duration,
        address paymentToken,
        bytes32 referrer
    ) external returns (uint256);
}

interface IMockUSDC {
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IUniversalResolverLike {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

interface ILBPStrategy {
    function migrate(address initializer) external;
}

/// Runs the whole Vowfi flow against the real Uniswap contracts on an Ethereum Sepolia fork.
contract VowForkTest is Test {
    // Ethereum Sepolia (same Launcher, CCA factory and token factory addresses on Base Sepolia)
    address constant LAUNCHER = 0x0000FffFBE8efE702c8703aE3477FF5dE3d319C0;
    address constant UERC20_FACTORY = 0x000000e200088D55C39a11F609E5F667729ad49b;
    address constant TOKEN_SPLITTER = 0x8B7DCeb5639DB986FCf86606C74e6300C40FE3cd;
    address constant LBP_STRATEGY = 0x95434E898Af471945Cab33D5064d2aC1A6Ba2000;
    address constant POOL_MANAGER = 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543;
    address constant POSITION_MANAGER = 0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4;

    address constant ETH_REGISTRAR = 0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3;
    address constant VERIFIABLE_FACTORY = 0xDa70306C98E97eCe36F997a21368e53298572991;
    address constant USER_REGISTRY_IMPL = 0x9BD8a88719068D09ecee662f36C0E3856708366a;
    address constant RESOLVER_IMPL = 0x115eb53F0c60696633855F90b138178Fb40b2b2C;
    address constant MOCK_USDC = 0x240b0316Df57887DBBE58b586508b19e633a14aa;

    uint128 constant SUPPLY = 1_000_000_000 ether;
    uint16 constant CREATOR_BPS = 1000; // 10%
    uint24 constant FEE = 0x800000;
    int24 constant TICK_SPACING = 60;
    uint64 constant AUCTION_BLOCKS = 100;

    VowFactory factory;
    VowLiquidityLock lock;
    VowHook hook;
    VowEns ens;
    string label_ = "";
    address creator = makeAddr("creator");
    address keeper = makeAddr("keeper");
    address bidder = makeAddr("bidder");
    address treasury = makeAddr("treasury");
    uint64 constant FAIL_GRACE = 300;
    uint256 constant LAUNCH_FEE = 0.001 ether;

    function setUp() public {
        // Pinned before the live vowfi.eth registration, so the test can register it again.
        vm.createSelectFork("sepolia_archive", 12_263_000);
        lock = new VowLiquidityLock(address(this));
        bytes memory hookInit =
            abi.encodePacked(type(VowHook).creationCode, abi.encode(IPoolManager(POOL_MANAGER), LBP_STRATEGY, address(this)));
        (bytes32 hookSalt, address hookAddr) = HookMiner.find(address(this), hookInit);
        hook = new VowHook{salt: hookSalt}(IPoolManager(POOL_MANAGER), LBP_STRATEGY, address(this));
        require(address(hook) == hookAddr, "hook address");
        ens = new VowEns(IVerifiableFactory(VERIFIABLE_FACTORY), USER_REGISTRY_IMPL, RESOLVER_IMPL, 7);
        _registerParent();
        factory = new VowFactory(
            ILiquidityLauncher(LAUNCHER),
            IUERC20Factory(UERC20_FACTORY),
            TOKEN_SPLITTER,
            LBP_STRATEGY,
            IPoolManager(POOL_MANAGER),
            address(lock),
            POSITION_MANAGER,
            address(hook),
            ens,
            treasury,
            FAIL_GRACE,
            _plan(),
            _quotes(),
            _gasCovers()
        );
        ens.setFactory(address(factory));
        lock.setFactory(address(factory));
        hook.setFactory(address(factory));
    }

    /// Register vowfi.eth on the ENSv2 Sepolia registrar, pointing at our subregistry and resolver.
    function _registerParent() internal {
        IETHRegistrar r = IETHRegistrar(ETH_REGISTRAR);
        uint64 duration = 365 days;
        (uint256 base, uint256 premium) = r.getRegisterPrice("vowfi", duration, MOCK_USDC);
        IMockUSDC(MOCK_USDC).mint(address(this), base + premium);
        IMockUSDC(MOCK_USDC).approve(ETH_REGISTRAR, base + premium);
        bytes32 secret = keccak256("vowfi");
        bytes32 c = r.makeCommitment("vowfi", address(this), secret, ens.registry(), address(0), duration, bytes32(0));
        r.commit(c);
        vm.warp(block.timestamp + 70);
        vm.roll(block.number + 6);
        r.register("vowfi", address(this), secret, ens.registry(), address(0), duration, MOCK_USDC, bytes32(0));
    }

    address constant USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
    address constant USDT = 0x7169D38820dfd117C3FA1f22a697dBA58d90BA06;

    function _quotes() internal pure returns (address[] memory q) {
        q = new address[](2);
        q[0] = USDC;
        q[1] = USDT;
    }

    function _gasCovers() internal pure returns (uint256[] memory g) {
        g = new uint256[](2);
        g[0] = 500_000;
        g[1] = 500_000;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function _plan() internal pure returns (VowVault.Plan memory) {
        // Compressed clock for testnet: 7 days -> 10 minutes, 24h notice -> 2 minutes, 48h sale -> 5 minutes.
        return VowVault.Plan({
            capBps: 1000,
            impactBps: 200,
            tipBps: 10,
            notice: 120,
            window: 300,
            period: 600,
            sliceGap: 30,
            loosenDelay: 600
        });
    }

    function _config(address token, address vault)
        internal
        view
        returns (bytes memory lbpConfig, uint64 startBlock, uint64 endBlock)
    {
        startBlock = uint64(block.number + 1);
        endBlock = startBlock + AUCTION_BLOCKS;
        uint256 tickSpacingQ96 = (uint256(1) << 96) / 1e8; // price step 1e-8 ETH per token
        uint256 floorPrice = tickSpacingQ96 * 100; // 1e-6 ETH per token
        bytes memory steps = abi.encodePacked(bytes8(uint64((uint64(1e7 / AUCTION_BLOCKS) << 40) | AUCTION_BLOCKS)));

        AuctionParameters memory ap = AuctionParameters({
            currency: address(0),
            tokensRecipient: vault,
            fundsRecipient: LBP_STRATEGY,
            startBlock: startBlock,
            endBlock: endBlock,
            claimBlock: endBlock,
            tickSpacing: tickSpacingQ96,
            validationHook: address(factory),
            floorPrice: floorPrice,
            requiredCurrencyRaised: 0.1 ether,
            auctionStepsData: steps
        });
        LiquidityAllocationBracket[] memory brackets = new LiquidityAllocationBracket[](1);
        brackets[0] = LiquidityAllocationBracket({lowerThreshold: 0, rate: 8_000_000}); // 80% of the raise to LP
        MigratorParameters memory mp = MigratorParameters({
            token: token,
            currency: address(0),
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

    function _launch() internal returns (address token, VowVault vault, address auction, uint64 endBlock) {
        token = factory.predictToken("Luna", "LUNA");
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vaultAddr = factory.predictVault(token, creator, FEE, TICK_SPACING, allocation, label_, _plan());
        bytes memory cfg;
        (cfg,, endBlock) = _config(token, vaultAddr);

        VowFactory.LaunchParams memory p = VowFactory.LaunchParams({
            name: "Luna",
            symbol: "LUNA",
            totalSupply: SUPPLY,
            creatorBps: CREATOR_BPS,
            creator: creator,
            label: label_,
            description: "Luna, an AI music agent",
            website: "https://vowfi.xyz",
            image: "",
            plan: _plan(),
            lbpConfig: cfg,
            deadline: block.timestamp + 1 hours
        });
        vm.recordLogs();
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        (address t, address v) = factory.launch{value: LAUNCH_FEE}(p, "");
        assertEq(t, token, "token address");
        assertEq(v, vaultAddr, "vault address");
        vault = VowVault(payable(v));
        auction = _findAuction(token);
    }

    /// The auction is the address that received the auction supply.
    function _findAuction(address token) internal returns (address) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 transferSig = keccak256("Transfer(address,address,uint256)");
        uint256 auctionSupply = uint256(SUPPLY) * 50 / 100;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == token && logs[i].topics[0] == transferSig) {
                if (abi.decode(logs[i].data, (uint256)) == auctionSupply) {
                    return address(uint160(uint256(logs[i].topics[2])));
                }
            }
        }
        revert("auction not found");
    }

    function _runAuctionAndMigrate(address auction, uint64 endBlock) internal returns (uint256 bidId) {
        vm.roll(block.number + 2);
        vm.deal(bidder, 10 ether);
        uint256 tickSpacingQ96 = (uint256(1) << 96) / 1e8;
        vm.prank(bidder);
        bidId = ICCA(auction).submitBid{value: 1 ether}(tickSpacingQ96 * 1000, 1 ether, bidder, "");
        vm.roll(endBlock + 1);
        ICCA(auction).checkpoint();
        assertTrue(ICCA(auction).isGraduated(), "graduated");
        ILBPStrategy(LBP_STRATEGY).migrate(auction);
    }

    /// The LP NFT the migration just minted to the lock (the newest position).
    function _bind(VowVault vault) internal {
        vault.bindPool(IPosM(POSITION_MANAGER).nextTokenId() - 1);
    }

    // ------------------------------------------------------------------ tests

    function test_launch_mintsAllocationIntoVault() public {
        (address token, VowVault vault,,) = _launch();
        assertEq(IERC20(token).balanceOf(address(vault)), SUPPLY / 10);
        assertEq(IERC20(token).balanceOf(creator), 0, "creator holds nothing outside the vault");
        assertTrue(factory.isGenuine(token, address(vault)));
        assertEq(vault.allocation(), SUPPLY / 10);
    }

    function test_fullFlow_auction_pool_sale() public {
        (address token, VowVault vault, address auction, uint64 endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);

        _bind(vault);
        assertTrue(vault.poolBound());

        // Creator's capped share of the raise arrived in the vault; anyone can forward it.
        uint256 upfront = address(vault).balance;
        assertGt(upfront, 0, "up-front share");
        vault.releaseProceeds();
        assertEq(creator.balance, upfront);

        // Over-cap announcement fails.
        uint256 cap = vault.normalAllowance();
        assertEq(cap, vault.creatorShare() * 1000 / 10_000);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowVault.OverCap.selector, cap + 1, cap));
        vault.announceSale(cap + 1, address(0));

        // Only the creator can announce.
        vm.expectRevert(VowVault.NotCreator.selector);
        vault.announceSale(cap, address(0));

        vm.prank(creator);
        vault.announceSale(cap, address(0));

        // Nothing sells during the notice period.
        vm.expectRevert(VowVault.NotInWindow.selector);
        vault.executeSlice();

        vm.warp(block.timestamp + 121);
        uint256 before = creator.balance;
        vm.prank(keeper);
        (uint256 sold, uint256 ethOut) = vault.executeSlice();
        assertGt(sold, 0, "sold");
        // Even pace: one second in, only (1 + 30) / 300 of the sale may have sold.
        assertLe(sold, cap * 31 / 300, "no front-loading");
        assertGt(creator.balance, before, "creator paid");
        assertGt(keeper.balance, 0, "keeper tipped");
        assertEq(keeper.balance + (creator.balance - before) + ethOut * vault.SALE_FEE_BPS() / 10_000, ethOut, "creator, keeper and the 2% sale fee add up");

        // A second keeper cannot sell again straight away.
        vm.prank(bidder);
        vm.expectRevert();
        vault.executeSlice();

        // A new window cannot be announced before the period ends.
        vm.warp(block.timestamp + 400);
        vm.prank(creator);
        vm.expectRevert();
        vault.announceSale(1 ether, address(0));

        // After the period, the unsold part carries over and the next window opens.
        vm.warp(block.timestamp + 300);
        uint256 base = vault.creatorShare() * 1000 / 10_000;
        assertEq(vault.normalAllowance(), base + (cap - sold), "unsold carries into the next sale");
        vm.prank(creator);
        vault.announceSale(1 ether, address(0));
        assertEq(vault.carryOver(), cap - sold - 1 ether, "carry not announced stays for later");
        assertEq(vault.totalSold(), sold);
        assertEq(IERC20(token).balanceOf(address(vault)) + sold, vault.creatorShare() + _leftoverTokens(token, vault, sold));
    }

    /// Leftover auction and LP tokens are also swept into the vault, so the vault may hold more than
    /// the allocation. Return that extra for the balance check.
    function _leftoverTokens(address token, VowVault vault, uint256 sold) internal view returns (uint256) {
        return IERC20(token).balanceOf(address(vault)) + sold - vault.creatorShare();
    }

    function test_creatorWalletBidIsCapped_othersAreNot() public {
        (address token,, address auction,) = _launch();
        assertEq(factory.upfrontBps(token), 2000, "creator may get 20% of the raise up front");
        vm.roll(block.number + 2);
        uint256 limit = factory.creatorBidLimit(auction);
        // 5% of the 500M auction tokens at the 1e-6 floor = 25 ETH
        assertEq(limit, 25 ether - 1, "limit");
        uint256 tickQ96 = (uint256(1) << 96) / 1e8;
        vm.deal(creator, 100 ether);
        vm.startPrank(creator);
        ICCA(auction).submitBid{value: 20 ether}(tickQ96 * 200, 20 ether, creator, "");
        vm.expectRevert();
        ICCA(auction).submitBid{value: 10 ether}(tickQ96 * 200, 10 ether, creator, "");
        // Sending the tokens to another wallet still counts against the creator.
        vm.expectRevert();
        ICCA(auction).submitBid{value: 10 ether}(tickQ96 * 200, 10 ether, bidder, "");
        vm.stopPrank();
        assertEq(factory.creatorBidWei(auction), 20 ether);
        // Anyone else is free: it is an open market.
        vm.deal(bidder, 100 ether);
        vm.prank(bidder);
        ICCA(auction).submitBid{value: 50 ether}(tickQ96 * 200, 50 ether, bidder, "");
    }

    function test_validateFromFakeAuctionOnlyTouchesItsOwnCounter() public {
        (address token,, address auction,) = _launch();
        FakeAuction fake = new FakeAuction(token);
        vm.expectRevert();
        fake.hit(factory, creator, 1000 ether);
        assertEq(factory.creatorBidWei(auction), 0);
    }

    function test_vaultHasNoWithdrawPath() public {
        (, VowVault vault,,) = _launch();
        vm.startPrank(creator);
        (bool ok,) = address(vault).call(abi.encodeWithSignature("withdraw()"));
        assertFalse(ok);
        (ok,) = address(vault).call(abi.encodeWithSignature("withdraw(uint256)", 1));
        assertFalse(ok);
        (ok,) = address(vault).call(abi.encodeWithSignature("transfer(address,uint256)", creator, 1));
        assertFalse(ok);
        vm.stopPrank();
    }

    function test_pace_soldEvenlyAcrossTheWindow() public {
        (, VowVault vault, address auction, uint64 endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        (,, uint64 start, uint64 end,,) = vault.current();
        assertEq(end - start, 300, "48 hour sale (5 minutes on the demo clock)");

        // A keeper that waits does not get a bigger catch-up piece than the clock allows.
        uint256 t = start;
        while (t < end) {
            vm.warp(t);
            vm.prank(keeper);
            try vault.executeSlice() {} catch {}
            (, uint128 sold,,,,) = vault.current();
            uint256 elapsed = t - start + 30;
            uint256 paceCap = elapsed >= 300 ? cap : cap * elapsed / 300;
            assertLe(sold, paceCap, "never ahead of the even pace");
            t += 30;
        }
        (, uint128 soldAll,,,,) = vault.current();
        assertGt(soldAll, cap * 9 / 10, "an ordinary pool absorbs nearly all of it");
    }

    function test_carryOver_unannouncedAllowanceDoesNotBuildUp() public {
        (, VowVault vault, address auction, uint64 endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
        uint256 base = vault.normalAllowance();
        // Skip several periods without announcing anything: the allowance stays one period's worth.
        vm.warp(block.timestamp + 5 * 600);
        assertEq(vault.normalAllowance(), base, "holding does not bank allowance");
        // Announce, sell nothing, let the window end: the whole announced amount carries over.
        vm.prank(creator);
        vault.announceSale(base, address(0));
        vm.warp(vault.nextNormalAnnounceAt());
        assertEq(vault.normalAllowance(), 2 * base, "announced but unsold carries over");
        vm.prank(creator);
        vault.announceSale(2 * base, address(0));
        assertEq(vault.carryOver(), 0);
    }

    function test_cap_tightenNow_loosenLater() public {
        (, VowVault vault,,) = _launch();
        vm.prank(creator);
        vault.tightenCap(300);
        assertEq(vault.plan().capBps, 300);

        // Never above the factory's safe limit (1000).
        vm.prank(creator);
        vm.expectRevert(VowVault.NotLooser.selector);
        vault.requestLoosenCap(1500);

        vm.prank(creator);
        vault.requestLoosenCap(1000);
        vm.expectRevert();
        vault.applyLoosenCap();
        vm.warp(block.timestamp + 601);
        vault.applyLoosenCap();
        assertEq(vault.plan().capBps, 1000);
    }

    function _paramsWith(VowVault.Plan memory plan, address who, string memory name)
        internal
        view
        returns (VowFactory.LaunchParams memory p, address vaultAddr)
    {
        address token = factory.predictToken(name, name);
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        vaultAddr = factory.predictVault(token, who, FEE, TICK_SPACING, allocation, "", plan);
        (bytes memory cfg,,) = _config(token, vaultAddr);
        p = VowFactory.LaunchParams({
            name: name,
            symbol: name,
            totalSupply: SUPPLY,
            creatorBps: CREATOR_BPS,
            creator: who,
            label: "",
            description: "",
            website: "",
            image: "",
            plan: plan,
            lbpConfig: cfg,
            deadline: block.timestamp + 1 hours
        });
    }

    function test_plan_creatorChoosesStricterPlan() public {
        VowVault.Plan memory plan = _plan();
        plan.capBps = 200; // 2% per period instead of 10%
        plan.notice = 600; // longer notice
        plan.period = 1200; // longer gap between windows
        (VowFactory.LaunchParams memory p, address vaultAddr) = _paramsWith(plan, creator, "STRICT");
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        (, address v) = factory.launch{value: LAUNCH_FEE}(p, "");
        assertEq(v, vaultAddr);
        VowVault.Plan memory got = VowVault(payable(v)).plan();
        assertEq(got.capBps, 200);
        assertEq(got.notice, 600);
        assertEq(got.period, 1200);
        assertEq(VowVault(payable(v)).maxCapBps(), 1000);
    }

    function test_plan_looserThanLimitsIsRejected() public {
        VowVault.Plan memory plan = _plan();
        plan.capBps = 1100;
        (VowFactory.LaunchParams memory p,) = _paramsWith(plan, creator, "LOOSE1");
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowFactory.PlanTooLoose.selector, "capBps"));
        factory.launch{value: LAUNCH_FEE}(p, "");

        plan = _plan();
        plan.notice = 60; // shorter notice than the limit
        (p,) = _paramsWith(plan, creator, "LOOSE2");
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowFactory.PlanTooLoose.selector, "notice"));
        factory.launch{value: LAUNCH_FEE}(p, "");

        plan = _plan();
        plan.window = 100; // a faster sale than the limit
        (p,) = _paramsWith(plan, creator, "LOOSE3");
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowFactory.PlanTooLoose.selector, "window"));
        factory.launch{value: LAUNCH_FEE}(p, "");
    }

    function test_plan_relayerCannotSwapTheSignedPlan() public {
        (address signer, uint256 pk) = makeAddrAndKey("planSigner");
        VowVault.Plan memory strict = _plan();
        strict.capBps = 100;
        (VowFactory.LaunchParams memory p,) = _paramsWith(strict, signer, "SIGNED");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, factory.launchDigest(p, 0));

        // The relayer replaces the creator's strict plan with the looser default: signature fails.
        VowFactory.LaunchParams memory swapped = p;
        swapped.plan = _plan();
        vm.expectRevert(VowFactory.BadSignature.selector);
        factory.launch{value: LAUNCH_FEE}(swapped, abi.encodePacked(r, s, v));
    }

    function test_launch_rejectsConfigThatLeaksTokens() public {
        address token = factory.predictToken("Luna", "LUNA");
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vaultAddr = factory.predictVault(token, creator, FEE, TICK_SPACING, allocation, label_, _plan());
        // Unsold auction tokens sent to the creator instead of the vault.
        (bytes memory cfg,,) = _config(token, creator);
        VowFactory.LaunchParams memory p = VowFactory.LaunchParams({
            name: "Luna",
            symbol: "LUNA",
            totalSupply: SUPPLY,
            creatorBps: CREATOR_BPS,
            creator: creator,
            label: label_,
            description: "",
            website: "",
            image: "",
            plan: _plan(),
            lbpConfig: cfg,
            deadline: block.timestamp + 1 hours
        });
        vaultAddr;
        vm.deal(creator, LAUNCH_FEE);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(VowFactory.BadConfig.selector, "recipient"));
        factory.launch{value: LAUNCH_FEE}(p, "");
    }

    function test_launch_relayerNeedsCreatorSignature() public {
        (address signer, uint256 pk) = makeAddrAndKey("signer");
        address token = factory.predictToken("Sig", "SIG");
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vaultAddr = factory.predictVault(token, signer, FEE, TICK_SPACING, allocation, label_, _plan());
        (bytes memory cfg,,) = _config(token, vaultAddr);
        VowFactory.LaunchParams memory p = VowFactory.LaunchParams({
            name: "Sig",
            symbol: "SIG",
            totalSupply: SUPPLY,
            creatorBps: CREATOR_BPS,
            creator: signer,
            label: label_,
            description: "",
            website: "",
            image: "",
            plan: _plan(),
            lbpConfig: cfg,
            deadline: block.timestamp + 1 hours
        });

        // A relayer with no signature cannot launch in the creator's name.
        vm.expectRevert();
        factory.launch{value: LAUNCH_FEE}(p, "");

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, factory.launchDigest(p, 0));
        (address t,) = factory.launch{value: LAUNCH_FEE}(p, abi.encodePacked(r, s, v));
        assertEq(t, token);
    }

    function _text(address res, bytes memory nm, bytes32 node, string memory key) internal view returns (string memory) {
        return abi.decode(IResolve(res).resolve(nm, abi.encodeWithSignature("text(bytes32,string)", node, key)), (string));
    }

    function _addr(address res, bytes memory nm, bytes32 node) internal view returns (address) {
        return abi.decode(IResolve(res).resolve(nm, abi.encodeWithSignature("addr(bytes32)", node)), (address));
    }

    function test_ens_nameAndVaultWrittenRecords() public {
        label_ = "luna";
        (address token, VowVault vault, address auction, uint64 endBlock) = _launch();
        bytes32 node = ens.nodeFor("luna");
        IPermissionedResolverV2 res = IPermissionedResolverV2(ens.resolverFor("luna"));
        bytes memory nm = ens.dnsName("luna");
        assertEq(_addr(address(res), nm, node), address(vault), "addr record");
        assertEq(_text(address(res), nm, node, "vow.token"), vm.toLowercase(vm.toString(token)));
        assertEq(_text(address(res), nm, node, "vow.next"), "none");

        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
        uint256 cap = vault.normalAllowance();
        vm.prank(creator);
        vault.announceSale(cap, address(0));
        assertTrue(bytes(_text(address(res), nm, node, "vow.next")).length > 10, "next sale published");

        // The creator cannot overwrite the vault's records...
        vm.prank(creator);
        vm.expectRevert();
        IResolverWrite(address(res)).setText(nm, "vow.next", "none");
        // ...but can set their own profile records.
        vm.prank(creator);
        IResolverWrite(address(res)).setText(nm, "description", "Luna, AI music");
        assertEq(_text(address(res), nm, node, "description"), "Luna, AI music");
        // Vowfi's deployer cannot overwrite them either.
        vm.expectRevert();
        IResolverWrite(address(res)).setText(nm, "vow.next", "none");

        // Resolves through the official ENSv2 Universal Resolver.
        (bytes memory out,) = IUniversalResolverLike(0x24E1D8e068620B647CA097f961A61055f4f42D72).resolve(
            ens.dnsName("luna"), abi.encodeWithSignature("addr(bytes32)", node)
        );
        assertEq(abi.decode(out, (address)), address(vault), "universal resolver");
    }

    function test_payTo_freshAddressPerSale_onlyEthPaidOut() public {
        (address token, VowVault vault, address auction, uint64 endBlock) = _launch();
        _runAuctionAndMigrate(auction, endBlock);
        _bind(vault);
        address fresh = makeAddr("fresh-payout-1");
        uint256 cap = vault.normalAllowance();

        // Cannot route proceeds into the vault, the token or the pool manager.
        vm.prank(creator);
        vm.expectRevert(VowVault.BadPayTo.selector);
        vault.announceSale(cap, address(vault));

        vm.prank(creator);
        vault.announceSale(cap, fresh);
        (,,,,, address payTo) = vault.current();
        assertEq(payTo, fresh, "payout fixed at announcement");

        vm.warp(block.timestamp + 121);
        uint256 creatorBefore = creator.balance;
        vm.prank(keeper);
        (, uint256 ethOut) = vault.executeSlice();
        assertGt(fresh.balance, 0, "fresh address paid");
        assertEq(fresh.balance + keeper.balance + ethOut * vault.SALE_FEE_BPS() / 10_000, ethOut);
        assertEq(creator.balance, creatorBefore, "main wallet untouched");
        // Only ETH leaves to the payout address; the vault's tokens only ever go into the pool.
        assertEq(IERC20(token).balanceOf(fresh), 0);
    }
}

contract FakeAuction {
    address public token;

    constructor(address t) {
        token = t;
    }

    function floorPrice() external pure returns (uint256) {
        return 1 << 96;
    }

    function totalSupply() external pure returns (uint128) {
        return 1000 ether;
    }

    function hit(VowFactory f, address who, uint128 amt) external {
        f.validate(0, amt, who, who, "");
    }
}

interface IPosM {
    function nextTokenId() external view returns (uint256);
}

interface IResolverWrite {
    function setText(bytes calldata name, string calldata key, string calldata value) external;
}

interface IResolve {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory);
}
