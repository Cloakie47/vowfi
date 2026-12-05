// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// Uniswap's LBP strategy records which auction (initializer) will create each pool, until it migrates.
interface ILBPRegistry {
    function registeredPoolIds(PoolId poolId) external view returns (address);
}
import {VowVault, ITextResolver} from "./VowVault.sol";
import {VowEns} from "./VowEns.sol";
import {
    Distribution,
    MigratorParameters,
    AuctionParameters,
    PositionDefinition,
    LiquidityAllocationBracket,
    Split,
    ILiquidityLauncher,
    IUERC20Factory
} from "./interfaces/IUniswapLaunch.sol";

interface IAuctionView {
    function token() external view returns (address);
    function floorPrice() external view returns (uint256);
    function totalSupply() external view returns (uint128);
}

struct UERC20Metadata {
    string description;
    string website;
    string image;
    bytes extraData;
}

/// @title VowFactory
/// @notice Launches a token through Uniswap's Liquidity Launcher in one transaction:
///         the creator's share is minted straight into a new VowVault, the rest goes to a
///         Continuous Clearing Auction that seeds a Uniswap v4 pool whose LP position is locked.
///         The factory checks the launch config so that every leftover token ends up in the vault,
///         the LP position goes to the lock, and most of the raise goes into pool liquidity.
/// @dev No owner. The safe plan limits are fixed at deployment; each creator picks a plan within them.
contract VowFactory is EIP712, ReentrancyGuard {
    struct LaunchParams {
        string name;
        string symbol;
        uint128 totalSupply;
        uint16 creatorBps; // creator allocation, share of total supply (max 2000 = 20%)
        address creator;
        string label; // ENS label: "luna" gives luna.vowfi.eth (optional, empty for none)
        string description;
        string website;
        string image;
        VowVault.Plan plan; // the creator's selling plan; must be at least as strict as planLimits()
        bytes lbpConfig; // abi.encode(MigratorParameters, abi.encode(AuctionParameters))
        uint256 deadline;
    }

    bytes32 public constant LAUNCH_TYPEHASH = keccak256(
        "Launch(string name,string symbol,uint128 totalSupply,uint16 creatorBps,string label,bytes32 planHash,bytes32 lbpConfigHash,uint256 nonce,uint256 deadline)"
    );

    uint16 public constant MAX_CREATOR_BPS = 2000;
    uint24 public constant MIN_LP_RATE = 8_000_000; // at least 80% of the raise goes into pool liquidity
    /// At most 98% of the raise goes into the pool: the creator's up-front share (2 to 20%) carries
    /// Vowfi's raise fee of 2% of the raise.
    uint24 public constant MAX_LP_RATE = 9_800_000;
    /// Paid with every launch, to the Vowfi treasury. Fixed in the code.
    uint256 public constant LAUNCH_FEE = 0.001 ether;
    /// The creator's own wallet may buy at most this share of the auction supply (it is an open market;
    /// other wallets cannot be told apart, so the holder list shows everyone instead).
    uint16 public constant CREATOR_BID_BPS = 500;

    ILiquidityLauncher public immutable launcher;
    IUERC20Factory public immutable tokenFactory;
    address public immutable tokenSplitter;
    address public immutable lbpStrategy;
    address public immutable poolHook; // VowHook: every Vowfi pool uses it, with the dynamic-fee flag
    IPoolManager public immutable poolManager;
    address public immutable liquidityLock;
    address public immutable positionManager; // Uniswap v4 PositionManager; vaults check the locked LP NFT here
    VowEns public immutable ens; // may be zero
    address public immutable treasury; // receives Vowfi's fees; it has no power over any vault or pool
    uint64 public immutable failGraceBlocks; // blocks after the auction's claim block before a launch with no pool counts as failed

    /// @dev The loosest plan a creator may choose. Each field of a creator's plan must be at least
    ///      this strict (lower shares, longer waits). Also the suggested default.
    VowVault.Plan internal _limits;

    mapping(address token => address vault) public vaultOf;
    mapping(address vault => address token) public tokenOf;
    mapping(address creator => uint256) public nonces;
    mapping(address token => uint256) public launchBlock; // lets apps find the auction in that block's logs
    /// Most of the raise the creator can receive up front (10000 - lowest LP rate), in bps of the raise.
    mapping(address token => uint16) public upfrontBps;
    /// After this block, a launch whose vault never bound a pool can be closed as failed (see VowVault.closeFailedLaunch).
    mapping(address token => uint256) public failAfterBlock;
    /// The token's Uniswap auction, read from the LBP strategy at launch. The vault sweeps its unsold tokens.
    mapping(address token => address) public auctionOf;
    /// ETH the creator's wallet has bid, per auction (keyed by the calling auction).
    mapping(address auction => uint256) public creatorBidWei;
    address[] public allTokens;
    /// Stablecoins a creator may choose as the pool's pair instead of ETH (USDC, USDT). Fixed at deployment.
    mapping(address currency => bool) public isQuote;
    /// Gas cover a keeper gets per slice on a stablecoin pair, in that stablecoin's units. Fixed at deployment.
    mapping(address currency => uint256) public keeperGasCoverOf;
    /// The pair each token was launched with (address 0 = ETH).
    mapping(address token => address) public quoteOf;

    event Launched(
        address indexed token, address indexed vault, address indexed creator, uint256 totalSupply, uint256 allocation, string label
    );

    error BadParams();
    error BadSignature();
    error Expired();
    error BadConfig(string field);
    error PlanTooLoose(string field);
    error CreatorBidCap(uint256 bidWei, uint256 maxWei);
    error WrongLaunchFee(uint256 sent, uint256 fee);
    error FeeTransferFailed();

    constructor(
        ILiquidityLauncher _launcher,
        IUERC20Factory _tokenFactory,
        address _tokenSplitter,
        address _lbpStrategy,
        IPoolManager _poolManager,
        address _liquidityLock,
        address _positionManager,
        address _poolHook,
        VowEns _ens,
        address _treasury,
        uint64 _failGraceBlocks,
        VowVault.Plan memory plan_,
        address[] memory quotes_,
        uint256[] memory keeperGasCovers_
    ) EIP712("Vowfi", "1") {
        if (_treasury == address(0) || _failGraceBlocks == 0 || quotes_.length != keeperGasCovers_.length) revert BadParams();
        for (uint256 i; i < quotes_.length; i++) {
            if (quotes_[i] == address(0)) revert BadParams();
            isQuote[quotes_[i]] = true;
            keeperGasCoverOf[quotes_[i]] = keeperGasCovers_[i];
        }
        treasury = _treasury;
        failGraceBlocks = _failGraceBlocks;
        launcher = _launcher;
        tokenFactory = _tokenFactory;
        tokenSplitter = _tokenSplitter;
        lbpStrategy = _lbpStrategy;
        poolManager = _poolManager;
        liquidityLock = _liquidityLock;
        positionManager = _positionManager;
        poolHook = _poolHook;
        ens = _ens;
        _limits = plan_;
    }

    // ---------------------------------------------------------------- views

    function planLimits() external view returns (VowVault.Plan memory) {
        return _limits;
    }

    /// @notice Reverts with the first field that is looser than the safe limits.
    function checkPlan(VowVault.Plan memory p) public view {
        VowVault.Plan memory l = _limits;
        if (p.capBps > l.capBps) revert PlanTooLoose("capBps");
        if (p.impactBps > l.impactBps) revert PlanTooLoose("impactBps");
        if (p.notice < l.notice) revert PlanTooLoose("notice");
        if (p.period < l.period) revert PlanTooLoose("period");
        if (p.window < l.window) revert PlanTooLoose("window");
        if (p.sliceGap < l.sliceGap) revert PlanTooLoose("sliceGap");
        if (p.loosenDelay < l.loosenDelay) revert PlanTooLoose("loosenDelay");
        // tipBps and the remaining sanity checks are enforced by the vault itself.
    }

    /// @notice True only for vaults this factory deployed, with their real token.
    function isGenuine(address token, address vault) external view returns (bool) {
        return vault != address(0) && vaultOf[token] == vault;
    }

    function tokenCount() external view returns (uint256) {
        return allTokens.length;
    }

    function predictToken(string calldata name, string calldata symbol) public view returns (address) {
        return tokenFactory.getUERC20Address(name, symbol, 18, address(launcher), launcher.getGraffiti(address(this)));
    }

    /// @notice The vault address an ETH-paired launch will use, so the auction config can name it in advance.
    function predictVault(
        address token,
        address creator,
        uint24 poolFee,
        int24 poolTickSpacing,
        uint128 allocation,
        string calldata label,
        VowVault.Plan calldata plan
    ) external view returns (address) {
        return predictVaultQuoted(token, creator, poolFee, poolTickSpacing, allocation, label, plan, address(0));
    }

    /// @notice The vault address for a launch paired with `quote` (address 0 = ETH, or an allowed stablecoin).
    function predictVaultQuoted(
        address token,
        address creator,
        uint24 poolFee,
        int24 poolTickSpacing,
        uint128 allocation,
        string calldata label,
        VowVault.Plan calldata plan,
        address quote
    ) public view returns (address) {
        (ITextResolver resolver, bytes memory ensName) = _ensFor(label);
        bytes memory init = abi.encodePacked(
            type(VowVault).creationCode,
            abi.encode(
                token, poolManager, creator, poolHook, poolFee, poolTickSpacing, uint256(allocation), plan, _limits.capBps, resolver, ensName,
                quote, keeperGasCoverOf[quote]
            )
        );
        return Create2.computeAddress(keccak256(abi.encode(token)), keccak256(init));
    }

    function launchDigest(LaunchParams calldata p, uint256 nonce) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    LAUNCH_TYPEHASH,
                    keccak256(bytes(p.name)),
                    keccak256(bytes(p.symbol)),
                    p.totalSupply,
                    p.creatorBps,
                    keccak256(bytes(p.label)),
                    keccak256(abi.encode(p.plan)),
                    keccak256(p.lbpConfig),
                    nonce,
                    p.deadline
                )
            )
        );
    }

    // ---------------------------------------------------------------- launch

    /// @notice Launch a token. A relayer (for example the social-post bot) can call this with the
    ///         creator's signature; the creator can also call it directly without one. Whoever sends it
    ///         pays LAUNCH_FEE.
    function launch(LaunchParams calldata p, bytes calldata creatorSig)
        external
        payable
        nonReentrant
        returns (address token, address vault)
    {
        if (msg.value != LAUNCH_FEE) revert WrongLaunchFee(msg.value, LAUNCH_FEE);
        if (block.timestamp > p.deadline) revert Expired();
        if (
            p.creator == address(0) || p.totalSupply == 0 || p.creatorBps == 0 || p.creatorBps > MAX_CREATOR_BPS
                || bytes(p.name).length == 0 || bytes(p.symbol).length == 0
        ) revert BadParams();
        checkPlan(p.plan);
        if (msg.sender != p.creator) {
            uint256 nonce = nonces[p.creator]++;
            if (!SignatureChecker.isValidSignatureNow(p.creator, launchDigest(p, nonce), creatorSig)) {
                revert BadSignature();
            }
        }

        token = predictToken(p.name, p.symbol);
        uint128 allocation = uint128(uint256(p.totalSupply) * p.creatorBps / 10_000);

        (MigratorParameters memory mp, bytes memory initParams) =
            abi.decode(p.lbpConfig, (MigratorParameters, bytes));
        (ITextResolver resolver, bytes memory ensName) = _ensFor(p.label);

        vault = address(
            new VowVault{salt: keccak256(abi.encode(token))}(
                IERC20(token),
                poolManager,
                p.creator,
                poolHook,
                mp.poolParameters.fee,
                mp.poolParameters.tickSpacing,
                allocation,
                p.plan,
                _limits.capBps,
                resolver,
                ensName,
                mp.currency,
                keeperGasCoverOf[mp.currency]
            )
        );
        _checkConfig(mp, initParams, token, vault);

        bytes[] memory calls = new bytes[](3);
        calls[0] = abi.encodeCall(
            ILiquidityLauncher.createToken,
            (
                address(tokenFactory),
                p.name,
                p.symbol,
                18,
                p.totalSupply,
                address(launcher),
                abi.encode(UERC20Metadata(p.description, p.website, p.image, abi.encode(vault)))
            )
        );
        Split[] memory splits = new Split[](1);
        splits[0] = Split(vault, allocation);
        calls[1] = abi.encodeCall(
            ILiquidityLauncher.distributeToken,
            (token, Distribution(tokenSplitter, allocation, abi.encode(splits)), bytes32(0))
        );
        calls[2] = abi.encodeCall(
            ILiquidityLauncher.distributeToken,
            (token, Distribution(lbpStrategy, p.totalSupply - allocation, p.lbpConfig), keccak256(abi.encode(token)))
        );
        launcher.multicall(calls);

        if (IERC20(token).balanceOf(vault) != allocation) revert BadConfig("allocation");
        upfrontBps[token] = _upfrontBps(mp);
        auctionOf[token] = _auctionFor(token, mp.currency, mp.poolParameters.tickSpacing);
        quoteOf[token] = mp.currency;
        failAfterBlock[token] = uint256(abi.decode(initParams, (AuctionParameters)).claimBlock) + failGraceBlocks;

        vaultOf[token] = vault;
        tokenOf[vault] = token;
        launchBlock[token] = block.number;
        allTokens.push(token);
        if (address(resolver) != address(0)) {
            ens.createName(p.label, p.creator, vault, token);
            VowVault(payable(vault)).publish();
        }
        emit Launched(token, vault, p.creator, p.totalSupply, allocation, p.label);
        (bool ok,) = treasury.call{value: msg.value}("");
        if (!ok) revert FeeTransferFailed();
    }

    function _auctionFor(address token, address quote, int24 tickSpacing) internal view returns (address auction) {
        (address c0, address c1) = token < quote ? (token, quote) : (quote, token);
        PoolKey memory k = PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: 0x800000,
            tickSpacing: tickSpacing,
            hooks: IHooks(poolHook)
        });
        auction = ILBPRegistry(lbpStrategy).registeredPoolIds(PoolIdLibrary.toId(k));
        if (auction == address(0)) revert BadConfig("auction");
    }

    function _ensFor(string calldata label) internal view returns (ITextResolver, bytes memory) {
        if (address(ens) == address(0) || bytes(label).length == 0) return (ITextResolver(address(0)), "");
        return (ITextResolver(ens.resolverFor(label)), ens.dnsName(label));
    }

    /// @dev Every address that can receive tokens or LP positions from the launch must be the vault
    ///      or the lock, so no token reaches the creator outside the plan.
    function _checkConfig(MigratorParameters memory mp, bytes memory initParams, address token, address vault)
        internal
        view
    {
        if (mp.token != token) revert BadConfig("token");
        if (mp.currency != address(0) && !isQuote[mp.currency]) revert BadConfig("currency must be ETH, USDC or USDT");
        if (mp.recipient != vault) revert BadConfig("recipient");
        if (mp.positionRecipient != liquidityLock) revert BadConfig("positionRecipient");
        if (mp.poolParameters.hook != poolHook) revert BadConfig("hook");
        if (mp.poolParameters.fee != 0x800000) revert BadConfig("fee must be dynamic");

        PositionDefinition[] memory defs = abi.decode(mp.positionDefinitions, (PositionDefinition[]));
        for (uint256 i; i < defs.length; i++) {
            address r = defs[i].overridePositionRecipient;
            if (r != address(0) && r != liquidityLock) revert BadConfig("overridePositionRecipient");
        }
        LiquidityAllocationBracket[] memory brackets =
            abi.decode(mp.lpAllocationSchedule, (LiquidityAllocationBracket[]));
        if (brackets.length == 0) revert BadConfig("lp schedule");
        for (uint256 i; i < brackets.length; i++) {
            if (brackets[i].rate < MIN_LP_RATE || brackets[i].rate > MAX_LP_RATE) revert BadConfig("lp rate");
        }

        AuctionParameters memory ap = abi.decode(initParams, (AuctionParameters));
        if (ap.currency != mp.currency) revert BadConfig("auction currency");
        if (ap.tokensRecipient != vault) revert BadConfig("tokensRecipient");
        if (ap.validationHook != address(this)) revert BadConfig("validationHook");
    }

    function _upfrontBps(MigratorParameters memory mp) internal pure returns (uint16) {
        LiquidityAllocationBracket[] memory brackets =
            abi.decode(mp.lpAllocationSchedule, (LiquidityAllocationBracket[]));
        uint24 lowest = 10_000_000;
        for (uint256 i; i < brackets.length; i++) {
            if (brackets[i].rate < lowest) lowest = brackets[i].rate;
        }
        return uint16(10_000 - uint256(lowest) / 1000);
    }

    // ---------------------------------------------------------------- auction bid check

    /// @notice Most the creator's wallet may bid in an auction, in the auction's currency (ETH or the
    ///         stablecoin): enough for CREATOR_BID_BPS of the auction supply even if everything cleared at the floor price.
    function creatorBidLimit(address auction) public view returns (uint256) {
        IAuctionView a = IAuctionView(auction);
        return (uint256(a.totalSupply()) * CREATOR_BID_BPS / 10_000) * a.floorPrice() >> 96;
    }

    /// @notice Uniswap CCA validation hook: called by the auction on every bid. Caps the creator's own
    ///         wallet (as bidder or as token recipient). Usage is keyed by the calling auction, so a fake
    ///         caller can only change its own counter.
    function validate(uint256, uint128 amount, address owner, address sender, bytes calldata) external {
        address vault = vaultOf[IAuctionView(msg.sender).token()];
        if (vault == address(0)) return;
        address creator = VowVault(payable(vault)).creator();
        if (owner != creator && sender != creator) return;
        uint256 used = creatorBidWei[msg.sender] + amount;
        uint256 max = creatorBidLimit(msg.sender);
        if (used > max) revert CreatorBidCap(used, max);
        creatorBidWei[msg.sender] = used;
    }
}
