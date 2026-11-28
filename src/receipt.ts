/**
 * receipt.ts — the public proof of a Titip run.
 *
 * A receipt is the judge-readable artefact: who the errand was for, what was
 * done, how the agent signed in (mock token only), what was paid and how,
 * and the on-chain pointers (tx hashes, 8004scan agent page). It contains NO
 * passwords, card numbers, private keys, or filled values — ever.
 */
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

export interface TitipReceipt {
  schemaVersion: 1;
  project: "titip";
  repo: "Nadanese93/titip";
  namedUser: "Nad (Rangga)";
  runId: string;
  startedAt: string;
  finishedAt: string;
  mode: "demo" | "live";
  network: "mainnet" | "sepolia";
  attributionTag: string;
  attributionSource: "registered" | "local-repo-derived";
  errand: { site: string; description: string };
  signIn: { site: string; mode: "live" | "demo"; success: boolean; evidence: string; tokenHandle: string };
  payment: {
    resourceUrl: string;
    token: string;
    amountBaseUnits: string;
    amountDisplay: string;
    mode: "session" | "eoa" | "demo";
    status: string;
    detail: string;
    facilitator: string;
  };
  altana: {
    walletAddress: string | null;
    sessionExpiry: number | null;
    spendCapPerDay: string | null;
    agentIdentity: { registered: boolean; agentId: string | null; txHash: string | null };
  };
  onchain: { txHashes: string[]; agentPageUrl: string | null };
  notes: string[];
}

export function newRunId(): string {
  return `titip-${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/**
 * Validate a receipt before writing — a receipt carrying a secret must never
 * be written. This checks STRUCTURE, not prose: forbidden FIELD names
 * (password, privateKey, seed, cvv, card number, api key) anywhere in the
 * object, and values shaped like a raw 64-hex private key. The words
 * "password"/"card" in a human note ("No password appears in this receipt")
 * are fine — they describe the absence of secrets, they are not secrets.
 */
const FORBIDDEN_KEYS = new Set([
  "password", "privatekey", "seed", "seedphrase", "mnemonic",
  "cvv", "cardnumber", "card_number", "apikey", "api_key", "secret",
]);
export function validateReceipt(r: TitipReceipt): string[] {
  const problems: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (v && typeof v === "object") {
      for (const [k, val] of Object.entries(v)) {
        if (FORBIDDEN_KEYS.has(k.toLowerCase().replace(/[_-]/g, ""))) {
          problems.push(`forbidden credential field at ${path}.${k}`);
        }
        walk(val, `${path}.${k}`);
      }
      return;
    }
    if (typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v)) {
      problems.push(`value at ${path} looks like a raw private key`);
    }
  };
  walk(r, "receipt");
  if (!r.attributionTag.startsWith("celo_")) problems.push("attributionTag is not a celo_ tag");
  if (!r.errand.site) problems.push("errand.site is empty");
  if (!r.signIn.evidence) problems.push("signIn.evidence is empty");
  return problems;
}

export async function writeReceipt(
  receipt: TitipReceipt,
  dir = path.join(process.cwd(), "receipts"),
): Promise<string> {
  const problems = validateReceipt(receipt);
  if (problems.length > 0) {
    throw new Error(`Refusing to write invalid receipt: ${problems.join("; ")}`);
  }
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${receipt.runId}.json`);
  await writeFile(file, JSON.stringify(receipt, null, 2) + "\n", "utf8");
  return file;
}
