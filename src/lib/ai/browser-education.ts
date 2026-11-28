/** Conservative display gate for optional education text, not a safety proof. */
export function cleanQwenExplanation(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  if (text.length < 25 || text.length > 1800 || !/[\u0600-\u06ff]/u.test(text)) return null;
  // No links, executable snippets, contact addresses, or requests for secrets.
  if (/(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|`{3}|<\/?(?:script|iframe)|(?:ارسل|أرسل|اعطني|أعطني|شارك)\s+(?:لي\s+)?(?:رمز التحقق|كلمة المرور|كلمة السر)|(?:curl|wget|powershell)\s+)/iu.test(text)) return null;
  return text;
}
