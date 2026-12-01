/**
 * minimal-7702-test.ts — send a PLAIN type-4 tx (empty data, to=self) with a
 * fresh EIP-7702 authorization (nonce = current) and check whether the
 * delegation sticks. Diagnoses whether Celo mainnet applies 7702
 * designations from this EOA at all. Cost ~0.007 CELO.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";

const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const ACCOUNT_PROXY = "0xc0f16888f4198f53892c53af859f673e23f26fa3" as Address;
const ACCOUNT_IMPL = "0x4b5d20cd8a3927b500540d9bccddc27385c9fa79" as Address;

async function main(): Promise<void> {
  const adminKey = (JSON.parse(readFileSync(join(KEY_DIR, "admin-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const admin = privateKeyToAccount(adminKey);
  const publicClient = createPublicClient({ chain: celo, transport: http("https://forno.celo.org") });
  const walletClient = createWalletClient({ account: admin, chain: celo, transport: http("https://forno.celo.org") });
  const nonce = await publicClient.getTransactionCount({ address: admin.address });
  console.log(`account nonce: ${nonce}`);
  // Hypothesis: the relay's "accountProxy" is not the right delegation
  // target on mainnet — try the account IMPLEMENTATION instead.
  const target = ACCOUNT_IMPL;
  console.log(`trying delegation target: ${target} (implementation), auth nonce ${nonce}`);
  const authorization = await walletClient.signAuthorization({ chainId: 42220, address: target, nonce });
  const hash = await walletClient.sendTransaction({
    to: admin.address,
    value: 0n,
    authorizationList: [authorization],
  });
  console.log(`tx: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`status: ${receipt.status} gasUsed: ${receipt.gasUsed}`);
  const code = await publicClient.getCode({ address: admin.address });
  console.log(`code after: ${code === "0x" ? "(empty — designation did NOT stick)" : code.slice(0, 60)}`);
  console.log(`Celoscan: https://celoscan.io/tx/${hash}`);
}

main().catch((err) => {
  console.error("test failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
