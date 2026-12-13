// BlindBluff deployed on Ethereum Sepolia (chain 11155111), block 12332232,
// deploy tx 0xb44e851b7fe28b0efec1d71729b10b9bdfa34bdf8e6e511b66cd8f96baadc93e
// (2026-12-14, redeployed from latest local source with the burner wallet).
// On-chain code verified: 7,517 bytes, sha256
// f4f399327911a086314bafcfaade7202593abaf35270ac5dd9e82765ca8d8f79 — exact
// match with the local artifact (ABI 42, outcome-only showdown fixes included).
export const CONTRACT_ADDRESS = "0xB8945eCAF05021826660fe238d27593eFf551369";

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_CHAIN_ID_HEX = "0xaa36a7";

// UMD build of the relayer SDK. The "/bundle" entry re-exports from window.relayerSDK,
// so fhevm.ts injects this script before importing "/bundle".
// UNCERTAIN: exact CDN host/path for 0.4.1. Verify against the README in
// node_modules/@zama-fhe/relayer-sdk. Older docs used cdn.zama.ai.
export const RELAYER_SDK_CDN_URL =
  "https://cdn.zama.org/relayer-sdk-js/0.4.1/relayer-sdk-js.umd.cjs";

// Cards are plain values 0..15. 15 is the highest card. No suits, no rank names.
export function cardLabel(value: number | bigint): string {
  return String(value);
}

export const STATUS_LABELS = ["None", "Open", "P1 to act", "P2 to respond", "Showdown", "Finished"] as const;
export const END_REASON_LABELS = ["None", "Showdown", "Fold", "Timeout", "Cancelled"] as const;
export const OUTCOME_LABELS = ["Tie", "Player 1 wins", "Player 2 wins"] as const;
