/**
 * attribution.ts — ERC-8021 attribution tags (@celo/attribution-tags).
 *
 * Rule from the Celo Builders skill + BUILDERS.md (both read 28 Nov 2026):
 * the tag returned at registration (celo_ + 12 hex, derived from the GitHub
 * owner/repo slug) must be in EVERY transaction's calldata BEFORE it is sent.
 * There is no backfill. A locally derived code (codeFromRepo) is only a
 * stand-in for tests — it is NOT credited on the hackathon leaderboard.
 */
import {
  codeFromRepo,
  fromDataSuffix,
  toDataSuffix,
  verifyTx,
  withAttribution,
  type TxClient,
} from "@celo/attribution-tags";
import { createWalletClient, http, type WalletClient } from "viem";
import { celo, celoSepolia } from "viem/chains";
import {
  CHAINS,
  isValidAttributionTag,
  type NetworkName,
} from "./config.js";

export const REPO_SLUG = "Nadanese93/titip";

/** Local-only fallback tag, derived from the repo slug. Test use only. */
export function localTag(): string {
  return codeFromRepo(REPO_SLUG);
}

export interface TagResolution {
  tag: string;
  source: "registered" | "local-repo-derived";
}

/**
 * Resolve the tag to stamp on transactions.
 * - mainnet: the registered tag is mandatory (enforced in config.requireMainnetTag).
 * - test/mock: the registered tag if present, else the repo-derived local tag.
 */
export function resolveTag(
  network: NetworkName,
  registeredTag: string | undefined,
): TagResolution {
  if (registeredTag) {
    if (!isValidAttributionTag(registeredTag)) {
      throw new Error(
        `CELO_ATTRIBUTION_TAG looks wrong: ${registeredTag} (expected celo_ + 12 hex)`,
      );
    }
    return { tag: registeredTag, source: "registered" };
  }
  if (network === "mainnet") {
    throw new Error("No registered attribution tag for mainnet — see requireMainnetTag.");
  }
  return { tag: localTag(), source: "local-repo-derived" };
}

/** Encode a tag (or several) as the ERC-8021 calldata suffix. */
export function tagSuffix(tag: string | readonly string[]): `0x${string}` {
  return toDataSuffix(tag);
}

/** Decode a suffix back to its codes — used by tests and receipt verification. */
export function decodeTagSuffix(suffix: `0x${string}`) {
  return fromDataSuffix(suffix);
}

/**
 * Attach the tag to a viem wallet client so EVERY sendTransaction /
 * writeContract from it is tagged at the client, not per call site.
 * (BUILDERS.md: the most common failure is a call site that forgets the suffix.)
 */
export function taggedWalletClient(
  transportUrl: string,
  network: NetworkName,
  tag: string,
): WalletClient {
  const chain = network === "mainnet" ? celo : celoSepolia;
  return createWalletClient({ chain, transport: http(transportUrl) }).extend(
    withAttribution(tag),
  ) as unknown as WalletClient;
}

/** Verify a mined tx actually carries our tag. Check this on the FIRST tagged tx, not at the end. */
export async function verifyTxCarriesTag(
  client: TxClient,
  hash: `0x${string}`,
  tag: string,
): Promise<boolean> {
  const decoded = await verifyTx({ client, hash });
  return decoded?.codes.includes(tag) ?? false;
}

export { CHAINS };
