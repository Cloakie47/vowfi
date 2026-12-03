// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {VowEns} from "../src/VowEns.sol";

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

/// Registers vowfi.eth on the ENSv2 Sepolia registrar (paid in its free test USDC) and points it
/// at Vowfi's subregistry. Two steps, at least 60 seconds apart:
///   $env:PHASE="commit";   forge script script/RegisterEns.s.sol --rpc-url sepolia --broadcast
///   $env:PHASE="register"; forge script script/RegisterEns.s.sol --rpc-url sepolia --broadcast
contract RegisterEns is Script {
    address constant ETH_REGISTRAR = 0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3;
    address constant MOCK_USDC = 0x240b0316Df57887DBBE58b586508b19e633a14aa;
    uint64 constant DURATION = 365 days;

    function run() external {
        string memory label = vm.envOr("ENS_PARENT", string("vowfi"));
        string memory phase = vm.envString("PHASE");
        string memory file = vm.envOr("DEPLOYMENTS_FILE", string("deployments/sepolia.json"));
        VowEns ens = VowEns(vm.parseJsonAddress(vm.readFile(file), ".ens"));
        IETHRegistrar r = IETHRegistrar(ETH_REGISTRAR);

        vm.startBroadcast();
        address owner = msg.sender;
        bytes32 secret = keccak256(abi.encode(label, owner, address(ens)));
        if (keccak256(bytes(phase)) == keccak256("commit")) {
            r.commit(r.makeCommitment(label, owner, secret, ens.registry(), address(0), DURATION, bytes32(0)));
            console.log("committed; wait 60 seconds, then run PHASE=register");
        } else {
            (uint256 base, uint256 premium) = r.getRegisterPrice(label, DURATION, MOCK_USDC);
            IMockUSDC(MOCK_USDC).mint(owner, base + premium);
            IMockUSDC(MOCK_USDC).approve(ETH_REGISTRAR, base + premium);
            r.register(label, owner, secret, ens.registry(), address(0), DURATION, MOCK_USDC, bytes32(0));
            console.log("registered", string.concat(label, ".eth"));
        }
        vm.stopBroadcast();
    }
}
