// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Vm} from "forge-std/Vm.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {LapseAccount} from "../src/LapseAccount.sol";
import {LapseReactive} from "../src/LapseReactive.sol";
import {LapseReactiveTestBase} from "./LapseReactive.t.sol";
import {MockCallbackProxy} from "./utils/Mocks.sol";
import {TestToken} from "./utils/TestTokens.sol";

/// @notice The whole loop in one EVM: real token events feed LapseReactive, its callback
/// requests are delivered by a proxy stand-in into a wallet delegated to LapseAccount through
/// EIP-7702, and the resulting events feed back in until Lapse goes quiet.
contract LapseLoopTest is LapseReactiveTestBase {
    MockCallbackProxy proxy;
    TestToken usdc;
    uint256 walletKey;
    uint256 delivered;

    function setUp() public override {
        (address w, uint256 k) = makeAddrAndKey("loopWallet");
        wallet = w;
        walletKey = k;
        super.setUp();

        proxy = new MockCallbackProxy();
        LapseAccount impl = new LapseAccount(address(proxy));
        vm.signAndAttachDelegation(address(impl), walletKey);
        vm.prank(wallet);
        LapseAccount(payable(wallet)).configure(address(lapse), 0.01 ether);

        usdc = new TestToken("USD Coin", "USDC");
    }

    /// Runs `action` as the wallet on "Base", then relays events both ways until nothing new
    /// happens, the way the network would.
    function walletDoes(bytes memory call) internal {
        vm.recordLogs();
        vm.prank(wallet);
        (bool ok,) = address(usdc).call(call);
        require(ok, "wallet call failed");
        relay();
    }

    function relay() internal {
        for (uint256 round; round < 5; ++round) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].topics.length == 0) continue;
                react(toRecord(BASE, logs[i]));
            }
            // Settled once every requested callback has been delivered and its events relayed.
            if (delivered == sys.callbackCount()) return;
            vm.recordLogs();
            for (uint256 i = delivered; i < sys.callbackCount(); ++i) {
                assertTrue(proxy.deliver(address(lapse), sys.callbackAt(i)), "callback reverted");
            }
            delivered = sys.callbackCount();
        }
        revert("relay did not settle");
    }

    function toRecord(uint256 chainId, Vm.Log memory l)
        internal
        pure
        returns (IReactive.LogRecord memory r)
    {
        r.chainId = chainId;
        r.contractAddress = l.emitter;
        r.opCode = l.topics.length;
        r.topic0 = uint256(l.topics[0]);
        if (l.topics.length > 1) r.topic1 = uint256(l.topics[1]);
        if (l.topics.length > 2) r.topic2 = uint256(l.topics[2]);
        if (l.topics.length > 3) r.topic3 = uint256(l.topics[3]);
        r.data = l.data;
    }

    function test_loop_unlimitedApprovalToStranger_isGoneInOneRound() public {
        walletDoes(abi.encodeCall(TestToken.approve, (spender, type(uint256).max)));

        assertEq(usdc.allowance(wallet, spender), 0, "revoked");
        assertEq(lapse.entries().length, 0, "confirmed and cleared");
        assertFalse(lapse.cronOn(), "idle again");
        assertEq(sys.callbackCount(), 1);
    }

    function test_loop_routerApprovalLapsesAfterTtl() public {
        vm.prank(owner);
        lapse.setSpender(BASE, router, 120);
        walletDoes(abi.encodeCall(TestToken.approve, (router, type(uint256).max)));
        assertEq(usdc.allowance(wallet, router), type(uint256).max, "trusted: left for now");
        assertTrue(lapse.cronOn());

        // The router uses part of it.
        usdc.mint(wallet, 100e18);
        vm.prank(router);
        usdc.transferFrom(wallet, router, 40e18);

        vm.warp(block.timestamp + 119);
        vm.recordLogs();
        tick();
        relay();
        assertEq(usdc.allowance(wallet, router), type(uint256).max, "not yet");

        vm.warp(block.timestamp + 1);
        vm.recordLogs();
        tick();
        relay();
        assertEq(usdc.allowance(wallet, router), 0, "lapsed at deadline");
        assertEq(usdc.balanceOf(wallet), 60e18, "funds untouched");
        assertFalse(lapse.cronOn());
    }

    function test_loop_ownerRevokedFirst_lapseStandsDown() public {
        walletDoes(abi.encodeCall(TestToken.approve, (router, 50e18)));
        walletDoes(abi.encodeCall(TestToken.approve, (router, 0)));
        vm.warp(block.timestamp + 1 days);
        vm.recordLogs();
        tick();
        relay();
        assertEq(sys.callbackCount(), 0, "nothing left to revoke");
        assertFalse(lapse.cronOn());
    }

    function test_loop_staleRequestAcknowledgedBySkip() public {
        // Lapse asks, but the owner zeroes the allowance before the callback lands.
        walletDoes(abi.encodeCall(TestToken.approve, (router, 50e18)));
        vm.warp(block.timestamp + TTL);
        tick();
        vm.prank(wallet);
        usdc.approve(router, 0); // not relayed: Reactive hasn't seen it yet
        vm.recordLogs();
        assertTrue(proxy.deliver(address(lapse), sys.callbackAt(0)));
        delivered = 1;
        relay(); // relays LapseSkipped(AlreadyZero)
        assertEq(lapse.entries().length, 0);
        assertFalse(lapse.cronOn());
    }

    function test_loop_panicButtonRevokesTrustedApprovals() public {
        uint64 never = lapse.NEVER();
        vm.prank(owner);
        lapse.setSpender(BASE, router, never);
        walletDoes(abi.encodeCall(TestToken.approve, (router, type(uint256).max)));
        assertEq(usdc.allowance(wallet, router), type(uint256).max);

        vm.recordLogs();
        vm.prank(owner);
        lapse.lapseAll(0);
        relay();
        assertEq(usdc.allowance(wallet, router), 0);
        assertEq(lapse.entries().length, 0);
    }
}
