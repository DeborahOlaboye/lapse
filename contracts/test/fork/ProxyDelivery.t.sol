// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test} from "forge-std/Test.sol";
import {TestToken} from "../utils/TestTokens.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {LapseAccount} from "../../src/LapseAccount.sol";
import {IOmniCallbackProxy} from "../utils/IOmniCallbackProxy.sol";

/// @notice Drives Reactive Network's deployed callback proxies, on forks of the live testnets,
/// into a wallet that has delegated to LapseAccount with EIP-7702. This is the path every Lapse
/// revoke takes, so it is checked against the real proxy code rather than a mock.
/// @dev OPERATOR is the address that posts live callbacks to these proxies (the sender of real
/// callback transactions on Base Sepolia); `_operators(OPERATOR)` is true on both proxies.
contract ProxyDeliveryForkTest is Test {
    address constant OPERATOR = 0xF9F61C1D3325e2d4aBb55dd9e0Db84F7A0D914B0;

    function test_baseSepolia_proxyRevokesInDelegatedWallet() public {
        _deliver(
            vm.envOr("BASE_SEPOLIA_RPC", string("https://sepolia.base.org")),
            0x476F44b11F5C942c58f4c8E3d0300E5710743585,
            84532
        );
    }

    function test_unichainSepolia_proxyRevokesInDelegatedWallet() public {
        _deliver(
            vm.envOr("UNICHAIN_SEPOLIA_RPC", string("https://sepolia.unichain.org")),
            0x775c9B990ADe401060B78D0e98684eEf8d2466C1,
            1301
        );
    }

    function _deliver(string memory rpc, address proxy, uint256 chainId) internal {
        vm.createSelectFork(rpc);
        assertEq(block.chainid, chainId);

        LapseAccount impl = new LapseAccount(proxy);
        (address wallet, uint256 walletKey) = makeAddrAndKey("wallet");
        vm.signAndAttachDelegation(address(impl), walletKey);
        assertEq(wallet.code.length, 23, "delegation designator");

        address reactive = makeAddr("lapseReactive");
        vm.prank(wallet);
        LapseAccount(payable(wallet)).configure(reactive, 0.01 ether);

        TestToken token = new TestToken("Demo", "DEMO");
        address spender = makeAddr("spender");
        vm.prank(wallet);
        token.approve(spender, type(uint256).max);

        // No reserves at the proxy: the fee is settled through the wallet's own pay().
        vm.deal(wallet, 1 ether);

        bytes memory payload = abi.encodeWithSelector(LapseAccount.lapse.selector, reactive, token, spender);
        bytes memory config = abi.encode(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: chainId,
                recipient: wallet,
                gasLimit: 300_000,
                payload: payload
            })
        );

        vm.expectEmit(true, true, false, true, wallet);
        emit LapseAccount.Lapsed(address(token), spender, type(uint256).max);
        vm.prank(OPERATOR, OPERATOR);
        IOmniCallbackProxy(proxy).deliverCallback(ISystemContract.CallbackVersion.V_1_0, config);

        assertEq(token.allowance(wallet, spender), 0, "allowance revoked");
        assertEq(IOmniCallbackProxy(proxy).debt(wallet), 0, "fee settled");
        assertLt(wallet.balance, 1 ether, "wallet paid its own fee");
        emit log_named_uint("fee paid by wallet (wei)", 1 ether - wallet.balance);
    }
}
