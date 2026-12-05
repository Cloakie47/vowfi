// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

interface IFactoryRefs {
    function liquidityLock() external view returns (address);
    function positionManager() external view returns (address);
    function treasury() external view returns (address);
    function upfrontBps(address token) external view returns (uint16);
    function failAfterBlock(address token) external view returns (uint256);
    function auctionOf(address token) external view returns (address);
}

interface IPositionManagerLike {
    function ownerOf(uint256 id) external view returns (address);
    function getPoolAndPositionInfo(uint256 id) external view returns (PoolKey memory, uint256);
    function getPositionLiquidity(uint256 id) external view returns (uint128);
}

interface IAuctionSupply {
    function sweepUnsoldTokens() external;
    function totalSupply() external view returns (uint128);
}

interface ITextResolver {
    function setText(bytes calldata name, string calldata key, string calldata value) external;
}

/// @title VowVault
/// @notice Holds a creator's token allocation and releases it only through a public selling plan.
///         No owner, no admin, no withdraw, no upgrade. Tokens leave only by being sold on the
///         Uniswap v4 pool inside an announced window, within the caps below.
///         Selling plan (v2): the creator announces a sale of up to capBps of their share, at most once
///         per period. After the notice it is sold evenly across the window, in pieces that can each move
///         the price at most impactBps. Whatever the market could not absorb carries into the next sale.
/// @dev The pool pairs the token with its quote currency: ETH (address 0), or a stablecoin the factory
///      allows (USDC, USDT). ETH always sorts first; a stablecoin can sort on either side of the token,
///      so the sell direction is fixed per vault in `tokenIsCurrency0`. "ETH" in names below (totalEthToCreator,
///      ethOut, events) means the quote currency: ETH for ETH pairs, the stablecoin otherwise.
contract VowVault is ReentrancyGuard, IUnlockCallback {
    using SafeERC20 for IERC20;
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;
    using Strings for uint256;

    // ---------------------------------------------------------------- plan

    struct Plan {
        uint16 capBps; // max share of the creator share per sale (default 1000 = 10%)
        uint16 impactBps; // max price move per piece (default 200 = 2%)
        uint16 tipBps; // keeper tip, share of ETH proceeds (default 10 = 0.1%)
        uint32 notice; // seconds between announcement and the start of selling (default 24h)
        uint32 window; // selling window in seconds; the amount is sold evenly across it (default 48h)
        uint32 period; // min seconds between two announcements (default 7 days)
        uint32 sliceGap; // min seconds between two pieces (default 1h)
        uint32 loosenDelay; // wait before a looser cap applies (default 30 days)
    }

    struct Window {
        uint128 amount; // tokens to sell in this window
        uint128 sold;
        uint64 start;
        uint64 end;
        uint64 lastSlice;
        address payTo; // where this window's ETH goes; fixed and public from the announcement
    }

    // ---------------------------------------------------------------- immutables

    IERC20 public immutable token;
    IPoolManager public immutable poolManager;
    address public immutable creator; // receives ETH proceeds and is the only one who can announce
    address public immutable factory;
    address public immutable poolHook; // VowHook, the only hook a Vowfi pool may use
    uint24 public immutable poolFee;
    int24 public immutable poolTickSpacing;
    uint256 public immutable allocation; // the creator allocation minted into this vault at launch (the most the creator can keep)
    uint16 public immutable maxCapBps; // the factory's safe limit: the cap can never be loosened above it
    ITextResolver public immutable resolver; // optional ENS resolver, may be zero
    address public immutable quote; // the pool's other currency: address(0) for ETH, else an allowed stablecoin
    bool public immutable tokenIsCurrency0; // true when the token sorts before the quote (only possible for a stablecoin)
    uint256 public immutable keeperGasCover; // stablecoin pairs: fixed gas cover per slice in quote units (ETH pairs use the base fee)
    bytes public ensName; // DNS-encoded ENS name, e.g. luna.vowfi.eth (empty if none)

    // ---------------------------------------------------------------- state

    Plan internal _plan;
    Window public current;
    PoolKey internal _key;
    bool public poolBound;
    uint256 public lpTokenIdLocked; // the Uniswap v4 position NFT (held by the lock) whose pool the vault sells into

    uint64 public lastNormalOpen; // when the last sale was announced
    /// Tokens announced in the last sale that the market could not absorb. They are added to what the
    /// creator may announce next. Allowance the creator never announced does not build up.
    uint256 public carryOver;

    uint16 public pendingCapBps;
    uint64 public pendingCapAt;

    uint256 public windowsOpened;
    uint256 public totalSold;
    uint256 public totalEthToCreator;
    uint256 public totalBurned; // unsold auction and leftover pool tokens, burned so the vault never holds more than the creator's share
    uint256 public totalEthToTreasury; // Vowfi's fees taken by this vault (raise fee and sale fee)
    bool public raiseFeeTaken;
    /// The creator's share after the auction: allocation times the share of the auction that sold. Equal to
    /// allocation until the pool is bound. Every limit and the burn use this, never more.
    uint256 public creatorShare;
    uint256 public auctionUnsold; // auction tokens that did not sell, swept into this vault and burned
    bool public launchFailed; // the pool never came: the whole creator share was burned

    /// Where excess tokens go. The token has no burn function, so they are sent to this unspendable address.
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;
    /// Gas a keeper spends on one slice, used to cover their cost at the current base fee.
    uint256 public constant KEEPER_GAS = 300_000;
    /// The gas cover is never more than this share of the slice's ETH.
    uint256 public constant MAX_GAS_TIP_BPS = 500;
    /// Vowfi's fee on the ETH of each planned creator sale. Fixed in the code.
    uint256 public constant SALE_FEE_BPS = 200;
    /// Vowfi's fee on a successful raise, taken from the creator's up-front share. Fixed in the code.
    uint256 public constant RAISE_FEE_BPS = 200;

    // ---------------------------------------------------------------- events

    event PoolBound(PoolId indexed poolId, address hook);
    event SaleAnnounced(uint256 indexed windowId, uint256 amount, uint64 start, uint64 end, address payTo);
    event SliceExecuted(
        uint256 indexed windowId, address indexed keeper, uint256 tokensSold, uint256 ethToCreator, uint256 tip, address payTo
    );
    event WindowClosed(uint256 indexed windowId, uint256 sold, uint256 carriedOver);
    event CapTightened(uint16 oldBps, uint16 newBps);
    event CapLoosenRequested(uint16 newBps, uint64 effectiveAt);
    event CapLoosened(uint16 oldBps, uint16 newBps);
    event ProceedsReleased(uint256 amount);
    event ExcessBurned(uint256 amount);
    event FeePaid(address indexed treasury, uint256 amount, bool raise);
    event LaunchFailed(uint256 burned);

    // ---------------------------------------------------------------- errors

    error NotCreator();
    error PoolNotBound();
    error AlreadyBound();
    error NoPool();
    error WindowActive();
    error PeriodNotOver(uint64 opensAt);
    error OverCap(uint256 requested, uint256 allowed);
    error NotInWindow();
    error SliceTooSoon(uint64 nextAt);
    error NothingToSell();
    error NothingSold();
    error NotPoolManager();
    error NotTighter();
    error NotLooser();
    error TooEarly(uint64 at);
    error BadPlan();
    error EthTransferFailed();
    error BadPayTo();
    error LaunchIsFailed();
    error NotFailedYet(uint256 afterBlock);

    constructor(
        IERC20 _token,
        IPoolManager _poolManager,
        address _creator,
        address _poolHook,
        uint24 _poolFee,
        int24 _poolTickSpacing,
        uint256 _allocation,
        Plan memory plan_,
        uint16 _maxCapBps,
        ITextResolver _resolver,
        bytes memory _ensName,
        address _quote,
        uint256 _keeperGasCover
    ) {
        if (
            _creator == address(0) || _allocation == 0 || plan_.capBps == 0 || plan_.capBps > _maxCapBps
                || _maxCapBps > 10_000
                || plan_.impactBps == 0 || plan_.impactBps >= 10_000 || plan_.tipBps > 100 || plan_.window == 0
                || plan_.period < uint256(plan_.notice) + plan_.window
        ) revert BadPlan();
        token = _token;
        poolManager = _poolManager;
        creator = _creator;
        factory = msg.sender;
        poolHook = _poolHook;
        poolFee = _poolFee;
        poolTickSpacing = _poolTickSpacing;
        allocation = _allocation;
        creatorShare = _allocation;
        maxCapBps = _maxCapBps;
        resolver = _resolver;
        ensName = _ensName;
        quote = _quote;
        tokenIsCurrency0 = _quote != address(0) && address(_token) < _quote;
        keeperGasCover = _keeperGasCover;
        _plan = plan_;
    }

    receive() external payable {}

    // ---------------------------------------------------------------- views

    function plan() external view returns (Plan memory) {
        return _plan;
    }

    function poolKey() external view returns (PoolKey memory) {
        return _key;
    }

    /// @notice Tokens the creator may announce in the next sale: the cap plus whatever the last sale
    ///         could not sell, never more than what is left of the share.
    function normalAllowance() public view returns (uint256) {
        uint256 left = creatorShare - totalSold;
        uint256 cap = creatorShare * _plan.capBps / 10_000 + _pendingCarry();
        return cap < left ? cap : left;
    }

    /// @dev Unsold tokens of a finished window that has not been closed yet count as carry-over too.
    function _pendingCarry() internal view returns (uint256) {
        if (current.end != 0 && block.timestamp >= current.end) return carryOver + current.amount - current.sold;
        return carryOver;
    }

    /// @notice Tokens a keeper may sell right now: the even pace across the window, minus what has sold.
    function sellableNow() public view returns (uint256) {
        Window memory w = current;
        if (w.end == 0 || block.timestamp < w.start || block.timestamp >= w.end) return 0;
        uint256 elapsed = Math.min(block.timestamp - w.start + _plan.sliceGap, uint256(w.end - w.start));
        uint256 paced = uint256(w.amount) * elapsed / (w.end - w.start);
        return paced > w.sold ? paced - w.sold : 0;
    }

    /// @notice When the next normal window can be announced.
    function nextNormalAnnounceAt() public view returns (uint64) {
        if (windowsOpened == 0 || lastNormalOpen == 0) return 0;
        return lastNormalOpen + _plan.period;
    }

    function windowActive() public view returns (bool) {
        return current.end != 0 && block.timestamp < current.end;
    }

    // ---------------------------------------------------------------- pool binding

    /// @notice Connects the vault to the pool whose liquidity is locked. `lpTokenId` is the Uniswap v4
    ///         position NFT the launch minted to the Vowfi lock (anyone can look it up and call this).
    ///         A pool someone else created for the same pair cannot be bound: its position is not in the lock.
    function bindPool(uint256 lpTokenId) external {
        if (poolBound) revert AlreadyBound();
        if (launchFailed) revert LaunchIsFailed();
        IPositionManagerLike pm = IPositionManagerLike(IFactoryRefs(factory).positionManager());
        if (pm.ownerOf(lpTokenId) != IFactoryRefs(factory).liquidityLock()) revert NoPool();
        (PoolKey memory k,) = pm.getPoolAndPositionInfo(lpTokenId);
        (address c0, address c1) = tokenIsCurrency0 ? (address(token), quote) : (quote, address(token));
        if (
            Currency.unwrap(k.currency0) != c0 || Currency.unwrap(k.currency1) != c1 || k.fee != poolFee
                || k.tickSpacing != poolTickSpacing || address(k.hooks) != poolHook
        ) revert NoPool();
        if (pm.getPositionLiquidity(lpTokenId) == 0) revert NoPool();
        _key = k;
        lpTokenIdLocked = lpTokenId;
        poolBound = true;
        emit PoolBound(_key.toId(), address(_key.hooks));
        _settleAuction();
        _burnExcess();
        _takeRaiseFee();
        publish();
    }

    /// @dev The up-front share of the raise reaches this vault when the pool is created, before it can be
    ///      bound. Vowfi's fee is 2% of the whole raise, taken from that share once: the share is
    ///      upfrontBps of the raise, so the fee is balance * RAISE_FEE_BPS / upfrontBps (never above the balance).
    function _takeRaiseFee() internal {
        raiseFeeTaken = true;
        uint256 bal = _quoteBalance();
        uint256 up = IFactoryRefs(factory).upfrontBps(address(token));
        if (bal == 0 || up == 0) return;
        _payFee(Math.min(bal, bal * RAISE_FEE_BPS / up), true);
    }

    function _payFee(uint256 amount, bool raise) internal {
        if (amount == 0) return;
        address t = IFactoryRefs(factory).treasury();
        totalEthToTreasury += amount;
        _sendQuote(t, amount);
        emit FeePaid(t, amount, raise);
    }

    /// @notice If the auction failed (no pool was bound well after it ended), anyone can burn the whole
    ///         creator share. The token is then marked as a failed launch and can never be sold from here.
    function closeFailedLaunch() external nonReentrant {
        if (poolBound) revert AlreadyBound();
        if (launchFailed) revert LaunchIsFailed();
        uint256 afterBlock = IFactoryRefs(factory).failAfterBlock(address(token));
        if (afterBlock == 0 || block.number <= afterBlock) revert NotFailedYet(afterBlock);
        launchFailed = true;
        uint256 bal = token.balanceOf(address(this));
        totalBurned += bal;
        if (bal > 0) token.safeTransfer(BURN, bal);
        emit LaunchFailed(bal);
        _publishState();
    }

    // ---------------------------------------------------------------- announcements

    /// @notice Announce a normal sale. It starts after the notice period and lasts one window.
    /// @param payTo Where this window's ETH goes (zero = the creator). A fresh address per sale keeps
    ///        the creator's spending private; it is fixed and public from this moment. Only ETH is
    ///        ever paid out: the vault's tokens can only leave by being sold into the pool.
    function announceSale(uint256 amount, address payTo) external nonReentrant {
        if (msg.sender != creator) revert NotCreator();
        if (!poolBound) revert PoolNotBound();
        if (windowActive()) revert WindowActive();
        uint64 opensAt = nextNormalAnnounceAt();
        if (block.timestamp < opensAt) revert PeriodNotOver(opensAt);
        uint256 allowed = normalAllowance();
        if (amount == 0 || amount > allowed) revert OverCap(amount, allowed);
        _closeWindow();
        // The announced amount uses carried-over tokens first; carry not announced now stays for later.
        carryOver = carryOver > amount ? carryOver - amount : 0;
        lastNormalOpen = uint64(block.timestamp);
        _open(amount, payTo);
    }

    function _open(uint256 amount, address payTo) internal {
        if (payTo == address(0)) payTo = creator;
        if (payTo == address(this) || payTo == address(token) || payTo == address(poolManager) || (quote != address(0) && payTo == quote)) {
            revert BadPayTo();
        }
        uint64 start = uint64(block.timestamp) + _plan.notice;
        current = Window({
            amount: uint128(amount), sold: 0, start: start, end: start + _plan.window, lastSlice: 0, payTo: payTo
        });
        windowsOpened++;
        emit SaleAnnounced(windowsOpened, amount, start, start + _plan.window, payTo);
        publish();
    }

    /// @dev Close the finished window. Whatever it did not sell carries into the next sale: nothing announced
    ///      is ever lost to the creator.
    function _closeWindow() internal {
        if (current.end == 0) return;
        uint256 unsold = current.amount - current.sold;
        carryOver += unsold;
        emit WindowClosed(windowsOpened, current.sold, unsold);
        delete current;
    }

    // ---------------------------------------------------------------- execution

    /// @notice Sell the next piece of the current window. Anyone can call; the caller earns the tip.
    ///         The vault, not the caller, decides the amount (the even pace) and the worst price (at most
    ///         impactBps below the current price). A piece the pool cannot fully absorb sells what it can;
    ///         the rest stays for later pieces or carries into the next sale.
    function executeSlice() external nonReentrant returns (uint256 sold, uint256 ethOut) {
        Window memory w = current;
        if (w.end == 0 || block.timestamp < w.start || block.timestamp >= w.end) revert NotInWindow();
        if (w.lastSlice != 0 && block.timestamp < uint256(w.lastSlice) + _plan.sliceGap) {
            revert SliceTooSoon(w.lastSlice + _plan.sliceGap);
        }
        uint256 slice = Math.min(sellableNow(), token.balanceOf(address(this)));
        if (slice == 0) revert NothingToSell();

        (uint160 sqrtP,,,) = poolManager.getSlot0(_key.toId());
        // Selling the token lowers its price. With the token as currency1 that moves sqrtPrice up, as currency0 down.
        uint160 limit = tokenIsCurrency0 ? _lower(sqrtP, _plan.impactBps) : _raise(sqrtP, _plan.impactBps);

        (sold, ethOut) = abi.decode(poolManager.unlock(abi.encode(slice, limit)), (uint256, uint256));
        if (sold == 0) revert NothingSold();

        current.sold = w.sold + uint128(sold);
        current.lastSlice = uint64(block.timestamp);
        totalSold += sold;

        // Tip = plan share plus the keeper's gas at the current base fee (capped), so running a slice never costs a keeper money.
        uint256 gas = quote == address(0) ? block.basefee * KEEPER_GAS : keeperGasCover;
        uint256 tip = ethOut * _plan.tipBps / 10_000 + Math.min(gas, ethOut * MAX_GAS_TIP_BPS / 10_000);
        uint256 fee = ethOut * SALE_FEE_BPS / 10_000;
        uint256 toCreator = ethOut - tip - fee;
        totalEthToCreator += toCreator;
        _sendQuote(w.payTo, toCreator);
        if (tip > 0) _sendQuote(msg.sender, tip);
        _payFee(fee, false);
        emit SliceExecuted(windowsOpened, msg.sender, sold, toCreator, tip, w.payTo);
        _publishState();
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (uint256 amountIn, uint160 limit) = abi.decode(data, (uint256, uint160));
        bool t0 = tokenIsCurrency0;
        BalanceDelta delta = poolManager.swap(
            _key,
            IPoolManager.SwapParams({zeroForOne: t0, amountSpecified: -int256(amountIn), sqrtPriceLimitX96: limit}),
            ""
        );
        // We owe the token (negative delta on its side) and receive the quote (positive on the other side).
        uint256 paid = uint256(uint128(-(t0 ? delta.amount0() : delta.amount1())));
        uint256 received = uint256(uint128(t0 ? delta.amount1() : delta.amount0()));
        if (paid > 0) {
            poolManager.sync(t0 ? _key.currency0 : _key.currency1);
            token.safeTransfer(address(poolManager), paid);
            poolManager.settle();
        }
        if (received > 0) poolManager.take(t0 ? _key.currency1 : _key.currency0, address(this), received);
        return abi.encode(paid, received);
    }

    // ---------------------------------------------------------------- plan changes

    /// @notice Lower the cap. Applies immediately.
    function tightenCap(uint16 newBps) external {
        if (msg.sender != creator) revert NotCreator();
        if (newBps == 0 || newBps >= _plan.capBps) revert NotTighter();
        emit CapTightened(_plan.capBps, newBps);
        _plan.capBps = newBps;
        if (pendingCapBps != 0 && pendingCapBps <= newBps) pendingCapBps = 0;
        publish();
    }

    /// @notice Ask for a higher cap. It can only be applied after the loosen delay.
    function requestLoosenCap(uint16 newBps) external {
        if (msg.sender != creator) revert NotCreator();
        if (newBps <= _plan.capBps || newBps > maxCapBps) revert NotLooser();
        pendingCapBps = newBps;
        pendingCapAt = uint64(block.timestamp) + _plan.loosenDelay;
        emit CapLoosenRequested(newBps, pendingCapAt);
        publish();
    }

    /// @notice Apply a requested higher cap once the delay has passed. Anyone can call.
    function applyLoosenCap() external {
        if (pendingCapBps == 0) revert NotLooser();
        if (block.timestamp < pendingCapAt) revert TooEarly(pendingCapAt);
        emit CapLoosened(_plan.capBps, pendingCapBps);
        _plan.capBps = pendingCapBps;
        pendingCapBps = 0;
        publish();
    }

    // ---------------------------------------------------------------- launch proceeds

    /// @notice Forward ETH that arrived from the launch (the creator's capped share of the auction
    ///         raise) to the creator. Sale proceeds never sit here: they are paid out per slice.
    /// Anyone can burn tokens the vault holds above the creator's remaining share (unsold auction tokens,
    /// leftover pool reserve). After this the vault holds exactly allocation - totalSold.
    function burnExcess() external nonReentrant {
        _burnExcess();
        _publishState();
    }

    /// @dev Runs once, when the pool is bound (the auction has ended and migrated). Only this vault may sweep
    ///      the auction's unsold tokens (it is the auction's tokens recipient), so what arrives in this call is
    ///      exactly the unsold part. The creator keeps the same fraction of their allocation as the fraction of
    ///      the auction that sold; the rest is burned with the unsold tokens by _burnExcess.
    ///      The auction address comes from Uniswap's LBP strategy, recorded by the factory at launch.
    event AuctionSettled(address indexed auction, uint256 auctionSupply, uint256 unsold, uint256 creatorShare);

    function _settleAuction() internal {
        address auction = IFactoryRefs(factory).auctionOf(address(token));
        if (auction == address(0)) return;
        uint256 before = token.balanceOf(address(this));
        IAuctionSupply(auction).sweepUnsoldTokens();
        uint256 unsold = token.balanceOf(address(this)) - before;
        uint256 supply = IAuctionSupply(auction).totalSupply();
        if (unsold > supply) unsold = supply;
        auctionUnsold = unsold;
        creatorShare = supply == 0 ? 0 : allocation * (supply - unsold) / supply;
        emit AuctionSettled(auction, supply, unsold, creatorShare);
    }

    function _burnExcess() internal {
        uint256 keep = creatorShare - totalSold;
        uint256 bal = token.balanceOf(address(this));
        if (bal <= keep) return;
        uint256 excess = bal - keep;
        totalBurned += excess;
        token.safeTransfer(BURN, excess);
        emit ExcessBurned(excess);
    }

    /// @notice Send the vault's ETH (the up-front share of the raise) to the creator. Only after the pool
    ///         is bound, so Vowfi's raise fee is always taken first.
    function releaseProceeds() external nonReentrant {
        if (!poolBound) revert PoolNotBound();
        uint256 bal = _quoteBalance();
        if (bal == 0) return;
        totalEthToCreator += bal;
        _sendQuote(creator, bal);
        emit ProceedsReleased(bal);
    }

    // ---------------------------------------------------------------- ENS

    /// @notice Write the vault's live state into its ENS name. Anyone can call. Never reverts:
    ///         ENS is a mirror for discovery, the contract state is the source of truth.
    function publish() public {
        if (address(resolver) == address(0)) return;
        _set("vow.token", Strings.toHexString(address(token)));
        _set("vow.vault", Strings.toHexString(address(this)));
        _set(
            "vow.plan",
            string.concat(
                "cap ", uint256(_plan.capBps).toString(), " bps of ", creatorShare.toString(),
                " per ", uint256(_plan.period).toString(), "s; notice ", uint256(_plan.notice).toString(),
                "s; sold evenly over ", uint256(_plan.window).toString(), "s; max move per piece ",
                uint256(_plan.impactBps).toString(), " bps; max cap ", uint256(maxCapBps).toString(), " bps; pair ",
                quote == address(0) ? "ETH" : Strings.toHexString(quote)
            )
        );
        _publishState();
    }

    /// The records that change on every sale: next window and running totals.
    function _publishState() internal {
        if (address(resolver) == address(0)) return;
        _set(
            "vow.next",
            current.end == 0
                ? "none"
                : string.concat(
                    "sale ", uint256(current.amount).toString(), " from ",
                    uint256(current.start).toString(), " to ", uint256(current.end).toString(), " sold ",
                    uint256(current.sold).toString(), " payTo ", Strings.toHexString(current.payTo)
                )
        );
        _set(
            "vow.record",
            string.concat(
                "windows ", windowsOpened.toString(), "; sold ", totalSold.toString(), "; carried over ",
                carryOver.toString(), "; burned ", totalBurned.toString(), "; held ",
                token.balanceOf(address(this)).toString()
            )
        );
    }

    function _set(string memory key, string memory value) internal {
        try resolver.setText(ensName, key, value) {} catch {}
    }

    // ---------------------------------------------------------------- helpers

    /// @dev sqrtP * sqrt(1 / (1 - bps/1e4)): the sqrtPrice at which ETH-per-token has fallen by `bps`.
    function _raise(uint160 sqrtP, uint16 bps) internal pure returns (uint160) {
        uint256 factor = Math.sqrt(1e40 / (10_000 - uint256(bps))); // 1e18 * sqrt(1/(1-f))
        uint256 r = uint256(sqrtP) * factor / 1e18;
        if (r >= TickMath.MAX_SQRT_PRICE) return TickMath.MAX_SQRT_PRICE - 1;
        return uint160(r);
    }

    /// @dev sqrtP * sqrt(1 - bps/1e4): the sqrtPrice at which quote-per-token has fallen by `bps` (token is currency0).
    function _lower(uint160 sqrtP, uint16 bps) internal pure returns (uint160) {
        uint256 factor = Math.sqrt((10_000 - uint256(bps)) * 1e32); // 1e18 * sqrt(1 - f)
        uint256 r = uint256(sqrtP) * factor / 1e18;
        if (r <= TickMath.MIN_SQRT_PRICE) return TickMath.MIN_SQRT_PRICE + 1;
        return uint160(r);
    }

    function _quoteBalance() internal view returns (uint256) {
        return quote == address(0) ? address(this).balance : IERC20(quote).balanceOf(address(this));
    }

    /// @dev Pays out in the pool's quote currency: ETH, or the stablecoin (SafeERC20 also handles USDT).
    function _sendQuote(address to, uint256 amount) internal {
        if (amount == 0) return;
        if (quote != address(0)) return IERC20(quote).safeTransfer(to, amount);
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert EthTransferFailed();
    }
}
