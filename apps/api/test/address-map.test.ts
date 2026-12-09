import { describe, it, expect } from "vitest";
import { MOST_REMEMBERED, noteAddressFailure, rememberedAddresses, resetAddressLimits } from "../src/auth/address-limit.js";

describe("failed sign-ins from very many addresses", () => {
  it("are remembered only up to a limit", () => {
    resetAddressLimits();
    for (let i = 0; i < MOST_REMEMBERED + 2000; i++) noteAddressFailure(`a${i}`);
    expect(rememberedAddresses()).toBeLessThanOrEqual(MOST_REMEMBERED);
    resetAddressLimits();
  });
});
