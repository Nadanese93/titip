/**
 * demo.ts — run Titip end to end in demo mode (default) or live mode (--live).
 *
 *   npm run demo            # mock: no credentials, no network money, writes receipts/*.json
 *   npm run demo:live       # real Agent Vault sign-in; needs SELF_AGENT_PAY_API_KEY
 *                           # + a saved login, and CELO_ATTRIBUTION_TAG on mainnet.
 */
import { OWNER_SETUP_STEPS } from "./agentvault.js";
import { readEnv } from "./config.js";
import { runTitip } from "./titip.js";

async function main(): Promise<void> {
  const live = process.argv.includes("--live");
  const cfg = readEnv();
  console.log(`Titip demo — mode=${live ? "live" : "demo"} network=${cfg.network}`);
  if (!live) {
    console.log("Demo mode: no credentials, no transactions, no money moved.");
    console.log("Owner setup still needed before a live run:");
    for (const step of OWNER_SETUP_STEPS) console.log(`  - ${step}`);
  }
  const { receipt, receiptFile } = await runTitip({
    mode: live ? "live" : "demo",
  });
  console.log(`\nRun ${receipt.runId}`);
  console.log(`  sign-in: ${receipt.signIn.success ? "OK" : "FAILED"} (${receipt.signIn.mode})`);
  console.log(`  evidence: ${receipt.signIn.evidence}`);
  console.log(`  payment: ${receipt.payment.status} ${receipt.payment.amountDisplay} (${receipt.payment.mode})`);
  console.log(`  attribution: ${receipt.attributionTag} [${receipt.attributionSource}]`);
  console.log(`  receipt: ${receiptFile}`);
  if (!receipt.signIn.success) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`Titip failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
