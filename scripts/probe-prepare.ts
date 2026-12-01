/**
 * probe-prepare.ts — call the Porto relay's wallet_prepareCalls DIRECTLY
 * (via the porto package, no Altana SDK grant wrapper) for a bare session-key
 * authorization on Celo mainnet, and print the RAW result or error.
 *
 * Purpose: the SDK's grant/quote path fails at prepare with "the relay gave
 * no reason" and swallows the relay's own message. This probe shows whether
 * the relay itself refuses, and what it actually says.
 *
 * Sends NOTHING on-chain: prepare only returns a bundle to sign. No tx is
 * signed or sent here.
 *
 * Usage: npx tsx scripts/probe-prepare.ts
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import * as RelayActions from "porto/viem/RelayActions";
import * as Key from "porto/viem/Key";
import { titipSessionPermissions, titipSessionExpiry } from "../src/altana.js";

const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");

async function main(): Promise<void> {
  const adminKey = (JSON.parse(readFileSync(join(KEY_DIR, "admin-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const sessionKey = (JSON.parse(readFileSync(join(KEY_DIR, "session-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const admin = privateKeyToAccount(adminKey);
  const session = privateKeyToAccount(sessionKey);
  console.log(`admin/wallet: ${admin.address}`);
  console.log(`session key: ${session.address} pubkey: ${session.publicKey}`);

  const client = createClient({ chain: celo, transport: http("https://relay.altana.network", { timeout: 60_000 }) });

  // What the relay says it supports on Celo mainnet (fee tokens, orchestrator).
  const caps = await RelayActions.getCapabilities(client, { chainId: 42220 });
  console.log("capabilities:", JSON.stringify(caps, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 1500));

  const sessionKeyPorto = Key.fromSecp256k1({
    publicKey: session.publicKey,
    role: "session",
    expiry: titipSessionExpiry(24),
    permissions: titipSessionPermissions("mainnet"),
  });
  const minimalKeyPorto = Key.fromSecp256k1({
    publicKey: session.publicKey,
    role: "session",
    expiry: titipSessionExpiry(24),
  });
  const probe = async (label: string, key: ReturnType<typeof Key.fromSecp256k1>) => {
    try {
      const prepared = await RelayActions.prepareCalls(client, {
        account: admin,
        calls: [],
        chain: celo,
        authorizeKeys: [key],
      });
      const quote = (prepared.context as { quote?: { quotes?: Array<{ combinedGas?: string; assetDeficits?: Array<{ deficit?: string; required?: string }> }> } }).quote;
      const q = quote?.quotes?.[0];
      console.log(`${label}: PREPARE OK combinedGas=${q?.combinedGas} required=${q?.assetDeficits?.[0]?.required} deficit=${q?.assetDeficits?.[0]?.deficit} digest=${prepared.digest}`);
    } catch (err) {
      console.log(`${label}: PREPARE FAILED: ${err instanceof Error ? err.message.slice(0, 400) : err}`);
    }
  };
  await probe("full-permissions", sessionKeyPorto);
  await probe("minimal-no-permissions", minimalKeyPorto);
}

main().catch((err) => {
  console.error("probe failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
