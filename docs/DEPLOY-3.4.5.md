# DEPLOY — v3.4.5 (الحد المشترك الصارم + هوية الدعوات + النشر الموثوق)

**يرث كل خطوات v3.4.3/v3.4.4** (`docs/DEPLOY-3.4.3.md`) ويضيف سياسة النشر الصريحة أدناه. القاعدة الذهبية: **المصدر لا يحمل أي قيم نشر — كل شيء من بيئة النشر، مع تحقق صارم عند الإقلاع يطبع أسماء المتغيرات حصراً (لا أسرار).**

## 1) متغيرات النشر المطلوبة (أسماء حصراً — لا قيم أسرار هنا)

### إلزامية في الإنتاج

| المتغير | القيمة المطلوبة | ماذا لو غاب |
|---|---|---|
| `DATABASE_URL` | ملف/مصدر القاعدة | لا إقلاع |
| `APP_SECRET` | مفتاح تشفير جلسات المالك (≥32 بايت hex) | مسارات المالك fail-closed |
| `RATE_LIMIT_BACKEND` | `db` | المسارات المتميزة (إدارة الفريق/المالك/القبول الصارم) تعيد **503** fail-closed — رسالة إقلاع صريحة. مطلوب لأي نشر متعدد العمليات |
| `RATE_LIMIT_SINGLE_PROCESS` | `1` — **بديل** عن السابق حصراً لنشر بعملية واحدة | — |
| `TRUSTED_PROXY_COUNT` | عدد الوكلاء المعروفين أمام التطبيق (المعاينة: `1`) | استخراج IP يعيد `unknown` → حظر IP متعطل؛ وفي الإنتاج يُفترض وكيل واحد مع إعلان صادق أنه افتراض |
| `TRUSTED_PROXIES` | بديل عن العدّاد: قائمة CIDR للوكلاء الموثوقين | — |
| `APP_PUBLIC_ORIGIN` / `APP_PUBLIC_ORIGINS` | أصل/أصول النشر العامة كاملة `scheme://host[:port]` مفصولة بفواصل | سياسة أصل صريحة تُستبدل بمطابقة Host-of-record + آخر حلبة `x-forwarded-host` عند ثقة وكيل |

### من بيئة v3.4.3/v3.4.4 (بلا تغيير)
`ADMIN_KEY`, `ABUSE_ADMIN_KEY`, `AUTHORITY_KEY`, `BLACKMAIL_SALT`, `IDENTIFIER_HASH_SECRET`, `IP_HASH_SECRET`, `IP_ENCRYPTION_KEY`, `AI_GATEWAY_API_KEY` (اختياري), `RETENTION_LOGIN_ATTEMPT_DAYS`, `RETENTION_AUDIT_DAYS`, `OWNER_SESSION_TTL_HOURS`, `OWNER_SESSION_IDLE_HOURS`.

### ما أُزيل نهائياً
- أي نطاق معاينة مثبت في المصدر أو سكربتات الإقلاع — **غيروا إلى `.env`/بيئة النشر**. وجود قيمة قديمة في `.env` لنطاق ميت سيرفض طلبات الأصل الحقيقي (سياسة صريحة) — حدّثها عند تغيّر النطاق.
- `TRUSTED_PROXY_COUNT` لم يعد يُثبت في `start-server.sh` — إن غاب في الإنتاج يُفترض `1` مع إعلان في سجل الإقلاع.

## 2) قواعد العقد مع الوكيل (تُراجع عند أي «طلب مرفوض»)

1. الوكيل الموثوق **يجب** أن يعيد كتابة/إلحاق `x-forwarded-host` و`x-forwarded-for` — قيم العميل تسبق قيمة الوكيل ولا تُوثق إلا بقيمة الوكيل الأخيرة (أو الخانات الأخيرة بعدّاد الوكلاء).
2. بوجود `APP_PUBLIC_ORIGIN(S)`: مطابقة الأصل كاملة (scheme+host+port) **حصراً** — لا fallback Host، لا قبول http على أصل https. أضف كل نطاق حقيقي يتوصل للتطبيق إلى القائمة.
3. لا تعطل CSRF (`CSRF_REQUIRE_ORIGIN=0`) كإصلاح سريع — صحّح الثقة والقائمة.
4. `x-forwarded-host` من عميل متصل مباشرة (بلا وكيل) يُتجاهل كلياً — مُختبَر.
5. تشخيص الإقلاع (`[deploy-config]`) يعلن: وضع الحد من المعدل، ثقة الوكيل، الأصول المعتمدة، وكل مشكلة بأسماء المتغيرات — إن ظهرت «مشكلة إعداد نشر» فالنشر غير مكتمل وليس خللاً كودياً.

## 3) خلفية العدادات

- **مضيف واحد، عدة عمليات:** `RATE_LIMIT_BACKEND=db` + SQLite مشترك ملفي (الخلية الذرية INSERT ON CONFLICT) — مُختبَر بعمليتين مستقلتين (سقف 7/20 التزاماً بالضبط).
- **عملية واحدة:** `RATE_LIMIT_SINGLE_PROCESS=1` — ذاكرة العملية صحيحة.
- **تعدد مضيفين:** مطلوب Redis/PostgreSQL (أو أي خلفية ذرية مشتركة) — SQLite الملفي **لا يُشارك عبر مضيفين**؛ هذا توسيع مستقبلي موثق ولم يُنفذ في هذه البيئة.
- سلوك التعطل: إخفاق مغلق 503 + `Retry-After` على المتميز، تبسيط موثق للذاكرة على القراءة العامة للدعوة، تعافٍ تلقائي بعد تهدئة 30 ثانية.

## 4) خطوات النشر (مرتّبة — نفس ما نُفذ فعلاً على بيئة المعاينة)

```bash
# 0) تحقق إعداد جديد قبل أي شيء (بلا تشغيل)
grep -E '^(RATE_LIMIT_BACKEND|RATE_LIMIT_SINGLE_PROCESS|TRUSTED_PROXY_COUNT|APP_PUBLIC_ORIGIN|APP_PUBLIC_ORIGINS)=' .env

# 1) نسخة احتياطية بلا إيقاف (SQLite backup API — آمنة أثناء التشغيل)
python3 -c "import sqlite3; sqlite3.connect('db/custom.db').backup('db/backup-pre-3.4.5-<date>.db')"
# أو: sqlite3 db/custom.db "VACUUM INTO 'db/backup-pre-3.4.5-<date>.db'"

# 2) بناء
npm run build            # يفشل عند أي خطأ أنواع (لا تجاوز)

# 3) ترحيل إضافي آمن (عمود قابل للفراغ + فهرس + تحديثات موثقة)
DATABASE_URL=<production-url> bunx prisma migrate deploy

# 4) إقلاع (سكربت الأمام الرسمي — يقرأ .env ولا يثبت أي قيمة)
npm start                # start-server.sh → .next/standalone/server.js

# 5) تحقق ما بعد الإقلاع
curl -s <origin>/api/version            # → "version":"3.4.5"
grep '\[deploy-config\]' logs           # ملاحظات/مشاكل الإقلاع — عالج أي «مشكلة» قبل الفتح
```

## 5) خطة التراجع (Rollback) الموثقة

1. **تراجع كود:** أعد النسخة السابقة من الأرشيف (`deraak-source-v3.4.4.zip` → بناء) — الترحيل الإضافي **متوافق مع الكود القديم**: v3.4.4 يتجاهل عمود `targetUserId` الموجود (لا يقرؤه) فلا تعارض.
2. **تراجع قاعدة:** أوقف التطبيق → استبدل القاعدة بالنسخة الاحتياطية (`cp db/backup-pre-3.4.5-<date>.db db/custom.db`) → أعد الإقلاع. لا حاجة لحذف الترحيل من `_prisma_migrations` إلا عند إعادة الترحيل (احذف سطره وقتها حصراً).
3. **تراجع إعداد فقط (الأسرع):** إزالة `APP_PUBLIC_ORIGINS` تعيد سياسة Host-of-record؛ إزالة `RATE_LIMIT_BACKEND=db` مع `RATE_LIMIT_SINGLE_PROCESS=1` تعيد وضع العملية الواحدة — بلا إعادة بناء (بيئة النشر تُقرأ عند الإقلاع، وواجهة dev تعيد قراءتها حية).

## 6) الإعداد الموثق لبيئة المعاينة الحالية (كمرجع — بلا أسرار)

- `.env` يحمل: `DATABASE_URL` (ملف db/custom.db) + `APP_PUBLIC_ORIGINS` (أصل المعاينة ومضيف الحافة مفصولين بفواصل) + `TRUSTED_PROXY_COUNT=1` + `RATE_LIMIT_BACKEND=db`.
- الحالة الحية الموثقة بعد النشر: `/api/version` = 3.4.5؛ أصل المعاينة وحافة المنصة يمران، الأصل المزور 403؛ الترحيل طُبّق على قاعدة الإنتاج (صفر دعوات قديمة — لا معالجة)؛ نسخة احتياطية قبل الترحيل محفوظة في `db/`.

## 7) تغيير قائمة الملفات المعدلة/المضافة (ملخص تنفيذي)

**معدلة (16):** `rate-limit.ts`, `session.ts`, `team.ts`, `instrumentation.ts`, `next.config.ts`, `prisma/schema.prisma`, `owner/team/invite/route.ts`, `owner/team/invite/cancel|members|suspend|audit|role|sessions` (5 مسارات), `team/invite/route.ts`, `team/invite/accept/route.ts`, `team-invite/page.tsx`, `owner/team-admin.tsx`, `api/version/route.ts`, `package.json`, `start-server.sh`, `run-server.sh`, `v340-tests.ts` (تحديث توقعات السياسة الجديدة)، ثوابت إصدار الواجهة (`nav-config.ts`, `app-sidebar.tsx`).
**مضافة (10):** `lib/auth/deploy-config.ts`, `prisma/migrations/20261124100000_add_team_invite_target_user/migration.sql`, `scripts/v345-tests.ts`, `scripts/v345-mode-probe.ts`, `scripts/v345-count-probe.ts`, `scripts/v345-migration-test.sh`, `scripts/v345-run-all.sh`, `docs/REMEDIATION-3.4.5.md`, `docs/TEST_RESULTS-3.4.5.md`, `docs/DEPLOY-3.4.5.md`.
