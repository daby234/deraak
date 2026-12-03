import test from "node:test";
import assert from "node:assert/strict";
import { mfaRequirement } from "../src/lib/auth/mfa-policy.ts";

const user = (role, totp = null, passkey = null) => ({
  role, totpEnabledAt: totp, passkeyEnabledAt: passkey,
});

test("administrators without a factor must enroll MFA", () => {
  for (const role of ["admin", "moderator", "authority"]) {
    assert.equal(mfaRequirement(user(role)), "setup");
  }
});

test("ordinary users without factors do not require MFA", () => {
  assert.equal(mfaRequirement(user("user")), null);
});

test("enrolled passkey requires verification even without TOTP", () => {
  assert.equal(mfaRequirement(user("admin", null, new Date())), "verify");
  assert.equal(mfaRequirement(user("user", null, new Date())), "verify");
});

test("TOTP remains required with or without a passkey", () => {
  assert.equal(mfaRequirement(user("admin", new Date())), "verify");
  assert.equal(mfaRequirement(user("admin", new Date(), new Date())), "verify");
});

test("when all MFA factors are removed, supervisors return to enrollment", () => {
  assert.equal(mfaRequirement(user("admin")), "setup");
});
