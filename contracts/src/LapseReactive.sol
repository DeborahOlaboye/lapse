// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {LapseAccount} from "./LapseAccount.sol";

/// @title LapseReactive
/// @notice Runs on Reactive Network and makes one wallet's ERC-20 approvals expire.
///
/// It watches the wallet's `Approval` events on every chain it covers, for any token, and keeps
/// a record of each live allowance. An unlimited approval to a spender the owner hasn't trusted
/// is revoked at once. Every other approval gets a deadline, and when the deadline passes, a
/// callback asks the wallet (delegated to LapseAccount through EIP-7702) to set the allowance
/// back to zero. Trusted spenders can get a longer deadline, or none.
///
/// The deadline clock is Reactive Network's own cron, subscribed only while something is
/// counting down or awaiting confirmation, so an idle wallet costs nothing between approvals.
contract LapseReactive is AbstractReactive {
    // --- Constants ---------------------------------------------------------------------------

    /// keccak256("Approval(address,address,uint256)"), shared by ERC-20 and ERC-721. ERC-20 logs
    /// it with three topics, ERC-721 with four, which is how the two are told apart.
    uint256 internal constant APPROVAL_TOPIC0 =
        0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925;
    /// LapseAccount.LapseSkipped(address,address,Skip); the enum is a uint8 in the signature.
    uint256 internal constant LAPSE_SKIPPED_TOPIC0 = uint256(keccak256("LapseSkipped(address,address,uint8)"));

    /// Reactive Network's cron source and its ~10 second tick.
    address internal constant CRON_SOURCE = 0x0000000000000000000000000000000000fffFfF;
    uint256 internal constant CRON10_TOPIC0 =
        0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687;

    /// Deadline value meaning "never expires".
    uint64 public constant NEVER = type(uint64).max;
    /// Longest finite TTL accepted.
    uint64 public constant MAX_TTL = 365 days;
    /// Gas forwarded to LapseAccount.lapse() on the destination chain.
    uint64 public constant CALLBACK_GAS = 300_000;
    /// How long to wait for a revoke to be confirmed before asking again.
    uint64 public constant RETRY_AFTER = 120;
    /// Revoke attempts per approval before Lapse gives up on it.
    uint8 public constant MAX_ATTEMPTS = 3;
    /// Approvals tracked at once.
    uint256 public constant MAX_ENTRIES = 64;
    /// Revoke callbacks sent per cron tick.
    uint256 public constant MAX_SENDS_PER_TICK = 8;

    // --- Types -------------------------------------------------------------------------------

    enum Reason {
        Unlimited, // unlimited approval to a spender the owner hasn't trusted
        Expired, // the approval's deadline passed
        Manual, // the owner asked, from Reactive Network
        Retry // an earlier request was never confirmed

    }

    /// One live allowance the wallet granted.
    struct Entry {
        uint64 chainId;
        address token;
        address spender;
        uint64 expiresAt; // NEVER for trusted spenders without a deadline
        uint64 sentAt; // when the last revoke was requested, 0 if none is outstanding
        uint8 attempts;
    }

    // --- State -------------------------------------------------------------------------------

    address public immutable owner;
    /// The wallet whose approvals expire. Delegated to LapseAccount on every covered chain.
    address public immutable wallet;

    /// Deadline for approvals to spenders the owner hasn't trusted.
    uint64 public defaultTtl;
    /// Approvals at or above this amount, to spenders the owner hasn't trusted, are revoked at
    /// once. Defaults to 2^160 - 1, which catches type(uint256).max and Permit2-style maximums.
    /// 0 turns instant revokes off: every approval then waits for its deadline.
    uint256 public instantThreshold;
    /// Whether the wallet's approvals are being watched.
    bool public active;
    /// Whether the cron subscription is live.
    bool public cronOn;

    /// TTL per (chain, spender) the owner has trusted. 0 = not trusted, NEVER = no deadline.
    mapping(uint256 chainId => mapping(address spender => uint64 ttl)) public spenderTtl;

    uint256[] internal _chains;
    mapping(uint256 chainId => bool) public watching;

    bytes32[] internal _keys;
    mapping(bytes32 key => Entry) internal _entries;
    mapping(bytes32 key => uint256) internal _position; // index in _keys + 1, 0 when absent

    // --- Events ------------------------------------------------------------------------------

    /// `originTx` is the approval's transaction on its own chain.
    event Tracked(
        uint256 indexed chainId,
        address indexed token,
        address indexed spender,
        uint256 amount,
        uint64 expiresAt,
        bytes32 originTx
    );
    event LapseRequested(
        uint256 indexed chainId, address indexed token, address indexed spender, Reason reason, uint8 attempt
    );
    /// `originTx` is the transaction on the approval's chain that ended it (the revoke, or the
    /// wallet's LapseSkipped acknowledgement), or 0 when the owner stopped tracking it.
    event Cleared(uint256 indexed chainId, address indexed token, address indexed spender, bytes32 originTx);
    event Extended(uint256 indexed chainId, address indexed token, address indexed spender, uint64 expiresAt);
    event GaveUp(uint256 indexed chainId, address indexed token, address indexed spender);
    event TrackingFull(uint256 indexed chainId, address indexed token, address indexed spender);
    event SpenderSet(uint256 indexed chainId, address indexed spender, uint64 ttl);
    event DefaultTtlSet(uint64 ttl);
    event InstantThresholdSet(uint256 threshold);
    event ChainWatched(uint256 indexed chainId, bool watched);
    event ActiveSet(bool active);
    event CronSet(bool on);

    // --- Errors ------------------------------------------------------------------------------

    error NotOwner(address caller);
    error BadTtl(uint64 ttl);
    error AlreadyWatching(uint256 chainId);
    error NotWatching(uint256 chainId);
    error NotTracked(uint256 chainId, address token, address spender);
    error NotCountingDown(uint256 chainId, address token, address spender);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _;
    }

    /// @param wallet_ The wallet to protect.
    /// @param chains_ Chain IDs to watch. The wallet must be delegated to LapseAccount on each.
    /// @param defaultTtl_ Deadline for approvals to spenders the owner hasn't trusted.
    constructor(address wallet_, uint256[] memory chains_, uint64 defaultTtl_) payable {
        if (defaultTtl_ == 0 || defaultTtl_ > MAX_TTL) revert BadTtl(defaultTtl_);
        owner = msg.sender;
        wallet = wallet_;
        defaultTtl = defaultTtl_;
        instantThreshold = type(uint160).max;
        active = true;
        for (uint256 i; i < chains_.length; ++i) {
            _addChain(chains_[i]);
        }
    }

    // --- Reactive Network --------------------------------------------------------------------

    /// @inheritdoc IReactive
    function react(LogRecord calldata log) external onlySystem {
        if (log.topic0 == CRON10_TOPIC0 && log.contractAddress == CRON_SOURCE) {
            _tick();
        } else if (log.topic0 == APPROVAL_TOPIC0) {
            _onApproval(log);
        } else if (log.topic0 == LAPSE_SKIPPED_TOPIC0 && log.contractAddress == wallet) {
            _onSkipped(log);
        }
        _syncCron();
    }

    function _onApproval(LogRecord calldata log) internal {
        // ERC-20 only (three topics, amount in data), and only this wallet's approvals.
        if (log.opCode != 3 || log.data.length != 32) return;
        if (log.topic1 != uint256(uint160(wallet)) || !watching[log.chainId]) return;

        address token = log.contractAddress;
        address spender = address(uint160(log.topic2));
        uint256 amount = abi.decode(log.data, (uint256));
        bytes32 key = _key(log.chainId, token, spender);

        // A zero approval is either the owner revoking by hand or Lapse's own revoke landing.
        if (amount == 0) {
            if (_position[key] != 0) {
                _remove(key);
                emit Cleared(log.chainId, token, spender, bytes32(log.txHash));
            }
            return;
        }

        uint64 trustedTtl = spenderTtl[log.chainId][spender];
        uint256 threshold = instantThreshold;
        bool instant = trustedTtl == 0 && threshold != 0 && amount >= threshold;
        uint64 now_ = uint64(block.timestamp);
        uint64 expiresAt;
        if (instant) expiresAt = now_;
        else if (trustedTtl == NEVER) expiresAt = NEVER;
        else expiresAt = now_ + (trustedTtl == 0 ? defaultTtl : trustedTtl);

        if (_position[key] == 0) {
            if (_keys.length >= MAX_ENTRIES) {
                emit TrackingFull(log.chainId, token, spender);
                return;
            }
            _keys.push(key);
            _position[key] = _keys.length;
        }
        // A fresh approval restarts the clock, even if a revoke for the old one is in flight.
        _entries[key] = Entry({
            chainId: uint64(log.chainId),
            token: token,
            spender: spender,
            expiresAt: expiresAt,
            sentAt: 0,
            attempts: 0
        });
        emit Tracked(log.chainId, token, spender, amount, expiresAt, bytes32(log.txHash));

        if (instant) _send(key, Reason.Unlimited);
    }

    /// The wallet acknowledged a revoke without changing anything: already zero, wallet
    /// paused, or the token refused. Nothing left to do for that approval.
    function _onSkipped(LogRecord calldata log) internal {
        bytes32 key = _key(log.chainId, address(uint160(log.topic1)), address(uint160(log.topic2)));
        if (_position[key] == 0) return;
        Entry memory e = _entries[key];
        _remove(key);
        emit Cleared(e.chainId, e.token, e.spender, bytes32(log.txHash));
    }

    /// Sends revokes for approvals whose deadline passed, and retries unconfirmed ones.
    function _tick() internal {
        uint64 now_ = uint64(block.timestamp);
        uint256 sends;
        // Walk backwards so removing an entry (swap with last, pop) never skips one.
        for (uint256 i = _keys.length; i > 0 && sends < MAX_SENDS_PER_TICK;) {
            --i;
            bytes32 key = _keys[i];
            Entry storage e = _entries[key];
            if (e.sentAt != 0) {
                if (now_ < e.sentAt + RETRY_AFTER) continue;
                if (e.attempts >= MAX_ATTEMPTS) {
                    emit GaveUp(e.chainId, e.token, e.spender);
                    _remove(key);
                } else {
                    _send(key, Reason.Retry);
                    ++sends;
                }
            } else if (e.expiresAt != NEVER && now_ >= e.expiresAt) {
                _send(key, Reason.Expired);
                ++sends;
            }
        }
    }

    function _send(bytes32 key, Reason reason) internal {
        Entry storage e = _entries[key];
        e.sentAt = uint64(block.timestamp);
        e.attempts += 1;
        // The first argument is a placeholder: Reactive Network overwrites it with this
        // contract's address, which is how LapseAccount knows who is asking.
        bytes memory payload = abi.encodeCall(LapseAccount.lapse, (address(0), e.token, e.spender));
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: e.chainId,
                recipient: wallet,
                gasLimit: CALLBACK_GAS,
                payload: payload
            })
        );
        emit LapseRequested(e.chainId, e.token, e.spender, reason, e.attempts);
    }

    /// Keeps the cron subscription on exactly while some approval is counting down or waiting
    /// for its revoke to be confirmed. Cron bills every tick, so an idle wallet should not pay.
    function _syncCron() internal {
        bool needed;
        if (active) {
            for (uint256 i; i < _keys.length; ++i) {
                Entry storage e = _entries[_keys[i]];
                if (e.sentAt != 0 || e.expiresAt != NEVER) {
                    needed = true;
                    break;
                }
            }
        }
        if (needed == cronOn) return;
        cronOn = needed;
        if (needed) {
            SYSTEM.subscribe(
                block.chainid, CRON_SOURCE, CRON10_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        } else {
            SYSTEM.unsubscribe(
                block.chainid, CRON_SOURCE, CRON10_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        }
        emit CronSet(needed);
    }

    // --- Owner -------------------------------------------------------------------------------

    /// @notice Trusts `spender` on `chainId` with its own deadline. `ttl` = 0 removes the trust,
    /// NEVER means its approvals never expire (they are still revoked by lapseAll).
    function setSpender(uint256 chainId, address spender, uint64 ttl) external onlyOwner {
        if (ttl != NEVER && ttl > MAX_TTL) revert BadTtl(ttl);
        spenderTtl[chainId][spender] = ttl;
        emit SpenderSet(chainId, spender, ttl);
    }

    function setDefaultTtl(uint64 ttl) external onlyOwner {
        if (ttl == 0 || ttl > MAX_TTL) revert BadTtl(ttl);
        defaultTtl = ttl;
        emit DefaultTtlSet(ttl);
    }

    /// @notice 0 turns instant revokes off.
    function setInstantThreshold(uint256 threshold) external onlyOwner {
        instantThreshold = threshold;
        emit InstantThresholdSet(threshold);
    }

    /// @notice Revokes one approval now, tracked or not.
    function lapseNow(uint256 chainId, address token, address spender) external onlyOwner {
        if (!watching[chainId]) revert NotWatching(chainId);
        bytes32 key = _key(chainId, token, spender);
        if (_position[key] == 0) {
            if (_keys.length >= MAX_ENTRIES) {
                emit TrackingFull(chainId, token, spender);
                return;
            }
            _keys.push(key);
            _position[key] = _keys.length;
            _entries[key] = Entry(uint64(chainId), token, spender, NEVER, 0, 0);
        }
        _send(key, Reason.Manual);
        _syncCron();
    }

    /// @notice Panic button: revokes every tracked approval on `chainId`, or on every chain
    /// when `chainId` is 0, trusted spenders included.
    function lapseAll(uint256 chainId) external onlyOwner {
        for (uint256 i; i < _keys.length; ++i) {
            bytes32 key = _keys[i];
            if (chainId == 0 || _entries[key].chainId == chainId) _send(key, Reason.Manual);
        }
        _syncCron();
    }

    /// @notice Stops tracking one approval without revoking it.
    function forget(uint256 chainId, address token, address spender) external onlyOwner {
        bytes32 key = _key(chainId, token, spender);
        if (_position[key] == 0) revert NotTracked(chainId, token, spender);
        _remove(key);
        emit Cleared(chainId, token, spender, bytes32(0));
        _syncCron();
    }

    /// @notice Pushes one approval's deadline back by `by` seconds, counted from the current
    /// deadline (or from now, if it already passed). Only for an approval that is counting
    /// down and has no revoke in flight.
    function extend(uint256 chainId, address token, address spender, uint64 by) external onlyOwner {
        bytes32 key = _key(chainId, token, spender);
        if (_position[key] == 0) revert NotTracked(chainId, token, spender);
        Entry storage e = _entries[key];
        if (e.expiresAt == NEVER || e.sentAt != 0) revert NotCountingDown(chainId, token, spender);
        uint64 now_ = uint64(block.timestamp);
        uint64 from = e.expiresAt > now_ ? e.expiresAt : now_;
        if (by == 0 || from + by > now_ + MAX_TTL) revert BadTtl(by);
        e.expiresAt = from + by;
        emit Extended(chainId, token, spender, e.expiresAt);
    }

    function watchChain(uint256 chainId) external onlyOwner {
        _addChain(chainId);
    }

    function unwatchChain(uint256 chainId) external onlyOwner {
        if (!watching[chainId]) revert NotWatching(chainId);
        watching[chainId] = false;
        for (uint256 i; i < _chains.length; ++i) {
            if (_chains[i] == chainId) {
                _chains[i] = _chains[_chains.length - 1];
                _chains.pop();
                break;
            }
        }
        if (active) _subscribeChain(chainId, false);
        emit ChainWatched(chainId, false);
    }

    /// @notice Pauses or resumes watching. Paused, Lapse holds no subscriptions and is billed
    /// nothing; tracked approvals are kept and their clocks resume with it.
    function setActive(bool active_) external onlyOwner {
        if (active_ == active) return;
        active = active_;
        for (uint256 i; i < _chains.length; ++i) {
            _subscribeChain(_chains[i], active_);
        }
        _syncCron();
        emit ActiveSet(active_);
    }

    /// @notice Settles any debt to the system contract from this contract's balance.
    function coverDebt() external {
        _coverDebt();
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // --- Views -------------------------------------------------------------------------------

    function entries() external view returns (Entry[] memory list) {
        list = new Entry[](_keys.length);
        for (uint256 i; i < _keys.length; ++i) {
            list[i] = _entries[_keys[i]];
        }
    }

    function entry(uint256 chainId, address token, address spender) external view returns (Entry memory) {
        return _entries[_key(chainId, token, spender)];
    }

    function chains() external view returns (uint256[] memory) {
        return _chains;
    }

    // --- Internals ---------------------------------------------------------------------------

    function _addChain(uint256 chainId) internal {
        if (watching[chainId]) revert AlreadyWatching(chainId);
        watching[chainId] = true;
        _chains.push(chainId);
        if (active) _subscribeChain(chainId, true);
        emit ChainWatched(chainId, true);
    }

    /// Two subscriptions per chain: the wallet's Approval events on any token contract, and the
    /// wallet's own LapseSkipped acknowledgements.
    function _subscribeChain(uint256 chainId, bool on) internal {
        uint256 walletTopic = uint256(uint160(wallet));
        if (on) {
            SYSTEM.subscribe(
                chainId, address(0), APPROVAL_TOPIC0, walletTopic, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
            SYSTEM.subscribe(
                chainId, wallet, LAPSE_SKIPPED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        } else {
            SYSTEM.unsubscribe(
                chainId, address(0), APPROVAL_TOPIC0, walletTopic, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
            SYSTEM.unsubscribe(
                chainId, wallet, LAPSE_SKIPPED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        }
    }

    function _remove(bytes32 key) internal {
        uint256 pos = _position[key];
        uint256 last = _keys.length;
        if (pos != last) {
            bytes32 moved = _keys[last - 1];
            _keys[pos - 1] = moved;
            _position[moved] = pos;
        }
        _keys.pop();
        delete _position[key];
        delete _entries[key];
    }

    function _key(uint256 chainId, address token, address spender) internal pure returns (bytes32) {
        return keccak256(abi.encode(chainId, token, spender));
    }
}
