"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/**
 * موفر المصادقة — منذ v3.3 الجلسة كوكي HttpOnly SameSite=Lax حصراً:
 * لا رموز مصادقة في localStorage ولا في أي مخزن جافاسكربت — المتصفح
 * يرسل الكوكي تلقائياً مع كل طلب نفس الأصل، والخادم يخزن تجزئة الرمز فقط.
 *
 * هجرة النسخ السابقة: رمز الجلسة القديم في localStorage يُبطل على الخادم
 * ويُحذف محلياً عند أول إقلاع — بلا جلسات يتيمة ولا رموز ميتة.
 */

export interface AuthUser {
  id: string;
  name: string;
  username: string | null;
  contact: string | null;
  contactType: "phone" | "email" | "none";
  avatar: string | null;
  role: "user" | "moderator" | "admin" | string;
  status: "active" | "suspended" | "banned" | string;
  phoneVerified: boolean;
  hasPassword: boolean;
  createdAt: string;
}

interface AuthInput {
  name: string;
  username: string;
  password: string;
  contact?: string;
  avatar?: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  /** loading فحص الجلسة | authed مسجل | guest زائر */
  status: "loading" | "authed" | "guest";
  /** Keep the MFA recovery codes screen visible until acknowledged. */
  mfaBackupPending: boolean;
  acknowledgeMfaBackup: () => void;
  register: (input: AuthInput) => Promise<void>;
  /** الدخول — قد يعيد فرع التحقق بخطوتين بدل الجلسة (حسابات الإشراف إلزامية) */
  login: (identifier: string, password: string) => Promise<LoginOutcome>;
  verify2fa: (challengeToken: string, code: string) => Promise<void>;
  confirmTotpSetup: (setupToken: string, code: string) => Promise<string[]>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

export type LoginOutcome =
  | { kind: "ok" }
  | { kind: "needs2fa"; token: string; user: AuthUser }
  | { kind: "needsTotpSetup"; token: string; user: AuthUser };

const LEGACY_TOKEN_KEY = "deraak-session-token";

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthContextValue["status"]>("loading");
  const [mfaBackupPending, setMfaBackupPending] = useState(false);
  const acknowledgeMfaBackup = useCallback(() => setMfaBackupPending(false), []);

  const checkSession = useCallback(async (): Promise<AuthUser | null> => {
    const res = await fetch("/api/auth/session", { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.user) return null;
    return json.user as AuthUser;
  }, []);

  // فحص الجلسة عند الإقلاع + تنظيف رمز localStorage القديم (هجرة v3.3)
  useEffect(() => {
    let alive = true;
    try {
      const legacy = localStorage.getItem(LEGACY_TOKEN_KEY);
      if (legacy) {
        localStorage.removeItem(LEGACY_TOKEN_KEY);
        fetch("/api/auth/session", { method: "DELETE", headers: { "x-session-token": legacy } }).catch(() => undefined);
      }
    } catch { /* Storage may be blocked; cookie authentication still works. */ }
    const t = setTimeout(() => {
      checkSession()
        .then((u) => {
          if (!alive) return;
          if (u) {
            setUser(u);
            setStatus("authed");
          } else {
            setStatus("guest");
          }
        })
        .catch(() => {
          // انقطاع شبكة — لا نطرح المستخدم من حسابه على خطأ مؤقت
          if (alive) setStatus("guest");
        });
    }, 0);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [checkSession]);

  const register = useCallback(async (input: AuthInput) => {
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error ?? "تعذر إنشاء الحساب");
    setUser(json.user as AuthUser);
    setStatus("authed");
  }, []);

  const login = useCallback(async (identifier: string, password: string): Promise<LoginOutcome> => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier, password }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error ?? "تعذر تسجيل الدخول");
    // ═══ v3.3.5 — حسابات الإشراف: الجلسة لا تصدر هنا بل بعد العامل الثاني ═══
    if (json?.needs2fa) return { kind: "needs2fa", token: json.challengeToken as string, user: json.user as AuthUser };
    if (json?.needsTotpSetup) return { kind: "needsTotpSetup", token: json.setupToken as string, user: json.user as AuthUser };
    setUser(json.user as AuthUser);
    setStatus("authed");
    return { kind: "ok" };
  }, []);

  /** العامل الثاني عند الدخول — رمز تطبيق أو رمز احتياطي → جلسة كاملة */
  const verify2fa = useCallback(async (challengeToken: string, code: string) => {
    const res = await fetch("/api/auth/2fa/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeToken, code }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error ?? "الرمز غير صحيح");
    setUser(json.user as AuthUser);
    setStatus("authed");
  }, []);

  /** تأكيد تفعيل TOTP في تدفق الإلزام — يصدر الجلسة ويعيد الرموز الاحتياطية */
  const confirmTotpSetup = useCallback(async (setupToken: string, code: string): Promise<string[]> => {
    const res = await fetch("/api/auth/2fa/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setupToken, code }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error ?? "الرمز غير صحيح");
    setMfaBackupPending(true);
    setUser(json.user as AuthUser);
    setStatus("authed");
    return (json.backupCodes ?? []) as string[];
  }, []);

  const logout = useCallback(async () => {
    const res = await fetch("/api/auth/logout", { method: "POST" });
    if (!res.ok) throw new Error("تعذر إبطال الجلسة الآن — أعد محاولة تسجيل الخروج");
    setMfaBackupPending(false);
    setUser(null);
    setStatus("guest");
  }, []);

  const refresh = useCallback(async () => {
    const u = await checkSession().catch(() => null);
    setUser(u);
    setStatus(u ? "authed" : "guest");
  }, [checkSession]);

  const value = useMemo(
    () => ({ user, status, mfaBackupPending, acknowledgeMfaBackup, register, login, verify2fa, confirmTotpSetup, logout, refresh }),
    [user, status, mfaBackupPending, acknowledgeMfaBackup, register, login, verify2fa, confirmTotpSetup, logout, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
