/** One policy for password, Google and session validation. */
export function mfaRequirement(user: { role: string; totpEnabledAt: Date | null }): "verify" | "setup" | null {
  if (user.totpEnabledAt) return "verify";
  return ["admin", "moderator", "authority"].includes(user.role) ? "setup" : null;
}
