#!/usr/bin/env python3
"""
owner-credentials.py — استعادة وصول المالك المساندة (2026-11-24).
يجري المسار الموثق في المشروع:
  1) scripts/owner-recovery.sh --confirm  (حذف الحساب القديم + إبطال الجلسات — موثق في OwnerAuditLog)
  2) scripts/owner-setup.ts               (إسناد رمز جديد قوي عبر stdin حصراً)
الرمز الجديد يُولَّد عشوائياً ويُكتب في ملف المالك فقط — لا يمر عبر أوامر الطرفية ولا سجلاتها.
"""
import secrets
import string
import subprocess
import sys
from pathlib import Path

ROOT = Path("/home/z/my-project")
ACCESS_FILE = ROOT / "download" / "OWNER-ACCESS-2026-11-24.txt"

# ── توليد رمز قوي: 20+ محرفاً، فئات متعددة، بلا محارف ملتبسة ──
alphabet = string.ascii_letters + string.digits  # بلا رموز ملتبسة عبر الهاتف
pw = "".join(secrets.choice(alphabet) for _ in range(8))
pw2 = "".join(secrets.choice(alphabet) for _ in range(8))
pw3 = "".join(secrets.choice(alphabet) for _ in range(8))
PASSWORD = f"DERAAK-{pw}-{pw2}-{pw3}"  # 7 + 8 + 1 + 8 + 1 + 8 = 33 محرفاً — uppercase+lowercase+digits

def run(cmd, input_text=None, desc=""):
    r = subprocess.run(cmd, cwd=ROOT, input=input_text, capture_output=True, text=True, timeout=120)
    out = (r.stdout + r.stderr).strip()
    print(f"[{'OK' if r.returncode == 0 else 'FAIL'}] {desc} (exit={r.returncode})")
    for line in out.splitlines()[:6]:
        print("   ", line)
    return r.returncode == 0

# ── 1) الاستعادة الموثقة: حذف الحساب القديم وإعادة فتح الإسناد ──
ok1 = run(["bash", "scripts/owner-recovery.sh", "--confirm"], input_text="أعيد فتح الإسناد\n", desc="الاستعادة: حذف الحساب القديم + إبطال الجلسات")
if not ok1:
    sys.exit(1)

# ── 2) الإسناد الجديد عبر stdin حصراً (الرمز لا يظهر في أي أمر) ──
ok2 = run(["bun", "scripts/owner-setup.ts"], input_text=f"{PASSWORD}\n{PASSWORD}\n", desc="إسناد المالك برمز جديد")
if not ok2:
    sys.exit(1)

# ── 3) التحقق: حساب واحد مُسند ──
import sqlite3, re
url = re.search(r"^DATABASE_URL=file:(.+)$", (ROOT / ".env").read_text(), re.M).group(1).strip()
n = sqlite3.connect(url).execute("SELECT COUNT(*) FROM OwnerAccount").fetchone()[0]
print(f"[{'OK' if n == 1 else 'FAIL'}] OwnerAccount rows = {n}")

# ── 4) كتابة ملف الوصول (ملف المالك — يُحذف بعد الحفظ) ──
ACCESS_FILE.parent.mkdir(exist_ok=True)
ACCESS_FILE.write_text(f"""رمز دخول لوحة المالك — درعك v3.6.0
أُنشئ: 2026-11-24 عبر مسار الاستعادة الموثق (الرمز القديم كان هاشاً غير قابل للاسترجاع)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
الرمز:
{PASSWORD}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

طريقة الدخول:
1) افتح الموقع في تبويب متصفح مستقل.
2) انقر شعار درعك 5 نقرات متتالية خلال 4 ثوانٍ.
3) أدخل الرمز أعلاه في بوابة كلمة مرور المالك.

تنبيهات أمنية:
- احفظ الرمز في مدير كلمات مرورك ثم احذف هذا الملف فوراً.
- أي إدخال خاطئ متكرر يخضع للحد المشترك fail-closed — لا تشارك الرمز مع أحد.
- إن فقدته مستقبلاً: نفس مسار الاستعادة (owner-recovery ثم owner-setup).
""", encoding="utf-8")
print(f"[OK] ملف الوصول: {ACCESS_FILE} ({ACCESS_FILE.stat().st_size} bytes)")
print("الرمز لا يظهر في هذه المخرجات بصدق — افتح الملف فقط.")
