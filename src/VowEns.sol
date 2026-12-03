// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// ENSv2 (Ethereum Sepolia) integration for Vowfi, built against the deployment the ENS apps use
// (docs.ens.domains/learn/deployments, contracts-v2 commit 07e55a05).
//
// Every launch gets `<label>.vowfi.eth` with its OWN PermissionedResolver (record roles in this
// resolver version apply per key across all names on a resolver, so one resolver per name keeps
// each vault's permission limited to its own name).
// - The vault alone may write the `vow.*` text records (its live plan and record).
// - The creator alone may write profile records (avatar, description, url, socials).
// - The creator owns the name but holds no registry roles, so cannot point it at another resolver.
// - This contract holds only the admin roles needed to hand out those permissions at creation.
//   It has no code path that writes text records or upgrades a proxy, so nobody (not the creator,
//   not Vowfi) can overwrite what the vault writes.

struct Grant {
    address account;
    uint256 roleBitmap;
}

interface IVerifiableFactory {
    function deployProxy(address implementation, uint256 salt, bytes memory data) external returns (address proxy);
    function predictProxyAddress(address deployer, uint256 salt) external view returns (address proxy);
}

interface IUserRegistryInit {
    function initialize(Grant[] calldata grants) external;
}

interface IPermissionedResolverInit {
    function initialize(Grant[] calldata grants, bytes[] calldata calls) external;
}

interface IStandardRegistryV2 {
    function register(
        string calldata label,
        address owner,
        address registry,
        address resolver,
        uint256 roleBitmap,
        uint64 expiry
    ) external returns (uint256 tokenId);
}

interface IPermissionedResolverV2 {
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata addressBytes) external;
    function grantSetterRoles(bytes calldata setter, address account) external returns (bool);
    function text(bytes32 node, string calldata key) external view returns (string memory);
    function addr(bytes32 node) external view returns (address payable);
}

contract VowEns {
    uint256 internal constant REG_ROLE_REGISTRAR = 1 << 0;
    uint256 internal constant RES_ROLE_SET_ADDRESS = 1 << 0;
    uint256 internal constant RES_ROLE_SET_TEXT = 1 << 4;
    uint256 internal constant RES_ROLE_SET_TEXT_ADMIN = RES_ROLE_SET_TEXT << 128;

    IVerifiableFactory public immutable verifiableFactory;
    address public immutable resolverImpl;
    address public immutable deployer;
    address public immutable registry; // subregistry of vowfi.eth
    bytes32 public immutable parentNode; // namehash("vowfi.eth")
    address public factory;

    string[5] internal VAULT_KEYS = ["vow.token", "vow.vault", "vow.plan", "vow.next", "vow.record"];
    string[5] internal CREATOR_KEYS = ["avatar", "description", "url", "com.twitter", "xyz.farcaster"];

    event NameCreated(
        string label, bytes32 indexed node, address resolver, address indexed creator, address indexed vault, address token
    );

    error OnlyDeployer();
    error OnlyFactory();
    error FactorySet();

    constructor(IVerifiableFactory vf, address userRegistryImpl, address _resolverImpl, uint256 salt) {
        verifiableFactory = vf;
        resolverImpl = _resolverImpl;
        deployer = msg.sender;
        Grant[] memory g = new Grant[](1);
        g[0] = Grant(address(this), REG_ROLE_REGISTRAR);
        registry = vf.deployProxy(userRegistryImpl, salt, abi.encodeCall(IUserRegistryInit.initialize, (g)));
        parentNode = keccak256(abi.encodePacked(keccak256(abi.encodePacked(bytes32(0), keccak256("eth"))), keccak256("vowfi")));
    }

    /// @notice One-time link to the Vowfi factory, the only caller allowed to create names.
    function setFactory(address f) external {
        if (msg.sender != deployer) revert OnlyDeployer();
        if (factory != address(0)) revert FactorySet();
        factory = f;
    }

    function nodeFor(string calldata label) public view returns (bytes32) {
        return keccak256(abi.encodePacked(parentNode, keccak256(bytes(label))));
    }

    function dnsName(string calldata label) public pure returns (bytes memory) {
        return abi.encodePacked(uint8(bytes(label).length), label, uint8(5), "vowfi", uint8(3), "eth", uint8(0));
    }

    function resolverFor(string calldata label) public view returns (address) {
        return verifiableFactory.predictProxyAddress(address(this), uint256(keccak256(bytes(label))));
    }

    function createName(string calldata label, address creator, address vault, address token)
        external
        returns (address resolver)
    {
        if (msg.sender != factory) revert OnlyFactory();
        Grant[] memory g = new Grant[](1);
        g[0] = Grant(address(this), RES_ROLE_SET_TEXT_ADMIN | RES_ROLE_SET_ADDRESS);
        resolver = verifiableFactory.deployProxy(
            resolverImpl,
            uint256(keccak256(bytes(label))),
            abi.encodeCall(IPermissionedResolverInit.initialize, (g, new bytes[](0)))
        );
        bytes memory name = dnsName(label);
        IPermissionedResolverV2 r = IPermissionedResolverV2(resolver);
        r.setAddress(name, 60, abi.encodePacked(vault));
        for (uint256 i; i < VAULT_KEYS.length; i++) {
            r.grantSetterRoles(abi.encodeCall(IPermissionedResolverV2.setText, (name, VAULT_KEYS[i], "")), vault);
        }
        for (uint256 i; i < CREATOR_KEYS.length; i++) {
            r.grantSetterRoles(abi.encodeCall(IPermissionedResolverV2.setText, (name, CREATOR_KEYS[i], "")), creator);
        }
        // The creator owns the name but holds no roles on it.
        IStandardRegistryV2(registry).register(label, creator, address(0), resolver, 0, type(uint64).max);
        emit NameCreated(label, nodeFor(label), resolver, creator, vault, token);
    }
}
