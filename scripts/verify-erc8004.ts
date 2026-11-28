/**
 * scripts/verify-erc8004.ts — read-only check: is a wallet registered as an
 * ERC-8004 agent, and does a tx carry our attribution tag?
 *
 *   npx tsx scripts/verify-erc8004.ts <walletAddress> [txHash] [attributionTag] [agentId]
 *
 * Reads only. No keys, no transactions. With an agentId it also checks
 * ownerOf(agentId) against the wallet address.
 */
import { createPublicClient, http } from "viem";
import { celo } from "viem/chains";
import { verifyTxCarriesTag } from "../src/attribution.js";
import { ERC8004_REGISTRY_MAINNET, FORNO_RPC } from "../src/config.js";

// ERC-8004 Identity Registry is an ERC-721 NFT, but WITHOUT Enumerable:
// there is no agentCount() and no totalSupply() — both reverted live on
// mainnet 28 Nov 2026. agentURI(id) also reverts for Tanda's agent 10094
// (unknown whether the fn differs or no URI is set — not needed here).
// Verified-live reads: ownerOf(agentId) + balanceOf(wallet).
const REGISTRY_ABI = [
  {
    type: "function",
    name: "ownerOf",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "balanceOf",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
] as const;

async function main(): Promise<void> {
  const [wallet, txHash, tag, agentId] = process.argv.slice(2);
  if (!wallet) {
    console.error("Usage: npx tsx scripts/verify-erc8004.ts <walletAddress> [txHash] [attributionTag] [agentId]");
    process.exit(1);
  }
  const client = createPublicClient({ chain: celo, transport: http(FORNO_RPC.mainnet) });
  const count = await client.readContract({
    address: ERC8004_REGISTRY_MAINNET,
    abi: REGISTRY_ABI,
    functionName: "balanceOf",
    args: [wallet as `0x${string}`],
  });
  console.log(`ERC-8004 registry ${ERC8004_REGISTRY_MAINNET}: wallet ${wallet} owns ${count} agent NFT(s).`);
  console.log(`Check ${wallet} at https://www.8004scan.io/agents/celo (search by owner address).`);
  if (agentId) {
    const owner = await client.readContract({
      address: ERC8004_REGISTRY_MAINNET,
      abi: REGISTRY_ABI,
      functionName: "ownerOf",
      args: [BigInt(agentId)],
    });
    console.log(`Agent ${agentId} owner: ${owner} (expected ${wallet}: ${owner.toLowerCase() === wallet.toLowerCase()})`);
    if (owner.toLowerCase() !== wallet.toLowerCase()) process.exitCode = 1;
  }
  if (txHash && tag) {
    const ok = await verifyTxCarriesTag(client as never, txHash as `0x${string}`, tag);
    console.log(`Tx ${txHash} carries tag ${tag}: ${ok}`);
    if (!ok) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
