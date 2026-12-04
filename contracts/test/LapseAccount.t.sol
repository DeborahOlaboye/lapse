// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {LapseAccount} from "../src/LapseAccount.sol";
import {TestToken, NoReturnToken, RevertingToken} from "./utils/TestTokens.sol";
import {StipendSender} from "./utils/Mocks.sol";

contract LapseAccountTest is Test {
    LapseAccount impl;
    address proxy = makeAddr("callbackProxy");
    address reactive = makeAddr("lapseReactive");
    address spender = makeAddr("spender");
    address wallet;
    uint256 walletKey;
    TestToken token;

    function setUp() public {
        impl = new LapseAccount(proxy);
        (wallet, walletKey) = makeAddrAndKey("wallet");
        vm.signAndAttachDelegation(address(impl), walletKey);
        vm.prank(wallet);
        account().configure(reactive, 0.01 ether);

        token = new TestToken("Demo", "DEMO");
        vm.prank(wallet);
        token.approve(spender, type(uint256).max);
    }

    function account() internal view returns (LapseAccount) {
        return LapseAccount(payable(wallet));
    }

    // --- Delegation and configuration --------------------------------------------------------

    function test_walletCarriesDelegationDesignator() public view {
        assertEq(wallet.code, abi.encodePacked(hex"ef0100", address(impl)));
    }

    function test_configure_storesInNamespacedSlot() public view {
        (address r, uint96 cap, bool paused) = account().config();
        assertEq(r, reactive);
        assertEq(cap, 0.01 ether);
        assertFalse(paused);
        bytes32 raw = vm.load(wallet, 0x668bd3a60f5f3537d90e3829550cd6265d18792bc4cd25f29640f056b3b24300);
        assertEq(address(uint160(uint256(raw))), reactive);
        // Nothing written to slot 0, where another delegate's state would usually live.
        assertEq(vm.load(wallet, bytes32(0)), bytes32(0));
    }

    function test_configure_onlyWalletItself() public {
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.NotSelf.selector, proxy));
        vm.prank(proxy);
        account().configure(proxy, 1 ether);

        address stranger = makeAddr("stranger");
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.NotSelf.selector, stranger));
        vm.prank(stranger);
        account().setPaused(true);
    }

    function test_implementationItselfCannotBeConfiguredByOthers() public {
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.NotSelf.selector, address(this)));
        impl.configure(address(this), 1 ether);
    }

    // --- lapse() -----------------------------------------------------------------------------

    function test_lapse_revokesAllowance() public {
        vm.expectEmit(true, true, false, true, wallet);
        emit LapseAccount.Lapsed(address(token), spender, type(uint256).max);
        vm.prank(proxy);
        account().lapse(reactive, address(token), spender);
        assertEq(token.allowance(wallet, spender), 0);
    }

    function test_lapse_onlyCallbackProxy() public {
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.NotCallbackProxy.selector, reactive));
        vm.prank(reactive);
        account().lapse(reactive, address(token), spender);
    }

    function test_lapse_rejectsOtherReactiveContracts(address sender) public {
        vm.assume(sender != reactive);
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.NotLapseReactive.selector, sender));
        vm.prank(proxy);
        account().lapse(sender, address(token), spender);
        assertEq(token.allowance(wallet, spender), type(uint256).max);
    }

    function test_lapse_unconfiguredWalletRejectsEveryone() public {
        (address other, uint256 otherKey) = makeAddrAndKey("other");
        vm.signAndAttachDelegation(address(impl), otherKey);
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.NotLapseReactive.selector, address(0)));
        vm.prank(proxy);
        LapseAccount(payable(other)).lapse(address(0), address(token), spender);
    }

    function test_lapse_skipsWhilePaused() public {
        vm.prank(wallet);
        account().setPaused(true);
        vm.expectEmit(true, true, false, true, wallet);
        emit LapseAccount.LapseSkipped(address(token), spender, LapseAccount.Skip.Paused);
        vm.prank(proxy);
        account().lapse(reactive, address(token), spender);
        assertEq(token.allowance(wallet, spender), type(uint256).max);
    }

    function test_lapse_skipsWhenAlreadyZero() public {
        vm.prank(wallet);
        token.approve(spender, 0);
        vm.expectEmit(true, true, false, true, wallet);
        emit LapseAccount.LapseSkipped(address(token), spender, LapseAccount.Skip.AlreadyZero);
        vm.prank(proxy);
        account().lapse(reactive, address(token), spender);
    }

    function test_lapse_handlesTokensWithoutReturnValue() public {
        NoReturnToken usdtLike = new NoReturnToken();
        vm.prank(wallet);
        usdtLike.approve(spender, 500e6);
        vm.expectEmit(true, true, false, true, wallet);
        emit LapseAccount.Lapsed(address(usdtLike), spender, 500e6);
        vm.prank(proxy);
        account().lapse(reactive, address(usdtLike), spender);
        assertEq(usdtLike.allowance(wallet, spender), 0);
    }

    function test_lapse_reportsRefusedApprove() public {
        RevertingToken stubborn = new RevertingToken();
        vm.prank(wallet);
        stubborn.approve(spender, 1);
        stubborn.arm();
        vm.expectEmit(true, true, false, true, wallet);
        emit LapseAccount.LapseSkipped(address(stubborn), spender, LapseAccount.Skip.ApproveFailed);
        vm.prank(proxy);
        account().lapse(reactive, address(stubborn), spender);
    }

    function test_lapse_reportsTokenWithoutCode() public {
        address notAToken = makeAddr("notAToken");
        vm.expectEmit(true, true, false, true, wallet);
        emit LapseAccount.LapseSkipped(notAToken, spender, LapseAccount.Skip.ApproveFailed);
        vm.prank(proxy);
        account().lapse(reactive, notAToken, spender);
    }

    function test_lapse_cannotMoveTokens() public {
        token.mint(wallet, 100 ether);
        vm.prank(proxy);
        account().lapse(reactive, address(token), spender);
        assertEq(token.balanceOf(wallet), 100 ether);
        // The only token-facing selector the account ever calls is approve(spender, 0).
        vm.prank(spender);
        vm.expectRevert();
        token.transferFrom(wallet, spender, 1);
    }

    // --- pay() -------------------------------------------------------------------------------

    function test_pay_sendsFeeToProxy() public {
        vm.deal(wallet, 1 ether);
        vm.prank(proxy);
        account().pay(0.004 ether);
        assertEq(proxy.balance, 0.004 ether);
        assertEq(wallet.balance, 0.996 ether);
    }

    function test_pay_cappedPerCall() public {
        vm.deal(wallet, 1 ether);
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.FeeAboveCap.selector, 0.02 ether, 0.01 ether));
        vm.prank(proxy);
        account().pay(0.02 ether);
    }

    function test_pay_onlyCallbackProxy() public {
        vm.deal(wallet, 1 ether);
        vm.expectRevert(abi.encodeWithSelector(LapseAccount.NotCallbackProxy.selector, address(this)));
        account().pay(0.001 ether);
    }

    // --- Still a normal wallet ---------------------------------------------------------------

    function test_receivesEthThroughTransferStipend() public {
        StipendSender sender = new StipendSender();
        uint256 before = wallet.balance;
        sender.send{value: 1 ether}(payable(wallet));
        assertEq(wallet.balance, before + 1 ether);
    }

    function test_acceptsNftTransfers() public view {
        assertEq(
            account().onERC721Received(address(0), address(0), 1, ""), LapseAccount.onERC721Received.selector
        );
        assertEq(
            account().onERC1155Received(address(0), address(0), 1, 1, ""),
            LapseAccount.onERC1155Received.selector
        );
        assertEq(
            account().onERC1155BatchReceived(address(0), address(0), new uint256[](0), new uint256[](0), ""),
            LapseAccount.onERC1155BatchReceived.selector
        );
        assertTrue(account().supportsInterface(0x150b7a02));
        assertTrue(account().supportsInterface(0x4e2312e0));
        assertFalse(account().supportsInterface(0xffffffff));
    }

    function test_walletStillSignsItsOwnApprovals() public {
        vm.prank(wallet);
        token.approve(spender, 5);
        assertEq(token.allowance(wallet, spender), 5);
    }
}
