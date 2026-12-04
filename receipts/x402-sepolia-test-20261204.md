# x402 Sepolia end-to-end test — Titip

Date: 4 Dec 2026, 18:12 WIB (11:12 UTC)
Network: Celo Sepolia only (chain 11142220). No mainnet transaction was sent.

## Result: PAID

- Settlement tx: 0x266d67f69ea14b70a704b6238c564cf2453ea4723fb9c8951d50be725dc64ac4
- Explorer: https://celo-sepolia.blockscout.com/tx/0x266d67f69ea14b70a704b6238c564cf2453ea4723fb9c8951d50be725dc64ac4
- Block: 43098752
- Timestamp: 2026-12-04T11:12:20Z
- Status: ok (receipt status 0x1)
- Method: transferWithAuthorization (EIP-3009) on USDC Sepolia
- Amount: 10000 base units = $0.01 USDC
- Asset: USDC Sepolia 0x01C5C0122039549AD1493B8220cABEdD739BC44E (6 decimals)
- Payer (buyer): agent wallet 0x69557FCF333b5956dbc2a7DEA17Cd5EED91FEFE0 (via Altana session key)
- payTo (seller): 0x12Bb2f682D255016F1632211D0182D18918092f7
- Submitter (paid the gas): facilitator 0x0d74D5Cefd2e7F24E623330ebE3d8D4cB45fFB48
- Gas used: 127838, fee 0.0063919 CELO (paid by the facilitator, not the buyer)
- Token transfer (Blockscout): USDC 10000 from agent wallet to payTo
- EIP-3009 authorization: from agent wallet, to payTo, value 10000, validAfter 0, validBefore 1796383036, nonce 0xabedaa3a5116c7e4f1c9f88cf1c22b70a092e2df34c2e0dbb652d5c23486fc23
- Buyer HTTP answer: 200, body {"data":"Titip demo service — this response cost $0.01 USDC","paid":true}
- Facilitator answers (seller log): verify isValid=true, payer=agent wallet; settle success=true, same tx hash

## Balances after (verified via Forno Sepolia eth_call)

- Agent wallet USDC: 19.710383 (paid no gas; the facilitator paid it)
- Seller payTo USDC: 0.01 (received the payment)
- Agent wallet CELO: 1.4796522841859585 (unchanged by the payment)

## Session (Sepolia, re-granted for this test)

- Grant tx: 0xd74856d2adafbef526548389a64c4df01fe5d2b799e55808bbe8bb29f5c804d2
- Legs: account leg CONFIRMED on chain 11142220
- Session key: same persisted signer as 28 Nov (address 0xA7e41bED5b4A95BfeC7d31B306543a1565332E77)
- Expiry: 2026-12-05T11:05:11Z (24h)
- Permissions: Permit2 permitTransferFrom + USDC transfer + USDC transferWithAuthorization, spend cap $1/day USDC

## Exact commands and scripts used

- Connector helper (read-only key check):
  `python3 ~/workspace/custom-connectors/custom.x402-celo/bin/facilitator.py supported --network sepolia`
  `python3 ~/workspace/custom-connectors/custom.x402-celo/bin/facilitator.py config --network sepolia`
- Session re-grant:
  `cd ~/workspace/celo-titip && npx tsx scripts/grant-session.ts sepolia --no-register`
- Seller (background, port 3000):
  `cd ~/workspace/celo-titip && npx tsx scripts/x402-seller.ts`
- Buyer:
  `cd ~/workspace/celo-titip && npx tsx scripts/x402-sepolia-test.ts`
- Verification:
  `curl https://celo-sepolia.blockscout.com/api/v2/transactions/0x266d67f69ea14b70a704b6238c564cf2453ea4723fb9c8951d50be725dc64ac4`
  plus eth_getTransactionReceipt and USDC balanceOf via Forno Sepolia.
- Scripts: `scripts/x402-seller.ts` (Hono + @x402/hono, route GET /premium, $0.01 USDC) and `scripts/x402-sepolia-test.ts` (Altana client.fetchWithX402 with the Sepolia session). Both are in the repo working tree and NOT yet pushed to GitHub.
- Tests: `npx tsc --noEmit` clean, `npm test` 19/19 passed after the changes.

## Findings (deviations from the original plan, all forced by the platform)

1. Session re-grant needed `--no-register`. The first re-grant attempt failed at the relay with `KeyStore: key already registered`, because the 28 Nov session signer is still registered in the Sepolia KeyStore (registration survives expiry). Fix: `grantSession({ register: false })` skips only the registry write. The account authorization still runs with the new expiry and permissions, so the session works identically. Implemented as a `register` passthrough in `src/altana.ts` (grantTitipSession) and a `--no-register` flag in `scripts/grant-session.ts`. The key stays visible in the KeyStore from its first registration and can be re-registered later with `registerSessionKey`.
2. payTo is NOT the agent wallet. The facilitator refuses a settlement where payer == recipient ("The payer and the recipient are the same address. This settlement moves no value and was refused before it reached the chain, so nothing was spent"). The buyer here is the agent wallet via its session, so the seller needs a different receiving address. A dedicated Titip demo-seller wallet was generated for this test: payTo 0x12Bb2f682D255016F1632211D0182D18918092f7, key in `~/workspace/celo-titip-wallets/x402-seller-payto-keypair.json` (mode 600). The $0.01 USDC sits there. For the Loops form, the X402 payTo address is this seller wallet, and the agent wallet stays the buyer. Nothing was spent on the failed first settle attempt (no free credit used, no USDC moved).
3. `deserializeSession` takes two arguments (stored session AND signer). The first buyer run failed with `Cannot read properties of undefined (reading 'publicKey')` because only the stored session was passed. Fix: rebuild the signer from `session-keypair.json` with `signerFromPrivateKey` and pass it as the second argument.
4. The old Sepolia session file carried the pre-fix Permit2 address (…F7B4…). The re-grant uses the fixed address (…F6B4, `0x000000000022D473030F116dDEE9F6B43aC78BA3`).
5. The seller fetches a fresh `hsurr:` surrogate from the custom.x402-celo helper on every facilitator call (createAuthHeaders). The egress proxy redeems it for the real key. No key material was printed, logged or stored anywhere in this test.
6. The 402 challenge and the settlement both behaved per the official skill: 402 carries the `payment-required` header (base64 JSON, exact / eip155:11142220 / 10000 / USDC / payTo), the paid answer carries the `payment-response` header with the settlement tx hash, and the facilitator settled about 2 seconds after the retry.
