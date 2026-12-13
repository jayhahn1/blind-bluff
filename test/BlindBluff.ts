// test/BlindBluff.ts
//
// Mock-mode Hardhat tests for BlindBluff.
// Run with: npx hardhat test test/BlindBluff.ts
//
// DEPLOYMENT CHOICE: the contract is deployed directly with
// ethers.getContractFactory("BlindBluff") in a beforeEach. This avoids depending
// on deploy scripts or `deployments.fixture`. Each test gets a fresh contract.
//
// Contracts are typed as `any` on purpose. The file then does not depend on the
// typechain output directory layout (e.g. ../types).

import { ethers, fhevm, deployments } from "hardhat"; // `deployments` intentionally unused (see note above)
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";

void deployments; // keep import as requested without lint complaints

// ---- Enum mirrors -----------------------------------------------------------
const Status = {
  None: 0n,
  Open: 1n,
  P1ToAct: 2n,
  P2ToRespond: 3n,
  Showdown: 4n,
  Finished: 5n,
} as const;

const EndReason = {
  None: 0n,
  Showdown: 1n,
  Fold: 2n,
  Timeout: 3n,
  Cancelled: 4n,
} as const;

const STARTING_CHIPS = 100n;
const DECK_SIZE = 16n;
const ACTION_TIMEOUT = 10 * 60; // seconds

type Signers = {
  deployer: HardhatEthersSigner;
  alice: HardhatEthersSigner;
  bob: HardhatEthersSigner;
  carol: HardhatEthersSigner;
  fresh: HardhatEthersSigner;
};

type GameView = {
  p1: string;
  p2: string;
  status: bigint;
  pot: bigint;
  p1Bet: boolean;
  outcome: bigint;
  endReason: bigint;
  lastAction: bigint;
  resultHandle: string;
};

// getGame returns a tuple. Read it by index so we do not depend on named outputs.
async function readGame(contract: any, id: bigint): Promise<GameView> {
  const g = await contract.getGame(id);
  return {
    p1: g[0] as string,
    p2: g[1] as string,
    status: BigInt(g[2]),
    pot: BigInt(g[3]),
    p1Bet: Boolean(g[4]),
    outcome: BigInt(g[5]),
    endReason: BigInt(g[6]),
    lastAction: BigInt(g[7]),
    resultHandle: g[8] as string,
  };
}

describe("BlindBluff", function () {
  let signers: Signers;
  let contract: any;
  let contractAddress: string;

  before(async function () {
    const eth = await ethers.getSigners();
    signers = {
      deployer: eth[0],
      alice: eth[1],
      bob: eth[2],
      carol: eth[3],
      fresh: eth[4],
    };
  });

  beforeEach(async function () {
    this.timeout(300_000);
    if (!fhevm.isMock) {
      console.warn("This hardhat test suite can only run in FHEVM mock mode (hardhat network).");
      this.skip();
    }
    const factory = await ethers.getContractFactory("BlindBluff");
    contract = await factory.connect(signers.deployer).deploy();
    await contract.waitForDeployment();
    contractAddress = await contract.getAddress();
  });

  // ---- Helpers --------------------------------------------------------------

  async function claimBoth() {
    await (await contract.connect(signers.alice).claimChips()).wait();
    await (await contract.connect(signers.bob).claimChips()).wait();
  }

  async function createAsAlice(): Promise<bigint> {
    const id: bigint = await contract.connect(signers.alice).createGame.staticCall();
    await (await contract.connect(signers.alice).createGame()).wait();
    return BigInt(id);
  }

  async function createAndJoin(): Promise<bigint> {
    const id = await createAsAlice();
    await (await contract.connect(signers.bob).joinGame(id)).wait();
    return id;
  }

  async function decryptOwnCard(id: bigint, who: HardhatEthersSigner): Promise<bigint> {
    const handle: string = await contract.connect(who).myCardHandle(id);
    expect(handle).to.not.eq(ethers.ZeroHash);
    const clear = await fhevm.userDecryptEuint(FhevmType.euint8, handle, contractAddress, who);
    return BigInt(clear);
  }

  async function expectPrivateCards(c1: string, c2: string) {
    for (const [handle, opponent] of [[c1, signers.bob], [c2, signers.alice]] as const) {
      await expect(fhevm.publicDecrypt([handle])).to.be.rejectedWith("not allowed for public decryption");
      for (const who of [opponent, signers.carol]) {
        await expect(
          fhevm.userDecryptEuint(FhevmType.euint8, handle, contractAddress, who),
        ).to.be.rejectedWith("not authorized to user decrypt");
      }
    }
  }

  // Verify the encrypted result, mock KMS proof, and payouts for check and bet/call.
  async function resolveAndCheck(id: bigint, potTotal: bigint, contribEach: bigint) {
    const g = await readGame(contract, id);
    expect(g.status).to.eq(Status.Showdown);
    expect(g.pot).to.eq(potTotal);
    expect(g.resultHandle).to.not.eq(ethers.ZeroHash);

    // Once in Showdown, cardHandles must be readable.
    const ch = await contract.cardHandles(id);
    expect(ch[0]).to.not.eq(ethers.ZeroHash);
    expect(ch[1]).to.not.eq(ethers.ZeroHash);
    await expectPrivateCards(ch[0], ch[1]);

    const c1 = await decryptOwnCard(id, signers.alice);
    const c2 = await decryptOwnCard(id, signers.bob);
    expect(c1 >= 0n && c1 < DECK_SIZE).to.eq(true);
    expect(c2 >= 0n && c2 < DECK_SIZE).to.eq(true);

    // Clear result through the high-level helper.
    const clearResult = BigInt(await fhevm.publicDecryptEuint(FhevmType.euint8, g.resultHandle));
    expect(clearResult <= 2n).to.eq(true);

    const aliceBefore: bigint = await contract.chips(signers.alice.address);
    const bobBefore: bigint = await contract.chips(signers.bob.address);
    // Sanity: before payout, each player has STARTING_CHIPS - contribution.
    expect(aliceBefore).to.eq(STARTING_CHIPS - contribEach);
    expect(bobBefore).to.eq(STARTING_CHIPS - contribEach);

    const pub = await fhevm.publicDecrypt([g.resultHandle]);

    // Cross-check: the ABI-encoded clear value must match publicDecryptEuint.
    const [decodedFromAbi] = ethers.AbiCoder.defaultAbiCoder().decode(["uint256"], pub.abiEncodedClearValues);
    expect(BigInt(decodedFromAbi)).to.eq(clearResult);

    await (await contract.connect(signers.carol).resolve(id, pub.abiEncodedClearValues, pub.decryptionProof)).wait();

    const after = await readGame(contract, id);
    expect(after.status).to.eq(Status.Finished);
    expect(after.endReason).to.eq(EndReason.Showdown);
    expect(after.outcome).to.eq(clearResult);

    const aliceAfter: bigint = await contract.chips(signers.alice.address);
    const bobAfter: bigint = await contract.chips(signers.bob.address);

    if (c1 > c2) {
      expect(aliceAfter - aliceBefore).to.eq(potTotal);
      expect(bobAfter - bobBefore).to.eq(0n);
    } else if (c1 < c2) {
      expect(aliceAfter - aliceBefore).to.eq(0n);
      expect(bobAfter - bobBefore).to.eq(potTotal);
    } else {
      expect(aliceAfter - aliceBefore).to.eq(potTotal / 2n);
      expect(bobAfter - bobBefore).to.eq(potTotal / 2n);
    }
    // Chip conservation.
    expect(aliceAfter + bobAfter).to.eq(2n * STARTING_CHIPS);

    await expectPrivateCards(ch[0], ch[1]);

    // Replay must revert.
    await expect(
      contract.connect(signers.carol).resolve(id, pub.abiEncodedClearValues, pub.decryptionProof),
    ).to.be.revertedWithCustomError(contract, "InvalidStatus");

  }

  // ---- 1. claimChips ----------------------------------------------------------

  it("1. claimChips gives 100 chips once; second claim reverts AlreadyClaimed", async function () {
    this.timeout(300_000);
    expect(await contract.hasClaimed(signers.alice.address)).to.eq(false);
    await (await contract.connect(signers.alice).claimChips()).wait();
    expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS);
    expect(await contract.hasClaimed(signers.alice.address)).to.eq(true);
    await expect(contract.connect(signers.alice).claimChips()).to.be.revertedWithCustomError(
      contract,
      "AlreadyClaimed",
    );
  });

  // ---- 2. createGame ----------------------------------------------------------

  it("2. createGame: event, Open status, pot 1, ante taken, listed, NO card dealt before opponent antes", async function () {
    this.timeout(300_000);
    await claimBoth();

    const expectedId: bigint = await contract.connect(signers.alice).createGame.staticCall();
    await expect(contract.connect(signers.alice).createGame()).to.emit(contract, "GameCreated");
    const id = BigInt(expectedId);

    const g = await readGame(contract, id);
    expect(g.p1).to.eq(signers.alice.address);
    expect(g.p2).to.eq(ethers.ZeroAddress);
    expect(g.status).to.eq(Status.Open);
    expect(g.pot).to.eq(1n);
    expect(g.endReason).to.eq(EndReason.None);
    expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS - 1n);

    const open: bigint[] = (await contract.openGames()).map((x: any) => BigInt(x));
    expect(open).to.include(id);
    expect(await contract.openGameCount()).to.eq(BigInt(open.length));
    expect(await contract.gameCount()).to.be.gte(1n);

    // No card exists while Open: the host cannot peek, screen, cancel and re-deal.
    await expect(contract.connect(signers.alice).myCardHandle(id)).to.be.revertedWithCustomError(
      contract,
      "InvalidStatus",
    );
    await expect(contract.connect(signers.bob).myCardHandle(id)).to.be.reverted;
    await expect(contract.connect(signers.carol).myCardHandle(id)).to.be.reverted;

    // cardHandles is not available while the game is Open.
    await expect(contract.cardHandles(id)).to.be.reverted;
  });

  // ---- 3. joinGame ------------------------------------------------------------

  it("3. joinGame: bob joins, both cards dealt only now, P1ToAct, pot 2; self-join and double-join revert", async function () {
    this.timeout(300_000);
    await claimBoth();
    await (await contract.connect(signers.carol).claimChips()).wait();
    const id = await createAsAlice();

    // Alice cannot join her own game.
    await expect(contract.connect(signers.alice).joinGame(id)).to.be.reverted;

    await (await contract.connect(signers.bob).joinGame(id)).wait();

    const g = await readGame(contract, id);
    expect(g.p2).to.eq(signers.bob.address);
    expect(g.status).to.eq(Status.P1ToAct);
    expect(g.pot).to.eq(2n);
    expect(await contract.chips(signers.bob.address)).to.eq(STARTING_CHIPS - 1n);

    const open: bigint[] = (await contract.openGames()).map((x: any) => BigInt(x));
    expect(open).to.not.include(id);

    const bobCard = await decryptOwnCard(id, signers.bob);
    expect(bobCard >= 0n && bobCard < DECK_SIZE).to.eq(true);
    // Alice's card exists only after bob anted, too.
    const aliceCard = await decryptOwnCard(id, signers.alice);
    expect(aliceCard >= 0n && aliceCard < DECK_SIZE).to.eq(true);
    const h1: string = await contract.connect(signers.alice).myCardHandle(id);
    const h2: string = await contract.connect(signers.bob).myCardHandle(id);
    expect(h1).to.not.eq(ethers.ZeroHash);
    expect(h2).to.not.eq(ethers.ZeroHash);
    expect(h1).to.not.eq(h2);

    // Joining twice, or a third party joining a full game, reverts.
    await expect(contract.connect(signers.bob).joinGame(id)).to.be.reverted;
    await expect(contract.connect(signers.carol).joinGame(id)).to.be.reverted;
    await expect(contract.connect(signers.carol).myCardHandle(id)).to.be.reverted;
  });

  // ---- 4. Check -> Showdown -> resolve -------------------------------------------

  it("4. check -> showdown -> resolve pays pot 2 per card comparison; replay reverts", async function () {
    this.timeout(600_000);
    await claimBoth();
    const id = await createAndJoin();

    await expect(contract.connect(signers.alice).act(id, false)).to.emit(contract, "ShowdownReady");
    const g = await readGame(contract, id);
    expect(g.status).to.eq(Status.Showdown);
    expect(g.p1Bet).to.eq(false);

    await resolveAndCheck(id, 2n, 1n);
  });

  for (const invalidSubmission of ["an in-range forged result", "an invalid proof", "another table's valid proof"] as const) {
    it(`rejects ${invalidSubmission} during showdown and accepts the correct proof`, async function () {
      this.timeout(300_000);
      await claimBoth();
      const id = await createAndJoin();
      await (await contract.connect(signers.alice).act(id, false)).wait();

      const game = await readGame(contract, id);
      const proof = await fhevm.publicDecrypt([game.resultHandle]);
      const abi = ethers.AbiCoder.defaultAbiCoder();
      const [result] = abi.decode(["uint256"], proof.abiEncodedClearValues);
      let clearValues = proof.abiEncodedClearValues;
      let decryptionProof = proof.decryptionProof;

      if (invalidSubmission === "an in-range forged result") {
        clearValues = abi.encode(["uint256"], [(result + 1n) % 3n]);
      } else if (invalidSubmission === "an invalid proof") {
        decryptionProof = "0x";
      } else {
        const otherId = await createAndJoin();
        await (await contract.connect(signers.alice).act(otherId, false)).wait();
        const otherGame = await readGame(contract, otherId);
        expect(otherGame.resultHandle).to.not.eq(game.resultHandle);
        const otherProof = await fhevm.publicDecrypt([otherGame.resultHandle]);
        clearValues = otherProof.abiEncodedClearValues;
        decryptionProof = otherProof.decryptionProof;
      }

      const aliceBefore = await contract.chips(signers.alice.address);
      const bobBefore = await contract.chips(signers.bob.address);
      expect(game.status).to.eq(Status.Showdown);
      expect(game.pot).to.eq(2n);
      await expect(contract.connect(signers.carol).resolve(id, clearValues, decryptionProof)).to.be.reverted;

      const afterRejection = await readGame(contract, id);
      expect(afterRejection.status).to.eq(game.status);
      expect(afterRejection.pot).to.eq(game.pot);
      expect(await contract.chips(signers.alice.address)).to.eq(aliceBefore);
      expect(await contract.chips(signers.bob.address)).to.eq(bobBefore);

      await (await contract.connect(signers.carol).resolve(id, proof.abiEncodedClearValues, proof.decryptionProof)).wait();
      const settled = await readGame(contract, id);
      expect(settled.status).to.eq(Status.Finished);
      expect(settled.pot).to.eq(0n);
      expect(settled.outcome).to.eq(result);
    });
  }

  // ---- 5. Bet -> Fold -----------------------------------------------------------

  it("5. bet -> fold: alice wins pot 3, Finished/Fold, cards never revealed", async function () {
    this.timeout(300_000);
    await claimBoth();
    const id = await createAndJoin();
    // Capture both card handles while each owner can still fetch their own.
    // After a fold, cardHandles() reverts, so these saved handles are what an
    // observer could actually hold; the ACL must still deny everyone else.
    const c1: string = await contract.connect(signers.alice).myCardHandle(id);
    const c2: string = await contract.connect(signers.bob).myCardHandle(id);
    expect(c1).to.not.eq(ethers.ZeroHash);
    expect(c2).to.not.eq(ethers.ZeroHash);

    await (await contract.connect(signers.alice).act(id, true)).wait();
    let g = await readGame(contract, id);
    expect(g.status).to.eq(Status.P2ToRespond);
    expect(g.p1Bet).to.eq(true);
    expect(g.pot).to.eq(3n);
    expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS - 2n);

    await (await contract.connect(signers.bob).respond(id, false)).wait();
    g = await readGame(contract, id);
    expect(g.status).to.eq(Status.Finished);
    expect(g.endReason).to.eq(EndReason.Fold);

    expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS - 2n + 3n);
    expect(await contract.chips(signers.bob.address)).to.eq(STARTING_CHIPS - 1n);

    await expect(contract.cardHandles(id)).to.be.reverted;
    // No comparison was ever computed: the result handle stays zero, so there
    // is nothing publicly decryptable. Both saved card handles remain
    // owner-only — public, opponent, and spectator decryption all denied.
    expect(g.resultHandle).to.eq(ethers.ZeroHash);
    await expectPrivateCards(c1, c2);
  });

  // ---- 6. Bet -> Call -> Showdown -> resolve --------------------------------------

  it("6. bet -> call -> showdown -> resolve pays pot 4 per card comparison", async function () {
    this.timeout(600_000);
    await claimBoth();
    const id = await createAndJoin();

    await (await contract.connect(signers.alice).act(id, true)).wait();
    await expect(contract.connect(signers.bob).respond(id, true)).to.emit(contract, "ShowdownReady");

    expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS - 2n);
    expect(await contract.chips(signers.bob.address)).to.eq(STARTING_CHIPS - 2n);

    await resolveAndCheck(id, 4n, 2n);
  });

  // ---- 7. Timeout ------------------------------------------------------------------

  it("7. timeout: bob does not respond; early claim reverts, later alice claims pot 3", async function () {
    this.timeout(300_000);
    await claimBoth();
    const id = await createAndJoin();

    await (await contract.connect(signers.alice).act(id, true)).wait();

    await expect(contract.connect(signers.alice).claimTimeout(id)).to.be.revertedWithCustomError(
      contract,
      "TimeoutNotReached",
    );

    await time.increase(ACTION_TIMEOUT + 1);

    await (await contract.connect(signers.alice).claimTimeout(id)).wait();
    const g = await readGame(contract, id);
    expect(g.status).to.eq(Status.Finished);
    expect(g.endReason).to.eq(EndReason.Timeout);
    expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS - 2n + 3n);
    expect(await contract.chips(signers.bob.address)).to.eq(STARTING_CHIPS - 1n);

    await expect(contract.cardHandles(id)).to.be.reverted;
  });

  // ---- 8. cancelOpenGame -----------------------------------------------------------

  it("8. cancelOpenGame refunds the ante: Finished/Cancelled, chips back to 100", async function () {
    this.timeout(300_000);
    await (await contract.connect(signers.alice).claimChips()).wait();
    const id = await createAsAlice();
    expect(await contract.chips(signers.alice.address)).to.eq(99n);

    await (await contract.connect(signers.alice).cancelOpenGame(id)).wait();
    expect(await contract.chips(signers.alice.address)).to.eq(99n + 1n);

    const g = await readGame(contract, id);
    expect(g.status).to.eq(Status.Finished);
    expect(g.endReason).to.eq(EndReason.Cancelled);

    const open: bigint[] = (await contract.openGames()).map((x: any) => BigInt(x));
    expect(open).to.not.include(id);

    // A cancelled game cannot be joined.
    await (await contract.connect(signers.bob).claimChips()).wait();
    await expect(contract.connect(signers.bob).joinGame(id)).to.be.reverted;
  });

  // ---- 9. Negative cases ------------------------------------------------------------

  it("9. negatives: wrong-player act/respond, act before join, create without chips", async function () {
    this.timeout(300_000);
    await claimBoth();

    // act before join reverts.
    const openId = await createAsAlice();
    await expect(contract.connect(signers.alice).act(openId, false)).to.be.reverted;
    await (await contract.connect(signers.alice).cancelOpenGame(openId)).wait();

    const id = await createAndJoin();

    // Bob cannot act; Alice cannot respond before acting.
    await expect(contract.connect(signers.bob).act(id, true)).to.be.reverted;
    await expect(contract.connect(signers.carol).act(id, true)).to.be.reverted;
    await expect(contract.connect(signers.alice).respond(id, true)).to.be.reverted;

    await (await contract.connect(signers.alice).act(id, true)).wait();

    // In P2ToRespond: alice cannot respond, and alice cannot act again.
    await expect(contract.connect(signers.alice).respond(id, true)).to.be.reverted;
    await expect(contract.connect(signers.alice).act(id, false)).to.be.reverted;
    await expect(contract.connect(signers.carol).respond(id, false)).to.be.reverted;

    // Fresh signer with no claim cannot create a game.
    expect(await contract.chips(signers.fresh.address)).to.eq(0n);
    await expect(contract.connect(signers.fresh).createGame()).to.be.revertedWithCustomError(
      contract,
      "InsufficientChips",
    );
  });

  // ---- 10. Host card-screening -------------------------------------------------

  it("10. host cannot see a card before opponent antes, and cannot cancel after the deal", async function () {
    this.timeout(300_000);
    await claimBoth();

    // Screening loop is impossible: every open table is cardless, so cancelling
    // and re-creating reveals nothing to select on.
    for (let i = 0; i < 2; i++) {
      const openId = await createAsAlice();
      await expect(contract.connect(signers.alice).myCardHandle(openId)).to.be.revertedWithCustomError(
        contract,
        "InvalidStatus",
      );
      await (await contract.connect(signers.alice).cancelOpenGame(openId)).wait();
      expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS);
      // Cancelled tables stay cardless.
      await expect(contract.connect(signers.alice).myCardHandle(openId)).to.be.revertedWithCustomError(
        contract,
        "InvalidStatus",
      );
    }

    const id = await createAndJoin();
    const aliceCard = await decryptOwnCard(id, signers.alice);
    const bobCard = await decryptOwnCard(id, signers.bob);
    expect(aliceCard >= 0n && aliceCard < DECK_SIZE).to.eq(true);
    expect(bobCard >= 0n && bobCard < DECK_SIZE).to.eq(true);

    // Once dealt (both antes committed), the host cannot cancel for a refund.
    await expect(contract.connect(signers.alice).cancelOpenGame(id)).to.be.revertedWithCustomError(
      contract,
      "InvalidStatus",
    );
    const g = await readGame(contract, id);
    expect(g.status).to.eq(Status.P1ToAct);
    expect(g.pot).to.eq(2n);
  });

  // ---- 11. Showdown proof overrides timeout -------------------------------------

  it("11. showdown: no timeout split even after 2h; KMS proof settles, timeout cannot take the pot", async function () {
    this.timeout(300_000);
    await claimBoth();
    const id = await createAndJoin();
    await (await contract.connect(signers.alice).act(id, false)).wait();

    const g = await readGame(contract, id);
    expect(g.status).to.eq(Status.Showdown);
    expect(g.pot).to.eq(2n);

    // The result is already publicly decryptable at this point.
    const pub = await fhevm.publicDecrypt([g.resultHandle]);
    const [result] = ethers.AbiCoder.defaultAbiCoder().decode(["uint256"], pub.abiEncodedClearValues);

    // Well past the old 1h showdown timeout: neither player (incl. the loser)
    // nor a spectator can claim a timeout split.
    await time.increase(2 * 60 * 60 + 1);
    for (const who of [signers.alice, signers.bob, signers.carol]) {
      await expect(contract.connect(who).claimTimeout(id)).to.be.revertedWithCustomError(
        contract,
        "InvalidStatus",
      );
    }
    const still = await readGame(contract, id);
    expect(still.status).to.eq(Status.Showdown);
    expect(still.pot).to.eq(2n);
    expect(await contract.chips(signers.alice.address)).to.eq(STARTING_CHIPS - 1n);
    expect(await contract.chips(signers.bob.address)).to.eq(STARTING_CHIPS - 1n);

    // The proof still settles the hand exactly, submitted by a spectator.
    await (await contract.connect(signers.carol).resolve(id, pub.abiEncodedClearValues, pub.decryptionProof)).wait();
    const after = await readGame(contract, id);
    expect(after.status).to.eq(Status.Finished);
    expect(after.endReason).to.eq(EndReason.Showdown);
    expect(after.outcome).to.eq(BigInt(result));
    const aliceAfter: bigint = await contract.chips(signers.alice.address);
    const bobAfter: bigint = await contract.chips(signers.bob.address);
    if (BigInt(result) === 1n) {
      expect(aliceAfter).to.eq(STARTING_CHIPS + 1n);
      expect(bobAfter).to.eq(STARTING_CHIPS - 1n);
    } else if (BigInt(result) === 2n) {
      expect(aliceAfter).to.eq(STARTING_CHIPS - 1n);
      expect(bobAfter).to.eq(STARTING_CHIPS + 1n);
    } else {
      expect(aliceAfter).to.eq(STARTING_CHIPS);
      expect(bobAfter).to.eq(STARTING_CHIPS);
    }

    // And after proof settlement, a timeout claim cannot reopen the pot.
    await expect(contract.connect(signers.alice).claimTimeout(id)).to.be.revertedWithCustomError(
      contract,
      "InvalidStatus",
    );
    await expect(contract.connect(signers.bob).claimTimeout(id)).to.be.revertedWithCustomError(
      contract,
      "InvalidStatus",
    );
  });
});
