// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Script, console} from "forge-std/Script.sol";
import {LapseReactive} from "../src/LapseReactive.sol";
import {Chains} from "./Chains.sol";

/// @notice Deploys LapseReactive on Reactive Network for one wallet, watching Base Sepolia and
/// Unichain Sepolia, and funds it with lREACT for its reactive transactions.
/// forge script script/DeployReactive.s.sol --rpc-url lasna --broadcast
contract DeployReactive is Script {
    function run() external returns (LapseReactive lapse) {
        require(block.chainid == Chains.LASNA || block.chainid == 1597, "deploy on Reactive Network");
        address wallet = vm.addr(vm.envUint("WALLET_KEY"));
        uint64 ttl = uint64(vm.envUint("DEFAULT_TTL"));
        uint256 funding = vm.envUint("REACTIVE_FUNDING") * 1 ether;

        uint256[] memory chains = new uint256[](2);
        chains[0] = Chains.BASE_SEPOLIA;
        chains[1] = Chains.UNICHAIN_SEPOLIA;

        uint256 fromBlock = vm.getBlockNumber();
        vm.startBroadcast(vm.envUint("DEPLOYER_KEY"));
        lapse = new LapseReactive{value: funding}(wallet, chains, ttl);
        vm.stopBroadcast();

        string memory path = string.concat("deployments/", vm.toString(block.chainid), ".json");
        string memory json = vm.serializeAddress("reactive", "LapseReactive", address(lapse));
        json = vm.serializeAddress("reactive", "wallet", wallet);
        json = vm.serializeUint("reactive", "fromBlock", fromBlock);
        json = vm.serializeUint("reactive", "defaultTtl", ttl);
        vm.writeJson(json, path);
        console.log("LapseReactive", address(lapse), "for wallet", wallet);
    }
}
