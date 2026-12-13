# Blind Bluff: 3-Minute Video Pitch Script (Jay)

> ⚠️ **Jay must record this in person, in his own voice and on camera.** The submission rules do **not** allow AI-generated video or AI voice (TTS, voice cloning, avatars).
>
> **Live on Sepolia.** Contract 0xB8945eCAF05021826660fe238d27593eFf551369 · Demo https://jayhahn1.github.io/blind-bluff/
>
> Language: **English** (all submitted deliverables are in English). Narration below is ~400 words ≈ 3 minutes at a natural pace; rehearse once with a timer and trim pauses, not facts.

- **Total length:** 3:00
- **Demo setup:** two browser windows side by side. Left is Player 1 (wallet A), right is Player 2 (wallet B). Designate ONE wallet to confirm the settlement transaction; both windows may prompt for it.

---

## 0:00–0:20 | Hook: poker with public hands is broken

**Script (read verbatim):**
> If your opponent can see your hand, poker is not a game. But blockchains are public by default: put a card on-chain and anyone can read it. So on-chain poker meant trusting a server, or giving up fairness. Blind Bluff fixes that with FHE.

**On screen:**
- Jay's face (webcam, from the chest up).
- Optional cut-in for 2–3 seconds: an ordinary Etherscan transaction showing its input data in plain text, captioned "on-chain = public".

**Recording tip:** Memorize the first sentence and say it looking straight into the lens. Do not read it off the screen.

---

## 0:20–0:50 | What Blind Bluff is

**Script (read verbatim):**
> Hi, I'm Jay. Blind Bluff is one-card poker where the pot is settled without publicly opening either card. Each player gets one encrypted card, zero to fifteen. Player 1 checks or bets; Player 2 folds or calls. At showdown, Zama FHEVM compares the encrypted cards, and only the result — win, loss, or tie — becomes publicly decryptable. Free virtual chips, built for Zama Season 5, Confidential Gaming.

**On screen:**
- Webcam, then a cut to the frontend title screen (the tagline under the title states the same claim).
- Caption while rules are explained:
  - `P1: check / bet 1`
  - `P2: fold / call 1`
  - `Cards 0–15, encrypted`

---

## 0:50–1:40 | Live demo walkthrough

**Script (read verbatim):**
> Left is Player 1, right is Player 2. Both claim a hundred free chips. Player 1 creates a table, shares the link, Player 2 joins. Only now, after both antes, are the cards dealt — the host cannot peek and cancel. Each player peeks with one signature; only your own card decrypts, in your browser. You see both because I control both windows; an on-chain observer sees neither. Bet, call. The frontend requests public decryption of the result, one wallet confirms settlement, and the pot is paid. The disclosure line states what became public — result and payout — and what did not: neither card. Etherscan verifies the settlement; no card value exists in plaintext.

**On screen (screen recording, two windows side by side):**
1. Both windows: **Claim 100 chips**, balance shows 100.
2. Left: **Create table**. Copy table link. Right: open link, **Join table**.
3. Left: **Peek at my card**, signature, P1's card appears. Right: **Peek**, P2's card appears. Caption: `Each window decrypts only its own card`.
4. Left: **Bet**. Right: **Call**.
5. Showdown: relayer request, then ONE wallet confirms **Resolve showdown**. Result and payout appear.
6. Zoom on the disclosure receipt line under the result.
7. Open the settlement tx on Sepolia Etherscan. Caption: `https://sepolia.etherscan.io/address/0xB8945eCAF05021826660fe238d27593eFf551369` (fill in after deployment).

**Recording tip:** Sepolia transactions take seconds to dozens of seconds. Record voice and screen separately and cut the waiting time in editing. Do not speed up or fake transaction results — only cut the wait.

---

## 1:40–2:00 | Call Their Bluff

**Script (read verbatim):**
> Watch this scripted example from the rail. Two antes and a bet make three chips. I’d call. Player two actually folded. Player one nets one chip. Was it a bluff? Only player one knows. The contract never compared the cards.

**On screen**
- Show “Scripted example · Not an on-chain hand · No wallet needed” and choose **Call**.
- Highlight the two decisions and the fold receipt. Tap **Try example 2**, choose **Fold**, and show P2’s actual call and 4-chip win (+2 net). Tap **Play again**.

---

## 2:00–2:20 | What showdown reveals

**Script (read verbatim):**
> Compare that with our showdown. Only the result code is publicly decryptable. Each player can directly decrypt only their own card. But the result gives clues. If you win with a one, you know your opponent held a zero.

**On screen**
- Return to the two-wallet showdown receipt. Highlight the rank inference caveat.
- Caption the hypothetical example separately as “Example: rank 1 wins → opponent held 0”.

---

## 2:20–2:50 | Fairness and verifiability

**Script (read verbatim):**
> Why is it fair? No server, no dealer: cards come from on-chain FHE randomness. Public decryption returns with a KMS-signed proof, verified on-chain before a showdown payout — a forged result cannot pass. Stall on your turn and the waiting player claims the pot after ten minutes. Showdown has no timeout split: anyone can submit the proof, so a losing player cannot race it for a refund.

**On screen:**
- Code close-up of the `FHE.checkSignatures` call.
- Flow caption: `result handle → KMS-signed proof → checkSignatures → payout`
- Timeout caption: `10 min to act · showdown settles by proof, anyone may submit`

---

## 2:50–3:00 | Close and links

**Script (read verbatim):**
> Blind Bluff: the pot is settled, neither card publicly opened. Demo, contract, and code are in the description. Try a hand. Thank you.

**On screen:**
- Webcam, end card overlaid:
  - Demo: `https://jayhahn1.github.io/blind-bluff/` (fill in after deployment)
  - Contract: `https://sepolia.etherscan.io/address/0xB8945eCAF05021826660fe238d27593eFf551369` (fill in after deployment)
  - `#Zama #FHEVM #ConfidentialGaming`

---

## Pre-recording checklist

- [ ] **Sepolia ETH in 2 wallets**: separate wallets for P1 and P2, each with enough Sepolia ETH for several transactions
- [ ] **Demo URL live**: deployment done; `https://jayhahn1.github.io/blind-bluff/` and `https://sepolia.etherscan.io/address/0xB8945eCAF05021826660fe238d27593eFf551369` replaced with real values everywhere
- [ ] **MetaMask on the Sepolia network**: both wallets (two browser profiles or two browsers)
- [ ] **Rehearse one full game**: Claim, Create, Join, Peek, Bet, Call, Resolve all succeed at least once beforehand; decide which wallet confirms Resolve
- [ ] **Time the narration** once end-to-end (target ≤ 3:00)
- [ ] **Screen recorder ready**: 1080p or higher; system notifications off
- [ ] **Quiet room**: fans and notifications off; mic test done
- [ ] **Webcam**: lighting from the front, camera at eye level
- [ ] **Final check**: no AI video or AI voice used anywhere; your own face and voice only
