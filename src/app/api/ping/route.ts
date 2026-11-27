import { NextResponse } from "next/server";

/** نبضة خفيفة جداً لمراقبة الاتصال — بلا قاعدة بيانات وبلا ذاكرة تخزين */
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ ok: true, ts: Date.now() });
}
