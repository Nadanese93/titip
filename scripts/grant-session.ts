/**
 * grant-session.ts — grant the Titip session on Celo Sepolia (testnet first).
 *
 * First on-chain action for the agent wallet: deploys/authorizes the smart
 * account and auto-registers its ERC-8004 agent identity (per the Altana
 * SDK: the first admin action auto-registers ERC-8004, reported on the
 * result, never thrown).
 *
 * SAFETY: reads the admin key from ~/workspace/celo-titip-wallets/
 * admin-keypair.json (mode 600) into memory only. The key is NEVER printed,
 * logged, or written anywhere else. Only public facts reach stdout:
 * wallet address, tx hash, agent id, session expiry.
 *
 * Usage: npx tsx scripts/grant-session.ts [sepolia|mainnet] [--no-register]
 * Default network is sepolia. Mainnet refuses to run unless the operator
 * passes "mainnet" explicitly AND the wallet holds enough CELO for gas.
 * --no-register skips the KeyStore registry write: use it when re-granting
 * an already-registered session key (the write reverts with "KeyStore: key
 * already registered"). The account authorization still runs, so the
 * session works identically with the new expiry/permissions.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { celoSepolia, celo } from "viem/chains";
import { serializeSession, signerFromPrivateKey } from "@altananetwork/sdk";
import { createTitipClient, grantTitipSession } from "../src/altana.js";
import { TITIP_CHAIN_IDS } from "../src/altana.js";

const TAG = "celo_949fcdf914c2"; // issued at Loops enrollment, 28 Nov 2026
const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const KEY_FILE = join(KEY_DIR, "admin-keypair.json");
const SESSION_KEY_FILE = join(KEY_DIR, "session-keypair.json");
const SESSION_FILE = join(KEY_DIR, "session-sepolia.json");

/** BigInt-safe JSON for logging only (never used for keys). */
function safeJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x), 2);
}

async function main(): Promise<void> {
  const network = process.argv[2] === "mainnet" ? "mainnet" : "sepolia";
  const keypair = JSON.parse(readFileSync(KEY_FILE, "utf-8")) as {
    address: string;
    privateKey: Hex;
  };
  const adminKey = keypair.privateKey;
  const expectedAddress = keypair.address;

  const client = createTitipClient(network, TAG);
  // Re-derive the same wallet from the admin signer (same address, both chains).
  const wallet = await client.createWallet({ signer: signerFromPrivateKey(adminKey) });
  if (wallet.address.toLowerCase() !== expectedAddress.toLowerCase()) {
    throw new Error(
      `Wallet mismatch: derived ${wallet.address}, expected ${expectedAddress}. Refusing to continue.`,
    );
  }

  const chain = network === "mainnet" ? celo : celoSepolia;
  const rpc = network === "mainnet" ? "https://forno.celo.org" : "https://forno.celo-sepolia.celo-testnet.org";
  const publicClient = createPublicClient({ chain, transport: http(rpc) });
  const balance = await publicClient.getBalance({ address: wallet.address });
  console.log(`Network: ${network} (chain ${TITIP_CHAIN_IDS[network]})`);
  console.log(`Agent wallet: ${wallet.address}`);
  console.log(`CELO balance: ${Number(balance) / 1e18} CELO`);
  if (balance === 0n) {
    throw new Error("Wallet holds no CELO for gas. Fund it first (faucet) and retry.");
  }

  console.log("Granting Titip session (cap $1/day, 24h expiry, x402 allowlist)...");
  // The session key MUST be ours and persisted: an SDK-generated ephemeral
  // key dies with the process and the granted authorization with it.
  let sessionKey: Hex;
  if (existsSync(SESSION_KEY_FILE)) {
    sessionKey = (JSON.parse(readFileSync(SESSION_KEY_FILE, "utf-8")) as { privateKey: Hex }).privateKey;
    console.log("Reusing persisted session signer (granting again with the same key is safe).");
  } else {
    sessionKey = generatePrivateKey();
    mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
    writeFileSync(
      SESSION_KEY_FILE,
      JSON.stringify(
        {
          privateKey: sessionKey,
          address: signerFromPrivateKey(sessionKey).address,
          createdAt: new Date().toISOString(),
          note: "Titip session signer (scoped: $1/day x402 only, 24h expiry). NEVER share or commit.",
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    console.log("Generated + saved new session signer (mode 600).");
  }
  const { session, result } = await grantTitipSession({
    client,
    wallet,
    adminPrivateKey: adminKey,
    network,
    sessionSignerKey: sessionKey,
    ...(process.argv.includes("--no-register") ? { register: false } : {}),
  });
  const r = result as unknown as Record<string, unknown>;
  console.log(`Grant status: ${String(r.status ?? "n/a")}`);
  console.log(`txHash: ${String(r.transactionHash ?? "n/a")}`);
  console.log(`Legs: ${safeJson(r.legs)}`);
  console.log(`Agent identities: ${safeJson(r.agentIdentities ?? "n/a")}`);
  const sessionFile = network === "mainnet" ? join(KEY_DIR, "session-mainnet.json") : SESSION_FILE;
  writeFileSync(sessionFile, JSON.stringify(serializeSession(session), null, 2), { mode: 0o600 });
  console.log(`Session serialized (mode 600): ${sessionFile}`);
}

main().catch((err) => {
  console.error("grant-session failed:", err instanceof Error ? err.message : err);
  // Dump the full error shape (code, relayMessage, detail, cause chain) — the
  // SDK's human sentence hides the relay's actual failure; the log needs it.
  const seen = new WeakSet();
  const dump = (e: unknown, depth: number): unknown => {
    if (depth > 3 || e === null || typeof e !== "object") return e;
    if (seen.has(e as object)) return "[circular]";
    seen.add(e as object);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(e as Record<string, unknown>)) {
      const v = (e as Record<string, unknown>)[k];
      out[k] = typeof v === "bigint" ? `${v}n` : v instanceof Error ? dump(v, depth + 1) : v;
    }
    return out;
  };
  console.error("full error:", JSON.stringify(dump(err, 0), null, 2).slice(0, 4000));
  process.exit(1);
});
