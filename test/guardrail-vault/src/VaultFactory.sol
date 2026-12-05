// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {GuardedVault} from "./GuardedVault.sol";

/// @title VaultFactory
/// @notice The website's "Create" button calls create(): the caller (the user's MetaMask) becomes the
/// vault owner, and any HBAR sent along is forwarded to the agent to pay its gas.
contract VaultFactory {
    address public immutable router;
    address public immutable whbar;
    address public immutable usdc;

    mapping(address owner => address[]) public vaultsOf;

    event VaultCreated(address indexed owner, address indexed agent, address vault);

    constructor(address router_, address whbar_, address usdc_) {
        router = router_;
        whbar = whbar_;
        usdc = usdc_;
    }

    /// @param limits [maxTradeHbar (tinybars), dailyCapHbar (tinybars), maxTradeUsdc (6 dp), dailyCapUsdc (6 dp)]
    function create(address agent, uint256[4] calldata limits, uint16 maxSlippageBps)
        external
        payable
        returns (GuardedVault vault)
    {
        vault = new GuardedVault(msg.sender, agent, router, whbar, usdc, limits, maxSlippageBps);
        vault.associateUsdc();
        vaultsOf[msg.sender].push(address(vault));
        if (msg.value > 0) {
            (bool ok,) = payable(agent).call{value: msg.value}("");
            require(ok, "gas top-up failed");
        }
        emit VaultCreated(msg.sender, agent, address(vault));
    }

    function vaultCount(address owner) external view returns (uint256) {
        return vaultsOf[owner].length;
    }
}
