import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "@/lib/db";
import { configuredPublicOrigins } from "@/lib/auth/deploy-config";

/**
 * Google OAuth 2.0 — تدفق كود التفويض مع PKCE (S256) حصراً:
 * - state عشوائي يُولَّد ويُحفظ خادمياً (جدول OAuthFlow) ويُتحقق منه في الكولباك.
 * - code_verifier لا يغادر الخادم؛ التحدي S256 فقط في رابط التفويض.
 * - nonce يُولَّد خادمياً ويُتحقق منه داخل ID Token بعد التحقق الموقّع من JWKS
 *   الخاص بGoogle — ملف تعريف قادم من العميل لا يُقبل أبداً كإثبات هوية.
 * - التهيئة: GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET (+ GOOGLE_REDIRECT_URI
 *   اختيارياً). بلا تهيئة ترد الواجهات برسالة صادقة صريحة ولا نتصور نجاحاً.
 */

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
export const GOOGLE_STATE_COOKIE = "deraak_google_state";
export const GOOGLE_RETURN_COOKIE = "deraak_google_return";
export const GOOGLE_FLOW_TTL_SECONDS = 15 * 60;

export function googlePublicOrigin(fallback: string): string {
  return configuredPublicOrigins()[0] ?? new URL(fallback).origin;
}

export function matchesGoogleState(state: string, browserState: string): boolean {
  if (!/^[A-Za-z0-9_-]{32}$/.test(state) || !/^[A-Za-z0-9_-]{32}$/.test(browserState)) return false;
  return timingSafeEqual(Buffer.from(state), Buffer.from(browserState));
}

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** هل التهيئة مكتملة؟ — رسالة الواجهة صادقة عند غيابها */
export function googleConfigured(origin: string): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId?.trim() || !clientSecret?.trim()) return null;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${origin}/api/auth/google/callback`;
  return { clientId, clientSecret, redirectUri };
}

/** إنشاء تدفق جديد: state هو المفتاح؛ verifier وnonce خادميان حصراً */
export async function beginGoogleFlow(): Promise<{ state: string; codeVerifier: string; nonce: string }> {
  const state = randomBytes(24).toString("base64url");
  const codeVerifier = randomBytes(48).toString("base64url");
  const nonce = randomBytes(16).toString("base64url");
  await db.oAuthFlow.create({ data: { id: state, codeVerifier, nonce } });
  // تنظيف التدفقات الأقدم من 15 دقيقة
  db.oAuthFlow.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 15 * 60_000) } } }).catch(() => undefined);
  return { state, codeVerifier, nonce };
}

/** رابط موافقة Google — scope: هوية وبريد فقط، بلا أي نطاق كتابة */
export function googleAuthUrl(cfg: GoogleConfig, state: string, codeVerifier: string, nonce: string): string {
  const challenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "online");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export interface GoogleProfile {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

export type GoogleExchangeResult =
  | { ok: true; profile: GoogleProfile }
  | { ok: false; reason: "invalid-state" | "token-exchange" | "invalid-token" | "nonce" };

/** استبدال الكود بـ ID Token والتحقق الموقّع الكامل — قلب الثقة في التدفق */
export async function exchangeGoogleCode(cfg: GoogleConfig, code: string, state: string): Promise<GoogleExchangeResult> {
  const flow = await db.oAuthFlow.findUnique({ where: { id: state } });
  const oldest = new Date(Date.now() - GOOGLE_FLOW_TTL_SECONDS * 1000);
  if (!flow || flow.createdAt <= oldest) return { ok: false, reason: "invalid-state" };
  const consumed = await db.oAuthFlow.deleteMany({ where: { id: state, createdAt: { gt: oldest } } });
  if (consumed.count !== 1) return { ok: false, reason: "invalid-state" };

  let idToken: string | undefined;
  try {
    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: cfg.redirectUri,
        code_verifier: flow.codeVerifier,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { ok: false, reason: "token-exchange" };
    const json = (await res.json()) as { id_token?: string };
    idToken = json.id_token;
  } catch {
    return { ok: false, reason: "token-exchange" };
  }
  if (!idToken) return { ok: false, reason: "token-exchange" };

  try {
    const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: cfg.clientId,
    });
    if (payload.nonce !== flow.nonce) return { ok: false, reason: "nonce" };
    const sub = typeof payload.sub === "string" ? payload.sub : "";
    if (!sub) return { ok: false, reason: "invalid-token" };
    return {
      ok: true,
      profile: {
        sub,
        email: typeof payload.email === "string" ? payload.email : null,
        emailVerified: payload.email_verified === true,
        name: typeof payload.name === "string" ? payload.name.slice(0, 60) : null,
        picture: typeof payload.picture === "string" && payload.picture.startsWith("https://") ? payload.picture : null,
      },
    };
  } catch {
    return { ok: false, reason: "invalid-token" };
  }
}
