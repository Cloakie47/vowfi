// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";

interface IVowFactoryLookup {
    function vaultOf(address token) external view returns (address);
}

interface IVowVaultWindow {
    function windowActive() external view returns (bool);
    function quote() external view returns (address);
}

/// @title VowHook
/// @notice The Uniswap v4 hook on every Vowfi pool. It makes the pool itself follow the creator's vow:
///         - Only the Uniswap LBP strategy can create a Vowfi pool, so nobody can create the pool
///           first and get the vault bound to liquidity they control.
///         - Normal swap fee 1%. While a creator sale is announced or running, anyone selling the
///           token pays 2% instead. Selling just ahead of a known sale gets more expensive, and the
///           extra fee is paid in the token, which the Vowfi lock burns when fees are collected.
///           The vault's own slices and every buy keep the 1% fee. Fees go to the locked position: 80% of the ETH (or stablecoin) side to the creator, 20% to Vowfi.
///         - A Vowfi pool pairs a Vowfi token with the quote currency its vault was launched with: ETH, or a
///           stablecoin the factory allows (USDC, USDT). Any other pair is refused.
/// @dev Implements the Liquidity Launcher's IInitializerHook (ERC165 + `authorized()`), so the LBP
///      strategy accepts it as `poolParameters.hook`. Pools use the dynamic-fee flag; the fee is set
///      on every swap. The factory is set once, right after deployment, by the deployer.
contract VowHook {
    uint24 public constant BASE_FEE = 10_000; // 1%
    uint24 public constant WINDOW_SELL_FEE = 20_000; // 2%

    IPoolManager public immutable poolManager;
    address public immutable authorized; // the Uniswap LBP strategy: the only address that may create a Vowfi pool
    address public immutable deployer;
    address public factory;

    error NotPoolManager();
    error InvalidInitializer(address caller, address expected);
    error NotVowfiPool();
    error AlreadySet();
    error NotDeployer();

    constructor(IPoolManager _poolManager, address _authorized, address _deployer) {
        poolManager = _poolManager;
        authorized = _authorized;
        deployer = _deployer;
    }

    function setFactory(address f) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (factory != address(0)) revert AlreadySet();
        factory = f;
    }

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    /// @notice ERC165: the Liquidity Launcher checks for IInitializerHook (its only function is `authorized()`).
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == this.authorized.selector || id == 0x01ffc9a7;
    }

    function beforeInitialize(address sender, PoolKey calldata key, uint160) external view onlyPoolManager returns (bytes4) {
        if (sender != authorized) revert InvalidInitializer(sender, authorized);
        if (key.fee != LPFeeLibrary.DYNAMIC_FEE_FLAG) revert NotVowfiPool();
        (address vault,, address other) = _vaultOf(key);
        if (vault == address(0) || IVowVaultWindow(vault).quote() != other) revert NotVowfiPool();
        return IHooks.beforeInitialize.selector;
    }

    /// @dev The Vowfi token is the side with a vault (ETH, address 0, never has one). Returns its vault,
    ///      whether it is currency0, and the other currency.
    function _vaultOf(PoolKey calldata key) internal view returns (address vault, bool tokenIs0, address other) {
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        vault = IVowFactoryLookup(factory).vaultOf(c1);
        if (vault != address(0)) return (vault, false, c0);
        vault = IVowFactoryLookup(factory).vaultOf(c0);
        return (vault, true, c1);
    }

    function beforeSwap(address sender, PoolKey calldata key, IPoolManager.SwapParams calldata params, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, feeFor(sender, key, params.zeroForOne) | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    /// @notice The fee a swap pays right now. Selling the token is oneForZero when it is currency1 (always
    ///         for ETH pairs) and zeroForOne when it is currency0 (possible for a stablecoin pair).
    function feeFor(address sender, PoolKey calldata key, bool zeroForOne) public view returns (uint24) {
        (address vault, bool tokenIs0,) = _vaultOf(key);
        if (zeroForOne != tokenIs0) return BASE_FEE; // buying the token
        if (sender == vault || vault == address(0)) return BASE_FEE;
        return IVowVaultWindow(vault).windowActive() ? WINDOW_SELL_FEE : BASE_FEE;
    }
}
