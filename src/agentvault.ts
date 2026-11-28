/**
 * agentvault.ts — sign in to a real website via Agent Vault (Track 2 core).
 *
 * How it works (docs.celo.org/build/agents/agent-vault + docs.agentvault.io,
 * both read 28 Nov 2026):
 * - Nad saves the login in the Agent Vault dashboard (app.agentvault.io).
 * - The agent only ever sees MOCK tokens (e.g. av_login_..._u7x2k). It drives
 *   a browser that runs inside Agent Vault's proxy; at each fill the proxy
 *   checks Nad's rules, swaps the token for the real password, and types it.
 *   A login fills only on the site it was saved for. page.evaluate is disabled
 *   for agent sessions, so the agent can never read a filled value back.
 * - Sign-in alone meets the Track 2 requirement (Loops FAQ: "Signing in to a
 *   regular website through Agent Vault meets the track requirement").
 * - Challenges (3-D Secure, one-time codes, CAPTCHAs) are handed to Nad —
 *   the agent never solves them.
 *
 * SDK: `@agentvault/playwright` is NOT on npm. Install from the vendor URL:
 *   npm install https://app.agentvault.io/sdk/agentvault-playwright.tgz
 * It replaces Playwright's `chromium`; env vars SELF_AGENT_PAY_API_KEY,
 * SELF_AGENT_PAY_PROXY_URL (wss://proxy.agentvault.io/v1) and
 * SELF_AGENT_PAY_API_URL are all required. The SDK is an OPTIONAL dependency
 * here: it is dynamically imported only in live mode, so `npm test` and the
 * mock demo run without it and without any credentials.
 */
import type { TitipEnv } from "./config.js";

export interface SignInResult {
  site: string;
  mode: "live" | "demo";
  success: boolean;
  /** What the agent observed — never a password, card number, or filled value. */
  evidence: string;
  /** The mock token handle used (e.g. av_login_...), or "demo-token" in mock mode. */
  tokenHandle: string;
  needsOwnerAction?: string;
}

export interface SignInInput {
  cfg: TitipEnv;
  /** Site origin the login is saved for, e.g. https://example.com */
  site: string;
  signInUrl: string;
  /** CSS selector that proves sign-in worked (e.g. a "My account" link). */
  successSelector?: string;
  /** Form selectors — defaults cover a standard email + password form. */
  emailSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
  /** Identifier-first forms: selector of the "Continue" button clicked after the email. */
  continueSelector?: string;
}

/**
 * Live sign-in through the Agent Vault proxied browser.
 * Throws a clear error when credentials / the SDK are missing, instead of
 * silently falling back — a silent fallback would fake a Track 2 integration.
 */
export async function signInViaAgentVault(input: SignInInput): Promise<SignInResult> {
  const { cfg, site, signInUrl } = input;
  if (!cfg.agentVaultApiKey) {
    throw new Error(
      "SELF_AGENT_PAY_API_KEY is not set. Nad must create an Agent Vault account, " +
        "save the login for " + site + " in the dashboard, and provide an API key. " +
        "The agent never asks for the password itself.",
    );
  }
  // Dynamic import: the SDK is an optional dependency, so demo/test runs work
  // without it. The import resolves to the real tarball SDK when installed.
  const av = await import("@agentvault/playwright");

  // tokensForUrl returns the URL-scoped catalog. A login's `tokens` are MOCK
  // tokens (av_login_<site>_password_u7x2k etc.) — filling them through the
  // proxy swaps in the real value; the agent process never sees the password.
  // Empty `logins` + empty `relatedLogins` = no account known at this merchant.
  const catalog = await av.tokensForUrl(signInUrl);
  const login = catalog.logins?.[0];
  if (!login) {
    const hop = catalog.relatedLogins?.length
      ? ` A related login exists on ${catalog.relatedLogins[0].website} — sign in there instead (a login will not fill on a sibling host).`
      : "";
    return {
      site,
      mode: "live",
      success: false,
      evidence: `No saved login for ${site} in the vault.${hop}`,
      tokenHandle: "none",
      needsOwnerAction:
        `Nad: save the login for ${site} in the Agent Vault dashboard ` +
        `(Vault → Logins), then re-run. The agent cannot create the password for you.`,
    };
  }

  const emailSelector = input.emailSelector ?? "input[type='email'], input[name='email']";
  const passwordSelector = input.passwordSelector ?? "input[type='password']";
  const submitSelector = input.submitSelector ?? "button[type='submit']";
  const identifierToken = login.tokens.email ?? login.tokens.username;
  const tokenHandle = login.tokens.password; // mock token — safe to log, useless outside the proxy

  const browser = await av.chromium.launch();
  try {
    const page = await browser.newPage();
    // SdkPage exposes no url() accessor; goto's NavigationResult carries the
    // landed URL (merchants redirect). Success is proven by the caller's
    // successSelector, or — without one — by the password field disappearing.
    const nav = await page.goto(signInUrl);
    if (identifierToken) {
      await page.fill(emailSelector, identifierToken);
      if (input.continueSelector) {
        await page.click(input.continueSelector);
      }
    }
    await page.fill(passwordSelector, login.tokens.password);
    await page.click(submitSelector);
    await page.waitForLoadState("networkidle");
    const ok = input.successSelector
      ? (await page.locator(input.successSelector).count()) > 0
      : (await page.locator(passwordSelector).count()) === 0;
    return {
      site,
      mode: "live",
      success: ok,
      evidence: ok
        ? `Signed in at ${site} with mock tokens (sign-in page was ${nav.url}).`
        : `Sign-in form submitted at ${site} but success was not observed (sign-in page was ${nav.url}). May need Nad for a one-time code / CAPTCHA.`,
      tokenHandle,
      ...(ok ? {} : { needsOwnerAction: "Check the run report; a challenge (OTP/CAPTCHA) may need Nad." }),
    };
  } finally {
    await browser.close();
  }
}

/**
 * Demo mode: simulates the exact same steps with mock tokens and no
 * credentials, so the orchestration + receipt flow can be tested end to end.
 * Every result is labelled mode: "demo" — it is never presented as a live sign-in.
 */
export async function signInDemo(input: SignInInput): Promise<SignInResult> {
  const steps = [
    `listTokens for ${input.site} → 1 mock login token (av_login_demo_u7x2k)`,
    `chromium.launch() → proxied browser session (simulated)`,
    `goto ${input.signInUrl}`,
    `page.fill(emailSelector, av_login_demo_email_u7x2k) + page.fill(passwordSelector, av_login_demo_password_u7x2k) → proxy swaps each mock token for the real value (agent never sees it)`,
    `success selector ${input.successSelector ?? "(url change)"} observed`,
  ];
  return {
    site: input.site,
    mode: "demo",
    success: true,
    evidence: steps.join(" | "),
    tokenHandle: "av_login_demo_u7x2k",
  };
}

/** What Nad must do in the dashboard before a live run (used by README + demo output). */
export const OWNER_SETUP_STEPS = [
  "Create an Agent Vault account at app.agentvault.io (free tier: 5 payments / 30 days).",
  "Save the login for the errand site in Vault → Logins (Nad types the password; the agent never sees it).",
  "If the errand needs a card checkout, save the card too and set an agent card with a low per-transaction limit.",
  "Create an API key (Dashboard → API keys) and set SELF_AGENT_PAY_API_KEY (+ proxy/API URLs).",
  "For the wallet leg: open Vault → Wallet, set it up, fund it with a small amount of USDC/USDT/USAT on Celo, and give the Titip agent card access with a low limit.",
] as const;
