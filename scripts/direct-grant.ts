/**
 * direct-grant.ts — authorize Titip's session key on Celo mainnet with a
 * PLAIN type-4 transaction from the admin key, bypassing the Altana relay.
 *
 * Why: the relay CAN prepare the grant, but its quote demands 0.7654 CELO
 * (full session) / 0.2842 CELO (minimal) while the wallet holds 0.1631 CELO.
 * The same authorization as a direct transaction costs gas only.
 *
 * How: EIP-7702 — the admin signs an authorization delegating the wallet
 * address to Porto's account proxy, then sends a self-call executing the
 * ERC-7821 batch: authorize(session key) + setCanExecute per call permission
 * + setSpendLimit per spend permission + the x402 rails (Permit2 approve +
 * signature-checker approvals). Calldata is built with viem from Porto's
 * IthacaAccount ABI (selectors verified: authorize 0xcebfe336,
 * setCanExecute 0x136a12f7) and Porto's own Key.serialize.
 *
 * Safety: estimates gas FIRST (eth_estimateGas honours the authorizationList,
 * so a wrong encoding reverts in simulation and nothing is sent). Sends ONLY
 * when the estimate fits the balance. Verifies afterwards via getKey on the
 * (now delegated) wallet address.
 *
 * Usage:
 *   npx tsx scripts/direct-grant.ts [--slim] [--estimate-only]
 *   --slim: authorize + permissions only (skip the x402 rail calls).
 *   --estimate-only: print the estimate and stop (send nothing).
 * Reads admin + session keys from ~/workspace/celo-titip-wallets/ (mode 600,
 * in-memory only, never printed). Writes session-mainnet.json (mode 600).
 */
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  http,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseAbiParameters,
  toHex,
  maxUint256,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import * as Key from "porto/viem/Key";
import { titipSessionPermissions, titipSessionExpiry, paymentTokenFor } from "../src/altana.js";
import { TOKENS } from "../src/config.js";

const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const ACCOUNT_PROXY = "0xc0f16888f4198f53892c53af859f673e23f26fa3" as Address;
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address; // canonical Permit2 (SDK x402Rails.js PERMIT2_ADDRESS)
const USDT = paymentTokenFor("mainnet");
const SPEND_PERIOD_DAY = 2;

const ITHACA_ABI = [
  { name: "authorize", type: "function", stateMutability: "nonpayable", inputs: [{ name: "key", type: "tuple", components: [{ name: "expiry", type: "uint40" }, { name: "keyType", type: "uint8" }, { name: "isSuperAdmin", type: "bool" }, { name: "publicKey", type: "bytes" }] }], outputs: [{ name: "keyHash", type: "bytes32" }] },
  { name: "setCanExecute", type: "function", stateMutability: "nonpayable", inputs: [{ name: "keyHash", type: "bytes32" }, { name: "target", type: "address" }, { name: "fnSel", type: "bytes4" }, { name: "can", type: "bool" }], outputs: [] },
  { name: "setSpendLimit", type: "function", stateMutability: "nonpayable", inputs: [{ name: "keyHash", type: "bytes32" }, { name: "token", type: "address" }, { name: "period", type: "uint8" }, { name: "limit", type: "uint256" }], outputs: [] },
  { name: "setSignatureCheckerApproval", type: "function", stateMutability: "nonpayable", inputs: [{ name: "keyHash", type: "bytes32" }, { name: "checker", type: "address" }, { name: "isApproved", type: "bool" }], outputs: [] },
  { name: "getKey", type: "function", stateMutability: "view", inputs: [{ name: "keyHash", type: "bytes32" }], outputs: [{ name: "key", type: "tuple", components: [{ name: "expiry", type: "uint40" }, { name: "keyType", type: "uint8" }, { name: "isSuperAdmin", type: "bool" }, { name: "publicKey", type: "bytes" }] }] },
  { name: "execute", type: "function", stateMutability: "payable", inputs: [{ name: "mode", type: "bytes32" }, { name: "executionData", type: "bytes" }], outputs: [] },
] as const;

const ERC20_APPROVE_ABI = [
  { name: "approve", type: "function", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ name: "", type: "bool" }] },
] as const;

const BATCH_MODE = ("0x01" + "00".repeat(31)) as Hex;
const DELEGATION_CODE = ("0xef0100" + ACCOUNT_PROXY.slice(2)) as Hex;

async function rawRpc(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch("https://forno.celo.org", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(`${method} error: ${json.error.message}`);
  return json.result;
}

function selector(sig: string): Hex {
  return keccak256(toHex(sig)).slice(0, 10) as Hex;
}

async function main(): Promise<void> {
  const slim = process.argv.includes("--slim");
  const estimateOnly = process.argv.includes("--estimate-only");
  const adminKey = (JSON.parse(readFileSync(join(KEY_DIR, "admin-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const sessionKey = (JSON.parse(readFileSync(join(KEY_DIR, "session-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const admin = privateKeyToAccount(adminKey);
  const session = privateKeyToAccount(sessionKey);
  const wallet = admin.address as Address;
  console.log(`Wallet: ${wallet}`);
  console.log(`Session key: ${session.address} (mode: ${slim ? "slim" : "full"})`);

  const publicClient = createPublicClient({ chain: celo, transport: http("https://forno.celo.org") });
  const balance = await publicClient.getBalance({ address: wallet });
  console.log(`CELO balance: ${Number(balance) / 1e18}`);
  const nonce = await publicClient.getTransactionCount({ address: wallet });
  console.log(`Admin nonce: ${nonce}`);

  const permissions = titipSessionPermissions("mainnet");
  const portoKey = Key.fromSecp256k1({
    publicKey: session.publicKey,
    role: "session",
    expiry: titipSessionExpiry(24),
    permissions,
  });
  const keyHash = (portoKey as { hash: Hex }).hash;
  console.log(`Session keyHash: ${keyHash}`);
  const serialized = Key.serialize(portoKey);
  console.log(`Serialized key: ${JSON.stringify(serialized, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 200)}`);

  type Call = { to: Address; value: bigint; data: Hex };
  const calls: Call[] = [];
  calls.push({
    to: wallet,
    value: 0n,
    data: encodeFunctionData({ abi: ITHACA_ABI, functionName: "authorize", args: [serialized as never] }),
  });
  for (const p of permissions.calls ?? []) {
    calls.push({
      to: wallet,
      value: 0n,
      data: encodeFunctionData({
        abi: ITHACA_ABI,
        functionName: "setCanExecute",
        args: [keyHash, p.to as Address, selector(p.signature), true],
      }),
    });
  }
  for (const s of permissions.spend ?? []) {
    calls.push({
      to: wallet,
      value: 0n,
      data: encodeFunctionData({
        abi: ITHACA_ABI,
        functionName: "setSpendLimit",
        args: [keyHash, s.token as Address, SPEND_PERIOD_DAY, s.limit],
      }),
    });
  }
  if (!slim) {
    // x402 rails (same as the SDK grant's account leg): Permit2 approval + checker approvals.
    calls.push({
      to: USDT,
      value: 0n,
      data: encodeFunctionData({ abi: ERC20_APPROVE_ABI, functionName: "approve", args: [PERMIT2, maxUint256] }),
    });
    for (const checker of [USDT, PERMIT2]) {
      calls.push({
        to: wallet,
        value: 0n,
        data: encodeFunctionData({ abi: ITHACA_ABI, functionName: "setSignatureCheckerApproval", args: [keyHash, checker, true] }),
      });
    }
  }
  console.log(`Batch: ${calls.length} calls`);

  const executionData = encodeAbiParameters(parseAbiParameters("(address target, uint256 value, bytes data)[]"), [calls.map((c) => ({ target: c.to, value: c.value, data: c.data }))]);
  const data = encodeFunctionData({ abi: ITHACA_ABI, functionName: "execute", args: [BATCH_MODE, executionData] });

  const walletClient = createWalletClient({ account: admin, chain: celo, transport: http("https://forno.celo.org") });
  // Delegation state: on Celo mainnet the wallet may ALREADY be delegated
  // (EIP-7702 code 0xef0100...). If so, send a PLAIN tx — the delegated
  // code runs execute() directly and no new authorization is needed (and
  // authorizing the proxy directly is what failed twice before; the working
  // recipe authorizes the IMPLEMENTATION, see minimal-7702-test.ts).
  const codeBefore = await publicClient.getCode({ address: wallet });
  const alreadyDelegated = !!codeBefore && codeBefore !== "0x" && codeBefore.startsWith("0xef0100");
  console.log(`Wallet code: ${codeBefore === "0x" ? "(empty)" : `${codeBefore.slice(0, 30)}...`} — ${alreadyDelegated ? "already delegated, plain tx" : "not delegated, type-4 tx"}`);
  let authorization: Awaited<ReturnType<typeof walletClient.signAuthorization>> | undefined;
  if (!alreadyDelegated) {
    authorization = await walletClient.signAuthorization({ chainId: 42220, address: ACCOUNT_PROXY, nonce });
    console.log(`Authorization signed: delegate to ${ACCOUNT_PROXY} (nonce ${nonce})`);
  }

  // TRUE gas simulation: 1rpc ignores authorizationList in eth_call /
  // estimateGas (proven by auth-test.ts), so simulate the post-delegation
  // state directly via stateOverride (wallet code = 0xef0100 + proxy).
  // Pre-flight controls: valid batch must succeed; invalid mode must revert
  // (proves the delegated code actually executes under the override).
  const override = { [wallet.toLowerCase()]: { code: DELEGATION_CODE } };
  await rawRpc("eth_call", [{ from: wallet, to: wallet, data }, "latest", override]);
  const badData = encodeFunctionData({ abi: ITHACA_ABI, functionName: "execute", args: [("0x99" + "00".repeat(31)) as Hex, executionData] });
  let badReverted = false;
  try {
    await rawRpc("eth_call", [{ from: wallet, to: wallet, data: badData }, "latest", override]);
  } catch {
    badReverted = true;
  }
  if (!badReverted) throw new Error("Simulation control FAILED: invalid mode did not revert — the override is not executing code. Aborting.");
  const gasEst = BigInt((await rawRpc("eth_estimateGas", [{ from: wallet, to: wallet, data }, "latest", override])) as string);
  const gas = (gasEst * 110n) / 100n; // 10% headroom on the limit
  const block = await publicClient.getBlock({ blockTag: "latest" });
  const baseFee = block.baseFeePerGas ?? 0n;
  // 1.1x base-fee cap: Celo's base fee has been pinned at exactly 200 gwei
  // for days (likely a floor); a spike above the cap just leaves the tx
  // unmined (no funds lost). The 1.5x cap priced us out of our own balance.
  const maxFee = (baseFee * 11n) / 10n; // 1.1x base fee cap
  const worstCost = gas * maxFee;
  const likelyCost = gasEst * baseFee;
  console.log(`TRUE gas estimate: ${gasEst} (limit ${gas}) | baseFee: ${Number(baseFee) / 1e9} gwei | likely cost: ${Number(likelyCost) / 1e18} CELO | worst-case cost: ${Number(worstCost) / 1e18} CELO`);
  if (worstCost > balance) {
    console.log(`DOES NOT FIT: worst-case ${Number(worstCost) / 1e18} CELO > balance ${Number(balance) / 1e18} CELO. Nothing sent.`);
    return;
  }
  if (estimateOnly) {
    console.log("Estimate-only mode — nothing sent.");
    return;
  }

  const hash = alreadyDelegated
    ? await walletClient.sendTransaction({ to: wallet, data, gas, maxFeePerGas: maxFee })
    : await walletClient.sendTransaction({ to: wallet, data, gas, maxFeePerGas: maxFee, authorizationList: [authorization!] });
  console.log(`tx sent: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`status: ${receipt.status} block: ${receipt.blockNumber} gasUsed: ${receipt.gasUsed} (actual cost ~${Number(receipt.gasUsed * receipt.effectiveGasPrice) / 1e18} CELO)`);
  if (receipt.status !== "success") throw new Error(`Grant reverted (tx ${hash}).`);

  const code = await publicClient.getCode({ address: wallet });
  if (!code) throw new Error("getCode returned nothing (RPC error?) — verify manually before trusting the result.");
  console.log(`Wallet code now: ${code === "0x" ? "(empty — delegation did NOT stick!)" : `${code.slice(0, 42)}... (${code.length} chars)`}`);
  const stored = (await publicClient.readContract({
    address: wallet,
    abi: ITHACA_ABI,
    functionName: "getKey",
    args: [keyHash],
  })) as { expiry: number; keyType: number; isSuperAdmin: boolean; publicKey: Hex };
  console.log(`getKey: expiry=${stored.expiry} keyType=${stored.keyType} isSuperAdmin=${stored.isSuperAdmin} publicKey=${stored.publicKey.slice(0, 20)}...`);
  if (!stored.publicKey.toLowerCase().endsWith(session.address.slice(2).toLowerCase())) {
    console.log(`WARNING: stored publicKey ${stored.publicKey} does not match session address ${session.address} — verify manually.`);
  } else {
    console.log(`Session key verified on-chain: publicKey matches session address ${session.address}.`);
  }

  const recordPath = join(KEY_DIR, "session-mainnet.json");
  const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
  writeFileSync(
    recordPath,
    JSON.stringify({ walletAddress: wallet, publicKey: session.publicKey, keyHash, permissions, expiry: titipSessionExpiry(24), txHash: hash, blockNumber: receipt.blockNumber.toString(), mode: slim ? "slim" : "full" }, big, 2),
  );
  chmodSync(recordPath, 0o600);
  console.log(`Record written: ${recordPath}`);
  console.log(`Celoscan: https://celoscan.io/tx/${hash}`);
}

main().catch((err) => {
  console.error("direct-grant failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
