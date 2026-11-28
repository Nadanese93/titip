# Titip

**Titip** — Indonesian for "please handle this for me" — is an agent that does
one real recurring errand for a named user, **Nad (Rangga)**: it signs in to
the errand's website through **Agent Vault** (the agent only ever holds mock
tokens — it never sees the password or card), does the job, and pays the small
on-chain service it needs over **x402**, from an **Altana smart agentic
wallet** under a session key Nad grants (spend cap, contract allowlist,
expiry, revocable in one transaction).

Built for the Celo **Agents Open for Business** hackathon
([Loops House](https://www.loops.house/agents-open-for-business)):

| Track | Prize | What Titip does |
|---|---|---|
| **Track 2 — Agent Vault: Online & Onchain Checkouts** (primary) | 1st $700 · 2nd $300 | Signs in / checks out on a regular website via Agent Vault, pays onchain with x402 |
| **Track 4 — Altana Smart Agentic Wallets** (stacked) | 1st $750 + 25,000 XP · 2nd $250 + 10,000 XP | Acts from a non-custodial Altana wallet under a session key |

Judging weights, Track 2: integration 30%, innovation 30%, named user + real
job 25%, real use 15%. Track 4: execution, value proposition, tagged onchain
activity, named user + real job — 25% each. One project can enter all four
tracks and win in up to two. **Deadline: 7 Dec 2026, 09:00 GMT (16:00 WIB).
Winners: 11 Dec 2026.**

Track 1 (Stablecoin Corridors) is deliberately NOT touched: freelancer
payouts via IDRX are already taken three times over. No payout/payroll angle.

## The errand

> **PLACEHOLDER until Nad picks the real one.** The demo errand is: sign in
> to the subscription account page and record what is due / when it renews —
> status check only, no purchase, no reorder. Once Nad names the real errand
> (a subscription / reorder he actually repeats), the site-specific steps plug
> into `src/titip.ts` step 2, driven by the same proxied Agent Vault browser
> session. The errand, site, and description are recorded in every receipt.

## How it works

```
Nad (owner)                          Titip (agent)
  │                                     │
  │  saves login/card in Agent Vault    │  only ever sees mock tokens
  │  grants Altana session key          │  (av_login_..._u7x2k)
  │  ($1/day, allowlist, 24h expiry)   │
  ▼                                     ▼
  Agent Vault proxied browser ──► sign in (page.fill with mock tokens;
  │                                proxy swaps in the real password)
  │                                x402 $0.01 service (Buy / facilitator)
  │                                paid from the Altana session wallet
  ▼                                     ▼
  public receipt (receipts/*.json) — no secrets, ever
```

- **Agent Vault sign-in** (`src/agentvault.ts`): `tokensForUrl(site)` returns
  the login's mock tokens (`email`/`username`/`password`/`totp`); the agent
  calls `page.fill(selector, mockToken)` and `page.click(submit)` in the
  proxied browser. The proxy checks Nad's rules and types the real value.
  A login fills only on the site it was saved for. `page.evaluate` is
  disabled for agent sessions, so a filled value can never be read back.
  Sign-in alone meets the Track 2 requirement (Loops FAQ).
  Challenges (OTP / CAPTCHA / 3-D Secure) are handed to Nad — never solved
  by the agent.
- **Altana wallet** (`src/altana.ts`): `createClient({ chains: [CELO] })` —
  the SDK default chain is BNB, so the chain is always set explicitly.
  Session: $1/day spend cap in the payment token, calls allowlisted to the
  Permit2 + token contracts only, 24h expiry, `x402Tokens` set so the grant
  itself makes the two approvals an x402 payment needs. The wallet's first
  admin action auto-registers its ERC-8004 agent identity.
- **x402** (`src/x402.ts`): Celo facilitator (`api.x402.celo.org` mainnet,
  `api.x402.sepolia.celo.org` testnet). USDC is the only testnet asset;
  mainnet pays USDT (USD₮). Amounts are in base units at the token's
  decimals ($0.01 = `10000`). The API key (`X402_API_KEY`) is created by the
  human at x402.celo.org — never minted by the agent.
- **Attribution** (`src/attribution.ts`): every transaction carries the
  registered tag (`celo_` + 12 hex, from Loops/Celo Builders registration,
  derived from the `Nadanese93/titip` repo slug) via `withAttribution` on
  the wallet client — tagged at client construction, not per call site.
  **Mainnet refuses to run without a registered tag** (`requireMainnetTag`):
  a tag cannot be backfilled. In test/mock mode a repo-derived tag
  (`codeFromRepo`) is used and labelled `local-repo-derived` in receipts.
  Note: x402 settlements themselves do not carry tags yet (Loops FAQ) —
  the seller registers its PayTo address instead; our tagged activity is
  the Altana session grant / execute leg. Altana 1.2.0 also stamps its own
  `altana` + `appCode` tag on `execute` calls.
- **Receipts** (`src/receipt.ts`): every run writes a public JSON receipt
  (named user, errand, sign-in evidence, payment, Altana session, on-chain
  pointers). `validateReceipt` refuses to write any receipt containing a
  credential *field* or a raw 64-hex key.

## Run it

```bash
npm install
npm test          # 15 tests, no credentials, no network money
npm run check     # tsc --noEmit
npm run demo      # full flow in mock mode; writes receipts/*.json
```

Live mode (only after Nad's explicit OK for each step — see below):

```bash
cp .env.example .env   # fill in keys; never commit .env
npm run demo:live
```

Live mode needs: a saved login in Agent Vault + `SELF_AGENT_PAY_API_KEY`,
and on mainnet a registered `CELO_ATTRIBUTION_TAG`. Without them it fails
loud instead of silently faking a Track 2 integration.

Verify an ERC-8004 agent / a tagged tx (read-only, no keys):

```bash
npx tsx scripts/verify-erc8004.ts <walletAddress> [txHash] [attributionTag]
```

## What still needs Nad (nothing below has been done)

1. **Pick the real errand** — which subscription / reorder, on which site.
   (This is the 25% "named user with a real job" weight.)
2. **Agent Vault account**: create it at app.agentvault.io, save the login
   (and card, if a checkout is needed) in the dashboard, set an agent card
   with a low limit, create an API key.
3. **Loops/Celo Builders registration** (Google sign-in, link valid 15 min):
   register the project to get the attribution tag — **before the first
   transaction**. Also follow @Celo and @CeloDevs on X, and join the
   hackathon Telegram (t.me/celoagenthackathons).
4. **Faucet + mainnet**: CELO faucet (code `PM2M4C`, 0.25 CELO) and USD₮
   faucet (code `QXO4ND`, 0.10 USD₮) at app.faucetdrops.io — first come,
   first served, open until 7 Dec. Deploy / transact on mainnet **only**
   after Nad's explicit confirmation.
5. **x402 API key**: create at x402.celo.org (GitHub sign-in for mainnet
   free credits) and set `X402_API_KEY`.
6. **Altana admin signer**: the wallet's admin key is supplied in-memory at
   grant time by the operator — it is never written to disk or to `.env`.
7. **Publish the submission** (`POST /submissions/me/publish`) — only after
   Nad approves the final version.

## Verification status (checked 28 Nov 2026)

| Claim | Status | Source |
|---|---|---|
| Deadline 7 Dec 09:00 GMT, $5,000 pool, 4 tracks, rules, FAQ (sign-in alone meets Track 2; x402 has no tags yet) | ✅ verified | loops.house/agents-open-for-business |
| Registration flow, attribution tag `celo_949fcdf914c2` (issued at Loops enrollment 28 Nov 2026), tag-before-first-tx | ✅ verified | Loops House enroll page (live) |
| Attribution SDK: `withAttribution`, `codeFromRepo`, `verifyTx` | ✅ verified | github.com/celo-org/attribution-tags — BUILDERS.md now returns HTTP 200 (was 503 during the earlier study) |
| Agent Vault wallet live on Celo mainnet (USDC/USDT/USAT, Buy-only x402) | ✅ verified | docs.agentvault.io/dashboard/wallet (updated 24 Nov 2026) |
| Agent Vault sign-in flow (`tokensForUrl` → mock tokens → `page.fill`) | ✅ verified against the real SDK | `@agentvault/playwright` 0.0.1 tarball installed as optional dep; `page.fillLogin` does NOT exist — corrected 28 Nov |
| Altana SDK 1.2.0 supports Celo 42220 + Sepolia, own KeyStore, auto ERC-8004, `x402Tokens` in grant, spend-cap enforcement in `fetchWithX402` | ✅ verified | npm `latest` IS 1.2.0 (published 23 Nov 2026) — the docs changelog still labels it "Unreleased"; installed types checked |
| Altana default chain is BNB — must set `chains: [CELO]` | ✅ verified | docs.altana.network + installed SDK types |
| x402 Celo facilitator, token table, testnet = USDC only | ✅ verified | x402.celo.org/skill.md |
| Hackathon slug on celobuilders.xyz API | ⚠️ NOT FOUND — `/hackathons` lists only 3 older events (`agents-at-work`, `agentic-payments-defai`, `celo-onchain-agents`); `agents-open-for-business` returns "Hackathon not found" | celobuilders.xyz API, 28 Nov 2026 — registration may open under a different slug, or via Loops; re-check before registering |
| Faucet balances (first come, first served) | ⚠️ not checked | check at claim time |
| Tanda benchmark (98/98 tests, verifyTx, attribution assertion) | ⏳ not yet studied in this repo | github.com/dunoil/tanda — study before final polish, do not copy concept/structure |

## Safety rails

- Free only; nothing is bought. No seed phrase / private key is ever asked
  for, stored, or written to disk. The Altana admin signer is in-memory only.
- No mainnet transaction, faucet claim, or submission publish without Nad's
  explicit confirmation.
- If the Altana leg ever endangers the Track 2 run, run with Altana off
  (`altana: "off"` in `runTitip`) — Track 2 alone still counts.
- The Agent Vault wallet leg pays only Buy services; the agent never holds
  its key. Agent Vault's free tier allows 5 payments / 30 days.
