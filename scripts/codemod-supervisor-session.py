#!/usr/bin/env python3
# codemod: توحيد حراس مسارات الإشراف على supervisorFrom (دور + حالة + 2FA حساب + mfaVerifiedAt جلسة)
# v3.3.7 — الاستبدال آلي عبر كل مسارات /api/admin/* التي كانت تفحص الدور فقط.
import re, pathlib

ROOT = pathlib.Path("/home/z/my-project/src/app/api/admin")

# (ملف، أنماط استبدال متسلسلة)
GUARD_SESSION = (
    "const current = await currentUser(req);\n  if (!current || !isModeratorOrAdmin(current.user)) return NextResponse.json(forbidden(), { status: 403 });",
    "const current = await supervisorFrom(req); // v3.3.7 — دور + حالة + 2FA حساب + ضمان MFA خادمي على الجلسة\n  if (!current) return NextResponse.json(forbidden(), { status: 403 });",
)
GUARD_SESSION_BRACES = (
    """const current = await currentUser(req);
  if (!current || !isModeratorOrAdmin(current.user)) {
    return NextResponse.json(forbidden(), { status: 403 });
  }""",
    """const current = await supervisorFrom(req); // v3.3.7 — دور + حالة + 2FA حساب + ضمان MFA خادمي على الجلسة
  if (!current) {
    return NextResponse.json(forbidden(), { status: 403 });
  }""",
)
GUARD_ADMIN = (
    "const current = await currentUser(req);\n  if (!current || !isAdmin(current.user)) return NextResponse.json(forbidden(), { status: 403 });",
    'const current = await supervisorFrom(req, ["admin"]); // v3.3.7 — admin حصراً + ضمان MFA خادمي على الجلسة\n  if (!current) return NextResponse.json(forbidden(), { status: 403 });',
)

def apply(path, pairs, drop_imports, add_import):
    p = ROOT / path
    s = p.read_text(encoding="utf-8")
    for old, new in pairs:
        assert old in s, f"{path}: guard not found"
        s = s.replace(old, new)
    for imp in drop_imports:
        # إزالة الرمز من سطر الاستيراد (مع الفواصل المحيطة)
        s = re.sub(rf"(import \{{[^}}]*?)\b{imp}\b,?\s*", r"\1", s, count=1)
        s = s.replace("{ ,", "{").replace(", }", "}").replace(",  }", " }").replace("{  ", "{ ")
        s = re.sub(r"import \{\s*,", "import {", s)
        s = re.sub(r"\{\s*\}\s*from", "X_UNUSED_PLACEHOLDER } from", s)
    if add_import:
        anchor = "export const runtime"
        s = s.replace(anchor, add_import + "\n\n" + anchor, 1)
    p.write_text(s, encoding="utf-8")
    print(f"✓ {path}")

# 1) admin/users (moderator+)
apply(
    "users/route.ts",
    [GUARD_SESSION_BRACES],
    drop_imports=["currentUser", "isModeratorOrAdmin"],
    add_import='import { supervisorFrom } from "@/lib/auth/admin-auth";',
)

# 2) admin/users/[id] — الحارسان في GET وPOST؛ isAdmin الداخلي يبقى لقرار ban/unban
p2 = ROOT / "users/[id]/route.ts"
s = p2.read_text(encoding="utf-8")
old = "const current = await currentUser(req);\n  if (!current || !isModeratorOrAdmin(current.user)) return NextResponse.json(forbidden(), { status: 403 });"
new = "const current = await supervisorFrom(req); // v3.3.7 — دور + حالة + 2FA حساب + ضمان MFA خادمي على الجلسة\n  if (!current) return NextResponse.json(forbidden(), { status: 403 });"
assert s.count(old) == 2, f"users/[id]: expected 2 guards, got {s.count(old)}"
s = s.replace(old, new)
s = re.sub(r'(import \{ currentUser, )sameOriginOk', r"import { sameOriginOk", s, count=1)
s = re.sub(r"(import \{ )isModeratorOrAdmin, isAdmin, forbidden", r"import { isAdmin, forbidden", s, count=1)
s = s.replace("export const runtime", 'import { supervisorFrom } from "@/lib/auth/admin-auth";\n\nexport const runtime', 1)
p2.write_text(s, encoding="utf-8")
print("✓ users/[id]/route.ts")

# 3) admin/flags
apply(
    "flags/route.ts",
    [GUARD_SESSION],
    drop_imports=["currentUser", "isModeratorOrAdmin"],
    add_import='import { supervisorFrom } from "@/lib/auth/admin-auth";',
)

# 4) admin/audit
apply(
    "audit/route.ts",
    [GUARD_SESSION],
    drop_imports=["currentUser", "isModeratorOrAdmin"],
    add_import='import { supervisorFrom } from "@/lib/auth/admin-auth";',
)

# 5) admin/appeals — isAdmin الداخلي يبقى
p5 = ROOT / "appeals/route.ts"
s = p5.read_text(encoding="utf-8")
assert s.count(GUARD_SESSION[0]) == 2, f"appeals: {s.count(GUARD_SESSION[0])}"
s = s.replace(GUARD_SESSION[0], GUARD_SESSION[1])
s = re.sub(r'(import \{ currentUser, )sameOriginOk', r"import { sameOriginOk", s, count=1)
s = re.sub(r"(import \{ )isModeratorOrAdmin, isAdmin, forbidden", r"import { isAdmin, forbidden", s, count=1)
s = s.replace("export const runtime", 'import { supervisorFrom } from "@/lib/auth/admin-auth";\n\nexport const runtime', 1)
p5.write_text(s, encoding="utf-8")
print("✓ appeals/route.ts")

# 6) admin/ip-bans — admin حصراً (حراسان)
p6 = ROOT / "ip-bans/route.ts"
s = p6.read_text(encoding="utf-8")
assert s.count(GUARD_ADMIN[0]) == 2, f"ip-bans: {s.count(GUARD_ADMIN[0])}"
s = s.replace(GUARD_ADMIN[0], GUARD_ADMIN[1])
s = re.sub(r'(import \{ currentUser, )sameOriginOk', r"import { sameOriginOk", s, count=1)
s = re.sub(r"(import \{ )isAdmin, forbidden", r"import { forbidden", s, count=1)
s = s.replace("export const runtime", 'import { supervisorFrom } from "@/lib/auth/admin-auth";\n\nexport const runtime', 1)
p6.write_text(s, encoding="utf-8")
print("✓ ip-bans/route.ts")

# 7) admin/ip-bans/[id]
p7 = ROOT / "ip-bans/[id]/route.ts"
s = p7.read_text(encoding="utf-8")
assert GUARD_ADMIN[0] in s
s = s.replace(GUARD_ADMIN[0], GUARD_ADMIN[1])
s = re.sub(r'(import \{ currentUser, )sameOriginOk', r"import { sameOriginOk", s, count=1)
s = re.sub(r"(import \{ )isAdmin, forbidden", r"import { forbidden", s, count=1)
s = s.replace("export const runtime", 'import { supervisorFrom } from "@/lib/auth/admin-auth";\n\nexport const runtime', 1)
p7.write_text(s, encoding="utf-8")
print("✓ ip-bans/[id]/route.ts")

# 8) admin/ip-reveal — admin حصراً
apply(
    "ip-reveal/route.ts",
    [GUARD_ADMIN],
    drop_imports=["currentUser", "isAdmin"],
    add_import='import { supervisorFrom } from "@/lib/auth/admin-auth";',
)

print("codemod done")
