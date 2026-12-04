// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {LapseReactive} from "../../src/LapseReactive.sol";
import {LapseAccount} from "../../src/LapseAccount.sol";

/// @notice Runs LapseReactive against Reactive Lasna's real system contract on a fork: the
/// wildcard subscriptions, cron toggling and callback requests must all be accepted as written.
contract LasnaSystemForkTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    bytes32 constant CALLBACK_REQUEST =
        keccak256("CallbackRequest(uint256,address,address,uint8,bytes)");

    address wallet = makeAddr("wallet");
    address token = makeAddr("token");
    address spender = makeAddr("spender");
    LapseReactive lapse;

    function setUp() public {
        vm.createSelectFork(vm.envOr("LASNA_RPC", string("https://lasna-rpc.rnk.dev/")));
        assertEq(block.chainid, 5318007);
        uint256[] memory chains = new uint256[](2);
        chains[0] = 84532;
        chains[1] = 1301;
        vm.deal(address(this), 10 ether);
        lapse = new LapseReactive{value: 5 ether}(wallet, chains, 120);
    }

    function test_lasna_manualRevokeEmitsCallbackRequest() public {
        vm.recordLogs();
        lapse.lapseNow(84532, token, spender);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == SYSTEM && logs[i].topics[0] == CALLBACK_REQUEST) {
                assertEq(uint256(logs[i].topics[1]), 84532, "destination chain");
                assertEq(address(uint160(uint256(logs[i].topics[2]))), address(lapse), "requester");
                assertEq(address(uint160(uint256(logs[i].topics[3]))), wallet, "recipient");
                found = true;
            }
        }
        assertTrue(found, "CallbackRequest emitted by the system contract");
        assertTrue(lapse.cronOn(), "cron subscribed on the real system contract");
    }

    function test_lasna_reactAsSystem_unlimitedApprovalRequestsCallback() public {
        IReactive.LogRecord memory log;
        log.chainId = 1301;
        log.contractAddress = token;
        log.topic0 = 0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925;
        log.topic1 = uint256(uint160(wallet));
        log.topic2 = uint256(uint160(spender));
        log.data = abi.encode(type(uint256).max);
        log.opCode = 3;

        vm.recordLogs();
        vm.prank(SYSTEM);
        uint256 gasBefore = gasleft();
        lapse.react(log);
        emit log_named_uint("react() gas, unlimited approval", gasBefore - gasleft());

        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 requests;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == SYSTEM && logs[i].topics[0] == CALLBACK_REQUEST) ++requests;
        }
        assertEq(requests, 1);

        // Confirmation arrives, cron is dropped again on the real system contract.
        log.data = abi.encode(uint256(0));
        vm.prank(SYSTEM);
        lapse.react(log);
        assertFalse(lapse.cronOn());
        assertEq(lapse.entries().length, 0);
    }

    function test_lasna_pauseAndResume() public {
        lapse.setActive(false);
        lapse.setActive(true);
        assertTrue(lapse.active());
    }
}
