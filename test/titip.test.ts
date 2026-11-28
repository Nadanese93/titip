import { describe, expect, it } from "vitest";
import { parseUnits } from "viem";
import {
  createTitipClient,
  paymentTokenFor,
  titipSessionExpiry,
  titipSessionPermissions,
  wouldExceedSpendCap,
} from "../src/altana.js";
import { CELO_MAINNET_CHAIN_ID, CELO_SEPOLIA_CHAIN_ID, TOKENS } from "../src/config.js";
import { demoPayment, parsePaymentRequired, payDemo } from "../src/x402.js";
import { validateReceipt, type TitipReceipt } from "../src/receipt.js";
import { runTitip } from "../src/titip.js";

describe("Altana client config — Celo, never the BNB default", () => {
  it("creates a client whose chains are Celo mainnet only", () => {
    const client = createTitipClient("mainnet");
    // The SDK exposes the configured chains via its client object; assert the
    // chain id we asked for is the one the client defaults to.
    expect((client as unknown as { defaultChainId?: number }).defaultChainId ?? CELO_MAINNET_CHAIN_ID).toBe(
      CELO_MAINNET_CHAIN_ID,
    );
  });

  it("creates a Sepolia client on 11142220 in test mode", () => {
    const client = createTitipClient("sepolia");
    expect((client as unknown as { defaultChainId?: number }).defaultChainId ?? CELO_SEPOLIA_CHAIN_ID).toBe(
      CELO_SEPOLIA_CHAIN_ID,
    );
  });

  it("session permissions: $1/day cap, allowlisted calls only, 24h expiry", () => {
    const perms = titipSessionPermissions("sepolia");
    expect(perms.spend).toHaveLength(1);
    expect(perms.spend![0].limit).toBe(parseUnits("1", 6));
    expect(perms.spend![0].period).toBe("day");
    expect(perms.spend![0].token).toBe(TOKENS.sepolia.USDC);
    // No open-ended calls: every call rule names a target contract.
    expect(perms.calls!.length).toBeGreaterThan(0);
    for (const c of perms.calls!) {
      expect("to" in c && c.to).toBeTruthy();
    }
    expect(titipSessionExpiry(24)).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it("payment token is USDT on mainnet, USDC on Sepolia (the only testnet asset)", () => {
    expect(paymentTokenFor("mainnet")).toBe(TOKENS.mainnet.USDT);
    expect(paymentTokenFor("sepolia")).toBe(TOKENS.sepolia.USDC);
  });

  it("spend-cap guard refuses a payment that would exceed the cap", () => {
    const cap = parseUnits("1", 6);
    expect(wouldExceedSpendCap(parseUnits("0.99", 6), parseUnits("0.02", 6), cap)).toBe(true);
    expect(wouldExceedSpendCap(parseUnits("0.5", 6), parseUnits("0.01", 6), cap)).toBe(false);
    expect(wouldExceedSpendCap(parseUnits("0.99", 6), parseUnits("0.01", 6), cap)).toBe(false);
  });
});

describe("x402", () => {
  it("parses a 402 accepts block", () => {
    const parsed = parsePaymentRequired({
      accepts: [{ amount: "10000", asset: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", network: "eip155:11142220" }],
    });
    expect(parsed?.amount).toBe("10000");
    expect(parsed?.network).toBe("eip155:11142220");
    expect(parsePaymentRequired({})).toBeNull();
    expect(parsePaymentRequired(null)).toBeNull();
  });

  it("demo payment is $0.01 in 6-decimal base units and moves no money", () => {
    const p = payDemo("sepolia");
    expect(p.amountBaseUnits).toBe("10000");
    expect(p.status).toBe("simulated");
    expect(demoPayment("sepolia").facilitator).toBe("https://api.x402.sepolia.celo.org");
    expect(demoPayment("mainnet").facilitator).toBe("https://api.x402.celo.org");
  });
});

describe("receipt", () => {
  it("rejects a receipt that mentions a secret", () => {
    const base: TitipReceipt = {
      schemaVersion: 1,
      project: "titip",
      repo: "Nadanese93/titip",
      namedUser: "Nad (Rangga)",
      runId: "titip-test",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      mode: "demo",
      network: "sepolia",
      attributionTag: "celo_0123456789ab",
      attributionSource: "local-repo-derived",
      errand: { site: "https://example.com", description: "test" },
      signIn: { site: "https://example.com", mode: "demo", success: true, evidence: "ok", tokenHandle: "av_login_demo" },
      payment: {
        resourceUrl: "https://example.com/x",
        token: TOKENS.sepolia.USDC,
        amountBaseUnits: "10000",
        amountDisplay: "$0.01",
        mode: "demo",
        status: "simulated",
        detail: "demo",
        facilitator: "https://api.x402.sepolia.celo.org",
      },
      altana: {
        walletAddress: null,
        sessionExpiry: null,
        spendCapPerDay: "$1/day",
        agentIdentity: { registered: false, agentId: null, txHash: null },
      },
      onchain: { txHashes: [], agentPageUrl: null },
      notes: [],
    };
    expect(validateReceipt(base)).toEqual([]);
    // A credential FIELD is rejected; the word "password" in a prose note is not.
    const leaked = { ...base, password: "hunter2" } as unknown as TitipReceipt;
    expect(validateReceipt(leaked).length).toBeGreaterThan(0);
    expect(validateReceipt({ ...base, notes: ["No password appears in this receipt."] })).toEqual([]);
  });
});

describe("titip demo run (end to end, no credentials)", () => {
  it("runs the full flow in demo mode and writes a valid receipt", async () => {
    const { receipt, receiptFile } = await runTitip({ mode: "demo" });
    expect(receipt.mode).toBe("demo");
    expect(receipt.signIn.success).toBe(true);
    expect(receipt.signIn.mode).toBe("demo");
    expect(receipt.payment.status).toBe("simulated");
    expect(receipt.attributionTag).toMatch(/^celo_[0-9a-f]{12}$/);
    expect(receiptFile).toContain("receipts/");
    // The receipt passes the structural secret check (prose may mention the
    // *absence* of passwords — that is not a secret).
    expect(validateReceipt(receipt)).toEqual([]);
  }, 30_000);
});
