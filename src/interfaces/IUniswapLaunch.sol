// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// Minimal, ABI-compatible copies of the Uniswap Liquidity Launcher and CCA types we use.
// Sources: github.com/Uniswap/liquidity-launcher (v3.x) and github.com/Uniswap/continuous-clearing-auction (v2.1.0).

struct Distribution {
    address strategy;
    uint128 amount;
    bytes configData;
}

struct PoolParameters {
    uint24 fee;
    int24 tickSpacing;
    address hook;
}

struct MigratorParameters {
    address token;
    address currency;
    uint64 migrationBlock;
    uint128 reservedTokenAmountForLP;
    address recipient; // gets unused currency and unused LP tokens after migration
    address positionRecipient; // gets the LP position NFTs
    PoolParameters poolParameters;
    bytes positionDefinitions; // abi.encode(PositionDefinition[])
    bytes lpAllocationSchedule; // abi.encode(LiquidityAllocationBracket[])
}

struct PositionDefinition {
    int24 offsetLower;
    int24 offsetUpper;
    uint24 weight; // 1e7 = 100%
    address overridePositionRecipient;
}

struct LiquidityAllocationBracket {
    uint128 lowerThreshold;
    uint24 rate; // share of raised currency that goes to LP, 1e7 = 100%
}

struct AuctionParameters {
    address currency;
    address tokensRecipient; // unsold auction tokens
    address fundsRecipient; // must be the LBP strategy
    uint64 startBlock;
    uint64 endBlock;
    uint64 claimBlock;
    uint256 tickSpacing;
    address validationHook;
    uint256 floorPrice;
    uint128 requiredCurrencyRaised;
    bytes auctionStepsData;
}

struct Split {
    address recipient;
    uint256 amount;
}

interface ILiquidityLauncher {
    function createToken(
        address factory,
        string calldata name,
        string calldata symbol,
        uint8 decimals,
        uint128 initialSupply,
        address recipient,
        bytes calldata tokenData
    ) external payable returns (address tokenAddress);

    function distributeToken(address token, Distribution calldata distribution, bytes32 salt) external payable;

    function multicall(bytes[] calldata data) external payable returns (bytes[] memory results);

    function getGraffiti(address originalCreator) external pure returns (bytes32);
}

interface IUERC20Factory {
    function getUERC20Address(
        string memory name,
        string memory symbol,
        uint8 decimals,
        address creator,
        bytes32 graffiti
    ) external view returns (address);
}
