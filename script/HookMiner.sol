// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Finds a CREATE2 salt that gives VowHook an address with exactly the beforeInitialize and
/// beforeSwap permission bits (Uniswap v4 reads hook permissions from the address).
library HookMiner {
    uint160 internal constant FLAGS = (1 << 13) | (1 << 7); // BEFORE_INITIALIZE | BEFORE_SWAP
    uint160 internal constant MASK = (1 << 14) - 1;

    function find(address deployer, bytes memory initCode) internal view returns (bytes32 salt, address addr) {
        bytes32 h = keccak256(initCode);
        for (uint256 i; i < 500_000; i++) {
            addr = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, bytes32(i), h)))));
            if (uint160(addr) & MASK == FLAGS && addr.code.length == 0) return (bytes32(i), addr);
        }
        revert("no salt");
    }
}
