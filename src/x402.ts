/**
 * x402.ts — pay a small per-request service over x402 on Celo.
 *
 * Two payment paths, both through the Celo facilitator:
 * 1. Session path (primary, Track 4): the Altana session key signs via
 *    client.fetchWithX402 — the SDK enforces the session's x402 spend cap
 *    before signing (1.2.0) and the account validates the ERC-1271 signature
 *    on-chain. No private key leaves the session.
 * 2. EOA path (fallback / seller testing): @x402/fetch wrapFetchWithPayment
 *    with a viem wallet client — used only in tests against the Sepolia
 *    facilitator, never with Nad's key.
 *
 * Facilitator (x402.celo.org/skill.md, read 28 Nov 2026):
 * - mainnet https://api.x402.celo.org, testnet https://api.x402.sepolia.celo.org
 * - USDC is the only asset on testnet; develop against it. USDT/USAT/USDC are
 *   6-decimal eip3009 assets; their EIP-712 name/version come from the table,
 *   never from the chain (USDT/USAT revert on version()).
 * - The API key (X402_API_KEY, x402_...) is created by the human at
 *   x402.celo.org — never minted programmatically, never handled by the agent.
 * - x402 payments do NOT carry attribution tags yet (Loops FAQ): the seller
 *   registers its PayTo address at sign-up instead. Our tagged on-chain
 *   activity is the Altana session grant / execute leg, not the x402 settle.
 */
import { wrapFetchWithPayment } from "@x402/fetch";
import type { Client } from "@altananetwork/sdk";
import { parseUnits, type Address } from "viem";
import { TOKENS, X402_FACILITATOR, type NetworkName } from "./config.js";
import { wouldExceedSpendCap } from "./altana.js";

export interface X402Payment {
  resourceUrl: string;
  network: NetworkName;
  token: Address;
  amountBaseUnits: string;
  amountDisplay: string;
  facilitator: string;
  mode: "session" | "eoa" | "demo";
  status: "paid" | "simulated" | "refused-over-cap" | "failed";
  responseStatus?: number;
  detail: string;
}

/** Parse a 402 challenge body into the price the seller asks. Pure + testable. */
export function parsePaymentRequired(body: unknown): {
  amount: string;
  asset: string;
  network: string;
} | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const accepts = (b.accepts ?? b.accept) as
    | Array<Record<string, unknown>>
    | Record<string, unknown>
    | undefined;
  const first = Array.isArray(accepts) ? accepts[0] : accepts;
  if (!first || typeof first.amount !== "string") return null;
  return {
    amount: first.amount,
    asset: String(first.asset ?? ""),
    network: String(first.network ?? ""),
  };
}

/** The demo service Titip pays: $0.01 USDC on the network's facilitator. */
export function demoPayment(network: NetworkName): Omit<X402Payment, "status" | "detail"> {
  const token = network === "mainnet" ? TOKENS.mainnet.USDT : TOKENS.sepolia.USDC;
  return {
    resourceUrl: "https://example.com/titip/demo-service",
    network,
    token,
    amountBaseUnits: parseUnits("0.01", 6).toString(),
    amountDisplay: "$0.01",
    facilitator: X402_FACILITATOR[network],
    mode: "demo",
  };
}

/**
 * Session payment through Altana: fetchWithX402 signs the x402 authorisation
 * with the session key and enforces the spend cap first. The `spentToday`
 * argument is the SDK's in-process x402 spend tally for this session.
 */
export async function payViaSession(
  client: Client,
  session: Parameters<Client["fetchWithX402"]>[0]["session"],
  resourceUrl: string,
  opts: { spentToday: bigint; dailyCap: bigint; network: NetworkName },
): Promise<X402Payment> {
  const price = demoPayment(opts.network);
  if (wouldExceedSpendCap(opts.spentToday, BigInt(price.amountBaseUnits), opts.dailyCap)) {
    return {
      ...price,
      mode: "session",
      status: "refused-over-cap",
      detail: `Refused: $${(Number(price.amountBaseUnits) / 1e6).toFixed(2)} would exceed the session daily cap.`,
    };
  }
  try {
    const res = await client.fetchWithX402({
      session,
      url: resourceUrl,
      chainId: opts.network === "mainnet" ? 42220 : 11142220,
    });
    return {
      ...price,
      resourceUrl,
      mode: "session",
      status: res.ok ? "paid" : "failed",
      responseStatus: res.status,
      detail: res.ok
        ? `x402 service answered HTTP ${res.status} after payment.`
        : `x402 service answered HTTP ${res.status} — payment may not have settled; check the facilitator receipt before retrying.`,
    };
  } catch (err) {
    return {
      ...price,
      resourceUrl,
      mode: "session",
      status: "failed",
      detail: `fetchWithX402 threw: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * EOA fallback: wrap a fetch with @x402/fetch. The caller supplies a
 * @x402/core x402Client built from its own viem wallet — this module never
 * creates or holds that wallet. Kept for seller-side testing on Sepolia.
 */
export function wrapFetch(
  fetchFn: typeof globalThis.fetch,
  x402Client: Parameters<typeof wrapFetchWithPayment>[1],
) {
  return wrapFetchWithPayment(fetchFn, x402Client);
}

/** Demo payment: no network call, no money moved — the receipt says so. */
export function payDemo(network: NetworkName): X402Payment {
  return {
    ...demoPayment(network),
    status: "simulated",
    detail:
      "Demo mode: no x402 request was sent and no stablecoins moved. " +
      "Live mode pays $0.01 via the session key through the Celo facilitator.",
  };
}
