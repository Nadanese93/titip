/**
 * altana.ts — Altana smart agentic wallet (Track 4).
 *
 * Verified against @altananetwork/sdk 1.2.0 (published 23 Nov 2026; the
 * docs changelog still labels 1.2.0 "Unreleased", but npm `latest` IS 1.2.0):
 * - createClient({ chains }) — the SDK default chain is BNB, so we ALWAYS
 *   pass chains: [CELO] (or [CELO_SEPOLIA] in test). Never rely on the default.
 * - A wallet's first admin action auto-registers its ERC-8004 agent identity
 *   (on by default, reported on the result, never thrown).
 * - grantSession({ permissions, expiry, x402Tokens }) — spend caps per token,
 *   an allowlist of calls, an expiry; enforced on-chain by the account and
 *   revocable in one transaction. x402Tokens makes the two approvals an x402
 *   payment needs in the same grant, so the session can pay straight away.
 * - fetchWithX402 enforces the session's x402 spend cap in the SDK (1.2.0).
 *
 * SAFETY: the admin signer is supplied in-memory by the operator at grant
 * time. This module never reads a private key from disk and never writes one.
 */
import {
  CELO,
  CELO_SEPOLIA,
  createClient,
  signerFromPrivateKey,
  type Client,
  type GrantSessionResult,
  type Session,
  type SessionPermissions,
  type Wallet,
} from "@altananetwork/sdk";
import { parseUnits, type Address, type Hex } from "viem";
import { TOKENS, type NetworkName } from "./config.js";

export const TITIP_CHAIN_IDS = { mainnet: 42220, sepolia: 11142220 } as const;

/** The session Titip runs under: $1/day in the payment token, 24h expiry,
 *  calls allowlisted to the x402 payment rails only (Permit2 + token).
 *  No open-ended calls: `calls` omitted would mean "all targets allowed". */
export function titipSessionPermissions(network: NetworkName): SessionPermissions {
  const paymentToken =
    network === "mainnet" ? TOKENS.mainnet.USDT : TOKENS.sepolia.USDC;
  return {
    calls: [
      // Permit2 transferFrom — the rail x402 Permit2 payments settle through.
      { to: "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address, signature: "permitTransferFrom((address,address,uint160,uint256),(address,uint256),address,bytes)" },
      // The payment token itself (transfer / transferWithAuthorization).
      { to: paymentToken, signature: "transfer(address,uint256)" },
      { to: paymentToken, signature: "transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)" },
    ],
    spend: [
      { token: paymentToken, limit: parseUnits("1", 6), period: "day" },
    ],
  };
}

export function titipSessionExpiry(hoursFromNow = 24): number {
  return Math.floor(Date.now() / 1000) + hoursFromNow * 3600;
}

export function paymentTokenFor(network: NetworkName): Address {
  return network === "mainnet" ? TOKENS.mainnet.USDT : TOKENS.sepolia.USDC;
}

/**
 * Create the Altana client. chains is ALWAYS explicit Celo — the SDK's
 * default chain is BNB and using it would put the wallet on the wrong chain.
 * appCode carries our attribution tag when we have a registered one (1.2.0:
 * appCode accepts a celo_... code as-is); otherwise the SDK's own `altana`
 * tag is sent. Pass attribution: false only in unit tests that assert the
 * no-tag path — never in a real run.
 */
export function createTitipClient(
  network: NetworkName,
  appCode?: string,
): Client {
  const chain = network === "mainnet" ? CELO : CELO_SEPOLIA;
  return createClient({
    chains: [chain],
    defaultChainId: chain.chainId,
    ...(appCode ? { appCode } : {}),
    agentIdentity: {
      name: "Titip",
      description: "Titip — an agent that does Nad's recurring errands on Celo",
      endpoint: "https://github.com/Nadanese93/titip",
    },
  });
}

/** Pure guard: has this session already spent its daily cap? (SDK-side mirror of the on-chain cap.) */
export function wouldExceedSpendCap(
  alreadySpentToday: bigint,
  amount: bigint,
  cap: bigint,
): boolean {
  return alreadySpentToday + amount > cap;
}

export interface GrantTitipSessionInput {
  client: Client;
  wallet: Wallet;
  /** Admin signer key, in-memory only. Caller obtains it (passkey / operator) — never from a file this module reads. */
  adminPrivateKey: Hex;
  network: NetworkName;
  expiryHours?: number;
  /**
   * The session's own signer key, in-memory only. ALWAYS pass one in a real
   * run: without it the SDK generates an ephemeral key that exists only in
   * the calling process's memory, and the granted authorization becomes
   * permanently unusable if the process exits before the key is persisted.
   */
  sessionSignerKey?: Hex;
  /**
   * Register the session's public key in the KeyStore registry (SDK default
   * true). Pass false when re-granting an already-registered key: the
   * KeyStore write reverts with "key already registered" (seen on Sepolia
   * 4 Dec 2026 when re-granting the 28 Nov session signer). With false the
   * account authorization still runs with the new expiry/permissions, so
   * the session works identically; the key stays visible in the KeyStore
   * from its first registration.
   */
  register?: boolean;
}

/** Grant the Titip session on Celo. First admin action also auto-registers ERC-8004. */
export async function grantTitipSession(
  input: GrantTitipSessionInput,
): Promise<{ session: Session; result: GrantSessionResult }> {
  const signer = signerFromPrivateKey(input.adminPrivateKey);
  const result = await input.client.grantSession({
    wallet: input.wallet,
    signer,
    permissions: titipSessionPermissions(input.network),
    expiry: titipSessionExpiry(input.expiryHours ?? 24),
    x402Tokens: [paymentTokenFor(input.network)],
    chainId: TITIP_CHAIN_IDS[input.network],
    ...(input.register !== undefined ? { register: input.register } : {}),
    ...(input.sessionSignerKey
      ? { sessionSigner: signerFromPrivateKey(input.sessionSignerKey) }
      : {}),
  });
  return { session: result, result };
}

export async function revokeTitipSession(
  client: Client,
  wallet: Wallet,
  adminPrivateKey: Hex,
  session: Session,
): Promise<void> {
  const signer = signerFromPrivateKey(adminPrivateKey);
  await client.revokeSession({ wallet, signer, session });
}

/** 8004scan URL for a wallet's agent page (read-only verification). */
export function agentPageUrl(chainId: number, agentId: bigint | number): string {
  return `https://www.8004scan.io/agents/celo/${agentId}`;
}
