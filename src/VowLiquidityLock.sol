// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title VowLiquidityLock
/// @notice Receives the Uniswap v4 LP position NFTs from every Vowfi launch and holds them forever.
///         It has no function that can move, burn or withdraw a position. Pool liquidity cannot be
///         pulled by the creator, by Vowfi or by anyone else.
/// @dev Swap fees earned by locked positions also stay locked in this version (stated in the README).
contract VowLiquidityLock {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}
