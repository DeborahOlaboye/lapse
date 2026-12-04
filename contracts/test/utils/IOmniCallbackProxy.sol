// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";

/// @notice The parts of Reactive Network's Omni callback proxy that tests and scripts touch.
interface IOmniCallbackProxy {
    function deliverCallback(ISystemContract.CallbackVersion version_, bytes memory config_) external;
    function depositTo(address contract_) external payable;
    function debt(address contract_) external view returns (uint256);
    function reserves(address contract_) external view returns (uint256);
}
