/**
 * config.ts — every network constant and env rule in one place.
 *
 * Sources (checked 28 Nov 2026):
 * - Loops House hackathon page: Celo mainnet only, chain 42220.
 * - x402.celo.org/skill.md token table: USDC/USDT/USAT addresses + decimals,
 *   Sepolia USDC, facilitator URLs. USDT/USAT have an 18-decimal fee-currency
 *   ADAPTER at a different address — never use the adapter addresses.
 * - docs.celo.org ERC-8004 guide: Identity Registry mainnet address below.
 */
import { getAddress, type Address } from "viem";
import { celo, celoSepolia } from "viem/chains";

export const CELO_MAINNET_CHAIN_ID = 42220;
export const CELO_SEPOLIA_CHAIN_ID = 11142220;

export const CHAINS = { mainnet: celo, sepolia: celoSepolia } as const;
export type NetworkName = keyof typeof CHAINS;

export const TOKENS = {
  mainnet: {
    USDC: getAddress("0xcebA9300f2b948710d2653dD7B07f33A8B32118C"),
    USDT: getAddress("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e"),
    USAT: getAddress("0xD2ab3C9A02DBBAB236BfEC45D1d755DF4267F771"),
  },
  sepolia: {
    USDC: getAddress("0x01C5C0122039549AD1493B8220cABEdD739BC44E"),
  },
} as const;

/** EIP-712 domain names/versions for the x402 eip3009 rail (from the skill table — do NOT read from chain, USDT/USAT revert). */
export const TOKEN_EIP712 = {
  USDC: { name: "USDC", version: "2", decimals: 6 },
  USDT: { name: "Tether USD", version: "1", decimals: 6 },
  USAT: { name: "Tether America USD", version: "1", decimals: 6 },
} as const;

/** ERC-8004 Identity Registry on Celo mainnet. */
export const ERC8004_REGISTRY_MAINNET: Address = getAddress(
  "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
);

/** ERC-8004 Identity Registry on Celo Sepolia (docs.celo.org, 28 Nov 2026). */
export const ERC8004_REGISTRY_SEPOLIA: Address = getAddress(
  "0x8004A818BFB912233c491871b3d84c89A494BD9e",
);

export const X402_FACILITATOR = {
  mainnet: "https://api.x402.celo.org",
  sepolia: "https://api.x402.sepolia.celo.org",
} as const;

export const FORNO_RPC = {
  mainnet: "https://forno.celo.org",
  sepolia: "https://forno.celo-sepolia.celo-testnet.org",
} as const;

/** The demo x402 service Titip pays in mock mode: a $0.01 USDC quote check.
 *  In live mode this is replaced by a real Buy/x402 route Nad approves. */
export const DEMO_X402_PRICE_USDC = "10000"; // $0.01 in 6-decimal base units

export interface TitipEnv {
  network: NetworkName;
  attributionTag: string | undefined;
  agentVaultApiKey: string | undefined;
  agentVaultProxyUrl: string;
  agentVaultApiUrl: string;
  x402ApiKey: string | undefined;
  taskSite: string | undefined;
  taskDescription: string | undefined;
}

export function readEnv(env: NodeJS.ProcessEnv = process.env): TitipEnv {
  const networkRaw = (env.CELO_NETWORK ?? "sepolia").toLowerCase();
  const network: NetworkName = networkRaw === "mainnet" ? "mainnet" : "sepolia";
  return {
    network,
    attributionTag: env.CELO_ATTRIBUTION_TAG || undefined,
    agentVaultApiKey: env.SELF_AGENT_PAY_API_KEY || undefined,
    agentVaultProxyUrl: env.SELF_AGENT_PAY_PROXY_URL || "wss://proxy.agentvault.io/v1",
    agentVaultApiUrl: env.SELF_AGENT_PAY_API_URL || "https://api.agentvault.io",
    x402ApiKey: env.X402_API_KEY || undefined,
    taskSite: env.TITIP_TASK_SITE || undefined,
    taskDescription: env.TITIP_TASK_DESCRIPTION || undefined,
  };
}

/**
 * Fail loud when mainnet is requested without a registered attribution tag.
 * A tag lives in the calldata of each transaction — it cannot be backfilled,
 * so a mainnet run without one would burn the run's on-chain credit.
 */
export function requireMainnetTag(cfg: TitipEnv): string {
  if (cfg.network === "mainnet" && !cfg.attributionTag) {
    throw new Error(
      "CELO_ATTRIBUTION_TAG is required for mainnet: register at Loops/Celo Builders " +
        "first (the tag is celo_ + 12 hex, derived from the GitHub owner/repo slug) " +
        "and wire it in BEFORE the first transaction. Refusing to run untagged on mainnet.",
    );
  }
  return cfg.attributionTag ?? "";
}

export function isValidAttributionTag(tag: string): boolean {
  return /^celo_[0-9a-f]{12}$/.test(tag);
}
