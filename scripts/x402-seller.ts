/**
 * x402-seller.ts — Titip demo seller on Celo Sepolia.
 *
 * Charges $0.01 USDC per request on GET /premium, payTo = the Titip agent
 * wallet (the seller and the buyer are the same wallet in this test, so the
 * USDC moves agent wallet -> agent wallet; the point is the end-to-end
 * 402 -> sign -> settle loop through the Celo facilitator).
 *
 * SEPOLIA ONLY (chain 11142220). The facilitator API key is NEVER read from
 * a file or an env var here: createAuthHeaders fetches a FRESH hsurr
 * surrogate from the custom.x402-celo connector helper on every facilitator
 * call, and the egress proxy redeems it for the real key. The surrogate is
 * never printed or logged.
 *
 * Run:  npx tsx scripts/x402-seller.ts
 * Then: curl -i http://127.0.0.1:3000/premium   (402 until paid)
 * Stop: Ctrl-C (or kill the background process).
 */
import { execFileSync } from "node:child_process";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { getAddress } from "viem";
import { TOKENS, X402_FACILITATOR } from "../src/config.js";

const AGENT_WALLET = getAddress("0x69557FCF333b5956dbc2a7DEA17Cd5EED91FEFE0");
// The seller's receiving address. NOT the agent wallet: the Celo facilitator
// refuses a settlement where payer == recipient ("moves no value", seen
// 4 Dec 2026), and the buyer here IS the agent wallet (via its session).
// This is a dedicated Titip demo-seller wallet; its key lives in
// ~/workspace/celo-titip-wallets/x402-seller-payto-keypair.json (mode 600).
// Override with X402_SELLER_PAY_TO when a real project wallet takes over.
const SELLER_PAY_TO = getAddress(
  process.env.X402_SELLER_PAY_TO ?? "0x12Bb2f682D255016F1632211D0182D18918092f7",
);
const USDC_SEPOLIA = TOKENS.sepolia.USDC;
const PORT = Number(process.env.X402_SELLER_PORT ?? 3000);
const FACILITATOR_HELPER =
  "/home/hatch/workspace/custom-connectors/custom.x402-celo/bin/facilitator.py";

/** One fresh surrogate per facilitator call. Never logged. */
function freshApiKey(): string {
  const out = execFileSync("python3", [FACILITATOR_HELPER, "surrogate"], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 15000,
  }).trim();
  if (!out.startsWith("hsurr:")) {
    throw new Error("facilitator helper did not return a surrogate");
  }
  return out;
}

const facilitator = new HTTPFacilitatorClient({
  url: X402_FACILITATOR.sepolia,
  createAuthHeaders: async () => {
    const h = { "X-API-Key": freshApiKey() };
    return { verify: h, settle: h, supported: h };
  },
});

const server = new x402ResourceServer(facilitator);
server.register("eip155:*", new ExactEvmScheme());

// Debug instrumentation (no key or signature material is ever logged):
// wrap the facilitator client's verify/settle to report their outcomes.
const origVerify = facilitator.verify.bind(facilitator) as (
  ...args: unknown[]
) => Promise<{ isValid?: boolean; invalidReason?: string; payer?: string }>;
(facilitator as unknown as Record<string, unknown>).verify = async (...args: unknown[]) => {
  const res = await origVerify(...args);
  console.log(
    `FACILITATOR verify -> isValid=${res.isValid} invalidReason=${res.invalidReason ?? "-"} payer=${res.payer ?? "-"}`,
  );
  return res;
};
const origSettle = facilitator.settle.bind(facilitator) as (
  ...args: unknown[]
) => Promise<{ success?: boolean; transaction?: string; errorReason?: string }>;
(facilitator as unknown as Record<string, unknown>).settle = async (...args: unknown[]) => {
  console.log("FACILITATOR settle called");
  try {
    const res = await origSettle(...args);
    console.log(
      `FACILITATOR settle -> success=${res.success} tx=${res.transaction ?? "-"} errorReason=${res.errorReason ?? "-"}`,
    );
    return res;
  } catch (err) {
    console.log(
      `FACILITATOR settle threw: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`,
    );
    throw err;
  }
};

const routes = {
  "GET /premium": {
    accepts: [
      {
        scheme: "exact",
        network: "eip155:11142220",
        payTo: SELLER_PAY_TO,
        price: {
          amount: "10000", // $0.01 USDC, 6 decimals, amount always a string
          asset: USDC_SEPOLIA,
          extra: { name: "USDC", version: "2" }, // EIP-712 domain, must match the token
        },
      },
    ],
    description: "Titip demo service — $0.01 USDC",
  },
};

const app = new Hono();
// Log each request (method + path + whether an X-PAYMENT header is present;
// never the header value — it carries a signature).
app.use(async (c, next) => {
  const hasPayment = c.req.header("x-payment") !== undefined;
  console.log(`REQ ${c.req.method} ${c.req.path} x-payment=${hasPayment ? "yes" : "no"}`);
  await next();
});
app.use(paymentMiddleware(routes as never, server));
app.get("/health", (c) => c.json({ ok: true, network: "celo-sepolia" }));
app.get("/premium", (c) =>
  c.json({ data: "Titip demo service — this response cost $0.01 USDC", paid: true }),
);

serve({ fetch: app.fetch, port: PORT });
console.log(`Titip x402 seller listening on http://127.0.0.1:${PORT} (Celo Sepolia)`);
console.log(`payTo: ${SELLER_PAY_TO} (buyer: agent wallet ${AGENT_WALLET})`);
console.log(`price: $0.01 USDC (${USDC_SEPOLIA})`);
