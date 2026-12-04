// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";

/// @notice Stand-in for Reactive Network's system contract at 0x8888…8888. Records the live
/// subscriptions and every callback request so tests can assert on them.
contract MockSystem {
    struct Sub {
        uint256 chainId;
        address contract_;
        uint256 topic0;
        uint256 topic1;
        uint256 topic2;
        uint256 topic3;
    }

    Sub[] internal _subs;
    ISystemContract.CallbackConfiguration_V_1_0[] internal _callbacks;
    uint256 public strayUnsubscribes;

    function subscribe(uint256 c, address a, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        _subs.push(Sub(c, a, t0, t1, t2, t3));
    }

    function unsubscribe(uint256 c, address a, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        for (uint256 i; i < _subs.length; ++i) {
            Sub memory s = _subs[i];
            if (
                s.chainId == c && s.contract_ == a && s.topic0 == t0 && s.topic1 == t1 && s.topic2 == t2
                    && s.topic3 == t3
            ) {
                _subs[i] = _subs[_subs.length - 1];
                _subs.pop();
                return;
            }
        }
        ++strayUnsubscribes;
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory config) external {
        _callbacks.push(config);
    }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    receive() external payable {}

    function subCount() external view returns (uint256) {
        return _subs.length;
    }

    function hasSub(uint256 c, address a, uint256 t0, uint256 t1, uint256 t2, uint256 t3)
        external
        view
        returns (bool)
    {
        for (uint256 i; i < _subs.length; ++i) {
            Sub memory s = _subs[i];
            if (
                s.chainId == c && s.contract_ == a && s.topic0 == t0 && s.topic1 == t1 && s.topic2 == t2
                    && s.topic3 == t3
            ) return true;
        }
        return false;
    }

    function callbackCount() external view returns (uint256) {
        return _callbacks.length;
    }

    function callbackAt(uint256 i)
        external
        view
        returns (ISystemContract.CallbackConfiguration_V_1_0 memory)
    {
        return _callbacks[i];
    }
}

/// @notice Stand-in for a destination chain's callback proxy. Delivers a requested callback the
/// way Reactive Network does: the payload's first argument is overwritten with the address of
/// the reactive contract that asked for it, then the recipient is called from this address.
contract MockCallbackProxy {
    function deliver(address reactive, ISystemContract.CallbackConfiguration_V_1_0 memory config)
        external
        returns (bool ok)
    {
        bytes memory payload = config.payload;
        assembly {
            // payload layout: [length][selector (4)][arg0 (32)]...; arg0 starts at offset 36.
            mstore(add(payload, 36), reactive)
        }
        (ok,) = config.recipient.call{gas: config.gasLimit}(payload);
    }

    receive() external payable {}
}

/// @notice Sends ETH with transfer()'s 2300-gas stipend, the strictest way contracts pay EOAs.
contract StipendSender {
    function send(address payable to) external payable {
        to.transfer(msg.value);
    }
}
