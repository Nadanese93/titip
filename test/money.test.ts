import { describe, expect, it } from "vitest";
import {
  DEMO_PRICE_BASE_UNITS,
  formatStable,
  parseStable,
} from "../src/money.js";

describe("money (single decimal source of truth)", () => {
  it("pins the 6-decimal factor: $0.01 is 10000 base units, not 10^16", () => {
    expect(parseStable("0.01", "USDC")).toBe(10000n);
    expect(DEMO_PRICE_BASE_UNITS).toBe(10000n);
  });

  it("round-trips $1.00 and $0.10", () => {
    expect(parseStable("1.00", "USDT")).toBe(1_000_000n);
    expect(formatStable(100_000n, "USDT")).toBe("0.1");
  });

  it("rejects more than 6 decimal places instead of silently rounding", () => {
    expect(() => parseStable("0.0000001", "USDC")).toThrow();
  });
});
