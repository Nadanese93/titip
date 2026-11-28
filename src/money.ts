/**
 * money.ts — the ONE place that parses/formats token amounts (Tanda lesson).
 *
 * Titip only ever moves 6-decimal stablecoins (USDC / USDT / USAT on Celo
 * mainnet, USDC on Sepolia). No other module may parse a token amount: a
 * silent 10x/100x decimal slip is the easiest bug in this stack, so every
 * amount goes through here and the factor is pinned by tests.
 */
import { formatUnits, parseUnits } from "viem";

export const STABLE_DECIMALS = 6 as const;

export type StableSymbol = "USDC" | "USDT" | "USAT";

/** "0.01" dollars -> 10000n base units (6 decimals). Rejects >6 dp. */
export function parseStable(amount: string, symbol: StableSymbol): bigint {
  const frac = amount.split(".")[1];
  if (frac !== undefined && frac.length > STABLE_DECIMALS) {
    // viem's parseUnits does NOT throw here — it would silently drop digits.
    throw new Error(
      `Amount ${amount} ${symbol} has more than ${STABLE_DECIMALS} decimal places`,
    );
  }
  return parseUnits(amount, STABLE_DECIMALS);
}

/** 10000n base units -> "0.01". */
export function formatStable(baseUnits: bigint, symbol: StableSymbol): string {
  return formatUnits(baseUnits, STABLE_DECIMALS);
}

/** The demo x402 price: $0.01, as base units and as display text. */
export const DEMO_PRICE_BASE_UNITS = parseStable("0.01", "USDC");
export const DEMO_PRICE_DISPLAY = "$0.01";
