import { NextRequest, NextResponse } from "next/server";
import { googleConfigured, googlePublicOrigin } from "@/lib/auth/google";
import { codeDeliveryAvailable } from "@/lib/auth/codes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Booleans only: no credentials, destinations, account state or provider secrets. */
export async function GET(req: NextRequest) {
  const emailRecovery = codeDeliveryAvailable("email");
  const phoneVerification = codeDeliveryAvailable("phone");
  return NextResponse.json({
    google: Boolean(googleConfigured(googlePublicOrigin(req.nextUrl.origin))),
    passwordRecovery: emailRecovery || phoneVerification,
    phoneVerification,
  }, { headers: { "Cache-Control": "no-store" } });
}
