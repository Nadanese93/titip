/**
 * titip.ts — orchestration: sign in → do the errand → pay the small x402
 * service → write a public receipt.
 *
 * Track 2 (Agent Vault, 30% integration / 30% innovation / 25% named user +
 * real job / 15% real use) is the primary track; Track 4 (Altana wallet)
 * stacks on top. If the Altana leg ever endangers the Track 2 run, the
 * caller runs with altana: "off" — the sign-in + x402 flow still counts.
 *
 * The errand itself is a placeholder until Nad picks the real one:
 * the agent signs in to the errand site and records the observable outcome
 * (e.g. subscription status page). No real purchase is made in demo mode,
 * and in live mode a card checkout only happens inside Agent Vault's proxy
 * under Nad's agent-card limits.
 */
import { resolveTag } from "./attribution.js";
import { signInDemo, signInViaAgentVault, type SignInResult } from "./agentvault.js";
import { readEnv, requireMainnetTag } from "./config.js";
import { newRunId, writeReceipt, type TitipReceipt } from "./receipt.js";
import { payDemo, type X402Payment } from "./x402.js";

export interface TitipRunInput {
  mode: "demo" | "live";
  /** Altana leg on/off — "off" keeps Track 2 intact if Track 4 breaks. */
  altana?: "on" | "off";
  site?: string;
  description?: string;
}

export interface TitipRunResult {
  receipt: TitipReceipt;
  receiptFile: string;
}

const PLACEHOLDER_SITE = "https://example.com/account/subscription";
const PLACEHOLDER_DESCRIPTION =
  "PLACEHOLDER errand (Nad has not picked the real one yet): check the subscription " +
  "status page after signing in and record what is due / when it renews. " +
  "No purchase, no reorder — status check only, until Nad names the real errand.";

export async function runTitip(input: TitipRunInput): Promise<TitipRunResult> {
  const startedAt = new Date().toISOString();
  const cfg = readEnv();
  if (input.mode === "live") requireMainnetTag(cfg);
  const { tag, source } = resolveTag(cfg.network, cfg.attributionTag);

  const site = input.site ?? cfg.taskSite ?? PLACEHOLDER_SITE;
  const description = input.description ?? cfg.taskDescription ?? PLACEHOLDER_DESCRIPTION;

  // 1. Sign in via Agent Vault (mock tokens only — never a real password).
  const signIn: SignInResult =
    input.mode === "live"
      ? await signInViaAgentVault({
          cfg,
          site,
          signInUrl: `${site.replace(/\/$/, "")}/login`,
          successSelector: "a[href*='account'], [data-testid='account']",
        })
      : await signInDemo({
          cfg,
          site,
          signInUrl: `${site.replace(/\/$/, "")}/login`,
          successSelector: "a[href*='account']",
        });

  // 2. The errand: in demo mode this is the sign-in + status observation
  //    itself. In live mode the site-specific steps plug in here, driven by
  //    the same proxied browser session (see agentvault.ts).
  const errandDone = signIn.success;

  // 3. Pay the small x402 service from the session wallet (demo: simulated).
  const payment: X402Payment = payDemo(cfg.network);

  const receipt: TitipReceipt = {
    schemaVersion: 1,
    project: "titip",
    repo: "Nadanese93/titip",
    namedUser: "Nad (Rangga)",
    runId: newRunId(),
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: input.mode,
    network: cfg.network,
    attributionTag: tag,
    attributionSource: source,
    errand: { site, description },
    signIn: {
      site: signIn.site,
      mode: signIn.mode,
      success: signIn.success,
      evidence: signIn.evidence,
      tokenHandle: signIn.tokenHandle,
    },
    payment: {
      resourceUrl: payment.resourceUrl,
      token: payment.token,
      amountBaseUnits: payment.amountBaseUnits,
      amountDisplay: payment.amountDisplay,
      mode: payment.mode,
      status: payment.status,
      detail: payment.detail,
      facilitator: payment.facilitator,
    },
    altana: {
      walletAddress: null,
      sessionExpiry: null,
      spendCapPerDay: "$1/day (USDT on mainnet, USDC on Sepolia)",
      agentIdentity: { registered: false, agentId: null, txHash: null },
    },
    onchain: { txHashes: [], agentPageUrl: null },
    notes: [
      errandDone
        ? "Errand step completed: signed in and observed the account page."
        : "Errand step NOT completed: sign-in did not succeed — see signIn.evidence.",
      input.altana === "off"
        ? "Altana leg OFF for this run (Track 2 only) — see README."
        : "Altana leg: session grant is a separate live step (grantTitipSession) — not run in demo mode.",
      source === "local-repo-derived"
        ? "Attribution tag is repo-derived (test only). The registered tag must replace it before any mainnet transaction."
        : "Attribution tag is the registered tag from Loops/Celo Builders.",
      "No password, card number, private key, or filled value appears in this receipt.",
    ],
  };

  const receiptFile = await writeReceipt(receipt);
  return { receipt, receiptFile };
}
