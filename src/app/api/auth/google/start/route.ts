import { NextRequest, NextResponse } from "next/server";
import { googleConfigured, googleAuthUrl, beginGoogleFlow } from "@/lib/auth/google";

export const runtime = "nodejs";

/**
 * بدء تدفق Google — إنشاء state + PKCE خادمياً ثم التحويل لموافقة Google.
 * بلا تهيئة (GOOGLE_CLIENT_ID/SECRET) نرد 503 برسالة صادقة صريحة —
 * لا نتصور أن الزر يعمل وهو غير مربوط بمشروع Google حقيقي.
 */
export async function GET(req: NextRequest) {
  const origin = `${req.nextUrl.protocol}//${req.headers.get("host") ?? req.nextUrl.host}`;
  const cfg = googleConfigured(origin);
  if (!cfg) {
    return NextResponse.json(
      {
        error: "google-not-configured",
        message: "تسجيل Google غير مهيأ على هذا النشر — يلزم GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET من مشروع Google Cloud (docs/AUTH-SETUP.md)",
      },
      { status: 503 }
    );
  }
  const { state, codeVerifier, nonce } = await beginGoogleFlow();
  return NextResponse.redirect(googleAuthUrl(cfg, state, codeVerifier, nonce));
}
