/**
 * quote-grant.ts — price a Titip session grant WITHOUT signing or sending.
 *
 * Runs the same planning as grantSession (same discovery reads, same legs,
 * same bundling) with every write replaced by a quote. Prints each leg's
 * chain, kind, fee token, fee, value, needed, and the payer balances.
 *
 * Usage: npx tsx scripts/quote-grant.ts [sepolia|mainnet]
 * Default network is sepolia. Reads the admin key + session signer from
 * ~/workspace/celo-titip-wallets/ (mode 600 files, in-memory only, never
 * printed). The admin signer is needed for planning reads only.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Hex } from "viem";
import { signerFromPrivateKey } from "@altananetwork/sdk";
import { createTitipClient, titipSessionExpiry, titipSessionPermissions, paymentTokenFor, TITIP_CHAIN_IDS } from "../src/altana.js";

const TAG = "celo_949fcdf914c2";
const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");

function fmt(v: bigint | undefined, decimals: number): string {
  if (v === undefined) return "n/a";
  return (Number(v) / 10 ** decimals).toFixed(6);
}

async function main(): Promise<void> {
  const network = process.argv[2] === "mainnet" ? "mainnet" : "sepolia";
  const mode = process.argv[3] as "noreg" | "minimal" | undefined;
  const noReg = mode === "noreg" || mode === "minimal";
  const minimal = mode === "minimal";
  const adminKey = (JSON.parse(readFileSync(join(KEY_DIR, "admin-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const sessionKey = (JSON.parse(readFileSync(join(KEY_DIR, "session-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const client = createTitipClient(network, TAG);
  const wallet = await client.createWallet({ signer: signerFromPrivateKey(adminKey) });
  const quote = await client.quoteGrantSession({
    wallet,
    signer: signerFromPrivateKey(adminKey),
    permissions: titipSessionPermissions(network),
    expiry: titipSessionExpiry(24),
    x402Tokens: minimal ? [] : [paymentTokenFor(network)],
    chainId: TITIP_CHAIN_IDS[network],
    sessionSigner: signerFromPrivateKey(sessionKey),
    ...(noReg ? { register: false, agentIdentity: false } : {}),
  });
  console.log(`Quote complete: ${quote.complete} (noreg=${noReg} minimal=${minimal})`);
  for (const line of quote.lines) {
    console.log(
      `- chain ${line.chainId} kind=${line.kind} via=${line.via ?? "n/a"} payer=${line.payer} ` +
        `fee=${fmt(line.fee, line.feeToken === "0x0000000000000000000000000000000000000000" ? 18 : 6)} ` +
        `feeToken=${line.feeToken} value=${fmt(line.value, 18)} needed=${fmt(line.needed, 18)} ` +
        `neededFromRelay=${line.neededFromRelay} fundedFrom=${line.fundedFromChainId ?? "n/a"} ` +
        `needs=${JSON.stringify(line.needs ?? [], (_k, x) => (typeof x === "bigint" ? x.toString() : x))} ` +
        `reason=${line.reason ?? ""} deferred=${line.deferred ?? false}`,
    );
    if (line.rootRegistration) {
      const r = line.rootRegistration;
      console.log(
        `  rootRegistration: fee=${fmt(r.fee, 18)} value=${fmt(r.value, 18)} needed=${fmt(r.needed, 18)} fundedFrom=${r.fundedFromChainId ?? "n/a"}`,
      );
    }
  }
  for (const b of quote.balances) {
    console.log(
      `Balance chain ${b.chainId} ${b.symbol} (${b.token}): have=${fmt(b.balance, b.decimals)} needed=${fmt(b.needed, b.decimals)} sufficient=${b.sufficient} ${b.reason ?? ""}`,
    );
  }
}

main().catch((err) => {
  console.error("quote-grant failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
