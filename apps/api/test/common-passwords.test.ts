import { describe, it, expect } from "vitest";
import { validatePasswordStrength } from "../src/auth/password.js";

/** Long enough is not the same as hard to guess. */
describe("passwords that are long and still guessable", () => {
  it.each([
    "Password123456", "passwordpassword", "P@ssw0rd2026!", "qwertyuiopas", "123456789012",
    "aaaaaaaaaaaa", "abcabcabcabc", "qwerty123456", "1q2w3e4r5t6y", "iloveyou12345",
    "Welcome@123456", "adminadmin123", "letmein12345", "changeme1234", "OffsetAbide2026",
    "zyxwvutsrqpo", "AdminPassword1",
  ])("refuses %s", (p) => {
    expect(validatePasswordStrength(p)).toMatch(/guess/);
  });

  it.each([
    "correct-horse-battery-staple", "a-long-enough-password-1", "golive-demo-passphrase-2026",
    "Tulip!Harbour#92x", "my dog eats violet socks", "برج-الحمام-الأزرق-77",
  ])("accepts %s", (p) => {
    expect(validatePasswordStrength(p)).toBeNull();
  });
});

describe("passwords at the edges", () => {
  it.each(["синие тюльпаны растут test", "حديقة الورد القديمة user", "ตะวันขึ้นทางทิศตะวันออก test"])("keeps a long passphrase in another alphabet: %s", (p) => {
    expect(validatePasswordStrength(p)).toBeNull();
  });

  it("refuses an enormous one at once, rather than spending seconds on it", () => {
    const huge = `a${"1".repeat(60_000)}b`;
    const started = performance.now();
    expect(validatePasswordStrength(huge)).toMatch(/at most 400/);
    expect(performance.now() - started).toBeLessThan(100);
  });
});
