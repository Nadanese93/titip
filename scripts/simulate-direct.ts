/**
 * simulate-direct.ts — TRUE gas simulation for the direct-grant batch.
 * 1rpc ignores authorizationList in eth_call/estimateGas (proven by
 * auth-test.ts: an invalid mode did not revert). So simulate the
 * POST-delegation state directly: stateOverride sets the wallet's code to
 * the EIP-7702 delegation (0xef0100 + account proxy), then estimateGas the
 * execute() batch against that state.
 * Usage: npx tsx scripts/simulate-direct.ts [--slim]
 * Sends nothing on-chain.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createPublicClient,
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

const KEY_DIR = join(homedir(), "workspace", "celo-titip-wallets");
const ACCOUNT_PROXY = "0xc0f16888f4198f53892c53af859f673e23f26fa3" as Address;
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address;
const USDT = paymentTokenFor("mainnet");
const SPEND_PERIOD_DAY = 2;
const DELEGATION_CODE = ("0xef0100" + ACCOUNT_PROXY.slice(2)) as Hex;

const ITHACA_ABI = [
  { name: "authorize", type: "function", stateMutability: "nonpayable", inputs: [{ name: "key", type: "tuple", components: [{ name: "expiry", type: "uint40" }, { name: "keyType", type: "uint8" }, { name: "isSuperAdmin", type: "bool" }, { name: "publicKey", type: "bytes" }] }], outputs: [{ name: "keyHash", type: "bytes32" }] },
  { name: "setCanExecute", type: "function", stateMutability: "nonpayable", inputs: [{ name: "keyHash", type: "bytes32" }, { name: "target", type: "address" }, { name: "fnSel", type: "bytes4" }, { name: "can", type: "bool" }], outputs: [] },
  { name: "setSpendLimit", type: "function", stateMutability: "nonpayable", inputs: [{ name: "keyHash", type: "bytes32" }, { name: "token", type: "address" }, { name: "period", type: "uint8" }, { name: "limit", type: "uint256" }], outputs: [] },
  { name: "setSignatureCheckerApproval", type: "function", stateMutability: "nonpayable", inputs: [{ name: "keyHash", type: "bytes32" }, { name: "checker", type: "address" }, { name: "isApproved", type: "bool" }], outputs: [] },
  { name: "execute", type: "function", stateMutability: "payable", inputs: [{ name: "mode", type: "bytes32" }, { name: "executionData", type: "bytes" }], outputs: [] },
] as const;
const ERC20_APPROVE_ABI = [
  { name: "approve", type: "function", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ name: "", type: "bool" }] },
] as const;
const BATCH_MODE = ("0x01" + "00".repeat(31)) as Hex;
function selector(sig: string): Hex {
  return keccak256(toHex(sig)).slice(0, 10) as Hex;
}

async function rawRpc(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch("https://1rpc.io/celo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(`${method} error: ${json.error.message}`);
  return json.result;
}

async function main(): Promise<void> {
  const slim = process.argv.includes("--slim");
  const adminKey = (JSON.parse(readFileSync(join(KEY_DIR, "admin-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const sessionKey = (JSON.parse(readFileSync(join(KEY_DIR, "session-keypair.json"), "utf-8")) as { privateKey: Hex }).privateKey;
  const admin = privateKeyToAccount(adminKey);
  const session = privateKeyToAccount(sessionKey);
  const wallet = admin.address as Address;
  const publicClient = createPublicClient({ chain: celo, transport: http("https://1rpc.io/celo") });
  const balance = await publicClient.getBalance({ address: wallet });
  console.log(`Balance: ${Number(balance) / 1e18} CELO (mode: ${slim ? "slim" : "full"})`);

  const permissions = titipSessionPermissions("mainnet");
  const portoKey = Key.fromSecp256k1({ publicKey: session.publicKey, role: "session", expiry: titipSessionExpiry(24), permissions });
  const keyHash = (portoKey as { hash: Hex }).hash;
  const serialized = Key.serialize(portoKey);
  type Call = { to: Address; value: bigint; data: Hex };
  const calls: Call[] = [
    { to: wallet, value: 0n, data: encodeFunctionData({ abi: ITHACA_ABI, functionName: "authorize", args: [serialized as never] }) },
  ];
  for (const p of permissions.calls ?? []) {
    calls.push({ to: wallet, value: 0n, data: encodeFunctionData({ abi: ITHACA_ABI, functionName: "setCanExecute", args: [keyHash, p.to as Address, selector(p.signature), true] }) });
  }
  for (const s of permissions.spend ?? []) {
    calls.push({ to: wallet, value: 0n, data: encodeFunctionData({ abi: ITHACA_ABI, functionName: "setSpendLimit", args: [keyHash, s.token as Address, SPEND_PERIOD_DAY, s.limit] }) });
  }
  if (!slim) {
    calls.push({ to: USDT, value: 0n, data: encodeFunctionData({ abi: ERC20_APPROVE_ABI, functionName: "approve", args: [PERMIT2, maxUint256] }) });
    for (const checker of [USDT, PERMIT2]) {
      calls.push({ to: wallet, value: 0n, data: encodeFunctionData({ abi: ITHACA_ABI, functionName: "setSignatureCheckerApproval", args: [keyHash, checker, true] }) });
    }
  }
  const executionData = encodeAbiParameters(parseAbiParameters("(address target, uint256 value, bytes data)[]"), [calls.map((c) => ({ target: c.to, value: c.value, data: c.data }))]);
  const data = encodeFunctionData({ abi: ITHACA_ABI, functionName: "execute", args: [BATCH_MODE, executionData] });
  const override = { [wallet.toLowerCase()]: { code: DELEGATION_CODE } };

  // 1) eth_call with the override — must SUCCEED (proves the batch executes).
  const callResult = await rawRpc("eth_call", [{ from: wallet, to: wallet, data }, "latest", override]);
  console.log(`eth_call (delegated state): OK, return=${String(callResult).slice(0, 66)}`);
  // 2) eth_call with an invalid mode under the same override — must REVERT (proves the code really runs now).
  const badData = encodeFunctionData({ abi: ITHACA_ABI, functionName: "execute", args: [("0x99" + "00".repeat(31)) as Hex, executionData] });
  try {
    await rawRpc("eth_call", [{ from: wallet, to: wallet, data: badData }, "latest", override]);
    console.log("BAD-MODE eth_call: SUCCEEDED — override not executing code either!");
  } catch (e) {
    console.log(`BAD-MODE eth_call: reverted as expected (${(e as Error).message.slice(0, 120)})`);
  }
  // 3) eth_estimateGas with the override — the TRUE gas.
  const gasHex = (await rawRpc("eth_estimateGas", [{ from: wallet, to: wallet, data }, "latest", override])) as string;
  const gas = BigInt(gasHex);
  const block = await publicClient.getBlock({ blockTag: "latest" });
  const baseFee = block.baseFeePerGas ?? 0n;
  const cost2x = gas * baseFee * 2n;
  const cost1x = gas * baseFee;
  console.log(`TRUE gas estimate: ${gas} | cost @200gwei: ${Number(cost1x) / 1e18} CELO | cost @2x base fee: ${Number(cost2x) / 1e18} CELO | fits balance: ${cost2x <= balance}`);
}

main().catch((err) => {
  console.error("simulate failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
