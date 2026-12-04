// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractPayer} from "@reactive/src/base/AbstractPayer.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {LapseReactive} from "../src/LapseReactive.sol";
import {LapseAccount} from "../src/LapseAccount.sol";
import {MockSystem} from "./utils/Mocks.sol";

contract LapseReactiveTestBase is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address constant CRON_SOURCE = 0x0000000000000000000000000000000000fffFfF;
    uint256 constant APPROVAL = 0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925;
    uint256 constant CRON10 = 0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687;
    uint256 constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    uint256 constant BASE = 84532;
    uint256 constant UNICHAIN = 1301;
    uint256 constant LASNA = 5318007;
    uint64 constant TTL = 600;

    MockSystem sys;
    LapseReactive lapse;
    address owner = makeAddr("owner");
    address wallet = makeAddr("wallet");
    address token = makeAddr("token");
    address token2 = makeAddr("token2");
    address spender = makeAddr("spender");
    address router = makeAddr("router");

    function setUp() public virtual {
        vm.chainId(LASNA);
        vm.warp(1_800_000_000);
        deployCodeTo("Mocks.sol:MockSystem", SYSTEM);
        sys = MockSystem(payable(SYSTEM));
        uint256[] memory chains = new uint256[](2);
        chains[0] = BASE;
        chains[1] = UNICHAIN;
        vm.prank(owner);
        lapse = new LapseReactive(wallet, chains, TTL);
    }

    // --- Log builders ------------------------------------------------------------------------

    function approvalLog(uint256 chainId, address tkn, address owner_, address spender_, uint256 amount)
        internal
        pure
        returns (IReactive.LogRecord memory log)
    {
        log.chainId = chainId;
        log.contractAddress = tkn;
        log.topic0 = APPROVAL;
        log.topic1 = uint256(uint160(owner_));
        log.topic2 = uint256(uint160(spender_));
        log.data = abi.encode(amount);
        log.opCode = 3;
        log.txHash = uint256(txOf(chainId, tkn, spender_, amount));
    }

    /// The origin transaction hash the approval logs above carry.
    function txOf(uint256 chainId, address tkn, address spender_, uint256 amount)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode("tx", chainId, tkn, spender_, amount));
    }

    function cronLog() internal view returns (IReactive.LogRecord memory log) {
        log.chainId = LASNA;
        log.contractAddress = CRON_SOURCE;
        log.topic0 = CRON10;
        log.data = abi.encode(block.number);
        log.opCode = 1;
    }

    function skippedLog(
        uint256 chainId,
        address emitter,
        address tkn,
        address spender_,
        LapseAccount.Skip reason
    ) internal pure returns (IReactive.LogRecord memory log) {
        log.chainId = chainId;
        log.contractAddress = emitter;
        log.topic0 = uint256(LapseAccount.LapseSkipped.selector);
        log.topic1 = uint256(uint160(tkn));
        log.topic2 = uint256(uint160(spender_));
        log.data = abi.encode(uint8(reason));
        log.opCode = 3;
        log.txHash = uint256(keccak256(abi.encode("skip", chainId, tkn, spender_)));
    }

    function react(IReactive.LogRecord memory log) internal {
        vm.prank(SYSTEM);
        lapse.react(log);
    }

    function approve(uint256 chainId, address tkn, address spender_, uint256 amount) internal {
        react(approvalLog(chainId, tkn, wallet, spender_, amount));
    }

    function tick() internal {
        react(cronLog());
    }

    function cronSubscribed() internal view returns (bool) {
        return sys.hasSub(LASNA, CRON_SOURCE, CRON10, IGNORE, IGNORE, IGNORE);
    }

    function lastCallback() internal view returns (ISystemContract.CallbackConfiguration_V_1_0 memory) {
        return sys.callbackAt(sys.callbackCount() - 1);
    }

    function assertRevokeRequested(
        ISystemContract.CallbackConfiguration_V_1_0 memory cb,
        uint256 chainId,
        address tkn,
        address spender_
    ) internal view {
        assertEq(cb.chainId, chainId, "callback chain");
        assertEq(cb.recipient, wallet, "callback recipient");
        assertEq(cb.gasLimit, lapse.CALLBACK_GAS(), "callback gas");
        assertEq(
            cb.payload, abi.encodeCall(LapseAccount.lapse, (address(0), tkn, spender_)), "callback payload"
        );
    }
}

contract LapseReactiveSubscriptionTest is LapseReactiveTestBase {
    function test_constructor_watchesApprovalsOnAnyTokenPerChain() public view {
        uint256 w = uint256(uint160(wallet));
        uint256 skipped = uint256(LapseAccount.LapseSkipped.selector);
        assertTrue(sys.hasSub(BASE, address(0), APPROVAL, w, IGNORE, IGNORE));
        assertTrue(sys.hasSub(UNICHAIN, address(0), APPROVAL, w, IGNORE, IGNORE));
        assertTrue(sys.hasSub(BASE, wallet, skipped, IGNORE, IGNORE, IGNORE));
        assertTrue(sys.hasSub(UNICHAIN, wallet, skipped, IGNORE, IGNORE, IGNORE));
        assertEq(sys.subCount(), 4);
        assertFalse(lapse.cronOn());
        assertEq(lapse.owner(), owner);
        assertEq(lapse.wallet(), wallet);
    }

    function test_constructor_rejectsBadTtl() public {
        uint256[] memory chains = new uint256[](0);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.BadTtl.selector, uint64(0)));
        new LapseReactive(wallet, chains, 0);
    }

    function test_skippedTopicMatchesAccountEvent() public pure {
        assertEq(LapseAccount.LapseSkipped.selector, keccak256("LapseSkipped(address,address,uint8)"));
    }

    function test_react_onlySystem() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        lapse.react(approvalLog(BASE, token, wallet, spender, 1));
    }

    function test_setActive_dropsAndRestoresEverySubscription() public {
        approve(BASE, token, spender, 1 ether);
        assertTrue(cronSubscribed());

        vm.prank(owner);
        lapse.setActive(false);
        assertEq(sys.subCount(), 0);
        assertFalse(lapse.cronOn());
        assertEq(sys.strayUnsubscribes(), 0);

        vm.prank(owner);
        lapse.setActive(true);
        assertEq(sys.subCount(), 5);
        assertTrue(cronSubscribed());
    }

    function test_watchAndUnwatchChain() public {
        uint256 sepolia = 11155111;
        vm.prank(owner);
        lapse.watchChain(sepolia);
        assertTrue(sys.hasSub(sepolia, address(0), APPROVAL, uint256(uint160(wallet)), IGNORE, IGNORE));
        assertEq(lapse.chains().length, 3);

        vm.prank(owner);
        lapse.unwatchChain(sepolia);
        assertFalse(sys.hasSub(sepolia, address(0), APPROVAL, uint256(uint160(wallet)), IGNORE, IGNORE));
        assertEq(lapse.chains().length, 2);
        assertEq(sys.strayUnsubscribes(), 0);

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.AlreadyWatching.selector, BASE));
        lapse.watchChain(BASE);
    }
}

contract LapseReactiveApprovalTest is LapseReactiveTestBase {
    function test_finiteApproval_getsDefaultDeadline() public {
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.Tracked(
            BASE,
            token,
            spender,
            100 ether,
            uint64(block.timestamp) + TTL,
            txOf(BASE, token, spender, 100 ether)
        );
        approve(BASE, token, spender, 100 ether);

        LapseReactive.Entry memory e = lapse.entry(BASE, token, spender);
        assertEq(e.expiresAt, block.timestamp + TTL);
        assertEq(e.sentAt, 0);
        assertEq(sys.callbackCount(), 0);
        assertTrue(cronSubscribed(), "clock starts");
    }

    function test_unlimitedApprovalToUnknownSpender_revokedAtOnce() public {
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.LapseRequested(BASE, token, spender, LapseReactive.Reason.Unlimited, 1);
        approve(BASE, token, spender, type(uint256).max);

        assertEq(sys.callbackCount(), 1);
        assertRevokeRequested(lastCallback(), BASE, token, spender);
        assertEq(lapse.entry(BASE, token, spender).sentAt, block.timestamp);
        assertTrue(cronSubscribed(), "awaiting confirmation");
    }

    function test_permit2StyleMaximum_alsoCountsAsUnlimited() public {
        approve(UNICHAIN, token, spender, type(uint160).max);
        assertEq(sys.callbackCount(), 1);
        assertRevokeRequested(lastCallback(), UNICHAIN, token, spender);
    }

    function test_trustedSpenderWithoutDeadline_isLeftAlone() public {
        uint64 never = lapse.NEVER();
        vm.prank(owner);
        lapse.setSpender(BASE, router, never);
        approve(BASE, token, router, type(uint256).max);

        assertEq(sys.callbackCount(), 0);
        assertEq(lapse.entry(BASE, token, router).expiresAt, lapse.NEVER());
        assertFalse(cronSubscribed(), "nothing to count down");
    }

    function test_trustedSpenderWithDeadline_usesItsTtl() public {
        vm.prank(owner);
        lapse.setSpender(BASE, router, 1 hours);
        approve(BASE, token, router, type(uint256).max);

        assertEq(sys.callbackCount(), 0, "trusted: not instant");
        assertEq(lapse.entry(BASE, token, router).expiresAt, block.timestamp + 1 hours);
    }

    function test_trustIsPerChain() public {
        uint64 never = lapse.NEVER();
        vm.prank(owner);
        lapse.setSpender(BASE, router, never);
        approve(UNICHAIN, token, router, type(uint256).max);
        assertEq(sys.callbackCount(), 1, "same router on another chain is unknown");
    }

    function test_zeroApproval_clearsAndStopsClock() public {
        approve(BASE, token, spender, 1 ether);
        assertTrue(cronSubscribed());

        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.Cleared(BASE, token, spender, txOf(BASE, token, spender, 0));
        approve(BASE, token, spender, 0);

        assertEq(lapse.entries().length, 0);
        assertFalse(cronSubscribed());
        assertEq(sys.strayUnsubscribes(), 0);
    }

    function test_reapproval_restartsClock() public {
        approve(BASE, token, spender, 1 ether);
        vm.warp(block.timestamp + 300);
        approve(BASE, token, spender, 2 ether);
        assertEq(lapse.entry(BASE, token, spender).expiresAt, block.timestamp + TTL);
        assertEq(lapse.entries().length, 1);
    }

    function test_ignoresErc721Approvals() public {
        IReactive.LogRecord memory log = approvalLog(BASE, token, wallet, spender, 0);
        log.opCode = 4;
        log.topic3 = 7;
        log.data = "";
        react(log);
        assertEq(lapse.entries().length, 0);
    }

    function test_ignoresOtherOwnersUnwatchedChainsAndOddData() public {
        react(approvalLog(BASE, token, makeAddr("someoneElse"), spender, 1 ether));
        react(approvalLog(11155111, token, wallet, spender, 1 ether));
        IReactive.LogRecord memory odd = approvalLog(BASE, token, wallet, spender, 1 ether);
        odd.data = abi.encode(uint256(1), uint256(2));
        react(odd);
        assertEq(lapse.entries().length, 0);
        assertEq(sys.callbackCount(), 0);
    }

    function test_trackingCapped() public {
        uint256 max = lapse.MAX_ENTRIES();
        for (uint256 i; i < max; ++i) {
            approve(BASE, address(uint160(0x1000 + i)), spender, 1);
        }
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.TrackingFull(BASE, token, spender);
        approve(BASE, token, spender, 1);
        assertEq(lapse.entries().length, max);
    }

    function testFuzz_classification(uint256 amount, bool trusted) public {
        vm.assume(amount != 0);
        if (trusted) {
            vm.prank(owner);
            lapse.setSpender(BASE, spender, 1 days);
        }
        approve(BASE, token, spender, amount);
        bool instant = !trusted && amount >= type(uint160).max;
        assertEq(sys.callbackCount(), instant ? 1 : 0);
        uint64 expected =
            instant ? uint64(block.timestamp) : uint64(block.timestamp) + (trusted ? 1 days : TTL);
        assertEq(lapse.entry(BASE, token, spender).expiresAt, expected);
    }
}

contract LapseReactiveClockTest is LapseReactiveTestBase {
    function test_tick_beforeDeadline_doesNothing() public {
        approve(BASE, token, spender, 1 ether);
        vm.warp(block.timestamp + TTL - 1);
        tick();
        assertEq(sys.callbackCount(), 0);
    }

    function test_tick_afterDeadline_revokes() public {
        approve(BASE, token, spender, 1 ether);
        vm.warp(block.timestamp + TTL);
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.LapseRequested(BASE, token, spender, LapseReactive.Reason.Expired, 1);
        tick();
        assertEq(sys.callbackCount(), 1);
        assertRevokeRequested(lastCallback(), BASE, token, spender);

        tick();
        assertEq(sys.callbackCount(), 1, "no duplicate while awaiting confirmation");
    }

    function test_unconfirmedRevoke_retriedThenAbandoned() public {
        approve(BASE, token, spender, type(uint256).max); // attempt 1
        uint64 retry = lapse.RETRY_AFTER();

        vm.warp(block.timestamp + retry - 1);
        tick();
        assertEq(sys.callbackCount(), 1);

        vm.warp(block.timestamp + 1);
        tick(); // attempt 2
        assertEq(sys.callbackCount(), 2);
        vm.warp(block.timestamp + retry);
        tick(); // attempt 3
        assertEq(sys.callbackCount(), 3);
        assertEq(lapse.entry(BASE, token, spender).attempts, 3);

        vm.warp(block.timestamp + retry);
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.GaveUp(BASE, token, spender);
        tick();
        assertEq(sys.callbackCount(), 3);
        assertEq(lapse.entries().length, 0);
        assertFalse(cronSubscribed());
    }

    function test_revokeConfirmedByZeroApproval_stopsRetries() public {
        approve(BASE, token, spender, type(uint256).max);
        approve(BASE, token, spender, 0); // the wallet's approve(spender, 0) landing
        vm.warp(block.timestamp + 1 days);
        tick();
        assertEq(sys.callbackCount(), 1);
        assertFalse(cronSubscribed());
    }

    function test_skippedAcknowledgement_clears() public {
        approve(BASE, token, spender, type(uint256).max);
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.Cleared(BASE, token, spender, keccak256(abi.encode("skip", BASE, token, spender)));
        react(skippedLog(BASE, wallet, token, spender, LapseAccount.Skip.AlreadyZero));
        assertEq(lapse.entries().length, 0);
        assertFalse(cronSubscribed());
    }

    function test_skippedFromAnotherAddress_ignored() public {
        approve(BASE, token, spender, type(uint256).max);
        react(skippedLog(BASE, makeAddr("impostor"), token, spender, LapseAccount.Skip.AlreadyZero));
        assertEq(lapse.entries().length, 1);
    }

    function test_tick_sendsAtMostEightPerTick() public {
        for (uint256 i; i < 10; ++i) {
            approve(BASE, address(uint160(0x2000 + i)), spender, 1);
        }
        vm.warp(block.timestamp + TTL);
        tick();
        assertEq(sys.callbackCount(), 8);
        tick();
        assertEq(sys.callbackCount(), 10);
    }

    function test_tick_handlesRemovalWhileWalking() public {
        // Three approvals at their third attempt get abandoned in the same tick.
        address[3] memory tokens = [address(0xA1), address(0xA2), address(0xA3)];
        for (uint256 i; i < 3; ++i) {
            approve(BASE, tokens[i], spender, type(uint256).max);
        }
        for (uint256 r; r < 2; ++r) {
            vm.warp(block.timestamp + lapse.RETRY_AFTER());
            tick();
        }
        approve(UNICHAIN, token, spender, 1); // counting down, must survive the sweep
        vm.warp(block.timestamp + lapse.RETRY_AFTER());
        tick();
        LapseReactive.Entry[] memory left = lapse.entries();
        assertEq(left.length, 1);
        assertEq(left[0].token, token);
    }
}

contract LapseReactiveOwnerTest is LapseReactiveTestBase {
    function test_ownerOnly() public {
        bytes memory err = abi.encodeWithSelector(LapseReactive.NotOwner.selector, address(this));
        vm.expectRevert(err);
        lapse.setSpender(BASE, router, 1);
        vm.expectRevert(err);
        lapse.setDefaultTtl(1);
        vm.expectRevert(err);
        lapse.setInstantThreshold(1);
        vm.expectRevert(err);
        lapse.lapseNow(BASE, token, spender);
        vm.expectRevert(err);
        lapse.lapseAll(0);
        vm.expectRevert(err);
        lapse.forget(BASE, token, spender);
        vm.expectRevert(err);
        lapse.extend(BASE, token, spender, 1);
        vm.expectRevert(err);
        lapse.setActive(false);
        vm.expectRevert(err);
        lapse.watchChain(1);
        vm.expectRevert(err);
        lapse.withdraw(payable(address(this)), 0);
    }

    function test_lapseNow_revokesUntrackedApproval() public {
        vm.prank(owner);
        lapse.lapseNow(UNICHAIN, token, router);
        assertEq(sys.callbackCount(), 1);
        assertRevokeRequested(lastCallback(), UNICHAIN, token, router);
        assertTrue(cronSubscribed(), "awaiting confirmation");
    }

    function test_lapseNow_rejectsUnwatchedChain() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.NotWatching.selector, uint256(1)));
        lapse.lapseNow(1, token, router);
    }

    function test_lapseAll_revokesTrustedToo() public {
        vm.startPrank(owner);
        lapse.setSpender(BASE, router, lapse.NEVER());
        lapse.setSpender(UNICHAIN, router, lapse.NEVER());
        vm.stopPrank();
        approve(BASE, token, router, type(uint256).max);
        approve(BASE, token2, spender, 1 ether);
        approve(UNICHAIN, token, router, type(uint256).max);

        vm.prank(owner);
        lapse.lapseAll(BASE);
        assertEq(sys.callbackCount(), 2);

        vm.prank(owner);
        lapse.lapseAll(0);
        assertEq(sys.callbackCount(), 5);
    }

    function test_forget_stopsTrackingWithoutRevoking() public {
        approve(BASE, token, spender, 1 ether);
        vm.prank(owner);
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.Cleared(BASE, token, spender, bytes32(0));
        lapse.forget(BASE, token, spender);
        assertEq(lapse.entries().length, 0);
        assertEq(sys.callbackCount(), 0);
        assertFalse(cronSubscribed());

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.NotTracked.selector, BASE, token, spender));
        lapse.forget(BASE, token, spender);
    }

    function test_settersValidate() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.BadTtl.selector, uint64(0)));
        lapse.setDefaultTtl(0);
        uint64 tooLong = lapse.MAX_TTL() + 1;
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.BadTtl.selector, tooLong));
        lapse.setSpender(BASE, router, tooLong);

        lapse.setDefaultTtl(60);
        lapse.setInstantThreshold(1000);
        vm.stopPrank();
        assertEq(lapse.defaultTtl(), 60);

        approve(BASE, token, spender, 1000);
        assertEq(sys.callbackCount(), 1, "new threshold applies");
    }

    function test_thresholdZero_turnsInstantRevokesOff() public {
        vm.prank(owner);
        lapse.setInstantThreshold(0);
        approve(BASE, token, spender, type(uint256).max);
        assertEq(sys.callbackCount(), 0, "no instant revoke");
        assertEq(lapse.entry(BASE, token, spender).expiresAt, block.timestamp + TTL, "waits for its deadline");

        vm.warp(block.timestamp + TTL);
        tick();
        assertEq(sys.callbackCount(), 1, "still lapses at the deadline");
    }

    function test_extend_pushesDeadlineBack() public {
        approve(BASE, token, spender, 1 ether);
        uint64 deadline = uint64(block.timestamp) + TTL;

        vm.prank(owner);
        vm.expectEmit(true, true, true, true, address(lapse));
        emit LapseReactive.Extended(BASE, token, spender, deadline + 1 days);
        lapse.extend(BASE, token, spender, 1 days);
        assertEq(lapse.entry(BASE, token, spender).expiresAt, deadline + 1 days);

        vm.warp(deadline);
        tick();
        assertEq(sys.callbackCount(), 0, "old deadline no longer applies");
        vm.warp(deadline + 1 days);
        tick();
        assertEq(sys.callbackCount(), 1);
    }

    function test_extend_afterDeadline_countsFromNow() public {
        approve(BASE, token, spender, 1 ether);
        vm.warp(block.timestamp + TTL + 5); // deadline passed, no tick yet
        vm.prank(owner);
        lapse.extend(BASE, token, spender, 1 hours);
        assertEq(lapse.entry(BASE, token, spender).expiresAt, block.timestamp + 1 hours);
    }

    function test_extend_rejects() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.NotTracked.selector, BASE, token, spender));
        lapse.extend(BASE, token, spender, 1 days);

        lapse.setSpender(BASE, router, lapse.NEVER());
        vm.stopPrank();
        approve(BASE, token, router, 1 ether); // trusted, no deadline
        approve(BASE, token2, spender, type(uint256).max); // revoke in flight
        approve(UNICHAIN, token, spender, 1 ether); // counting down

        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.NotCountingDown.selector, BASE, token, router));
        lapse.extend(BASE, token, router, 1 days);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.NotCountingDown.selector, BASE, token2, spender));
        lapse.extend(BASE, token2, spender, 1 days);
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.BadTtl.selector, uint64(0)));
        lapse.extend(UNICHAIN, token, spender, 0);
        uint64 max = lapse.MAX_TTL();
        vm.expectRevert(abi.encodeWithSelector(LapseReactive.BadTtl.selector, max));
        lapse.extend(UNICHAIN, token, spender, max);
        vm.stopPrank();
    }

    function test_withdrawAndFunding() public {
        vm.deal(address(lapse), 2 ether);
        address payable to = payable(makeAddr("to"));
        vm.prank(owner);
        lapse.withdraw(to, 1 ether);
        assertEq(to.balance, 1 ether);
        lapse.coverDebt(); // nothing owed to the mock system: no-op
        assertEq(address(lapse).balance, 1 ether);
    }
}
