import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ethers } from "ethers";
import { CONTRACT_ADDRESS, SEPOLIA_CHAIN_ID, cardLabel } from "./config";
import { BLIND_BLUFF_ABI } from "./abi";
import { getFhevmInstance, decryptMyCard, publicDecryptResult, toNumber } from "./fhevm";

type FhevmInstance = Awaited<ReturnType<typeof getFhevmInstance>>;
type Eth = ethers.Eip1193Provider & {
  on?: (ev: string, cb: (...a: unknown[]) => void) => void;
  removeListener?: (ev: string, cb: (...a: unknown[]) => void) => void;
};

interface Game {
  p1: string;
  p2: string;
  status: number;
  pot: bigint;
  p1Bet: boolean;
  outcome: number;
  endReason: number;
  lastAction: bigint;
  resultHandle: string;
}
interface LobbyRow {
  id: bigint;
  p1: string;
  pot: bigint;
}

const CHAIN_ID = Number(SEPOLIA_CHAIN_ID);
const DEPLOYED = CONTRACT_ADDRESS.toLowerCase() !== ethers.ZeroAddress.toLowerCase();
const STATUS = ["None", "Waiting for opponent", "Player 1 to act", "Player 2 to respond", "Showdown", "Finished"];
const TX_URL = "https://sepolia.etherscan.io/tx/";
const ADDR_URL = "https://sepolia.etherscan.io/address/";

const getEth = (): Eth | undefined => (window as unknown as { ethereum?: Eth }).ethereum;
const short = (a: string) => (!a || a === ethers.ZeroAddress ? "—" : `${a.slice(0, 6)}…${a.slice(-4)}`);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function errMsg(e: unknown): string {
  const x = e as { shortMessage?: string; reason?: string; message?: string } | null;
  return x?.shortMessage ?? x?.reason ?? x?.message ?? String(e);
}

function parseGame(r: ethers.Result): Game {
  return {
    p1: String(r[0]),
    p2: String(r[1]),
    status: Number(r[2]),
    pot: BigInt(r[3]),
    p1Bet: Boolean(r[4]),
    outcome: Number(r[5]),
    endReason: Number(r[6]),
    lastAction: BigInt(r[7]),
    resultHandle: String(r[8]),
  };
}

const TABLE_PARAM = "table";

function parseTableId(value: string): bigint | null {
  if (!value || value.length > 78 || /\D/.test(value)) return null;
  const id = BigInt(value);
  return id > 0n && id <= ethers.MaxUint256 ? id : null;
}

function tableFromUrl() {
  const values = new URL(window.location.href).searchParams.getAll(TABLE_PARAM);
  const id = values.length === 1 ? parseTableId(values[0]) : null;
  return { id, invalid: values.length > 0 && id === null };
}

function payoutText(g: Game): string {
  // getGame reports a zero pot after settlement. Reconstruct the paid pot
  // from the one-chip antes and bets recorded by the finished hand.
  if (g.endReason === 4) return "Player 1 refunded 1 chip.";
  if (g.outcome === 0) {
    const perPlayer = g.p1Bet ? 2 : 1;
    return `Each player received ${perPlayer} ${perPlayer === 1 ? "chip" : "chips"}.`;
  }
  const pot = !g.p1Bet ? 2 : g.endReason === 1 ? 4 : 3;
  return `Player ${g.outcome} received ${pot} chips.`;
}

function CardView({ title, value }: { title: string; value: number | null }) {
  return (
    <div className="card-slot">
      <div className={value === null ? "card facedown" : "card faceup"}>{value === null ? "?" : cardLabel(value)}</div>
      <div className="card-title">{title}</div>
    </div>
  );
}

// Disclosure receipt: exactly what became public vs stayed private.
// Derived from the terminal reason only — no extra contract call.
const disclosureText = (endReason: number): string => {
  if (endReason === 4) return "Disclosure: no cards were dealt; the ante was refunded.";
  if (endReason === 1)
    return "Disclosure: only the comparison result (win, loss, or tie) and the payout became public. Neither card was publicly opened — each stays decryptable only by its owner. Knowing your own rank, the result can still imply rank information.";
  if (endReason === 2)
    return "Disclosure: the fold and the payout are public. No card comparison was computed; both cards stay decryptable only by their owners.";
  if (endReason === 3)
    return "Disclosure: the timeout claim and the payout are public. No card comparison was computed; both cards stay decryptable only by their owners.";
  return "";
};

function CallTheirBluff() {
  const [choice, setChoice] = useState<"Fold" | "Call" | null>(null);
  const [showdown, setShowdown] = useState(false);

  const resultRef = useRef<HTMLHeadingElement>(null);
  const promptRef = useRef<HTMLParagraphElement>(null);
  const focusPrompt = useRef(false);
  const comparisons = {
    fold: {
      Call: "You would have called; P2 did not. Nobody will ever know who was right.",
      Fold: "You and P2 agreed — but whether folding was right stays secret.",
    },
    showdown: {
      Call: "Calling was right here — P1’s bet did not hold up.",
      Fold: "Folding would have given P1 the pot.",
    },
  };
  const disclosures = {
    fold: "Disclosure: the fold and the payout are public. No card comparison was computed; both cards stay decryptable only by their owners.",
    showdown: "Disclosure: only the showdown result and payout are public. Each player can decrypt only their own card, though the result can give clues about the other rank.",
  };

  useEffect(() => {
    if (choice) resultRef.current?.focus();
    else if (focusPrompt.current) promptRef.current?.focus();
    focusPrompt.current = false;
  }, [choice]);

  function reset() {
    focusPrompt.current = true;
    setChoice(null);
  }

  return (
    <section className="panel replay" aria-labelledby="replay-title">
      <h2 id="replay-title">Call Their Bluff</h2>
      <p className="muted">Example {showdown ? 2 : 1} of 2 · Scripted example · Not an on-chain hand · No wallet needed</p>
      <div className="replay-cards" role="img" aria-label="Both cards face down — neither is publicly revealed">
        <span className="card card-face-down" />
        <span className="card card-face-down" />
      </div>
      <p>Antes 1 + 1 · P1 bets 1 · Pot: 3 chips</p>
      {!choice && (
        <>
          <p ref={promptRef} tabIndex={-1}><strong>You are on the rail. P1 bets. Would you call?</strong></p>
          <div className="actions choices">
            <button type="button" className="btn" onClick={() => setChoice("Fold")}>Fold</button>
            <button type="button" className="btn btn-primary" onClick={() => setChoice("Call")}>Call</button>
          </div>
        </>
      )}
      {choice && (
        <div className="result">
          <h3 ref={resultRef} tabIndex={-1}>Result</h3>
          <p>From the rail you chose <span className="choice">{choice}</span>. P2 actually {showdown ? "called" : "folded"}.</p>
          {showdown && <p>P2 calls 1 · Pot: 4 chips</p>}
          <p>{showdown ? "P2 wins the 4-chip pot at showdown (+2 net)." : "P1 takes the 3-chip pot (+1 net)."}</p>
          <p>{comparisons[showdown ? "showdown" : "fold"][choice]}</p>
          {!showdown && <p>Was it a bluff? Only P1 knows — the contract never compared the cards.</p>}
          <p className="muted">{disclosures[showdown ? "showdown" : "fold"]}</p>
        </div>
      )}
      {choice && (
        <div className="actions">
          <button type="button" className="btn" onClick={reset}>Play again</button>
          <button type="button" className="btn" onClick={() => {
            setShowdown(current => !current);
            reset();
          }}>Try example {showdown ? 1 : 2}</button>
        </div>
      )}
    </section>
  );
}

export default function App() {
  const [signer, setSigner] = useState<ethers.JsonRpcSigner | null>(null);
  const [account, setAccount] = useState<string>("");
  const [chainId, setChainId] = useState<number | null>(null);
  const [chips, setChips] = useState<bigint | null>(null);
  const [lobby, setLobby] = useState<LobbyRow[]>([]);
  const [table, setTable] = useState(tableFromUrl);
  const activeTable = useRef(table);
  const gameId = table.id;
  const [tableError, setTableError] = useState<string | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [myCard, setMyCard] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolveMsg, setResolveMsg] = useState<string | null>(null);
  const [resolveFailed, setResolveFailed] = useState(false);
  const [jumpId, setJumpId] = useState("");

  const instRef = useRef<FhevmInstance | null>(null);
  const attempted = useRef<Set<string>>(new Set());

  const rightChain = chainId === CHAIN_ID;
  const contract = useMemo(
    () => (signer && DEPLOYED && rightChain ? new ethers.Contract(CONTRACT_ADDRESS, BLIND_BLUFF_ABI, signer) : null),
    [signer, rightChain],
  );

  const getInstance = useCallback(async (): Promise<FhevmInstance> => {
    if (!instRef.current) {
      const eth = getEth();
      if (!eth) throw new Error("No wallet found");
      instRef.current = await getFhevmInstance(eth as unknown as Parameters<typeof getFhevmInstance>[0]);
    }
    return instRef.current;
  }, []);

  useEffect(() => {
    const eth = getEth();
    if (!eth?.on) return;
    const reload = () => {
      activeTable.current = tableFromUrl();
      setMyCard(null);
      window.location.reload();
    };
    eth.on("accountsChanged", reload);
    eth.on("chainChanged", reload);
    eth.on("disconnect", reload);
    return () => {
      eth.removeListener?.("accountsChanged", reload);
      eth.removeListener?.("chainChanged", reload);
      eth.removeListener?.("disconnect", reload);
    };
  }, []);

  useEffect(() => {
    const eth = getEth();
    if (!eth) return;
    let cancelled = false;
    void (async () => {
      try {
        const provider = new ethers.BrowserProvider(eth);
        const [address] = (await provider.send("eth_accounts", [])) as string[];
        if (!address) return;
        const network = await provider.getNetwork();
        if (cancelled) return;
        setChainId(Number(network.chainId));
        setSigner(new ethers.JsonRpcSigner(provider, address));
        setAccount(address);
      } catch {
        // The Connect wallet button remains available if silent recovery fails.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const connect = async () => {
    setError(null);
    const eth = getEth();
    if (!eth) {
      setError("No Ethereum wallet detected. Install MetaMask.");
      return;
    }
    try {
      let bp = new ethers.BrowserProvider(eth);
      await bp.send("eth_requestAccounts", []);
      let net = Number((await bp.getNetwork()).chainId);
      if (net !== CHAIN_ID) {
        try {
          await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + CHAIN_ID.toString(16) }] });
          bp = new ethers.BrowserProvider(eth);
          net = Number((await bp.getNetwork()).chainId);
        } catch (e) {
          setError("Please switch your wallet to Sepolia: " + errMsg(e));
        }
      }
      const s = await bp.getSigner();
      setChainId(net);
      setSigner(s);
      setAccount(await s.getAddress());
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const refreshChips = useCallback(async () => {
    if (!contract || !account) return;
    try {
      setChips(BigInt(await contract.chips(account)));
    } catch (e) {
      setError(errMsg(e));
    }
  }, [contract, account]);

  useEffect(() => {
    void refreshChips();
  }, [refreshChips]);

  const sendTx = useCallback(
    async (
      label: string,
      fn: (c: ethers.Contract) => Promise<ethers.ContractTransactionResponse>,
    ): Promise<ethers.ContractTransactionReceipt | null> => {
      if (!contract) return null;
      const startedAt = activeTable.current;
      setBusy(true);
      setError(null);
      setTxHash(null);
      try {
        setInfo(`${label}: confirm in wallet…`);
        const tx = await fn(contract);
        if (activeTable.current === startedAt) {
          setTxHash(tx.hash);
          setInfo(`${label}: pending…`);
        }
        const r = await tx.wait();
        if (activeTable.current === startedAt) setInfo(`${label}: confirmed`);
        void refreshChips();
        return r;
      } catch (e) {
        if (activeTable.current === startedAt) {
          setInfo(null);
          setError(`${label} failed: ${errMsg(e)}`);
        }
        return null;
      } finally {
        if (activeTable.current === startedAt) setBusy(false);
      }
    },
    [contract, refreshChips],
  );

  const loadLobby = useCallback(async () => {
    if (!contract) return;
    try {
      const ids = Array.from(await contract.openGames()).map((x) => BigInt(x as bigint));
      const rows = await Promise.all(
        ids.map(async (id) => {
          const g = parseGame(await contract.getGame(id));
          return { id, p1: g.p1, pot: g.pot };
        }),
      );
      setLobby(rows);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [contract]);

  useEffect(() => {
    if (gameId !== null || !contract) return;
    void loadLobby();
    const t = setInterval(() => void loadLobby(), 10000);
    return () => clearInterval(t);
  }, [gameId, contract, loadLobby]);

  const loadGame = useCallback(async (): Promise<Game | null> => {
    if (!contract || gameId === null || activeTable.current !== table) return null;
    try {
      const g = parseGame(await contract.getGame(gameId));
      if (activeTable.current !== table) return null;
      if (g.status === 0) {
        setGame(null);
        setTableError(`Table #${gameId} does not exist.`);
        return null;
      }
      setTableError(null);
      setGame(g);
      return g;
    } catch (e) {
      if (activeTable.current === table) setTableError("Could not load table: " + errMsg(e));
      return null;
    }
  }, [contract, gameId, table]);

  useEffect(() => {
    if (gameId === null) return;
    void loadGame();
    const t = setInterval(() => void loadGame(), 5000);
    return () => clearInterval(t);
  }, [gameId, loadGame]);

  const selectTable = useCallback((next: ReturnType<typeof tableFromUrl>) => {
    activeTable.current = next;
    setTable(next);
    setGame(null);
    setMyCard(null);
    setTableError(null);
    setError(null);
    setTxHash(null);
    setInfo(null);
    setResolveMsg(null);
    setResolveFailed(false);
    setBusy(false);
    attempted.current.clear();
  }, []);

  useEffect(() => {
    const restoreTable = () => selectTable(tableFromUrl());
    window.addEventListener("popstate", restoreTable);
    return () => window.removeEventListener("popstate", restoreTable);
  }, [selectTable]);

  const openTable = (id: bigint | null) => {
    if (id === gameId && !table.invalid) return;
    const url = new URL(window.location.href);
    if (id === null) url.searchParams.delete(TABLE_PARAM);
    else url.searchParams.set(TABLE_PARAM, id.toString());
    window.history.pushState(null, "", url);
    selectTable({ id, invalid: false });
  };

  const copyTableLink = async () => {
    if (gameId === null) return;
    const { origin, pathname } = window.location;
    const url = `${origin}${pathname}?${TABLE_PARAM}=${gameId}`;
    try {
      await navigator.clipboard.writeText(url);
      if (activeTable.current === table) setInfo("Table link copied.");
    } catch {
      if (activeTable.current === table) setError("Could not copy. Use the URL in your address bar.");
    }
  };

  const isP1 = !!game && !!account && same(game.p1, account);
  const isP2 = !!game && !!account && same(game.p2, account);
  const isPlayer = isP1 || isP2;
  const key = gameId === null ? "" : gameId.toString();

  const createGame = async () => {
    const r = await sendTx("Create table", (c) => c.createGame());
    if (!r || !contract || activeTable.current !== table) return;
    let id: bigint | null = null;
    for (const log of r.logs) {
      try {
        const p = contract.interface.parseLog(log);
        if (p?.name === "GameCreated") {
          id = BigInt(p.args[0]);
          break;
        }
      } catch {
        /* not our event */
      }
    }
    if (id === null) id = BigInt(await contract.gameCount());
    if (activeTable.current === table) openTable(id);
  };

  const joinGame = async (id: bigint) => {
    const r = await sendTx(`Join table #${id}`, (c) => c.joinGame(id));
    if (!r || activeTable.current !== table) return;
    if (id === gameId) await loadGame();
    else openTable(id);
  };

  const gameTx = async (label: string, fn: (c: ethers.Contract, id: bigint) => Promise<ethers.ContractTransactionResponse>) => {
    if (gameId === null) return;
    const id = gameId;
    await sendTx(label, (c) => fn(c, id));
    await loadGame();
  };

  const peek = async () => {
    if (!contract || gameId === null || !signer) return;
    setBusy(true);
    setError(null);
    try {
      setInfo("Decrypting your card (sign the request in your wallet)…");
      const handle = String(await contract.myCardHandle(gameId));
      if (handle === ethers.ZeroHash) throw new Error("No card dealt to you yet");
      const inst = await getInstance();
      const v = await decryptMyCard(inst, CONTRACT_ADDRESS, handle, signer, account);
      if (activeTable.current !== table) return;
      setMyCard(toNumber(v));
      setInfo("Card decrypted locally — only you can directly decrypt it; the public showdown outcome can reveal rank information.");
    } catch (e) {
      if (activeTable.current !== table) return;
      setInfo(null);
      setError("Peek failed: " + errMsg(e));
    } finally {
      if (activeTable.current === table) setBusy(false);
    }
  };

  const resolveShowdown = useCallback(async () => {
    if (!contract || gameId === null || activeTable.current !== table) return;
    const id = gameId;
    setResolveFailed(false);
    try {
      const g = parseGame(await contract.getGame(id));
      if (g.status !== 4 || activeTable.current !== table) return;
      setResolveMsg("Requesting public decryption of the result from the Zama relayer…");
      const inst = await getInstance();
      const r = await publicDecryptResult(inst, g.resultHandle);
      const again = parseGame(await contract.getGame(id));
      if (activeTable.current !== table) return;
      if (again.status !== 4) {
        setResolveMsg("Showdown already resolved.");
        return;
      }
      setResolveMsg("Submitting result + decryption proof on-chain…");
      const rc = await sendTx("Resolve showdown", (c) => c.resolve(id, r.abiEncodedClearValues, r.decryptionProof));
      if (activeTable.current !== table) return;
      if (rc) setResolveMsg("Showdown resolved.");
      else {
        setResolveMsg(null);
        setResolveFailed(true);
      }
    } catch (e) {
      if (activeTable.current !== table) return;
      setResolveMsg(null);
      setResolveFailed(true);
      setError("Showdown resolution failed: " + errMsg(e));
    }
    await loadGame();
  }, [contract, gameId, table, getInstance, sendTx, loadGame]);

  useEffect(() => {
    if (!game || !key || game.status !== 4 || !isPlayer || attempted.current.has(key)) return;
    attempted.current.add(key);
    void resolveShowdown();
  }, [game, key, isPlayer, resolveShowdown]);

  const outcomeText = (g: Game): string => {
    if (g.endReason === 4) return "Game cancelled.";
    if (g.outcome === 0) return "Tie.";
    const winner = g.outcome === 1 ? "Player 1" : "Player 2";
    const how = g.endReason === 2 ? " (Player 2 folded)" : g.endReason === 3 ? " (timeout)" : "";
    let you = "";
    if (isPlayer) {
      you = (isP1 && g.outcome === 1) || (isP2 && g.outcome === 2) ? " You won!" : " You lost.";
    }
    return `${winner} wins${how}.${you}`;
  };

  const canAct = !busy && !!contract;
  // No showdown timeout: the KMS proof settles a showdown at any time (anyone may
  // submit it), so there is no timeout split for a losing player to race.
  const showTimeout = !!game && ((game.status === 2 && isP2) || (game.status === 3 && isP1));

  return (
    <div className="app">
      <header className="header">
        <h1>🃏 Blind Bluff</h1>
        <p className="muted">One-card poker where the pot is settled without publicly opening either card.</p>
        <div className="wallet">
          {account ? (
            <>
              <span className="addr">{short(account)}</span>
              <span className="chips">{chips === null ? "…" : `${chips.toString()} chips`}</span>
              <button className="btn" disabled={!canAct} onClick={() => void sendTx("Claim chips", (c) => c.claimChips())}>
                Claim 100 chips
              </button>
            </>
          ) : (
            <button className="btn primary" onClick={() => void connect()}>
              Connect wallet
            </button>
          )}
        </div>
      </header>

      {!DEPLOYED && <div className="banner warn">Contract not deployed yet — game actions are disabled.</div>}
      {account && !rightChain && <div className="banner warn">Wrong network — switch your wallet to Sepolia (chain {CHAIN_ID}).</div>}
      {table.invalid && <div className="error">Invalid table ID in the invite link.</div>}
      {error && (
        <div className="error">
          {error} <button className="link" onClick={() => setError(null)}>dismiss</button>
        </div>
      )}
      {(info || txHash) && (
        <div className="txbox">
          {info && <span>{info} </span>}
          {txHash && (
            <a href={TX_URL + txHash} target="_blank" rel="noreferrer">
              {short(txHash)} ↗
            </a>
          )}
        </div>
      )}

      {gameId === null && <CallTheirBluff />}

      {!account ? (
        <section className="panel">
          <p>Connect a wallet on the Sepolia testnet to play heads-up one-card poker with encrypted cards.</p>
        </section>
      ) : gameId === null ? (
        <>
          <section className="panel">
            <h2>Lobby</h2>
            <div className="row">
              <button className="btn primary" disabled={!canAct} onClick={() => void createGame()}>
                Create table
              </button>
              <input placeholder="Table #" value={jumpId} onChange={(e) => setJumpId(e.target.value)} />
              <button
                className="btn"
                disabled={!contract || !jumpId.trim()}
                onClick={() => {
                  const id = parseTableId(jumpId.trim());
                  if (id === null) setError("Enter a valid positive table ID.");
                  else {
                    setError(null);
                    openTable(id);
                  }
                }}
              >
                Go to table
              </button>
            </div>
            <h3>Open tables</h3>
            {lobby.length === 0 ? (
              <p className="muted">No open tables right now.</p>
            ) : (
              <ul className="tables">
                {lobby.map((t) => (
                  <li key={t.id.toString()}>
                    <span>#{t.id.toString()}</span>
                    <span>host {short(t.p1)}</span>
                    <span>pot {t.pot.toString()}</span>
                    {same(t.p1, account) ? (
                      <button className="btn" onClick={() => openTable(t.id)}>Open</button>
                    ) : (
                      <button className="btn" disabled={!canAct} onClick={() => void joinGame(t.id)}>Join</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel">
            <h2>How confidentiality works</h2>
            <ul>
              <li>The pot is settled without publicly opening either card: at showdown, Zama FHEVM compares both encrypted cards and only the result — win, loss, or tie — is publicly decryptable.</li>
              <li>Your card is an FHE ciphertext on-chain. Only you can directly decrypt it, in your browser, including after settlement.</li>
              <li>Fold, and no comparison is ever computed. At showdown, the public outcome reveals how the cards compare: if you know your rank, a tie reveals the same rank, a win with rank 1 reveals rank 0, and a loss with rank 14 reveals rank 15.</li>
            </ul>
          </section>
        </>
      ) : (
        <section className="panel table">
          <div className="row">
            <button className="btn" onClick={() => openTable(null)}>← Lobby</button>
            <h2>Table #{key}</h2>
            {game && <button className="btn" onClick={() => void copyTableLink()}>Copy table link</button>}
          </div>
          {tableError && <p className="error" role="alert">{tableError}</p>}
          {!game ? (
            !tableError && <p className="muted">{contract ? "Loading…" : "Table opens when connected to the game contract on Sepolia."}</p>
          ) : (
            <>
              <div className="meta">
                <div>P1: {short(game.p1)}</div>
                <div>P2: {short(game.p2)}</div>
                <div>Pot: {game.pot.toString()} chips</div>
                <div>Status: {STATUS[game.status] ?? "Unknown"}</div>
                <div>You: {isP1 ? "Player 1" : isP2 ? "Player 2" : "Spectator"}</div>
                {game.p1Bet && game.status >= 3 && <div>P1 bet</div>}
              </div>

              <div className="cards">
                <CardView title={isPlayer ? "Your card" : "Player 1"} value={isPlayer ? myCard : null} />
                <CardView title={isPlayer ? "Opponent" : "Player 2"} value={null} />
              </div>

              {isPlayer && game.status === 1 && (
                <p className="muted">Cards are dealt only after both players ante — nobody can screen a hand first.</p>
              )}
              {isPlayer && game.status >= 2 && game.endReason !== 4 && (
                <button className="btn" disabled={!canAct} onClick={() => void peek()}>
                  Peek at my card
                </button>
              )}

              <div className="actions">
                {game.status === 1 && !isPlayer && (
                  <button className="btn primary" disabled={!canAct} onClick={() => void joinGame(gameId)}>
                    Join table
                  </button>
                )}
                {isP1 && game.status === 1 && (
                  <button className="btn" disabled={!canAct} onClick={() => void gameTx("Cancel game", (c, id) => c.cancelOpenGame(id))}>
                    Cancel game
                  </button>
                )}
                {isP1 && game.status === 2 && (
                  <>
                    <button className="btn" disabled={!canAct} onClick={() => void gameTx("Check", (c, id) => c.act(id, false))}>Check</button>
                    <button className="btn primary" disabled={!canAct} onClick={() => void gameTx("Bet", (c, id) => c.act(id, true))}>Bet</button>
                  </>
                )}
                {isP2 && game.status === 3 && (
                  <>
                    <button className="btn" disabled={!canAct} onClick={() => void gameTx("Fold", (c, id) => c.respond(id, false))}>Fold</button>
                    <button className="btn primary" disabled={!canAct} onClick={() => void gameTx("Call", (c, id) => c.respond(id, true))}>Call</button>
                  </>
                )}
                {showTimeout && (
                  <button className="btn" disabled={!canAct} onClick={() => void gameTx("Claim timeout", (c, id) => c.claimTimeout(id))}>
                    Claim timeout
                  </button>
                )}
              </div>

              {game.status === 4 && (
                <div className="showdown">
                  <p>{resolveMsg ?? "Showdown — waiting for result decryption…"}</p>
                  {(resolveFailed || !isPlayer) && (
                    <button className="btn primary" disabled={!canAct} onClick={() => void resolveShowdown()}>
                      Resolve showdown
                    </button>
                  )}
                </div>
              )}

              {game.status === 5 && (
                <div className="result">
                  <p className="outcome">{outcomeText(game)}</p>
                  <p>{payoutText(game)}</p>
                  <p className="muted">{disclosureText(game.endReason)}</p>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <footer className="footer">
        {DEPLOYED && (
          <div>
            Contract:{" "}
            <a href={ADDR_URL + CONTRACT_ADDRESS} target="_blank" rel="noreferrer">
              {CONTRACT_ADDRESS}
            </a>
          </div>
        )}
        <div>Built on Zama FHEVM — Sepolia testnet</div>
        <div>Source + docs: see README in the repo</div>
      </footer>
    </div>
  );
}
