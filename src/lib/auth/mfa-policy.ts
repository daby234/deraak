/** One policy for password, Google and session validation. */
export function mfaRequirement(user: { role: string; totpEnabledAt: Date | null; passkeyEnabledAt?: Date | null }): "verify" | "setup" | null {
  if (user.totpEnabledAt || user.passkeyEnabledAt) return "verify";
  return ["admin", "moderator", "authority"].includes(user.role) ? "setup" : null;
}
