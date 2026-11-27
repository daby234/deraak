#!/usr/bin/env python3
"""v3.4.5 — تحويل مسارات الفريق السبعة من limitKeyed المحلي إلى الخلية المشتركة الصارمة.

لكل ملف في القائمة:
  1) استيراد limitKeyed → limitKeyedSharedStrict (أو limitKeyedShared للمسار النصفي).
  2) إضافة teamRateBlock إلى استيراد "@/lib/auth/team" (سطر واحد أو متعدد).
  3) استدعاء الحد يصبح await ...SharedStrict.
  4) كتلة الرفض (!lim.allowed → 429) تُستبدل بـ teamRateBlock (429/503 موحد).
"""
import re
import pathlib

ROOT = pathlib.Path("/home/z/my-project")

# (مسار, نوع الخلية)
FILES = [
    ("src/app/api/owner/team/invite/route.ts", "strict"),
    ("src/app/api/owner/team/invite/cancel/route.ts", "strict"),
    ("src/app/api/owner/team/members/route.ts", "strict"),
    ("src/app/api/owner/team/suspend/route.ts", "strict"),
    ("src/app/api/owner/team/audit/route.ts", "strict"),
    ("src/app/api/owner/team/role/route.ts", "strict"),
    ("src/app/api/owner/team/sessions/route.ts", "strict"),
]

MULTI_TEAM_RE = re.compile(r'\n\} from "@/lib/auth/team";')
SINGLE_TEAM_RE = re.compile(r' \} from "@/lib/auth/team";')
CALL_RE = re.compile(r"const lim = limitKeyed\(")
BLOCK_RE = re.compile(
    r'  if \(!lim\.allowed\) \{\n'
    r'    return noStore\(\n'
    r'      NextResponse\.json\(\n'
    r'        \{ error: ("(?:[^"\\]|\\.)*") \},\n'
    r'        \{ status: 429, headers: \{ "Retry-After": String\(lim\.retryAfterSec \?\? \d+\) \} \}\n'
    r'      \)\n'
    r'    \);\n'
    r'  \}'
)

changed = []
for rel, kind in FILES:
    p = ROOT / rel
    src = p.read_text(encoding="utf-8")
    orig = src

    # 1) الاستيراد
    new_import = "limitKeyedSharedStrict" if kind == "strict" else "limitKeyedShared"
    src, n = re.subn(r'import \{ limitKeyed \} from "@/lib/auth/rate-limit";',
                     f'import {{ {new_import} }} from "@/lib/auth/rate-limit";', src)
    assert n == 1, f"{rel}: import rate-limit not found"

    # 2) استيراد team — متعدد الأسطر أولًا ثم السطر الواحد
    if MULTI_TEAM_RE.search(src):
        src = MULTI_TEAM_RE.sub('\n  teamRateBlock,\n} from "@/lib/auth/team";', src, count=1)
    else:
        src, n = SINGLE_TEAM_RE.subn(r', teamRateBlock } from "@/lib/auth/team";', src, count=1)
        assert n == 1, f"{rel}: team import not found"

    # 3) الاستدعاء
    src, n = CALL_RE.subn("const lim = await limitKeyedSharedStrict(", src)
    assert n == 1, f"{rel}: lim call not found"

    # 4) كتلة الرفض
    src, n = BLOCK_RE.subn(
        r'  const limBlock = teamRateBlock(\1, lim);\n'
        r'  if (limBlock) return noStore(limBlock);',
        src,
    )
    assert n == 1, f"{rel}: reject block not found"

    p.write_text(src, encoding="utf-8")
    changed.append(rel)
    print(f"✓ {rel}")

print(f"\nحُوّل {len(changed)} ملفًا")
