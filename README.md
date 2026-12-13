# 🃏 Blind Bluff

**Blind Bluff is one-card poker where the pot is settled without publicly opening either card. At showdown, Zama FHEVM compares the encrypted cards and makes only the result publicly decryptable: Player 1 wins, Player 2 wins, or tie.**

Blind Bluff is a two-player bluffing game built on Zama's FHEVM. Each player is dealt an **encrypted** card from on-chain FHE randomness, and only the card's owner can directly decrypt it — including after settlement. The winner is computed **homomorphically** on ciphertexts. The public showdown outcome reveals rank information and can sometimes reveal an exact rank (see Confidentiality Design).

**Confidential-first:** the game's core mechanic depends on encryption. Bluffing only exists because hands are hidden, so it cannot be built honestly on a transparent chain.

> **Status:** Live on Ethereum Sepolia. Contract [`0xB8945eCAF05021826660fe238d27593eFf551369`](https://sepolia.etherscan.io/address/0xB8945eCAF05021826660fe238d27593eFf551369) · Demo https://jayhahn1.github.io/blind-bluff/ · Deploy tx https://sepolia.etherscan.io/tx/0xb44e851b7fe28b0efec1d71729b10b9bdfa34bdf8e6e511b66cd8f96baadc93e

---

## Call Their Bluff

**You are on the rail. P1 bets. Would you call?** Try a scripted example on the home screen without a wallet. Both cards are face down. Each player antes one chip and P1 bets one more, bringing the pot to three. Choose **Fold** or **Call** to compare your decision with P2’s.

- In example 1, P2 folds. P1 takes the 3-chip pot (+1 net). Was it a bluff? Only P1 knows — the contract never compared the cards.
- In example 2, P2 calls for one more chip and wins the 4-chip pot (+2 net). Only the showdown result code is publicly decryptable. Neither card is publicly opened, though the result can help a player infer the other rank.

**Play again** lets you change your choice. **Try example 2** switches hands. Neither example is an on-chain hand. Your choice stays in component memory and never changes the outcome or sends a transaction.

### Manual QA for Call Their Bluff

1. In each example, choose **Fold**, select **Play again**, then choose **Call**. Verify the comparison changes while P2’s action and payout stay fixed. Only example 2 should show the pot growing to four chips.
2. Use only Tab, Shift+Tab, Enter and Space. Verify focus moves to **Result** after a choice and returns to the prompt after replaying or switching examples.
3. With VoiceOver or NVDA, verify **Result** is announced once and the comparison and disclosure follow in reading order.
4. At 375px wide, check both prompts and results for clipping or horizontal scrolling. Verify the example number updates without revealing P2’s action in advance.

## How to Play

| Rule | Value |
|---|---|
| Starting chips | 100 free virtual chips per wallet (claim once) |
| Ante | 1 chip per player |
| Cards | One card per player, value **0–15**, higher wins |
| Player 1 | **Check** (go straight to showdown) or **Bet** |
| Player 2 (facing a bet) | **Fold** (P1 takes the pot, cards stay hidden) or **Call** (showdown) |
| Showdown | Higher card wins the pot |
| Tie | Pot is split; any odd chip goes to Player 1 |
| Timeouts | **10 min** to act; after expiry the waiting player can claim the pot. **No showdown timeout split** — the KMS proof settles a showdown at any time (anyone may submit it), so a losing player cannot race it for a refund |

Flow: **create → join (both cards dealt only now, after both antes) → peek at your own card → act → showdown (the frontend requests public decryption of the result, then a wallet confirms the `resolve` transaction) → payout**. Dealing after both antes means the host cannot screen a hand by cancelling and re-dealing before anyone joins.

---

## Confidentiality Design

### What stays encrypted
- **Each card** is an `euint8` handle. Only its owner can directly decrypt it, including after settlement. The contract has access to the ciphertext for encrypted computation.

### What is revealed
- **Only at showdown:** the result code (`0` = tie, `1` = Player 1 wins, `2` = Player 2 wins) is eligible for **public decryption**. There is no showdown timeout: settlement waits for the KMS-signed proof, which anyone may submit. The outcome reveals how the cards compare. Knowing one player's rank can reveal the other player's exact rank. A tie means the ranks match, a win with rank `1` means the losing rank is `0`, and a loss with rank `14` means the winning rank is `15`.

### Why this breaks on a transparent chain
- **Bluffing is impossible if hands are public.** Any player, or bot, reading contract storage knows the opponent's card.
- **Commit-reveal cannot deal a card that nobody knows.** In commit-reveal, someone always picks, and therefore knows, the value. Here the contract deals the card, and each player can decrypt their own card.

### On-chain randomness
- Cards come from `FHE.randEuint8(16)`, called twice (once per player), giving values in `0..15`.
- Randomness is generated **encrypted**. It is unknown to everyone, **including the deployer**, until an authorized decryption.

### Fairness and verifiability
- The showdown result code is publicly decrypted through the Zama KMS. The frontend submits the cleartext and the **KMS-signed decryption proof** back to the contract.
- The contract calls **`FHE.checkSignatures`** against the **stored result handle**. A forged or substituted result is rejected on-chain.
- Every action is a normal transaction you can inspect on Etherscan. ([contract on Etherscan](https://sepolia.etherscan.io/address/0xB8945eCAF05021826660fe238d27593eFf551369))
- **No host card-screening:** both cards are dealt in `joinGame`, after both
  antes are committed, so the host cannot peek, cancel for a refund, and
  re-deal until the hand looks good.
- **Proof beats timeout:** there is no showdown timeout split. Once the result
  is publicly decryptable, anyone can submit the KMS proof and settle; a
  player who knows they lost cannot claim a refund instead.

---

## Architecture
The project has two parts: a single Solidity contract and a static single-page frontend.

### Contract: `contracts/BlindBluff.sol`

| Function | Who calls it | What it does |
|---|---|---|
| `claimChips()` | Any player | Grants free virtual chips for play. |
| `createGame(...)` | Player 1 | Opens a table and escrows P1's ante. No card is dealt yet. |
| `joinGame(gameId)` | Player 2 | Joins an open table, escrows the ante, and deals **both** encrypted cards (both antes committed first). |
| `cancelOpenGame(gameId)` | Creator | Cancels an unjoined table and refunds the ante. |
| `act(gameId, bet)` | Player 1 | P1's move: check (`bet=false`, straight to showdown) or bet 1 chip. |
| `respond(gameId, call)` | Player 2 | P2's answer to a bet: fold (`call=false`, no comparison computed) or call 1 chip (showdown). |
| `resolve(gameId, ...)` | Anyone | Settles the showdown using the publicly decrypted result and pays the pot. |
| `claimTimeout(gameId)` | Waiting player | Claims the pot if the opponent stalls past the 10 min action deadline. Reverts in Showdown (proof settles instead). |
| `getGame(gameId)` | View | Returns the table state: players, status, pot, outcome, end reason, last-action time, and the result handle. |
| `cardHandles(gameId)` | View | Returns both encrypted card handles, only during/after a showdown. Handles are ciphertext references; decryption stays ACL-restricted to each owner. |
| `myCardHandle(gameId)` | View | Returns the caller's own encrypted card handle, used for user decryption. |
| `openGames()` | View | Lists the tables waiting for a second player. |

### Frontend: `frontend/`

The frontend is built with Vite, React, TypeScript, ethers v6 and `@zama-fhe/relayer-sdk` 0.4.x.

- **`src/App.tsx`**: the UI. It handles the lobby, the table invite URL, wallet reconnection, actions, and payout summary.
- **`src/fhevm.ts`**: relayer SDK setup. It covers user decryption (peeking at your card) and public decryption (the showdown).
- **`src/abi.ts`**: the contract ABI.
- **`src/config.ts`**: the `CONTRACT_ADDRESS` and chain settings.

### FHE footprint

- **Randomness:** 2× `FHE.randEuint8(16)` draws one card per player, in the range 0–15.
- **Comparison:** `FHE.gt`, `FHE.eq` and `FHE.select` pick the winner without decrypting.
- **Access control:** `FHE.allowThis` and `FHE.allow` let each player decrypt only their own card.
- **Public decryption:** 1 per game, at showdown only. A fold never triggers it.

## Local development
- `npm install`
- `npx hardhat compile`
- `npx hardhat test test/BlindBluff.ts` (14 tests, mock FHEVM)
- `cd frontend && npm install && npm run build`

## Deploying to Sepolia

Full step-by-step for the submitter (faucet options, funding, one-command
deploy, verification, two-wallet live round): see **`DEPLOY-JAY.md`**.

1. Claim Sepolia ETH from an address-only faucet (Alchemy to the history
   wallet, or the pk910 PoW faucet straight to the burner), then fund the
   burner with about 0.05 Sepolia ETH.
2. Set `PRIVATE_KEY` in your shell to the burner key (value never in chat,
   git, or a repo `.env`). Preflight: `npx hardhat accounts --network sepolia`
   must print the burner address.
3. `npx hardhat deploy --network sepolia --tags BlindBluff`, then `unset PRIVATE_KEY`.
4. `npx hardhat verify --network sepolia <address>` (optional, needs an
   Etherscan API key in Hardhat vars).
5. Set `CONTRACT_ADDRESS` in `frontend/src/config.ts`.
6. Rebuild: `cd frontend && npm run build`
7. Host `frontend/dist/` on any static host.

## Verifying a full round on Sepolia

1. Connect MetaMask on the Sepolia network.
2. Claim chips.
3. Create a table.
4. Click **Copy table link** and open it from a second wallet. Claim chips there, then click **Join table**. Refreshing the page reopens the linked table.
5. Each player peeks at their own card, which is decrypted for that player only.
6. Player 1 bets.
7. Player 2 calls.
8. Watch the round resolve: the frontend requests public decryption of the result, then one wallet confirms the `resolve` transaction (anyone may submit it).
9. Check the payout summary and the settlement transaction on Etherscan. The public decryption proof covers the result code.

**Fold path:** if a player folds, the other player wins the pot and the contract neither compares nor publicly opens the cards.

## Known limits

- Virtual chips only. No real money is involved.
- Two players per table.
- Cards range from 0 to 15.
- `relayer-sdk` 0.4.x is deprecated upstream. It is pinned here because the template ships it.
- Sepolia ETH is needed for gas. Testnet only.
- Showdown settlement depends on the Zama KMS/relayer producing the public
  decryption proof; there is deliberately no timeout split, so if decryption
  were unavailable the pot would wait (virtual chips only) rather than refund
  a player who knows they lost.
- The invite link is a public table locator: anyone with it can take the open
  seat before the intended guest. No seat reservation.

## Submission checklist

**Done**
- [x] Contract
- [x] Frontend
- [x] This README
- [x] Mock tests

**Pending**
- [ ] Sepolia deploy and demo URL
- [ ] 3-minute real-person video pitch (recorded by the submitter)
- [ ] X post (draft in `X_POST_DRAFT.md`)
- [ ] Submission form

## License

BSD-3-Clause-Clear. Built on [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template) by Zama.

---

## Current Status / Dashboard
> Updated: 2026-12-13 ~07:24 KST (daily check: Call Their Bluff implemented + Claude Ship 7.5 on 2026-12-12; deployed on Sepolia — version mismatch, redeploy decision pending; no new activity since 2026-12-12 ~14:30 KST)

| Item | State |
| --- | --- |
| Status | `reviewing` (tracker id 2) |
| Contract compile | OK (`npx hardhat compile`) |
| Mock tests | **14/14 passing** (fold case now also proves: result handle stays zero and both saved card handles deny public/opponent/spectator decryption after a fold) |
| Frontend build | OK (`npm run build`, dist ~421KB JS) |
| Outcome-only showdown | **Implemented + verified in mock** — only the win/tie result code is publicly decrypted; cards stay owner-decryptable only |
| Deal after both antes | **Implemented + tested** — `createGame` deals no card; `joinGame` deals both; `myCardHandle` reverts while Open/cancelled; Peek hidden until dealt |
| Showdown timeout semantics | **Implemented + tested** — showdown timeout split removed; `claimTimeout` reverts in Showdown; permissionless `resolve` (incl. spectator button) settles by KMS proof at any time |
| Shareable table link | Implemented — canonical URL with only `?table=<id>` + refresh recovery |
| Deployment | **Redeployed 2026-12-14 from latest local source (burner wallet)** — contract `0xB8945eCAF05021826660fe238d27593eFf551369`, tx `0xb44e851b7fe28b0efec1d71729b10b9bdfa34bdf8e6e511b66cd8f96baadc93e`, block 12332232. On-chain code 7,517 bytes, sha256 `f4f399327911a086314bafcfaade7202593abaf35270ac5dd9e82765ca8d8f79` — exact match with local artifact (ABI 42, confidentiality fixes included). Version mismatch resolved. Frontend config updated + build PASS |
| Video script / X draft | Ready, English (`VIDEO_SCRIPT.md` rewritten in English ~400 words, stale 1 h showdown-timeout claim removed; `X_POST_DRAFT.md` opens with an illustrative fold) |
| Disclosure receipt | Frontend result panel now states exactly what became public vs stayed private, per end reason (showdown/fold/timeout/cancelled); text-only, no contract change |
| 3-hand match | **Deferred past deadline** (Astra plan: 12–18 h + live validation, high submission risk; originality 6.5 → ~7.5 if done, completeness likely negative before 2026-12-15) |

**Done:** contract, frontend, README, mock tests 14/14, video script, X draft,
host-screening fix, showdown-timeout fix, faucet research, `DEPLOY-JAY.md`.
**Blocked:** GitHub repo/Pages approval → live two-wallet round (KMS/relayer unverified in mock). Call Their Bluff implemented 2026-12-12 (frontend only, build PASS, tests 14/14, Claude Ship 7.5).
**Open items:** live Sepolia round + KMS/relayer behavior unverified (mock
only); invite link is a public seat locator (no reservation).
**Next (Jay):** approve GitHub repo `jayhahn1/blind-bluff` + Pages → two-wallet live round → video → X post → submit form https://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming before 2026-12-15 20:59 KST.
**Reviews:** `~/workspace/crypto/reviews/blind-bluff-codex-round1.md`,
`blind-bluff-codex-round2.md`, `blind-bluff-master-prompt.md`,
`blind-bluff-originality-codex.md` (originality 6.5/10),
`blind-bluff-astra-plan.md` (gpt-6.2-astra: freeze contract, skip 3-hand match)
