import { hash as argon2Hash, verify as argon2Verify } from "@node-rs/argon2";

const ARGON2_OPTS = {
  algorithm: 2 as const, // Argon2id
  memoryCost: 19456, // 19 MiB — توصية OWASP للحد الأدنى
  timeCost: 2,
  parallelism: 1,
};

/** تجزئة كلمة المرور — تُستدعى عند التسجيل وتغيير/استعادة كلمة المرور فقط */
export async function hashPassword(password: string): Promise<string> {
  return argon2Hash(Buffer.from(password.normalize("NFKC"), "utf8"), ARGON2_OPTS);
}

/** تحقق زمن-ثابت من كلمة المرور مقابل الهاش المخزّن */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await argon2Verify(hash, Buffer.from(password.normalize("NFKC"), "utf8"));
  } catch {
    return false;
  }
}

export interface PasswordPolicy {
  ok: boolean;
  error?: string;
}

/**
 * سياسة كلمة المرور: 10-128 محرفاً وفئتان على الأقل من (صغيرة/كبيرة/أرقام/رموز).
 * فحص محلي سريع قبل أي استدعاء مكلف — القرار النهائي دائماً عند الخادم.
 */
export function checkPasswordPolicy(password: string, username?: string): PasswordPolicy {
  if (typeof password !== "string" || password.length < 10) {
    return { ok: false, error: "كلمة المرور 10 محارف على الأقل" };
  }
  if (password.length > 128) {
    return { ok: false, error: "كلمة المرور أطول من اللازم — 128 محرفاً كحد أقصى" };
  }
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(password)).length;
  if (classes < 2) {
    return { ok: false, error: "استخدم فئتين على الأقل: أحرف صغيرة أو كبيرة، أرقام، أو رموز" };
  }
  if (username && username.length >= 4 && password.toLowerCase().includes(username.toLowerCase())) {
    return { ok: false, error: "كلمة المرور لا تحتوي معرف الدخول نفسه" };
  }
  return { ok: true };
}
