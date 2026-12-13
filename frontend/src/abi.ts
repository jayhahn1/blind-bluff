// Human-readable ABI (ethers v6).
// Functions match the final interface exactly.
// EVENT PARAMETERS ARE ASSUMED. Verify them against BlindBluff.sol before relying on event parsing.
// A mismatch in parameter types changes the topic hash, and the event will silently not match.
// The App should rely on polling getGame(), not events.
export const BLIND_BLUFF_ABI = [
  // writes
  "function claimChips()",
  "function createGame() returns (uint256)",
  "function joinGame(uint256 id)",
  "function cancelOpenGame(uint256 id)",
  "function act(uint256 id, bool bet)",
  "function respond(uint256 id, bool call)",
  "function resolve(uint256 id, bytes abiEncodedClearValues, bytes decryptionProof)",
  "function claimTimeout(uint256 id)",

  // reads
  "function getGame(uint256 id) view returns (address p1, address p2, uint8 status, uint256 pot, bool p1Bet, uint8 outcome, uint8 endReason, uint64 lastAction, bytes32 resultHandle)",
  "function cardHandles(uint256 id) view returns (bytes32 p1Card, bytes32 p2Card)",
  // myCardHandle uses msg.sender: call it through a signer-connected contract.
  "function myCardHandle(uint256 id) view returns (bytes32)",
  "function openGames() view returns (uint256[])",
  "function openGameCount() view returns (uint256)",
  "function chips(address player) view returns (uint256)",
  "function gameCount() view returns (uint256)",

  // events (ASSUMED parameter lists — verify)
  "event GameCreated(uint256 indexed id, address indexed p1)",
  "event GameJoined(uint256 indexed id, address indexed p2)",
  "event PlayerActed(uint256 indexed id, bool bet)",
  "event PlayerResponded(uint256 indexed id, bool call)",
  "event ShowdownReady(uint256 indexed id, bytes32 resultHandle)",
  "event GameFinished(uint256 indexed id, uint8 outcome, uint8 endReason)",
  "event TimeoutClaimed(uint256 indexed id, address indexed claimer)",
  "event ChipsClaimed(address indexed player, uint256 amount)",
] as const;
