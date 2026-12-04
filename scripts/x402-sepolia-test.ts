/**
 * x402-sepolia-test.ts — pay the local Titip seller $0.01 USDC on Celo
 * Sepolia with the Altana session key, then print the settlement tx.
 *
 * Buyer: the Titip agent wallet (0x6955…) via client.fetchWithX402 with the
 * re-granted Sepolia session (session-sepolia.json, mode 600). The SDK
 * enforces the session's $1/day x402 spend cap and checks the two on-chain
 * approvals before signing. The seller settles through the Celo Sepolia
 * facilitator with the stored x402 API key (surrogate, never handled here).
 *
 * SEPOLIA ONLY (chain 11142220). No mainnet transaction is ever sent.
 * The settlement tx hash is read from the payment-response header the
 * seller returns; only the hash, payer and network are printed — never
 * any signature or key material.
 *
 * Prereqs: seller running (npx tsx scripts/x402-seller.ts) and a live
 * Sepolia session (npx tsx scripts/grant-session.ts sepolia --no-register).
 *
 * Run:  npx tsx scripts/x402-sepolia-test.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { deserializeSession, signerFromPrivateKey } from "@altananetwork/sdk";
import { createTitipClient } from "../src/altana.js";
import type { Hex } from "viem";

const TAG = "celo_949fcdf914c2"; // issued at Loops enrollment, 28 Nov 2026
const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const SESSION_FILE = join(KEY_DIR, "session-sepolia.json");
const SESSION_KEY_FILE = join(KEY_DIR, "session-keypair.json");
const SELLER_URL = process.env.X402_SELLER_URL ?? "http://127.0.0.1:3000/premium";
const EXPLORER_TX = "https://celo-sepolia.blockscout.com/tx/";

async function main(): Promise<void> {
  const raw = JSON.parse(readFileSync(SESSION_FILE, "utf-8")) as unknown;
  // deserializeSession needs the session signer too: the stored file holds
  // no key material, so rebuild the signer from the persisted session
  // keypair (mode 600, memory only, never printed). It refuses a signer
  // whose public key does not match the stored session.
  const sessionKey = (
    JSON.parse(readFileSync(SESSION_KEY_FILE, "utf-8")) as { privateKey: Hex }
  ).privateKey;
  const session = deserializeSession(raw as never, signerFromPrivateKey(sessionKey));
  const expiry = (session as { expiry?: number }).expiry;
  console.log(`Session expiry: ${expiry ? new Date(expiry * 1000).toISOString() : "n/a"}`);
  if (expiry && expiry * 1000 < Date.now()) {
    throw new Error("Sepolia session expired — re-grant it first (grant-session.ts sepolia --no-register).");
  }

  const client = createTitipClient("sepolia", TAG);
  console.log(`Paying ${SELLER_URL} via Altana session (chain 11142220)...`);
  const res = await client.fetchWithX402({
    session,
    url: SELLER_URL,
    chainId: 11142220,
  });
  console.log(`HTTP status: ${res.status}`);
  console.log(`Body: ${await res.text()}`);
  if (!res.ok) {
    throw new Error(`Seller answered HTTP ${res.status} — payment did not settle.`);
  }

  const header = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
  if (!header) {
    throw new Error("Paid (HTTP 200) but no payment-response header — cannot prove settlement.");
  }
  const settled = JSON.parse(Buffer.from(header, "base64").toString("utf-8")) as {
    transaction?: string;
    payer?: string;
    network?: string;
    success?: boolean;
  };
  if (!settled.transaction) {
    throw new Error("payment-response header has no transaction hash.");
  }
  console.log(`Settlement tx: ${settled.transaction}`);
  console.log(`Explorer: ${EXPLORER_TX}${settled.transaction}`);
  console.log(`Payer: ${settled.payer ?? "n/a"}`);
  console.log(`Network: ${settled.network ?? "n/a"}`);
}

main().catch((err) => {
  console.error("x402-sepolia-test failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
