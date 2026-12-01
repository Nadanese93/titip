/**
 * verify-session.ts — independent read-only check of the mainnet session
 * authorization + (re)writes session-mainnet.json (mode 600).
 * Usage: npx tsx scripts/verify-session.ts
 */
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { celo } from "viem/chains";
import { titipSessionPermissions, titipSessionExpiry } from "../src/altana.js";

const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const WALLET = "0x69557FCF333b5956dbc2a7DEA17Cd5EED91FEFE0" as const;
const KEY_HASH = "0xfa8c8af8e49b6933044ee1910eaa9805662d2ed01fd70b0274d8478deb43c5fd" as const;
const GRANT_TX = "0x3b8c775e96b290ef7d7b93c298cc3b1229222d887e5308d9b3152d04dba79aa6";
const GRANT_BLOCK = "84205381";

const GETKEY_ABI = [
  {
    name: "getKey",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "keyHash", type: "bytes32" }],
    outputs: [
      {
        name: "key",
        type: "tuple",
        components: [
          { name: "expiry", type: "uint40" },
          { name: "keyType", type: "uint8" },
          { name: "isSuperAdmin", type: "bool" },
          { name: "publicKey", type: "bytes" },
        ],
      },
    ],
  },
] as const;

async function main(): Promise<void> {
  const sessionKey = (JSON.parse(readFileSync(join(KEY_DIR, "session-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const { privateKeyToAccount } = await import("viem/accounts");
  const session = privateKeyToAccount(sessionKey);
  const c = createPublicClient({ chain: celo, transport: http("https://forno.celo.org") });
  console.log("balance:", Number(await c.getBalance({ address: WALLET })) / 1e18, "CELO");
  console.log("nonce:", await c.getTransactionCount({ address: WALLET }));
  console.log("code:", (await c.getCode({ address: WALLET })) ?? "(rpc error)");
  const key = (await c.readContract({ address: WALLET, abi: GETKEY_ABI, functionName: "getKey", args: [KEY_HASH] })) as {
    expiry: number;
    keyType: number;
    isSuperAdmin: boolean;
    publicKey: Hex;
  };
  console.log("getKey expiry:", key.expiry, "keyType:", key.keyType, "isSuperAdmin:", key.isSuperAdmin);
  console.log("getKey publicKey:", key.publicKey);
  const match = key.publicKey.toLowerCase().endsWith(session.address.slice(2).toLowerCase());
  console.log("publicKey matches session address:", match, `(${session.address})`);
  console.log("expiry (UTC):", new Date(key.expiry * 1000).toISOString());
  if (!match) throw new Error("Session key NOT verified on-chain.");
  const recordPath = join(KEY_DIR, "session-mainnet.json");
  const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
  writeFileSync(
    recordPath,
    JSON.stringify(
      {
        walletAddress: WALLET,
        publicKey: session.publicKey,
        keyHash: KEY_HASH,
        permissions: titipSessionPermissions("mainnet"),
        expiry: key.expiry,
        txHash: GRANT_TX,
        blockNumber: GRANT_BLOCK,
        mode: "full",
      },
      big,
      2,
    ),
  );
  chmodSync(recordPath, 0o600);
  console.log(`Record written: ${recordPath}`);
}

main().catch((err) => {
  console.error("verify failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
