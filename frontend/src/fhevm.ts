import type { Eip1193Provider, Signer, TypedDataDomain, TypedDataField } from "ethers";
import { RELAYER_SDK_CDN_URL } from "./config";

/* ------------------------------------------------------------------ */
/* Local structural types. These keep `tsc` passing whether or not    */
/* the /bundle entry ships .d.ts files, and isolate any API drift.    */
/* ------------------------------------------------------------------ */

export type ClearValue = bigint | boolean | string;

export interface EIP712Payload {
  domain: Record<string, unknown>;
  types: Record<string, Array<{ name: string; type: string }>>;
  message: Record<string, unknown>;
  primaryType?: string;
}

export interface PublicDecryptResult {
  clearValues: Record<string, ClearValue>;
  abiEncodedClearValues: string;
  decryptionProof: string;
}

export interface FhevmInstance {
  generateKeypair(): { publicKey: string; privateKey: string };
  createEIP712(
    publicKey: string,
    contractAddresses: string[],
    startTimestamp: string | number,
    durationDays: string | number
  ): EIP712Payload;
  userDecrypt(
    handleContractPairs: Array<{ handle: string; contractAddress: string }>,
    privateKey: string,
    publicKey: string,
    signature: string,
    contractAddresses: string[],
    userAddress: string,
    startTimestamp: string | number,
    durationDays: string | number
  ): Promise<Record<string, ClearValue>>;
  publicDecrypt(handles: string[]): Promise<PublicDecryptResult>;
}

interface RelayerSDKLike {
  initSDK(options?: unknown): Promise<boolean>;
  createInstance(config: Record<string, unknown>): Promise<FhevmInstance>;
  SepoliaConfig: Record<string, unknown>;
}

/** Anything that is an EIP-1193 provider, or an ethers BrowserProvider (duck-typed via .send). */
export type ProviderLike =
  | Eip1193Provider
  | { send(method: string, params: unknown[]): Promise<unknown> };

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
    relayerSDK?: unknown;
  }
}

/* ------------------------------------------------------------------ */
/* SDK loading + singleton instance                                    */
/* ------------------------------------------------------------------ */

let sdkPromise: Promise<RelayerSDKLike> | null = null;
let instancePromise: Promise<FhevmInstance> | null = null;
let instanceKey: unknown = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-relayer-sdk="1"]`);
    if (existing) {
      if (window.relayerSDK) return resolve();
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)));
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.type = "text/javascript";
    s.async = true;
    s.dataset.relayerSdk = "1";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

async function loadSDK(): Promise<RelayerSDKLike> {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      // "/bundle" reads window.relayerSDK, so make sure the UMD is present first.
      // A failure here is non-fatal: if /bundle turns out to be self-contained, it still works.
      if (typeof window !== "undefined" && !window.relayerSDK) {
        try {
          await loadScript(RELAYER_SDK_CDN_URL);
        } catch (e) {
          console.warn("[fhevm] relayer SDK CDN script failed to load; trying /bundle anyway", e);
        }
      }
      // Dynamic import so nothing touches window.relayerSDK at app start-up.
      // @ts-ignore -- /bundle may or may not ship typings; we cast to our own interface.
      const mod = (await import("@zama-fhe/relayer-sdk/bundle")) as unknown as RelayerSDKLike;
      if (!mod || typeof mod.initSDK !== "function") {
        throw new Error("Relayer SDK not available (window.relayerSDK missing?). Check RELAYER_SDK_CDN_URL.");
      }
      const ok = await mod.initSDK(); // single-threaded WASM, no COOP/COEP needed
      if (ok === false) throw new Error("initSDK() returned false");
      return mod;
    })().catch((e) => {
      sdkPromise = null; // allow retry
      throw e;
    });
  }
  return sdkPromise;
}

function toEip1193(provider: ProviderLike): Eip1193Provider {
  if (typeof (provider as Eip1193Provider).request === "function") {
    return provider as Eip1193Provider;
  }
  const p = provider as { send(method: string, params: unknown[]): Promise<unknown> };
  // Wrap ethers BrowserProvider so the SDK gets an EIP-1193 interface.
  return {
    request: ({ method, params }: { method: string; params?: unknown[] | Record<string, unknown> }) =>
      p.send(method, Array.isArray(params) ? params : params ? [params] : []),
  } as Eip1193Provider;
}

/**
 * Cached singleton. Pass window.ethereum (preferred) or an ethers BrowserProvider.
 * Re-creates the instance if called with a different provider object; retries after failure.
 */
export async function getFhevmInstance(provider: ProviderLike): Promise<FhevmInstance> {
  if (instancePromise && instanceKey === provider) return instancePromise;
  instanceKey = provider;
  const p = (async () => {
    const sdk = await loadSDK();
    return sdk.createInstance({ ...sdk.SepoliaConfig, network: toEip1193(provider) });
  })();
  instancePromise = p;
  p.catch(() => {
    if (instancePromise === p) {
      instancePromise = null;
      instanceKey = null;
    }
  });
  return p;
}

/** Call on chain/account change if you want a fresh instance. */
export function resetFhevmInstance(): void {
  instancePromise = null;
  instanceKey = null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const ZERO_HANDLE = /^0x0*$/i;

export function isZeroHandle(handle: string | null | undefined): boolean {
  return !handle || ZERO_HANDLE.test(handle);
}

function pickByHandle(record: Record<string, ClearValue>, handle: string): ClearValue {
  if (handle in record) return record[handle];
  const lower = handle.toLowerCase();
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === lower) return v;
  }
  throw new Error(`Decryption result missing handle ${handle}`);
}

function toBigIntValue(v: ClearValue): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "boolean") return v ? 1n : 0n;
  return BigInt(v);
}

export function toNumber(v: bigint | number | boolean | string): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  return Number(typeof v === "bigint" ? v : BigInt(v));
}

function with0x(hex: string): string {
  return hex.startsWith("0x") ? hex : `0x${hex}`;
}

/* ------------------------------------------------------------------ */
/* User decryption (card peek)                                         */
/* ------------------------------------------------------------------ */

/**
 * Decrypts the caller's own card. `handle` comes from myCardHandle(id),
 * called via a signer-connected contract. The contract must have ACL-allowed userAddress.
 */
export async function decryptMyCard(
  instance: FhevmInstance,
  contractAddress: string,
  handle: string,
  signer: Signer,
  userAddress: string
): Promise<bigint> {
  if (isZeroHandle(handle)) throw new Error("No card handle for this game yet");

  const keypair = instance.generateKeypair();
  const handleContractPairs = [{ handle, contractAddress }];
  // Verified against installed @zama-fhe/relayer-sdk 0.4.1 types: numbers.
  const startTimestamp = Math.floor(Date.now() / 1000);
  const durationDays = 1;
  const contractAddresses = [contractAddress];

  const eip712 = instance.createEIP712(keypair.publicKey, contractAddresses, startTimestamp, durationDays);

  // Pass only the primary type: ethers rejects an explicit EIP712Domain entry in `types`.
  const signature = await signer.signTypedData(
    eip712.domain as TypedDataDomain,
    {
      UserDecryptRequestVerification: [
        ...eip712.types.UserDecryptRequestVerification,
      ] as TypedDataField[],
    },
    eip712.message
  );

  // Verified against installed relayer-sdk 0.4.1 types:
  // (pairs, privateKey, publicKey, signatureNo0x, contractAddresses, userAddress, startTimestamp, durationDays)
  const result = await instance.userDecrypt(
    handleContractPairs,
    keypair.privateKey,
    keypair.publicKey,
    signature.replace(/^0x/, ""),
    contractAddresses,
    userAddress,
    startTimestamp,
    durationDays
  );

  return toBigIntValue(pickByHandle(result, handle));
}

/* ------------------------------------------------------------------ */
/* Public decryption (showdown result -> resolve())                    */
/* ------------------------------------------------------------------ */

/**
 * Returns exactly what resolve(id, abiEncodedClearValues, decryptionProof) needs.
 * The handle must have been made publicly decryptable on-chain (Showdown status).
 */
export async function publicDecryptResult(
  instance: FhevmInstance,
  handle: string
): Promise<PublicDecryptResult> {
  if (isZeroHandle(handle)) throw new Error("No result handle yet");
  const res = await instance.publicDecrypt([handle]);
  return {
    clearValues: res.clearValues,
    abiEncodedClearValues: with0x(res.abiEncodedClearValues),
    decryptionProof: with0x(res.decryptionProof),
  };
}

/** Convenience: the clear result value (0 tie, 1 p1, 2 p2) from a PublicDecryptResult. */
export function resultOutcome(res: PublicDecryptResult, handle: string): number {
  return toNumber(pickByHandle(res.clearValues, handle));
}
