// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title LapseAccount
/// @notice EIP-7702 delegate for a wallet protected by Lapse. Once a wallet delegates to this
/// code, the Reactive Network callback proxy on this chain can ask it to set an ERC-20
/// allowance back to zero, on behalf of the one reactive contract the wallet chose.
/// @dev The wallet keeps working as an ordinary EOA: its key still signs every transaction it
/// wants to send. This code only adds entry points. None of them can move tokens out of the
/// wallet. The worst a faulty or hostile caller can make it do is revoke an approval, and only
/// the callback proxy, carrying the chosen reactive contract's address, can ask for that.
/// Configuration lives in an ERC-7201 namespace so it cannot collide with storage written by
/// another delegate the wallet used before or uses after.
contract LapseAccount {
    /// @custom:storage-location erc7201:lapse.account
    struct Config {
        /// The LapseReactive contract on Reactive Network allowed to drive this wallet.
        address reactive;
        /// Most the callback proxy may take from the wallet's ETH in one `pay()` call.
        uint96 feeCap;
        /// While set, revoke requests are acknowledged and skipped.
        bool paused;
    }

    /// Why a revoke request did not change anything. Lapse's reactive contract listens for
    /// this so it can stop tracking the approval instead of retrying.
    enum Skip {
        Paused,
        AlreadyZero,
        ApproveFailed
    }

    /// keccak256(abi.encode(uint256(keccak256("lapse.account")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant CONFIG_SLOT = 0x668bd3a60f5f3537d90e3829550cd6265d18792bc4cd25f29640f056b3b24300;

    /// The Reactive Network callback proxy on this chain. Fixed per deployment, so each chain
    /// gets its own copy of this contract.
    address public immutable CALLBACK_PROXY;

    event Configured(address indexed reactive, uint96 feeCap);
    event PausedSet(bool paused);
    event Lapsed(address indexed token, address indexed spender, uint256 previousAllowance);
    event LapseSkipped(address indexed token, address indexed spender, Skip reason);

    error NotSelf(address caller);
    error NotCallbackProxy(address caller);
    error NotLapseReactive(address sender);
    error FeeAboveCap(uint256 amount, uint256 cap);
    error FeeTransferFailed();

    constructor(address callbackProxy) {
        CALLBACK_PROXY = callbackProxy;
    }

    modifier onlySelf() {
        if (msg.sender != address(this)) revert NotSelf(msg.sender);
        _;
    }

    modifier onlyCallbackProxy() {
        if (msg.sender != CALLBACK_PROXY) revert NotCallbackProxy(msg.sender);
        _;
    }

    // --- Owner, i.e. the wallet sending a transaction to itself ------------------------------

    /// @notice Names the reactive contract allowed to revoke this wallet's approvals and caps
    /// what each fee payment may take. Callable only by the wallet itself, which is also what
    /// keeps anyone from front-running the setup right after delegation.
    function configure(address reactive, uint96 feeCap) external onlySelf {
        Config storage c = _config();
        c.reactive = reactive;
        c.feeCap = feeCap;
        emit Configured(reactive, feeCap);
    }

    /// @notice Stops (or resumes) acting on revoke requests without undelegating.
    function setPaused(bool paused) external onlySelf {
        _config().paused = paused;
        emit PausedSet(paused);
    }

    function config() external view returns (address reactive, uint96 feeCap, bool paused) {
        Config storage c = _config();
        return (c.reactive, c.feeCap, c.paused);
    }

    // --- Reactive Network --------------------------------------------------------------------

    /// @notice Sets `spender`'s allowance over `token` back to zero.
    /// @param sender Overwritten by Reactive Network with the address of the reactive contract
    /// that requested this callback. Whatever the payload carried here is discarded.
    function lapse(address sender, address token, address spender) external onlyCallbackProxy {
        Config storage c = _config();
        if (sender == address(0) || sender != c.reactive) revert NotLapseReactive(sender);
        if (c.paused) {
            emit LapseSkipped(token, spender, Skip.Paused);
            return;
        }

        if (token.code.length == 0) {
            emit LapseSkipped(token, spender, Skip.ApproveFailed);
            return;
        }

        // A token whose allowance() misbehaves is still worth a revoke attempt.
        (bool ok, bytes memory ret) =
            token.staticcall(abi.encodeWithSelector(0xdd62ed3e, address(this), spender));
        uint256 current = ok && ret.length >= 32 ? abi.decode(ret, (uint256)) : type(uint256).max;
        if (current == 0) {
            emit LapseSkipped(token, spender, Skip.AlreadyZero);
            return;
        }

        // approve(spender, 0). Tokens like USDT return nothing, so an empty return is success.
        (ok, ret) = token.call(abi.encodeWithSelector(0x095ea7b3, spender, uint256(0)));
        if (ok && (ret.length == 0 || (ret.length >= 32 && abi.decode(ret, (bool))))) {
            emit Lapsed(token, spender, current);
        } else {
            emit LapseSkipped(token, spender, Skip.ApproveFailed);
        }
    }

    /// @notice Pays the callback proxy what this wallet owes for delivered callbacks, when its
    /// prepaid reserves at the proxy have run out. Bounded by the configured fee cap.
    function pay(uint256 amount) external onlyCallbackProxy {
        uint256 cap = _config().feeCap;
        if (amount > cap) revert FeeAboveCap(amount, cap);
        if (amount == 0) return;
        (bool ok,) = CALLBACK_PROXY.call{value: amount}("");
        if (!ok) revert FeeTransferFailed();
    }

    // --- Staying a normal wallet ------------------------------------------------------------
    // With code at its address, the wallet is treated as a contract: plain ETH transfers run
    // receive(), and safe NFT transfers expect the receiver hooks below. Without them the
    // wallet could no longer receive ETH or NFTs.

    receive() external payable {}

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 // ERC-165
            || interfaceId == 0x150b7a02 // ERC-721 receiver
            || interfaceId == 0x4e2312e0; // ERC-1155 receiver
    }

    function _config() private pure returns (Config storage c) {
        assembly {
            c.slot := CONFIG_SLOT
        }
    }
}
