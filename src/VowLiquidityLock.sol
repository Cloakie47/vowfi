// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

interface ILockFactory {
    function vaultOf(address token) external view returns (address);
    function positionManager() external view returns (address);
    function treasury() external view returns (address);
}

interface ILockVault {
    function creator() external view returns (address);
    function quote() external view returns (address);
}

interface ILockPositionManager {
    function ownerOf(uint256 id) external view returns (address);
    function getPoolAndPositionInfo(uint256 id) external view returns (PoolKey memory, uint256);
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
}

/// @title VowLiquidityLock
/// @notice Receives the Uniswap v4 LP position NFTs from every Vowfi launch and holds them forever.
///         It has no function that can move, burn or withdraw a position or its liquidity.
///         Anyone can collect the swap fees a position has earned: 80% of the ETH (or the stablecoin, for
///         a USDC or USDT pair) goes to the token's creator (income from trading, not from selling), 20% to
///         the Vowfi treasury, and the token side is burned. The split is a constant: nobody can change it.
///         Names with "eth" below mean the pool's quote currency.
contract VowLiquidityLock is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint8 internal constant DECREASE_LIQUIDITY = 0x01;
    uint8 internal constant TAKE_PAIR = 0x11;
    /// Vowfi's share of the ETH side of trading fees. Fixed in the code.
    uint256 public constant PROTOCOL_FEE_BPS = 2000;

    address public immutable deployer;
    address public factory;

    mapping(address token => uint256) public ethFeesPaid;
    mapping(address token => uint256) public tokenFeesBurned;
    mapping(address token => uint256) public ethFeesToTreasury;

    event FeesCollected(
        address indexed token, uint256 indexed lpTokenId, address indexed creator, uint256 ethToCreator, uint256 ethToTreasury, uint256 tokensBurned
    );

    error AlreadySet();
    error NotDeployer();
    error NotVowfiPosition();
    error EthTransferFailed();

    constructor(address _deployer) {
        deployer = _deployer;
    }

    function setFactory(address f) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (factory != address(0)) revert AlreadySet();
        factory = f;
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    receive() external payable {}

    /// @notice Collect the swap fees of a locked position. Liquidity is untouched (decrease by 0).
    function collectFees(uint256 lpTokenId) external nonReentrant returns (uint256 eth, uint256 tokens) {
        ILockPositionManager pm = ILockPositionManager(ILockFactory(factory).positionManager());
        if (pm.ownerOf(lpTokenId) != address(this)) revert NotVowfiPosition();
        (PoolKey memory k,) = pm.getPoolAndPositionInfo(lpTokenId);
        address token = Currency.unwrap(k.currency1);
        address quote = Currency.unwrap(k.currency0);
        address vault = ILockFactory(factory).vaultOf(token);
        if (vault == address(0)) {
            (token, quote) = (quote, token);
            vault = ILockFactory(factory).vaultOf(token);
        }
        if (vault == address(0) || ILockVault(vault).quote() != quote) revert NotVowfiPosition();

        uint256 ethBefore = _balance(quote);
        uint256 tokBefore = IERC20(token).balanceOf(address(this));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lpTokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(k.currency0, k.currency1, address(this));
        pm.modifyLiquidities(abi.encode(abi.encodePacked(DECREASE_LIQUIDITY, TAKE_PAIR), params), block.timestamp);
        eth = _balance(quote) - ethBefore;
        tokens = IERC20(token).balanceOf(address(this)) - tokBefore;

        address creator = ILockVault(vault).creator();
        if (tokens > 0) {
            tokenFeesBurned[token] += tokens;
            IERC20(token).safeTransfer(BURN, tokens);
        }
        uint256 toTreasury = eth * PROTOCOL_FEE_BPS / 10_000;
        uint256 toCreator = eth - toTreasury;
        if (toCreator > 0) {
            ethFeesPaid[token] += toCreator;
            _send(quote, creator, toCreator);
        }
        if (toTreasury > 0) {
            ethFeesToTreasury[token] += toTreasury;
            _send(quote, ILockFactory(factory).treasury(), toTreasury);
        }
        emit FeesCollected(token, lpTokenId, creator, toCreator, toTreasury, tokens);
    }

    function _balance(address quote) internal view returns (uint256) {
        return quote == address(0) ? address(this).balance : IERC20(quote).balanceOf(address(this));
    }

    function _send(address quote, address to, uint256 amount) internal {
        if (quote != address(0)) return IERC20(quote).safeTransfer(to, amount);
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert EthTransferFailed();
    }
}
