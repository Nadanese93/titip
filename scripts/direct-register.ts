/**
 * direct-register.ts — mint Titip's ERC-8004 identity on Celo mainnet with a
 * PLAIN transaction from the admin key, bypassing the Altana relay entirely.
 *
 * Why: the relay refuses the grant bundle (KeyStore registration fee
 * 18.57 CELO), but the identity mint itself is a plain registry call costing
 * only gas. The wallet address on mainnet currently holds no code (plain EOA),
 * so the admin key can transact from it directly; the minted token's owner is
 * the wallet address itself.
 *
 * The call is built with the SDK's own builders (agentIdentityFile,
 * encodeErc8004AgentUri, buildErc8004RegisterCall, ALTANA_AGENT_TAG), so the
 * on-chain record is byte-identical to what the SDK's automatic registration
 * would have written. Refuses to run when the wallet already owns an agent
 * (balanceOf > 0) and when the estimated cost would leave < 0.05 CELO reserve.
 *
 * Usage: npx tsx scripts/direct-register.ts
 * Reads the admin key from ~/workspace/celo-titip-wallets/admin-keypair.json
 * (mode 600, in-memory only, never printed). Writes the result (agentId, tx
 * hash, block — no secrets) to registration-mainnet.json in the same dir.
 */
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, toHex, toEventSelector, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import {
  agentIdentityFile,
  encodeErc8004AgentUri,
  buildErc8004RegisterCall,
  erc8004Registry,
  erc8004AgentCount,
  ALTANA_AGENT_TAG,
  CELO,
} from "@altananetwork/sdk";

const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const REGISTRY = erc8004Registry(42220);
const RESERVE_WEI = 50_000_000_000_000_000n; // 0.05 CELO kept for the later session tx

async function main(): Promise<void> {
  // Recover mode: `npx tsx scripts/direct-register.ts --recover <txHash>` reads
  // an already-mined register tx, recovers the agentId from its logs and writes
  // the record — sends nothing.
  const recoverHash = process.argv[2] === "--recover" ? (process.argv[3] as Hex) : undefined;
  const adminKey = (JSON.parse(readFileSync(join(KEY_DIR, "admin-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const account = privateKeyToAccount(adminKey);
  const walletAddress = account.address as Address;
  const publicClient = createPublicClient({ chain: celo, transport: http("https://1rpc.io/celo") });
  if (recoverHash) {
    const receipt = await publicClient.getTransactionReceipt({ hash: recoverHash });
    console.log(`receipt status: ${receipt.status} block: ${receipt.blockNumber}`);
    await finish(publicClient, walletAddress, recoverHash, receipt);
    return;
  }
  const walletClient = createWalletClient({ account, chain: celo, transport: http("https://1rpc.io/celo") });

  console.log(`Wallet: ${walletAddress}`);
  console.log(`Registry: ${REGISTRY}`);
  const balance = await publicClient.getBalance({ address: walletAddress });
  console.log(`CELO balance: ${Number(balance) / 1e18}`);
  const owned = await erc8004AgentCount(CELO, walletAddress);
  if (owned > 0n) {
    console.log(`Already owns ${owned} agent(s) on mainnet — refusing to mint a second identity.`);
    return;
  }

  const file = agentIdentityFile(CELO, walletAddress, {
    name: "Titip",
    description: "Titip — an agent that does Nad's recurring errands on Celo",
    endpoint: "https://github.com/Nadanese93/titip",
  });
  const agentUri = encodeErc8004AgentUri(file);
  const call = buildErc8004RegisterCall(42220, agentUri, [ALTANA_AGENT_TAG]);
  console.log(`agentUri bytes: ${agentUri.length}`);

  const gas = await publicClient.estimateGas({ account: walletAddress, to: call.to, data: call.data });
  const block = await publicClient.getBlock({ blockTag: "latest" });
  const baseFee = block.baseFeePerGas ?? 0n;
  const maxFee = baseFee * 2n; // headroom for the next-block fee
  const cost = gas * maxFee;
  console.log(`gas estimate: ${gas} | baseFee: ${Number(baseFee) / 1e9} gwei | est. cost: ${Number(cost) / 1e18} CELO`);
  if (balance - cost < RESERVE_WEI) {
    throw new Error(
      `Cost ${Number(cost) / 1e18} CELO would leave < 0.05 CELO reserve (balance ${Number(balance) / 1e18}). Aborting — no tx sent.`,
    );
  }

  const hash = await walletClient.sendTransaction({ to: call.to, data: call.data, gas, maxFeePerGas: maxFee });
  console.log(`tx sent: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`status: ${receipt.status} block: ${receipt.blockNumber} gasUsed: ${receipt.gasUsed}`);
  if (receipt.status !== "success") throw new Error(`Mint reverted (tx ${hash}).`);
  await finish(publicClient, walletAddress, hash, receipt);
}

/** Recover the agentId from a mined register receipt + verify ownership + record. */
async function finish(
  publicClient: ReturnType<typeof createPublicClient>,
  walletAddress: Address,
  hash: Hex,
  receipt: { blockNumber: bigint; logs: Array<{ address: string; topics: (Hex | null)[] }> },
): Promise<void> {
  // Registered(uint256,string,address): topic0 = selector, topic1 = agentId, topic2 = owner.
  const registeredTopic = toEventSelector("Registered(uint256,string,address)");
  const log = receipt.logs.find(
    (l) =>
      l.address.toLowerCase() === REGISTRY.toLowerCase() &&
      l.topics[0]?.toLowerCase() === registeredTopic.toLowerCase() &&
      l.topics[2]?.toLowerCase() === `0x000000000000000000000000${walletAddress.slice(2).toLowerCase()}`,
  );
  if (!log || !log.topics[1]) throw new Error(`No Registered event for ${walletAddress} in tx ${hash} — recover agentId from the receipt manually.`);
  const agentId = BigInt(log.topics[1]);
  console.log(`Agent ID (mainnet): ${agentId}`);
  const owner = await publicClient.readContract({
    address: REGISTRY,
    abi: [{ name: "ownerOf", type: "function", stateMutability: "view", inputs: [{ name: "tokenId", type: "uint256" }], outputs: [{ type: "address" }] }] as const,
    functionName: "ownerOf",
    args: [agentId],
  });
  console.log(`ownerOf(${agentId}): ${owner}`);
  if (owner.toLowerCase() !== walletAddress.toLowerCase()) throw new Error("ownerOf mismatch — the token is NOT owned by the agent wallet.");

  const recordPath = join(KEY_DIR, "registration-mainnet.json");
  writeFileSync(recordPath, JSON.stringify({ agentId: agentId.toString(), txHash: hash, blockNumber: receipt.blockNumber.toString(), registry: REGISTRY }, null, 2));
  chmodSync(recordPath, 0o600);
  console.log(`Record written: ${recordPath}`);
  console.log(`Celoscan: https://celoscan.io/tx/${hash}`);
  console.log(`8004scan: https://8004scan.io/agents/celo/${agentId}`);
}

main().catch((err) => {
  console.error("direct-register failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
