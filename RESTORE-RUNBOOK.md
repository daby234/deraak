# دفتر الاسترجاع — دِراعك v3.6.1

توثيق عملية استرجاع المنصة من أرشيف المصدر `deraan-source-v3.6.1.zip` وإعادتها للعمل كاملة.
**التاريخ:** 2026-11-27 · **البيئة:** Linux ×64 · Bun 1.3.14 / Node 24

## ما تم فعله خطوة بخطوة

1. **فكّ الأرشيف** — 451 ملفاً (المصدر + docs + scripts + prisma بترحيلاته الـ14).
2. **تثبيت الاعتماديات** — `bun install`: 882 حزمة، بلا أخطاء (~9 ثوانٍ).
3. **تهيئة البيئة** — إنشاء `.env` (مستثنى من git) بأسرار عشوائية مولّدة بـ`openssl rand -hex 24`:
   - `BLACKMAIL_SALT` — **إلزامي fail-closed** (32+ حرفاً)، بدونه تفشل مسارات الابتزاز بصدق.
   - `IDENTIFIER_HASH_SECRET` و `DELETION_PIN_SECRET` و `VERIFICATION_CODE_SECRET`.
   - `DATABASE_URL=file:<مسار مطلق>/db/custom.db`.
4. **قاعدة البيانات** — `bunx prisma migrate deploy` (كل الترحيلات نجحت) ثم `prisma generate`. الملف الناتج `db/custom.db` (≈569KB، مخطط فارغ).
5. **بناء الإنتاج** — `bun run build`: تجميع ناجح في 18 ثانية، 60 صفحة ثابتة، **صفر أخطاء** (فحص الأنواع مفعّل صارم `ignoreBuildErrors:false`).
6. **إقلاع الخادم** — `bash scripts/start-server.sh`. رسالة الإقلاع كشفت إعداداً ناقصاً فاستُكمل: `RATE_LIMIT_BACKEND=db` (بدونه مسارات إدارة الفريق/المالك تُغلق بـ503).
7. **التحقق الحي** — النتائج أدناه.

## نتائج التحقق (خادم حي على :3000)

| الفحص | النتيجة |
|---|---|
| `GET /api/version` | `{"app":"deraak","version":"3.6.1"}` + سجل تغييرات v3.6.1 كاملاً |
| `GET /api/ping` | `{"ok":true}` |
| `GET /api/stats` | يعمل (قاعدة فارغة: 0 بلاغات) |
| `GET /api/ai/status` · `/api/me/role` · `/owner` · `/authority` | 200 |
| `GET /api/checks` بلا جلسة | 400 (سلوك صحيح) |
| الصفحة الرئيسية | العنوان `DERAAK | GHOST PROTOCOL — فاحص الروابط والأرقام المشبوهة` |
| لقطة بصرية | واجهة CYBER COMMAND CENTER + GHOST AI تطابق لقطات النشر السابق حرفياً |

## التشغيل السريع من جديد (أي جهاز)

```bash
bun install
cp .env.example .env        # ثم املأ الأسرار بـ openssl rand -hex 24
bunx prisma migrate deploy && bunx prisma generate
bun run build               # إنتاج
bash scripts/start-server.sh # يقلع على :3000 من .next/standalone
bun run dev                 # تطوير (بديل)
```

## نقاط مهمة

- **البيانات القديمة غير موجودة**: الأرشيف يحوي المصدر حصراً. الحسابات والبلاغات التي كانت على النشر القديم ليست هنا — قاعدة `db/custom.db` مخطط جديد فارغ. إن وُجد نسخة قديمة من ملف القاعدة فاستبدل بها الملف الحالي.
- `.env` الحالي في بيئة الاسترجاع يحوي أسراراً مولّدة حديثاً — لا يُرفع ولا يُشارك؛ القالب `.env.example` هو المرجع.
- عند النشر خلف وكيل عكسي: اضبط `TRUSTED_PROXY_COUNT` (عادة 1) و`APP_PUBLIC_ORIGIN` — وإلا فشل استخراج IP الحقيقي وفحوص CSRF/الحظر.
- ميزات المختبر النشط (`LAB_ACTIVE_SCAN=1`) مغلقة افتراضياً — غادرها مغلقة إلا بعد عزل شبكة صادر موثق.
- خيار AI عبر `z-ai-web-dev-sdk` مضمن في الاعتماديات؛ مساراته تعلن حالتها بصدق (configured/unavailable) حسب البيئة.
