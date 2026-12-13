// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Blind Bluff — encrypted one-card poker (Kuhn-style) on Zama FHEVM
/// @notice Each player receives an encrypted random card in [0,16). Only the owner can decrypt
///         their own card. P1 checks or bets; P2 folds or calls. At showdown, the contract computes
///         an ENCRYPTED comparison result, marks it publicly decryptable, and anyone relays the
///         KMS-signed cleartext back via `resolve`. Chips are virtual internal accounting; no ETH.
/// @dev Uses v0.11 self-relaying public decryption:
///      makePubliclyDecryptable -> off-chain publicDecrypt -> on-chain FHE.checkSignatures.
contract BlindBluff is ZamaEthereumConfig {
    // ───────────────────────────── Types ─────────────────────────────
    enum Status {
        None, // 0: game does not exist
        Open, // 1: waiting for P2
        P1ToAct, // 2: P1 must check or bet
        P2ToRespond, // 3: P1 bet; P2 must fold or call
        Showdown, // 4: encrypted result is publicly decryptable; awaiting resolve()
        Finished // 5: pot paid out
    }

    enum EndReason {
        None,
        Showdown,
        Fold,
        Timeout,
        Cancelled
    }

    struct Game {
        address p1;
        address p2;
        euint8 c1; // P1's encrypted card
        euint8 c2; // P2's encrypted card
        euint8 result; // encrypted: 0 = tie, 1 = P1 wins, 2 = P2 wins
        Status status;
        EndReason endReason;
        bool p1Bet;
        uint8 outcome; // final: 0 = split, 1 = P1 paid, 2 = P2 paid
        uint64 lastAction;
        uint256 pot;
    }

    // ─────────────────────────── Constants ───────────────────────────
    uint256 public constant STARTING_CHIPS = 100;
    uint256 public constant ANTE = 1;
    uint256 public constant BET = 1;
    /// @dev randEuint8 upper bound MUST be a power of two. 16 => cards 0..15.
    uint8 public constant DECK_SIZE = 16;
    uint256 public constant ACTION_TIMEOUT = 10 minutes;
    uint256 public constant MAX_OPEN_LIST = 50;

    // ──────────────────────────── Storage ────────────────────────────
    mapping(address => uint256) public chips;
    mapping(address => bool) public hasClaimed;
    uint256 public gameCount; // game ids start at 1
    mapping(uint256 => Game) private _games;
    uint256[] private _openIds;
    mapping(uint256 => uint256) private _openIndexPlusOne;

    // ──────────────────────────── Events ─────────────────────────────
    event ChipsClaimed(address indexed player, uint256 amount);
    event GameCreated(uint256 indexed id, address indexed p1);
    event GameJoined(uint256 indexed id, address indexed p2);
    event PlayerActed(uint256 indexed id, address indexed p1, bool bet);
    event PlayerResponded(uint256 indexed id, address indexed p2, bool call);
    event ShowdownReady(uint256 indexed id, bytes32 resultHandle);
    event TimeoutClaimed(uint256 indexed id, address indexed claimant);
    event GameFinished(uint256 indexed id, uint8 outcome, EndReason reason, uint256 pot);

    // ──────────────────────────── Errors ─────────────────────────────
    error AlreadyClaimed();
    error InsufficientChips();
    error InvalidStatus();
    error NotYourTurn();
    error NotAPlayer();
    error CannotJoinOwnGame();
    error TimeoutNotReached();
    error InvalidCleartext();

    // ──────────────────────────── Chips ──────────────────────────────

    /// @notice One-time faucet of 100 virtual chips per address.
    function claimChips() external {
        if (hasClaimed[msg.sender]) revert AlreadyClaimed();
        hasClaimed[msg.sender] = true;
        chips[msg.sender] += STARTING_CHIPS;
        emit ChipsClaimed(msg.sender, STARTING_CHIPS);
    }

    // ───────────────────────────── Game flow ─────────────────────────

    /// @notice Create a game and pay the ante. No card is dealt yet: both cards are dealt
    ///         in joinGame, once both antes are committed, so the host cannot screen a
    ///         hand by cancelling and re-dealing before anyone joins.
    /// @return id The new game id.
    function createGame() external returns (uint256 id) {
        _take(msg.sender, ANTE);
        id = ++gameCount;
        Game storage g = _games[id];
        g.p1 = msg.sender;
        g.pot = ANTE;
        g.status = Status.Open;
        g.lastAction = uint64(block.timestamp);

        _openIds.push(id);
        _openIndexPlusOne[id] = _openIds.length;
        emit GameCreated(id, msg.sender);
    }

    /// @notice Join an open game as P2, pay the ante, and deal both encrypted cards.
    ///         Dealing only now (both antes committed) prevents host card-screening.
    function joinGame(uint256 id) external {
        Game storage g = _games[id];
        if (g.status != Status.Open) revert InvalidStatus();
        if (msg.sender == g.p1) revert CannotJoinOwnGame();
        _take(msg.sender, ANTE);
        g.p2 = msg.sender;
        g.pot += ANTE;

        g.c1 = FHE.randEuint8(DECK_SIZE);
        FHE.allowThis(g.c1);
        FHE.allow(g.c1, g.p1);

        g.c2 = FHE.randEuint8(DECK_SIZE);
        FHE.allowThis(g.c2);
        FHE.allow(g.c2, msg.sender);

        g.status = Status.P1ToAct;
        g.lastAction = uint64(block.timestamp);
        _removeOpen(id);
        emit GameJoined(id, msg.sender);
    }

    /// @notice P1 cancels an un-joined game and gets the ante back.
    function cancelOpenGame(uint256 id) external {
        Game storage g = _games[id];
        if (g.status != Status.Open) revert InvalidStatus();
        if (msg.sender != g.p1) revert NotAPlayer();
        _removeOpen(id);
        _finish(id, g, 1, EndReason.Cancelled);
    }

    /// @notice P1 action: `bet == false` checks (straight to showdown), `bet == true` bets 1 chip.
    function act(uint256 id, bool bet) external {
        Game storage g = _games[id];
        if (g.status != Status.P1ToAct) revert InvalidStatus();
        if (msg.sender != g.p1) revert NotYourTurn();
        emit PlayerActed(id, msg.sender, bet);
        if (bet) {
            _take(msg.sender, BET);
            g.pot += BET;
            g.p1Bet = true;
            g.status = Status.P2ToRespond;
            g.lastAction = uint64(block.timestamp);
        } else {
            _startShowdown(id, g);
        }
    }

    /// @notice P2 response to a bet: `call == false` folds (P1 takes pot, no reveal), `true` calls 1 chip.
    function respond(uint256 id, bool call) external {
        Game storage g = _games[id];
        if (g.status != Status.P2ToRespond) revert InvalidStatus();
        if (msg.sender != g.p2) revert NotYourTurn();
        emit PlayerResponded(id, msg.sender, call);
        if (!call) {
            _finish(id, g, 1, EndReason.Fold);
        } else {
            _take(msg.sender, BET);
            g.pot += BET;
            _startShowdown(id, g);
        }
    }

    /// @notice Settle a showdown with the KMS-signed public decryption of the stored result handle.
    /// @param abiEncodedClearValues Exactly the relayer's `abiEncodedClearValues` for [resultHandle].
    /// @param decryptionProof Exactly the relayer's `decryptionProof`.
    /// @dev DECODE-WIDTH ASSUMPTION: the relayer/KMS ABI-encodes each cleartext as one 32-byte word
    ///      (numeric types are left-padded to 256 bits). For a single handle, the payload is exactly
    ///      32 bytes. We decode as uint256 (NOT uint8): this is correct whether the encoder used
    ///      uint8 or uint256, because both produce the identical 32-byte word. abi.decode(...,(uint8))
    ///      would revert on any non-zero high bits instead of letting us validate explicitly.
    ///      We then require value <= 2. Handles come from STORAGE, never from the caller.
    ///      Replay protection: status must be Showdown and becomes Finished.
    function resolve(
        uint256 id,
        bytes calldata abiEncodedClearValues,
        bytes calldata decryptionProof
    ) external {
        Game storage g = _games[id];
        if (g.status != Status.Showdown) revert InvalidStatus();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(g.result);
        // Reverts if the KMS signatures do not match (handles, cleartexts).
        FHE.checkSignatures(handles, abiEncodedClearValues, decryptionProof);

        if (abiEncodedClearValues.length != 32) revert InvalidCleartext();
        uint256 r = abi.decode(abiEncodedClearValues, (uint256));
        if (r > 2) revert InvalidCleartext();

        _finish(id, g, uint8(r), EndReason.Showdown);
    }

    /// @notice Claim the pot when the opponent stalls for longer than the timeout.
    /// @dev P1ToAct: P2 may claim after 10 min (P1 stalled).
    ///      P2ToRespond: P1 may claim after 10 min (P2 stalled).
    ///      Showdown: NO timeout split. The result is already publicly decryptable and
    ///      resolve() is permissionless, so a KMS proof can settle the hand at any time;
    ///      a timeout split would only let a player who knows they lost steal a refund
    ///      by racing the proof. The proof always overrides: claimTimeout reverts here.
    ///      Open: use cancelOpenGame instead.
    function claimTimeout(uint256 id) external {
        Game storage g = _games[id];
        Status s = g.status;
        if (s == Status.P1ToAct) {
            if (msg.sender != g.p2) revert NotYourTurn();
            _requireElapsed(g, ACTION_TIMEOUT);
            emit TimeoutClaimed(id, msg.sender);
            _finish(id, g, 2, EndReason.Timeout);
        } else if (s == Status.P2ToRespond) {
            if (msg.sender != g.p1) revert NotYourTurn();
            _requireElapsed(g, ACTION_TIMEOUT);
            emit TimeoutClaimed(id, msg.sender);
            _finish(id, g, 1, EndReason.Timeout);
        } else {
            revert InvalidStatus();
        }
    }

    // ───────────────────────────── Views ─────────────────────────────

    /// @notice Public game state. Card handles are not exposed here; see myCardHandle.
    function getGame(
        uint256 id
    )
        external
        view
        returns (
            address p1,
            address p2,
            Status status,
            uint256 pot,
            bool p1Bet,
            uint8 outcome,
            EndReason endReason,
            uint64 lastAction,
            bytes32 resultHandle
        )
    {
        Game storage g = _games[id];
        return (
            g.p1,
            g.p2,
            g.status,
            g.pot,
            g.p1Bet,
            g.outcome,
            g.endReason,
            g.lastAction,
            FHE.toBytes32(g.result)
        );
    }

    /// @notice Ciphertext handles for showdown hands. Card decryption remains restricted by the ACL.
    function cardHandles(uint256 id) external view returns (bytes32 c1, bytes32 c2) {
        Game storage g = _games[id];
        if (g.status != Status.Showdown && !(g.status == Status.Finished && g.endReason == EndReason.Showdown)) {
            revert InvalidStatus();
        }
        return (FHE.toBytes32(g.c1), FHE.toBytes32(g.c2));
    }

    /// @notice The caller's own encrypted card handle (for user decryption). Reverts for
    ///         non-players, and before the deal (Open / cancelled: no card exists yet).
    function myCardHandle(uint256 id) external view returns (bytes32) {
        Game storage g = _games[id];
        if (g.status == Status.Open || g.endReason == EndReason.Cancelled) revert InvalidStatus();
        if (g.p1 != address(0) && msg.sender == g.p1) return FHE.toBytes32(g.c1);
        if (g.p2 != address(0) && msg.sender == g.p2) return FHE.toBytes32(g.c2);
        revert NotAPlayer();
    }

    /// @notice Up to MAX_OPEN_LIST open game ids (newest-ish first; order not guaranteed after removals).
    function openGames() external view returns (uint256[] memory ids) {
        uint256 n = _openIds.length;
        uint256 k = n < MAX_OPEN_LIST ? n : MAX_OPEN_LIST;
        ids = new uint256[](k);
        for (uint256 i = 0; i < k; i++) {
            ids[i] = _openIds[n - 1 - i];
        }
    }

    function openGameCount() external view returns (uint256) {
        return _openIds.length;
    }

    // ─────────────────────────── Internals ───────────────────────────

    /// @dev Computes the encrypted showdown result (1 = p1 wins, 0 = tie, 2 = p2 wins),
    ///      makes only the result publicly decryptable, and moves to Showdown.
    function _startShowdown(uint256 id, Game storage g) private {
        ebool p1Higher = FHE.gt(g.c1, g.c2);
        ebool isTie = FHE.eq(g.c1, g.c2);

        euint8 tieOrP2 = FHE.select(isTie, FHE.asEuint8(0), FHE.asEuint8(2));
        euint8 r = FHE.select(p1Higher, FHE.asEuint8(1), tieOrP2);

        g.result = r;
        FHE.allowThis(r);
        FHE.makePubliclyDecryptable(r);

        g.status = Status.Showdown;
        g.lastAction = uint64(block.timestamp);

        emit ShowdownReady(id, FHE.toBytes32(r));
    }

    /// @dev The ONLY payout path. Credits virtual chips (internal accounting only).
    ///      outcome: 1 = p1 takes pot, 2 = p2 takes pot, 0 = split (odd chip to p1).
    function _finish(uint256 id, Game storage g, uint8 outcome, EndReason reason) private {
        g.outcome = outcome;
        g.endReason = reason;
        g.status = Status.Finished;
        g.lastAction = uint64(block.timestamp);

        uint256 pot = g.pot;
        g.pot = 0;

        if (pot > 0) {
            if (outcome == 1) {
                chips[g.p1] += pot;
            } else if (outcome == 2) {
                chips[g.p2] += pot;
            } else {
                uint256 half = pot / 2;
                chips[g.p2] += half;
                chips[g.p1] += pot - half;
            }
        }

        emit GameFinished(id, outcome, reason, pot);
    }

    /// @dev Debits virtual chips from a player's balance.
    function _take(address player, uint256 amount) private {
        if (chips[player] < amount) revert InsufficientChips();
        chips[player] -= amount;
    }

    /// @dev Swap-and-pop removal from the open-games list. No-op if not present.
    function _removeOpen(uint256 id) private {
        uint256 idxPlusOne = _openIndexPlusOne[id];
        if (idxPlusOne == 0) return;

        uint256 idx = idxPlusOne - 1;
        uint256 lastIdx = _openIds.length - 1;

        if (idx != lastIdx) {
            uint256 movedId = _openIds[lastIdx];
            _openIds[idx] = movedId;
            _openIndexPlusOne[movedId] = idx + 1;
        }

        _openIds.pop();
        delete _openIndexPlusOne[id];
    }

    /// @dev Reverts unless `timeout` seconds have elapsed since the game's last action.
    function _requireElapsed(Game storage g, uint256 timeout) private view {
        if (block.timestamp < uint256(g.lastAction) + timeout) revert TimeoutNotReached();
    }
}