#!/usr/bin/env bun
/**
 * مسبار v3.4.5 — سلوك الخلية الصارمة حسب وضع النشر المعلن (عملية فرعية معزولة).
 * الاستخدام: NODE_ENV=... RATE_LIMIT_BACKEND=... bun scripts/v345-mode-probe.ts <key> <max> <windowMs>
 * يطبع JSON: {allowed, retryAfterSec?, unavailable?, reason?} — بلا أي قيم سرية.
 */
import { limitKeyedSharedStrict } from "@/lib/auth/rate-limit";

const key = process.argv[2] ?? "probe";
const max = Number(process.argv[3] ?? 1);
const windowMs = Number(process.argv[4] ?? 60_000);
const v = await limitKeyedSharedStrict(key, max, windowMs);
console.log(JSON.stringify(v));
process.exit(0);
