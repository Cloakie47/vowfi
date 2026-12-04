// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {VowVault} from "../src/VowVault.sol";
import {VowFactory} from "../src/VowFactory.sol";
import {
    MigratorParameters,
    AuctionParameters,
    PoolParameters,
    PositionDefinition,
    LiquidityAllocationBracket
} from "../src/interfaces/IUniswapLaunch.sol";

/// Launches one demo token with the default plan (the safe limits). The sender is the creator.
///   $env:NAME="Luna"; $env:SYMBOL="LUNA"; $env:LABEL="luna"
///   forge script script/DemoLaunch.s.sol --rpc-url sepolia --broadcast --slow
contract DemoLaunch is Script {
    address constant LBP_STRATEGY = 0x95434E898Af471945Cab33D5064d2aC1A6Ba2000;
    uint16 constant CREATOR_BPS = 1000;
    uint24 constant FEE = 0x800000; // dynamic: VowHook sets the fee on every swap
    int24 constant TICK_SPACING = 60;

    function run() external {
        string memory file = vm.envOr("DEPLOYMENTS_FILE", string("deployments/sepolia.json"));
        string memory json = vm.readFile(file);
        VowFactory factory = VowFactory(vm.parseJsonAddress(json, ".factory"));
        address lock = vm.parseJsonAddress(json, ".liquidityLock");
        uint128 SUPPLY = uint128(vm.envOr("SUPPLY_TOKENS", uint256(100_000_000))) * 1e18;
        uint256 floorSteps = vm.envOr("FLOOR_STEPS", uint256(1)); // 1 step = 1e-8 ETH per token
        string memory name = vm.envOr("NAME", string("Luna"));
        string memory symbol = vm.envOr("SYMBOL", string("LUNA"));
        string memory label = vm.envOr("LABEL", string(""));
        uint64 blocks = uint64(vm.envOr("AUCTION_BLOCKS", uint256(100)));
        uint128 minRaise = uint128(vm.envOr("MIN_RAISE_WEI", uint256(0.1 ether)));

        vm.startBroadcast();
        address creator = msg.sender;
        VowVault.Plan memory plan = factory.planLimits();
        uint16 capBps = uint16(vm.envOr("CAP_BPS", uint256(0))); // optional stricter cap
        if (capBps != 0) {
            plan.capBps = capBps;
            if (plan.emergencyBps > capBps) plan.emergencyBps = capBps;
        }
        address token = factory.predictToken(name, symbol);
        uint128 allocation = uint128(uint256(SUPPLY) * CREATOR_BPS / 10_000);
        address vault = factory.predictVault(token, creator, FEE, TICK_SPACING, allocation, label, plan);

        uint64 startBlock = uint64(block.number + 2);
        uint64 endBlock = startBlock + blocks;
        uint256 tick = (uint256(1) << 96) / 1e8;
        AuctionParameters memory ap = AuctionParameters({
            currency: address(0),
            tokensRecipient: vault,
            fundsRecipient: LBP_STRATEGY,
            startBlock: startBlock,
            endBlock: endBlock,
            claimBlock: endBlock,
            tickSpacing: tick,
            validationHook: address(factory),
            floorPrice: tick * floorSteps,
            requiredCurrencyRaised: minRaise,
            auctionStepsData: abi.encodePacked(bytes8(uint64((uint64(1e7 / blocks) << 40) | blocks)))
        });
        LiquidityAllocationBracket[] memory brackets = new LiquidityAllocationBracket[](1);
        // UPFRONT_BPS: share of the raise the creator gets at once (0 to 2000); the rest seeds the pool.
        uint256 upfront = vm.envOr("UPFRONT_BPS", uint256(2000));
        brackets[0] = LiquidityAllocationBracket({lowerThreshold: 0, rate: uint24((10_000 - upfront) * 1000)});
        MigratorParameters memory mp = MigratorParameters({
            token: token,
            currency: address(0),
            migrationBlock: endBlock + 1,
            reservedTokenAmountForLP: SUPPLY * 40 / 100,
            recipient: vault,
            positionRecipient: lock,
            poolParameters: PoolParameters({fee: FEE, tickSpacing: TICK_SPACING, hook: vm.parseJsonAddress(json, ".poolHook")}),
            positionDefinitions: abi.encode(new PositionDefinition[](0)),
            lpAllocationSchedule: abi.encode(brackets)
        });
        VowFactory.LaunchParams memory p = VowFactory.LaunchParams({
            name: name,
            symbol: symbol,
            totalSupply: SUPPLY,
            creatorBps: CREATOR_BPS,
            creator: creator,
            label: label,
            description: vm.envOr("DESCRIPTION", string("Demo token launched with Vowfi")),
            website: "",
            image: "",
            plan: plan,
            lbpConfig: abi.encode(mp, abi.encode(ap)),
            deadline: block.timestamp + 1 hours
        });
        factory.launch{value: factory.LAUNCH_FEE()}(p, "");
        vm.stopBroadcast();
        console.log("token", token);
        console.log("vault", vault);
        console.log("auction ends at block", endBlock);
    }
}
