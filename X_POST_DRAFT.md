# X_POST_DRAFT.md — Blind Bluff

> **STATUS: LIVE ON SEPOLIA.** Contract 0xB8945eCAF05021826660fe238d27593eFf551369. Demo https://jayhahn1.github.io/blind-bluff/ (after Pages publish).
>
>
> 🚫 **DO NOT POST until both links resolve and a full game (deal → bet/call → showdown) has been played end-to-end on Sepolia.**
>
> Length notes: X counts each link as 23 chars, each emoji as 2, and each Korean character as 2. Thread estimates include these weights.

---

## Main post (English)

🃏 Blind Bluff

Example hand, scripted. No wallet needed.
P1 bets. From the rail, would you call?

P2 folded. P1 takes 3 (+1 net).
Was it a bluff? Only P1 knows — the contract never compared the cards.

Live on Sepolia
https://jayhahn1.github.io/blind-bluff/

#Zama #FHEVM #ConfidentialGaming

---

## Thread

### Post 2 — how it works (~257 / 280 with Etherscan URL)

How it works: each player gets an encrypted random card (0–15) via FHE.randEuint8 — only the owner can decrypt it.
P1 checks/bets, P2 folds/calls. Showdown reveals only the result, via a KMS-signed proof verified on-chain.

Contract: https://sepolia.etherscan.io/address/0xB8945eCAF05021826660fe238d27593eFf551369

### Post 3 — how to try it (~255 / 280)

Try it (once live):
1. Switch your wallet to Sepolia
2. Claim free virtual chips
3. Open a table with a second wallet or a friend
No real money involved.

Built for the Zama Developer Program Mainnet Season 5 — Confidential Gaming.
https://jayhahn1.github.io/blind-bluff/

---

## Main post (Korean) — ~228 / 280 weighted

🃏 Blind Bluff: Zama FHEVM으로 카드가 온체인 암호화되는 1장 포커.

내 카드는 나만 복호화. 폴드하면 비교 자체가 없음. 쇼다운엔 승·패·무승부 결과만 공개 복호화.

Sepolia 라이브 (무료 칩):
https://jayhahn1.github.io/blind-bluff/

#Zama #FHEVM #ConfidentialGaming
