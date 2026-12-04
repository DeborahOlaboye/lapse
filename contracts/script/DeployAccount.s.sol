// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Script, console} from "forge-std/Script.sol";
import {LapseAccount} from "../src/LapseAccount.sol";
import {Chains} from "./Chains.sol";

/// @notice Deploys the LapseAccount delegate on a destination chain. One deployment per chain
/// serves every wallet there; each wallet points its EIP-7702 delegation at it.
/// forge script script/DeployAccount.s.sol --rpc-url base_sepolia --broadcast
contract DeployAccount is Script {
    function run() external returns (LapseAccount account) {
        address proxy = Chains.callbackProxy(block.chainid);
        vm.startBroadcast(vm.envUint("DEPLOYER_KEY"));
        account = new LapseAccount(proxy);
        vm.stopBroadcast();

        string memory path = string.concat("deployments/", vm.toString(block.chainid), ".json");
        string memory json = vm.serializeAddress("account", "LapseAccount", address(account));
        json = vm.serializeAddress("account", "callbackProxy", proxy);
        vm.writeJson(json, path);
        console.log("LapseAccount", address(account), "on chain", block.chainid);
    }
}
