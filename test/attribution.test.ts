import { describe, expect, it } from "vitest";
import {
  decodeTagSuffix,
  localTag,
  resolveTag,
  tagSuffix,
} from "../src/attribution.js";
import { isValidAttributionTag, readEnv, requireMainnetTag } from "../src/config.js";

describe("attribution tags", () => {
  it("accepts the real enrolled tag (Loops, 28 Nov 2026)", () => {
    expect(isValidAttributionTag("celo_949fcdf914c2")).toBe(true);
  });

  it("local repo-derived tag has the celo_ + 12 hex shape", () => {
    expect(localTag()).toMatch(/^celo_[0-9a-f]{12}$/);
    expect(isValidAttributionTag(localTag())).toBe(true);
  });

  it("toDataSuffix round-trips through fromDataSuffix", () => {
    const tag = localTag();
    const decoded = decodeTagSuffix(tagSuffix(tag));
    expect(decoded?.codes).toContain(tag);
  });

  it("multiple codes survive in one suffix (registered + local)", () => {
    const decoded = decodeTagSuffix(tagSuffix(["celo_0123456789ab", localTag()]));
    expect(decoded?.codes).toContain("celo_0123456789ab");
    expect(decoded?.codes).toContain(localTag());
  });

  it("resolveTag prefers the registered tag and validates its shape", () => {
    const r = resolveTag("mainnet", "celo_0123456789ab");
    expect(r).toEqual({ tag: "celo_0123456789ab", source: "registered" });
    expect(() => resolveTag("mainnet", "not-a-tag")).toThrow(/looks wrong/);
  });

  it("resolveTag falls back to the repo-derived tag on testnets only", () => {
    expect(resolveTag("sepolia", undefined).source).toBe("local-repo-derived");
    expect(() => resolveTag("mainnet", undefined)).toThrow(/registered attribution tag/);
  });

  it("mainnet without a tag fails loud", () => {
    const cfg = readEnv({ ...process.env, CELO_NETWORK: "mainnet", CELO_ATTRIBUTION_TAG: "" });
    expect(() => requireMainnetTag(cfg)).toThrow(/CELO_ATTRIBUTION_TAG is required/);
    const ok = readEnv({ ...process.env, CELO_NETWORK: "mainnet", CELO_ATTRIBUTION_TAG: "celo_0123456789ab" });
    expect(requireMainnetTag(ok)).toBe("celo_0123456789ab");
  });
});
