/**
 * create-wallet.ts — create the Titip Altana smart wallet (counterfactual).
 *
 * Creates the wallet on Celo mainnet + Celo Sepolia (same address on both).
 * This step sends NO on-chain transaction and needs NO funding: the wallet
 * is provisioned counterfactually with the relay. Funding + the first
 * execute()/grantSession() (which auto-registers ERC-8004) come later.
 *
 * SAFETY: the SDK generates a fresh admin private-key signer. The key is
 * written ONCE to ~/workspace/celo-titip-wallets/admin-keypair.json
 * (dir 700, file 600) and NEVER printed, logged, or committed. Only the
 * public wallet address is printed and recorded in WALLET.md.
 *
 * Usage: npx tsx scripts/create-wallet.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CELO, CELO_SEPOLIA, createClient } from "@altananetwork/sdk";

const TAG = "celo_949fcdf914c2"; // issued at Loops enrollment, 28 Nov 2026
const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const KEY_FILE = join(KEY_DIR, "admin-keypair.json");

async function main(): Promise<void> {
  const client = createClient({
    chains: [CELO, CELO_SEPOLIA],
    defaultChainId: CELO.chainId,
    appCode: TAG,
    agentIdentity: {
      name: "Titip",
      description: "Titip — an agent that does Nad's recurring errands on Celo",
      endpoint: "https://github.com/Nadanese93/titip",
    },
  });

  const wallet = await client.createWallet();
  // The SDK generates a private-key signer when none is supplied. Its raw
  // key lives on the signer object; hasRawPrivateKey is internal-only, so
  // read it through a narrow cast and fail loud if the shape changes.
  const raw = wallet.signer as unknown as { type?: string; _privateKey?: string };
  if (raw.type !== "privateKey" || !raw._privateKey) {
    throw new Error("Expected the SDK to generate a private-key signer");
  }
  const privateKey = raw._privateKey;

  mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(
    KEY_FILE,
    JSON.stringify(
      {
        address: wallet.address,
        adminAddress: wallet.signer.address,
        privateKey,
        createdAt: new Date().toISOString(),
        note: "Titip Altana admin signer. NEVER share, print, or commit. Nad may ask for it (non-Make.fun wallet, created at his request).",
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );

  const walletMd = [
    "# Titip wallet (public addresses only)",
    "",
    `- **Agent wallet (Altana smart account, Celo mainnet + Sepolia):** \`${wallet.address}\``,
    `- **Admin EOA:** \`${wallet.signer.address}\``,
    `- **Attribution tag:** \`${TAG}\``,
    "",
    "The admin private key is NOT in this repo. It lives in",
    "`~/workspace/celo-titip-wallets/admin-keypair.json` (mode 600) on the",
    "operator machine. Fund the agent wallet address before the first",
    "on-chain action (faucet codes: CELO `PM2M4C`, USD\u20ae `QXO4ND`).",
    "",
  ].join("\n");
  writeFileSync(join(homedir(), "workspace", "celo-titip", "WALLET.md"), walletMd);

  // Only public facts reach stdout.
  console.log(`Agent wallet: ${wallet.address}`);
  console.log(`Admin EOA: ${wallet.signer.address}`);
  console.log(`Key saved (mode 600): ${KEY_FILE}`);
  console.log(`WALLET.md written (public addresses only).`);
}

main().catch((err) => {
  console.error("create-wallet failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
