import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Readiness is different from /api/ping (which only proves Node is alive).
// Read the core tables without returning rows, counts, identifiers or errors.
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    await db.$queryRaw`SELECT 1 FROM "User" LIMIT 1`;
    await db.$queryRaw`SELECT 1 FROM "ThreatReport" LIMIT 1`;
    await db.$queryRaw`SELECT 1 FROM "BlackmailReport" LIMIT 1`;
    await db.$queryRaw`SELECT 1 FROM "EvidenceFile" LIMIT 1`;
    await db.$queryRaw`SELECT 1 FROM "SubmissionReceipt" LIMIT 1`;
    await db.$queryRaw`SELECT 1 FROM "OwnerBackupCode" LIMIT 1`;
    return NextResponse.json({ ok: true, database: "ready" }, { headers });
  } catch {
    return NextResponse.json({ ok: false, database: "unavailable" }, { status: 503, headers });
  }
}
