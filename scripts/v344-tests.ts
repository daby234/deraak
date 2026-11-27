#!/usr/bin/env bun
/**
 * مصفوفة اختبار قبول v3.4.4 — كشف IP وحظر/رفع من نافذة المستخدم.
 * تشغيل: bun scripts/v344-tests.ts [base-url]
 * - بلا وسيط: وحدات نقية (خريطة حالة الحظر، أقنعة، سياسة الربط).
 * - مع وسيط: بذر بيانات اصطناعية (TEST-NET حصراً) على قاعدة مؤقتة ثم المصفوفة
 *   الحية كاملة — لا بيانات ضحايا ولا عناوين حقيقية إطلاقاً.
 */
import { spawnSync } from "node:child_process";
import { mapBanState } from "@/lib/auth/user-ip";
import { maskIp } from "@/lib/auth/ip";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

/* ═══ 1) وحدات نقية ═══ */
console.log("\n— وحدية: خريطة حالة الحظر والأقنعة —");
{
  check("لا حظر → not-banned", mapBanState(null) === "not-banned");
  check("انقضى → banned-expired", mapBanState({ expiresAt: new Date(Date.now() - 1000) }) === "banned-expired");
  check("ساري → banned-active", mapBanState({ expiresAt: new Date(Date.now() + 60_000) }) === "banned-active");
  check("دائم (بلا انتهاء) → banned-active", mapBanState({ expiresAt: null }) === "banned-active");
  const m = maskIp("192.0.2.11");
  check("القناع لا يحوي العنوان الكامل", !m.includes("2.11") && !m.includes("192.0.2.11"));
  check("القناع يعرض أول مكونين فقط", m === "192.0.•.•");
  check("قناع IPv6 بصيغة /64", maskIp("2001:db8::66").includes("/64"));
  check("قناع null → غير معروف (لا اختلاق)", maskIp(null) === "غير معروف");
}

/* ═══ 2) مصفوفة حية ═══ */
const BASE = process.argv[2];
if (BASE) {
  console.log(`\n— حي: الكشف والحظر من نافذة المستخدم على ${BASE} —`);

  // بذر البيانات الاصطناعية — بنفس DATABASE_URL الحالي، والبذر نفسه مقفل على
  // قاعدة scratch حصراً (يرفض أي شيء آخر حمايةً من التشغيل على الإنتاج)
  const seed = spawnSync("bun", ["scripts/v344-seed.ts"], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
  const seedOut = seed.stdout.toString().trim().split("\n").filter((l) => l.trim().startsWith("{"))[0] ?? "";
  let S: { ownerPassword: string; modToken: string; ids: { owner: string; alice: string; bob: string; carol: string; dave: string; mod: string; attempts: Record<string, string> }; ips: Record<string, string> };
  try {
    S = JSON.parse(seedOut);
  } catch {
    console.log(seed.stderr.toString().slice(0, 400));
    console.log(`  ✗ البذر فشل — توقف المصفوفة`);
    process.exit(1);
  }

  const ORIGIN = BASE;
  const OWNER_IP = "127.0.0.1";
  let ownerCookie = "";

  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    });
  const get = async (path: string, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, { headers: { "Cache-Control": "no-store", ...headers } });
  const del = async (path: string, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, { method: "DELETE", headers: { Origin: ORIGIN, ...headers } });
  const ownerHeaders = () => ({ Cookie: ownerCookie, "X-Forwarded-For": OWNER_IP });
  const modHeaders = () => ({ Cookie: `deraak_session=${S.modToken}`, "X-Forwarded-For": "192.0.2.77" });

  // ═── 3) الرفض المجرد — بلا جلسة ═──
  {
    const r1 = await get("/api/admin/users");
    check(`قائمة المستخدمين بلا جلسة → 403 (حصل ${r1.status})`, r1.status === 403);
    const r2 = await post(`/api/admin/users/${S.ids.alice}/ip-reveal`, { attemptId: S.ids.attempts.alice, justification: "علة كشف بلا جلسة أصلاً" });
    check(`كشف IP بلا جلسة → 403 (حصل ${r2.status})`, r2.status === 403);
    const r3 = await post("/api/admin/ip-bans", { ip: "192.0.2.150", reason: "محاولة بلا جلسة" });
    check(`حظر IP بلا جلسة → 403 (حصل ${r3.status})`, r3.status === 403);
    const r4 = await get(`/api/admin/users/${S.ids.alice}/ip-ban-status`);
    check(`حالة حظر بلا جلسة → 403 (حصل ${r4.status})`, r4.status === 403);
    const r5 = await del(`/api/admin/ip-bans/${"nonexistent-id"}`);
    check(`رفع حظر بلا جلسة → 403 (حصل ${r5.status})`, r5.status === 403);
  }

  // ═── 4) المشرف — يرى القوائم ولا يكشف/يحظر ═──
  {
    const r1 = await get("/api/admin/users", modHeaders());
    check(`المشرف يرى قائمة المستخدمين → 200 (حصل ${r1.status})`, r1.status === 200);
    const r2 = await post(`/api/admin/users/${S.ids.alice}/ip-reveal`, { attemptId: S.ids.attempts.alice, justification: "محاولة كشف من مشرف — يجب الرفض" }, modHeaders());
    check(`المشرف لا يكشف IP → 403 (حصل ${r2.status})`, r2.status === 403);
    const r3 = await post("/api/admin/ip-bans", { ip: "192.0.2.150", reason: "محاولة حظر من مشرف" }, modHeaders());
    check(`المشرف لا يحظر IP → 403 (حصل ${r3.status})`, r3.status === 403);
    const r4 = await get(`/api/admin/users/${S.ids.alice}/ip-ban-status`, modHeaders());
    check(`المشرف لا يجلب حالة الحظر → 403 (حصل ${r4.status})`, r4.status === 403);
    const listJson = (await r1.json()) as { users: Array<{ ipPrefix: string | null; contactMasked: string | null }> };
    const rawLeak = JSON.stringify(listJson).includes("192.0.2.");
    check(`قائمة المشرف بلا عناوين خام (أقنعة وبصمات حصراً)`, !rawLeak);
  }

  // ═── 5) جلسة المالك ═──
  {
    const r = await post("/api/owner/auth", { password: S.ownerPassword }, { "X-Forwarded-For": OWNER_IP });
    check(`دخول المالك الاختباري → 200 (حصل ${r.status})`, r.status === 200);
    const cookies = r.headers.getSetCookie?.() ?? [r.headers.get("set-cookie") ?? ""];
    ownerCookie = cookies.map((c) => c.split(";")[0]).join("; ");
    check("جلسة المالك صدرت كوكي", ownerCookie.length > 10);
  }

  // ═── 6) التفاصيل والربط الموثق ═──
  {
    const r = await get(`/api/admin/users/${S.ids.alice}`, ownerHeaders());
    const d = (await r.json()) as { user: { status: string }; lastAttempt: { linkage: string; ipMasked: string; success: boolean; recoverable: boolean } | null };
    check(`تفاصيل أليس → 200 مع آخر اتصال (حصل ${r.status})`, r.status === 200 && d.lastAttempt !== null);
    check("الربط مباشر بمعرف المستخدم (user-id)", d.lastAttempt?.linkage === "user-id");
    check("القناع بلا عنوان كامل", !d.lastAttempt?.ipMasked.includes(S.ips.alice));
    check("النسخة المشفرة قابلة للاستعادة (recoverable)", d.lastAttempt?.recoverable === true);
    check("الحساب نشط قبل أي إجراء", d.user.status === "active");

    const s = (await (await get(`/api/admin/users/${S.ids.alice}/ip-ban-status`, ownerHeaders())).json()) as { state: string; event?: { linkage: string } };
    check(`حالة الحظر الأولية → not-banned (حصل ${s.state})`, s.state === "not-banned");
    check("حالة الحظر تحمل الربط الموثق", s.event?.linkage === "user-id");

    const d3 = (await (await get(`/api/admin/users/${S.ids.carol}`, ownerHeaders())).json()) as { lastAttempt: { linkage: string } | null };
    check("حدث الإرث (بلا userId) موسوم legacy-identifier", d3.lastAttempt?.linkage === "legacy-identifier");
  }

  // ═── 7) الكشف — التحقق والرفض ═──
  {
    const r1 = await post(`/api/admin/users/${S.ids.alice}/ip-reveal`, { attemptId: S.ids.attempts.alice, justification: "" }, ownerHeaders());
    check(`كشف بلا علة → 400 (حصل ${r1.status})`, r1.status === 400);
    const r2 = await post(`/api/admin/users/${S.ids.alice}/ip-reveal`, { attemptId: S.ids.attempts.alice, justification: "قصيرة" }, ownerHeaders());
    check(`كشف بعلة قصيرة (<15) → 400 (حصل ${r2.status})`, r2.status === 400);
    const r3 = await post(`/api/admin/users/${S.ids.alice}/ip-reveal`, { attemptId: S.ids.attempts.alice, justification: "تحقيق بلاغ انتحال هوية رقم 3401 — يلزم تأكيد عنوان العضو الاصطناعي" }, ownerHeaders());
    const j3 = (await r3.json()) as { ip?: string; linkage?: string };
    check(`كشف بعلة سليمة → 200 (حصل ${r3.status})`, r3.status === 200);
    check("العنوان المكشوف هو العنوان المبذور فعلاً", j3.ip === S.ips.alice);
    check("الكشف يعيد وسم الربط", j3.linkage === "user-id");

    // IDOR — حدث مستخدم آخر عبر معرف مستخدم أول
    const r4 = await post(`/api/admin/users/${S.ids.alice}/ip-reveal`, { attemptId: S.ids.attempts.bob, justification: "محاولة كشف حدث مستخدم آخر — يجب الرفض فوراً" }, ownerHeaders());
    check(`IDOR: حدث بوب عبر نافذة أليس → 403 (حصل ${r4.status})`, r4.status === 403);

    // معرف مجهول/مزور
    const r5 = await post(`/api/admin/users/${S.ids.alice}/ip-reveal`, { attemptId: "cmforged000000000", justification: "معرف مزور لا حدث له — يجب الرفض" }, ownerHeaders());
    check(`معرف حدث مزور → 403 (حصل ${r5.status})`, r5.status === 403);

    // الإرث: حدث كارول (بلا userId) عبر بصمة المعرف — ينجح بوسم صادق
    const r6 = await post(`/api/admin/users/${S.ids.carol}/ip-reveal`, { attemptId: S.ids.attempts.carol, justification: "تحقيق تكرار إساءة — حدث قديم بلا ربط مباشر يلزم تأكيده" }, ownerHeaders());
    const j6 = (await r6.json()) as { ip?: string; linkage?: string };
    check(`كشف حدث الإرث → 200 بوسم legacy (حصل ${r6.status})`, r6.status === 200 && j6.linkage === "legacy-identifier" && j6.ip === S.ips.legacy);

    // التدقيق — بلا عنوان خام
    const au = (await (await get("/api/admin/audit?limit=100", ownerHeaders())).json()) as { events: Array<{ action: string; meta: Record<string, unknown> }> };
    const reveals = au.events.filter((e) => e.action === "ip-reveal");
    check(`أحداث كشف موثقة في التدقيق (${reveals.length})`, reveals.length >= 2);
    check("التدقيق بلا أي عنوان خام (قناع وبصمة حصراً)", !JSON.stringify(au.events).includes(S.ips.alice) && !JSON.stringify(au.events).includes(S.ips.legacy));
  }

  // ═── 8) الحظر من الحدث + التكرار + الفرض ═──
  {
    const reason = "تكرار انتحال هوية موثق في البلاغ 3401 — حظر مؤقت للتحقيق";
    const r1 = await post("/api/admin/ip-bans", { fromEvent: { id: S.ids.attempts.alice }, targetUserId: S.ids.alice, reason, expiresAt: new Date(Date.now() + 3600_000).toISOString() }, ownerHeaders());
    const j1 = (await r1.json()) as { ok?: boolean; id?: string; mask?: string };
    check(`حظر من حدث أليس → 201 (حصل ${r1.status})`, r1.status === 201 && Boolean(j1.id));
    check("الرد بقناع لا بعنوان خام", Boolean(j1.mask) && j1.mask === "192.0.•.•");

    const s1 = (await (await get(`/api/admin/users/${S.ids.alice}/ip-ban-status`, ownerHeaders())).json()) as { state: string; ban?: { id: string; mask: string } };
    check("الحالة بعد الحظر → banned-active", s1.state === "banned-active");
    check("الحالة تعرض معرف الحظر الفعلي", s1.ban?.id === j1.id);

    const r2 = await post("/api/admin/ip-bans", { fromEvent: { id: S.ids.attempts.alice }, targetUserId: S.ids.alice, reason, expiresAt: new Date(Date.now() + 3600_000).toISOString() }, ownerHeaders());
    const j2 = (await r2.json()) as { id?: string };
    check(`تكرار الحظر → نفس المعرف (dedupe upsert، حصل ${r2.status})`, r2.status === 201 && j2.id === j1.id);

    // الفرض الحي: تسجيل من العنوان المحظور (XFF موثوق بعداد وكيل=1)
    const r3 = await fetch(`${BASE}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, "X-Forwarded-For": S.ips.alice },
      body: JSON.stringify({ username: "v344_blocked1", name: "محظور اختبار", password: "Blocked-Test-99!" }),
    });
    check(`تسجيل من عنوان محظور → 403 (حصل ${r3.status})`, r3.status === 403);
    const r4 = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, "X-Forwarded-For": S.ips.alice },
      body: JSON.stringify({ identifier: "v344_alice", password: "WrongPass-1!" }),
    });
    check(`دخول من عنوان محظور → 403 (حصل ${r4.status})`, r4.status === 403);

    // رفع الحظر من نفس النافذة (بمعرف الحظر الحقيقي) ثم استعادة الوصول
    const r5 = await del(`/api/admin/ip-bans/${j1.id}`, ownerHeaders());
    check(`رفع الحظر بمعرّفه → 200 (حصل ${r5.status})`, r5.status === 200);
    const s2 = (await (await get(`/api/admin/users/${S.ids.alice}/ip-ban-status`, ownerHeaders())).json()) as { state: string };
    check("الحالة بعد الرفع → not-banned", s2.state === "not-banned");
    const r6 = await fetch(`${BASE}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, "X-Forwarded-For": S.ips.alice },
      body: JSON.stringify({ username: "v344_after_unban", name: "بعد الرفع", password: "AfterBan-Test-1!" }),
    });
    check(`التسجيل من العنوان يعمل بعد الرفع — ليس 403 حظر (حصل ${r6.status})`, r6.status !== 403);

    // رفع حظر غير موجود
    const r7 = await del("/api/admin/ip-bans/cmnonexistent999999", ownerHeaders());
    check(`رفع معرف غير موجود → 404 (حصل ${r7.status})`, r7.status === 404);
  }

  // ═── 9) IP المشترك — تحذير الأثر ومنع الحظر الآلي للحساب ═──
  {
    const reason = "نشاط مريب من عنوان مشترك — حظر مؤقت 24 ساعة بعد مراجعة بشرية موثقة";
    const r1 = await post("/api/admin/ip-bans", { fromEvent: { id: S.ids.attempts.bobShared }, targetUserId: S.ids.bob, reason, expiresAt: new Date(Date.now() + 86_400_000).toISOString() }, ownerHeaders());
    check(`حظر العنوان المشترك من حدث بوب → 201 (حصل ${r1.status})`, r1.status === 201);

    const sBob = (await (await get(`/api/admin/users/${S.ids.bob}/ip-ban-status`, ownerHeaders())).json()) as { state: string };
    const sDave = (await (await get(`/api/admin/users/${S.ids.dave}/ip-ban-status`, ownerHeaders())).json()) as { state: string };
    check("حالة بوب بعد حظر المشترك → banned-active", sBob.state === "banned-active");
    check("حالة داف (شارك العنوان) → banned-active أيضاً — الأثر معروض بصدق", sDave.state === "banned-active");

    const dDave = (await (await get(`/api/admin/users/${S.ids.dave}`, ownerHeaders())).json()) as { user: { status: string } };
    check("حساب داف لم يُحظر آلياً بسبب مشاركة العنوان (قرار بشري منفصل)", dDave.user.status === "active");

    const bansList = (await (await get("/api/admin/ip-bans", ownerHeaders())).json()) as { bans: Array<{ id: string; mask: string; active: boolean }> };
    const sharedBan = bansList.bans.find((b) => b.active && b.mask === "192.0.•.•");
    check("القائمة العامة تعرض الحظر النشط بقناع", Boolean(sharedBan));
    if (sharedBan) {
      const r2 = await del(`/api/admin/ip-bans/${sharedBan.id}`, ownerHeaders());
      check(`رفع الحظر المشترك → 200 (حصل ${r2.status})`, r2.status === 200);
    }
    const sDave2 = (await (await get(`/api/admin/users/${S.ids.dave}/ip-ban-status`, ownerHeaders())).json()) as { state: string };
    check("داف عاد not-banned بعد الرفع", sDave2.state === "not-banned");
  }

  // ═── 10) الحظر المنتهي + حجز المدير الذاتي + مدخلات فاسدة + IPv6 ═──
  {
    // حظر منتهي سلفاً — عبر بانIp مباشر بقاعدة الاختبار
    const { db } = await import("@/lib/db");
    const { ipHash, encryptIp, maskIp } = await import("@/lib/auth/ip");
    const expIp = "192.0.2.88";
    const expHash = await ipHash(expIp);
    if (!expHash) throw new Error("تعذر توليد البصمة في بيئة الاختبار");
    await db.loginAttempt.create({
      data: {
        kind: "login", identifierHash: "v344-exp-ident", userId: S.ids.dave, success: true,
        ipMask: maskIp(expIp), ipHash: expHash, ipEnc: await encryptIp(expIp),
      },
    });
    await db.bannedIP.create({
      data: { ipHash: expHash, ipEnc: await encryptIp(expIp), ipMask: maskIp(expIp), reason: "حظر قديم منتهي", expiresAt: new Date(Date.now() - 3600_000) },
    });
    const sExp = (await (await get(`/api/admin/users/${S.ids.dave}/ip-ban-status`, ownerHeaders())).json()) as { state: string; ban?: { reason: string } };
    check("حظر منتهي يُعرض banned-expired لا نشط", sExp.state === "banned-expired" && sExp.ban?.reason === "حظر قديم منتهي");
    await db.bannedIP.deleteMany({ where: { ipHash: expHash } });
    await db.loginAttempt.deleteMany({ where: { identifierHash: "v344-exp-ident" } });

    // الحجز الذاتي — حدث عنوان 127.0.0.1 (عنوان المالك في الاختبار)
    const r1 = await post("/api/admin/ip-bans", { fromEvent: { id: S.ids.attempts.selfIp }, targetUserId: S.ids.bob, reason: "محاولة حظر عنوان المالك نفسه — يجب الرفض" }, ownerHeaders());
    check(`حظر عنوان المالك الذاتي → 400 (حصل ${r1.status})`, r1.status === 400);

    // مدخلات فاسدة
    const r2 = await post("/api/admin/ip-bans", { ip: "not-an-ip-address", reason: "عنوان فاسد يجب رفضه" }, ownerHeaders());
    check(`حظر عنوان غير صالح → 400 (حصل ${r2.status})`, r2.status === 400);
    const r3 = await post("/api/admin/ip-bans", { ip: "192.0.2.55", fromEvent: { id: S.ids.attempts.alice }, targetUserId: S.ids.alice, reason: "الطريقتان معاً يجب رفضهما" }, ownerHeaders());
    check(`عنوان + حدث معاً → 400 (حصل ${r3.status})`, r3.status === 400);
    const r4 = await post("/api/admin/ip-bans", { fromEvent: { id: S.ids.attempts.alice }, reason: "حظر من حدث بلا targetUserId يجب رفضه" }, ownerHeaders());
    check(`حظر من حدث بلا مستخدم مستهدف → 400 (حصل ${r4.status})`, r4.status === 400);
    const r5 = await post("/api/admin/ip-bans", { fromEvent: { id: S.ids.attempts.alice }, targetUserId: S.ids.carol, reason: "حدث أليس عبر نافذة كارول — رفض ارتباط" }, ownerHeaders());
    check(`حظر من حدث لا يخص المستخدم → 403 (حصل ${r5.status})`, r5.status === 403);

    // IPv6 مطيّر (2001:db8::/32 TEST-NET-6)
    const v6 = "2001:db8::66";
    const r6 = await post("/api/admin/ip-bans", { ip: v6, reason: "اختبار IPv6 — حظر مؤقت ساعة", expiresAt: new Date(Date.now() + 3600_000).toISOString() }, ownerHeaders());
    const j6 = (await r6.json()) as { id?: string; mask?: string };
    check(`حظر IPv6 صالح → 201 (حصل ${r6.status})`, r6.status === 201 && Boolean(j6.id));
    const r7 = await fetch(`${BASE}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, "X-Forwarded-For": v6 },
      body: JSON.stringify({ username: "v344_v6_blocked", name: "IPv6 محظور", password: "V6-Blocked-99!" }),
    });
    check(`تسجيل من IPv6 محظور → 403 (حصل ${r7.status})`, r7.status === 403);
    if (j6.id) await del(`/api/admin/ip-bans/${j6.id}`, ownerHeaders());
    const r8 = await post("/api/admin/ip-bans", { ip: "2001:db8::zzzz", reason: "IPv6 فاسد يجب رفضه" }, ownerHeaders());
    check(`IPv6 فاسد → 400 (حصل ${r8.status})`, r8.status === 400);

    // تدقيق الحظر/الرفع — أقنعة حصراً
    const au = (await (await get("/api/admin/audit?limit=100", ownerHeaders())).json()) as { events: Array<{ action: string; meta: Record<string, unknown> }> };
    check("أحداث ip-ban و ip-unban موثقة", au.events.some((e) => e.action === "ip-ban") && au.events.some((e) => e.action === "ip-unban"));
    check("تدقيق الحظر بلا عنوان خام", !JSON.stringify(au.events).includes("2001:db8::66") && !JSON.stringify(au.events).includes(S.ips.alice));
  }

  // ═── 11) حظر الحساب منفصل عن حظر العنوان ═──
  {
    const before = (await (await get("/api/admin/ip-bans", ownerHeaders())).json()) as { bans: Array<{ id: string }> };
    const r1 = await post(`/api/admin/users/${S.ids.dave}`, { action: "ban", reason: "حظر حساب اختبار — قرار بشري موثق منفصل تماماً عن أي IP", confirm: true }, ownerHeaders());
    check(`حظر حساب داف → 200 (حصل ${r1.status})`, r1.status === 200);
    const after = (await (await get("/api/admin/ip-bans", ownerHeaders())).json()) as { bans: Array<{ id: string }> };
    check("حظر الحساب لم ينشئ أي حظر IP (القراران منفصلان)", before.bans.length === after.bans.length);
    const d2 = (await (await get(`/api/admin/users/${S.ids.dave}`, ownerHeaders())).json()) as { user: { status: string } };
    check("حالة الحساب → banned", d2.user.status === "banned");
    const r2 = await post(`/api/admin/users/${S.ids.dave}`, { action: "unban", reason: "رفع حظر حساب الاختبار بعد اكتمال التحقق الموثق" }, ownerHeaders());
    check(`رفع حظر الحساب → 200 (حصل ${r2.status})`, r2.status === 200);
    const d3 = (await (await get(`/api/admin/users/${S.ids.dave}`, ownerHeaders())).json()) as { user: { status: string } };
    check("الحساب عاد نشطاً", d3.user.status === "active");
  }

  // ═── 12) CSRF — كشف بلا Origin سليم ═──
  {
    const r = await fetch(`${BASE}/api/admin/users/${S.ids.alice}/ip-reveal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example", Cookie: ownerCookie, "X-Forwarded-For": OWNER_IP },
      body: JSON.stringify({ attemptId: S.ids.attempts.alice, justification: "كشف بلا Origin سليم — يجب الرفض" }),
    });
    check(`كشف بلا Origin سليم → 403 (حصل ${r.status})`, r.status === 403);
  }
}

console.log(`\n=== النتيجة: ${pass} ناجح، ${fail} فاشل ===`);
process.exit(fail === 0 ? 0 : 1);
