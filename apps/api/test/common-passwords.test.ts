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
