// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";

struct Grant {
    address account;
    uint256 roleBitmap;
}

interface IVF {
    function deployProxy(address implementation, uint256 salt, bytes memory data) external returns (address proxy);
    function predictProxyAddress(address deployer, uint256 salt) external view returns (address proxy);
}

interface IResolverInit {
    function initialize(Grant[] calldata grants, bytes[] calldata calls) external;
}

interface IResolver {
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata addressBytes) external;
}

interface IEthRegistry {
    function setResolver(uint256 anyId, address resolver) external;
}

/// Makes vowfi.eth the name of the Vowfi agent: gives it its own ENSv2 PermissionedResolver and writes
/// the agent records an AI agent needs to find and verify Vowfi (ENSIP-26 agent keys plus contract
/// addresses). Token names (<label>.vowfi.eth) are untouched: they keep their own vault-written resolvers.
/// The deployer keeps the right to update these records (disclosed in the README); it cannot touch vaults.
///   forge script script/AgentRecords.s.sol --rpc-url sepolia --broadcast --private-key ...
/// Re-running updates the records on the same resolver.
contract AgentRecords is Script {
    address constant VERIFIABLE_FACTORY = 0xDa70306C98E97eCe36F997a21368e53298572991;
    address constant RESOLVER_IMPL = 0x115eb53F0c60696633855F90b138178Fb40b2b2C;
    address constant ETH_REGISTRY = 0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4;
    uint256 constant ROLE_SET_ADDRESS = 1 << 0;
    uint256 constant ROLE_SET_TEXT = 1 << 4;
    uint256 constant SALT = uint256(keccak256("vowfi.eth agent resolver v1"));

    function run() external {
        string memory file = vm.envOr("DEPLOYMENTS_FILE", string("deployments/sepolia.json"));
        string memory json = vm.readFile(file);
        address factory = vm.parseJsonAddress(json, ".factory");
        address hook = vm.parseJsonAddress(json, ".poolHook");
        address lock = vm.parseJsonAddress(json, ".liquidityLock");
        address ens = vm.parseJsonAddress(json, ".ens");
        address treasury = vm.parseJsonAddress(json, ".treasury");
        string memory site = vm.envOr("SITE_URL", string("https://vowfi-five.vercel.app"));
        bytes memory name = abi.encodePacked(uint8(5), "vowfi", uint8(3), "eth", uint8(0));

        vm.startBroadcast();
        IVF vf = IVF(VERIFIABLE_FACTORY);
        address resolver = vf.predictProxyAddress(msg.sender, SALT);
        if (resolver.code.length == 0) {
            Grant[] memory g = new Grant[](1);
            g[0] = Grant(msg.sender, ROLE_SET_TEXT | ROLE_SET_ADDRESS);
            resolver = vf.deployProxy(RESOLVER_IMPL, SALT, abi.encodeCall(IResolverInit.initialize, (g, new bytes[](0))));
        }
        IResolver r = IResolver(resolver);
        // Paying Vowfi means paying its treasury, so that is the name's address.
        r.setAddress(name, 60, abi.encodePacked(treasury));
        r.setText(name, "description", "Vowfi: creator tokens with an enforced selling plan, launched on Uniswap. Pre-trade safety checks for AI agents.");
        r.setText(name, "url", site);
        r.setText(
            name,
            "agent-context",
            string.concat(
                "Vowfi verifier agent (Ethereum Sepolia). Give it a token address or a <label>.vowfi.eth name. ",
                "Tool check_token returns verdict pass, caution or fail with reason codes (not_vowfi, not_genuine, launch_failed, plan_too_loose, sale_window, ...). ",
                "Tool prepare_buy re-checks, quotes the token's Uniswap v4 pool on V4Quoter and returns a Universal Router transaction to sign. ",
                "Do not trust ENS text alone: a token is genuine only if vow.factory's vaultOf(token) equals the addr record of its name. ",
                "Docs: ", site, "/llms.txt"
            )
        );
        r.setText(name, "agent-endpoint[mcp]", string.concat(site, "/api/mcp"));
        r.setText(name, "agent-endpoint[web]", string.concat(site, "/agents"));
        r.setText(name, "vow.check", string.concat(site, "/api/check/{token}"));
        r.setText(name, "vow.factory", vm.toString(factory));
        r.setText(name, "vow.hook", vm.toString(hook));
        r.setText(name, "vow.lock", vm.toString(lock));
        r.setText(name, "vow.ens", vm.toString(ens));
        r.setText(name, "vow.chain", "11155111");
        r.setText(name, "vow.version", "8");
        IEthRegistry(ETH_REGISTRY).setResolver(uint256(keccak256("vowfi")), resolver);
        vm.stopBroadcast();
        console.log("vowfi.eth resolver", resolver);
    }
}
