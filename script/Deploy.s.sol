// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {VowVault} from "../src/VowVault.sol";
import {VowFactory} from "../src/VowFactory.sol";
import {VowLiquidityLock} from "../src/VowLiquidityLock.sol";
import {VowHook} from "../src/VowHook.sol";
import {HookMiner} from "./HookMiner.sol";
import {VowEns, IVerifiableFactory} from "../src/VowEns.sol";
import {ILiquidityLauncher, IUERC20Factory} from "../src/interfaces/IUniswapLaunch.sol";

/// Deploys Vowfi on Ethereum Sepolia (or a local fork of it).
///   forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --slow
/// DEMO_CLOCK=true (default) compresses the plan clock so a demo fits in minutes:
/// 48h notice -> 2 min, 30 days between sales -> 10 min. Shown as "demo clock" in the app.
contract Deploy is Script {
    address constant LAUNCHER = 0x0000FffFBE8efE702c8703aE3477FF5dE3d319C0;
    address constant UERC20_FACTORY = 0x000000e200088D55C39a11F609E5F667729ad49b;
    address constant TOKEN_SPLITTER = 0x8B7DCeb5639DB986FCf86606C74e6300C40FE3cd;
    address constant LBP_STRATEGY = 0x95434E898Af471945Cab33D5064d2aC1A6Ba2000;
    address constant POOL_MANAGER = 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543;
    address constant POSITION_MANAGER = 0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4;
    address constant VERIFIABLE_FACTORY = 0xDa70306C98E97eCe36F997a21368e53298572991;
    address constant USER_REGISTRY_IMPL = 0x9BD8a88719068D09ecee662f36C0E3856708366a;
    address constant RESOLVER_IMPL = 0x115eb53F0c60696633855F90b138178Fb40b2b2C;

    function limits(bool demo) public pure returns (VowVault.Plan memory) {
        return VowVault.Plan({
            capBps: 1000,
            impactBps: 200,
            tipBps: 10,
            notice: demo ? 120 : 24 hours,
            window: demo ? 300 : 48 hours,
            period: demo ? 600 : 7 days,
            sliceGap: demo ? 30 : 1 hours,
            loosenDelay: demo ? 600 : 30 days
        });
    }

    // Stablecoins a creator may pick as the pair instead of ETH (Ethereum Sepolia test tokens).
    address constant SEPOLIA_USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238; // Circle's Sepolia USDC
    address constant SEPOLIA_USDT = 0x7169D38820dfd117C3FA1f22a697dBA58d90BA06; // a public Sepolia test USDT

    function quotes() internal pure returns (address[] memory q) {
        q = new address[](2);
        q[0] = SEPOLIA_USDC;
        q[1] = SEPOLIA_USDT;
    }

    /// Keeper gas cover per slice on a stablecoin pair: 0.50 (6 decimals), still capped at 5% of the slice.
    function gasCovers() internal pure returns (uint256[] memory g) {
        g = new uint256[](2);
        g[0] = 500_000;
        g[1] = 500_000;
    }

    function run() external {
        require(block.chainid == 11155111, "Ethereum Sepolia only");
        bool demo = vm.envOr("DEMO_CLOCK", true);
        uint256 ensSalt = vm.envOr("ENS_SALT", uint256(1));

        vm.startBroadcast();
        address me = msg.sender;
        // Receives Vowfi's fees. Defaults to the deployer on testnet; set TREASURY for anything else.
        address treasury = vm.envOr("TREASURY", me);
        // Blocks after an auction's claim block before a launch with no pool can be closed as failed.
        // Demo: 300 blocks (about 1 hour on Ethereum Sepolia). Real clock: 7 days of 12 second blocks.
        uint64 failGrace = uint64(vm.envOr("FAIL_GRACE_BLOCKS", demo ? uint256(300) : uint256(50_400)));
        VowLiquidityLock lock = new VowLiquidityLock(me);
        bytes memory hookInit =
            abi.encodePacked(type(VowHook).creationCode, abi.encode(IPoolManager(POOL_MANAGER), LBP_STRATEGY, me));
        (bytes32 hookSalt, address hookAddr) = HookMiner.find(CREATE2_FACTORY, hookInit);
        VowHook hook = new VowHook{salt: hookSalt}(IPoolManager(POOL_MANAGER), LBP_STRATEGY, me);
        require(address(hook) == hookAddr, "hook address");
        VowEns ens = new VowEns(IVerifiableFactory(VERIFIABLE_FACTORY), USER_REGISTRY_IMPL, RESOLVER_IMPL, ensSalt);
        VowFactory factory = new VowFactory(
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
            failGrace,
            limits(demo),
            quotes(),
            gasCovers()
        );
        ens.setFactory(address(factory));
        lock.setFactory(address(factory));
        hook.setFactory(address(factory));
        vm.stopBroadcast();

        string memory o = "deploy";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeBool(o, "demoClock", demo);
        vm.serializeAddress(o, "factory", address(factory));
        vm.serializeAddress(o, "ens", address(ens));
        vm.serializeAddress(o, "ensRegistry", ens.registry());
        vm.serializeAddress(o, "liquidityLock", address(lock));
        vm.serializeAddress(o, "treasury", treasury);
        vm.serializeAddress(o, "launcher", LAUNCHER);
        vm.serializeAddress(o, "lbpStrategy", LBP_STRATEGY);
        vm.serializeAddress(o, "positionManager", POSITION_MANAGER);
        vm.serializeAddress(o, "poolHook", address(hook));
        vm.serializeAddress(o, "usdc", SEPOLIA_USDC);
        vm.serializeAddress(o, "usdt", SEPOLIA_USDT);
        vm.serializeAddress(o, "universalRouter", 0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3);
        vm.serializeAddress(o, "v4Quoter", 0x68aFa8b853cAa7a2D40B0F6AEE5C4DbC147C8244);
        string memory json = vm.serializeAddress(o, "poolManager", POOL_MANAGER);
        string memory file = vm.envOr("DEPLOYMENTS_FILE", string("deployments/sepolia.json"));
        vm.writeJson(json, file);
        console.log("factory", address(factory));
        console.log("ens", address(ens));
        console.log("written to", file);
    }
}
