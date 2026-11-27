# CHANGES — v3.5.0 (GATE 1)

الأساس: v3.4.6 (كامل، مُختبر 368 فحصًا). كل التغييرات إضافية/امتداد — صفر تدمير، صفر تراجع عن ضمانات سابقة.

## ترحيلات قاعدة البيانات (إضافية بالكامل)

| الترحيل | المحتوى | التوافق الخلفي |
|---|---|---|
| `20261124140000_forensics_v350` | عمودان على EvidenceFile (`sha256`, `metaJson`) + جدول `EvidenceCustodyEvent` + جدول `ForensicTimelineEvent` مع فهارسها | أدلة v3.4.6 المشفرة لم تُمس؛ البصمة/الميتاداتا للصفوف القديمة تبقى فارغة وتُعرض بصدق «غير محسوب وقت الاستلام»؛ الاختبار على نسخة قديمة: 5/5 |

## ملفات جديدة (10)

| ملف | الوصف |
|---|---|
| `src/lib/ai/cyber-agent.ts` | محرك الوكيل: تصنيف 7 فئات بمعجم رباعي اللهجات، IOC معقّم، خطوات سلامة، أسئلة متتابعة، إثراء مقيد بتحقق مخططي |
| `src/lib/blackmail/forensics.ts` | SHA-256، ميتاداتا ترويسية آمنة، أفعال العهدة، قناع المعرفات، ملخص الضحية، حزمة التسليم |
| `src/lib/ai/intel-enrich.ts` | تعقيم المؤشرات، سجل مزودين صادق، ذاكرة عامة بTTL، خطاف اختبار واضح التسمية |
| `src/app/api/ai/cyber-agent/route.ts` | مسار الوكيل — حد `agent` مشترك، بلا أي تخزين |
| `src/app/api/blackmail/evidence/[id]/forensics/route.ts` | الملف الجنائي بتخويل الخزانة |
| `src/app/api/blackmail/timeline/route.ts` | GET/POST الخط الزمني — تنقية التسميات قبل التخزين |
| `src/app/api/blackmail/evidence/[id]/export/route.ts` | ملخص منقّى + تسليم مقيد بموافقة وسبب وعهدة |
| `src/components/ai/cyber-agent.tsx` | واجهة الحوار + نتيجة منظمّة + شارة الوضع المحلي |
| `prisma/migrations/20261124140000_forensics_v350/migration.sql` | الترحيل الإضافي |
| `scripts/v350-tests.ts` + `scripts/v350-migration-test.sh` + `scripts/rebuild-source-zip-350.sh` | أدوات الاختبار والتسليم |

## ملفات معدلة (12)

| ملف | التغيير |
|---|---|
| `prisma/schema.prisma` | عمودان + موديلان (معلّقان v3.5.0) |
| `src/app/api/blackmail/evidence/route.ts` | الرفع: بصمة + ميتاداتا + عهدة intake |
| `src/app/api/blackmail/evidence/[id]/route.ts` | العرض: عهدة view؛ الحذف: عهدة delete قبل الزوال |
| `src/app/api/ai/threat-intel/route.ts` | حقل `indicator` + `indicatorConsent` + كتلة `indicatorEnrichment` |
| `src/components/ai/cyber-ai-section.tsx` | تبويب `agent` (تسمية/مجموعة/سطر) |
| `src/components/ai/ai-dashboard.tsx` | بطاقة الوكيل في لوحة النظرة العامة |
| `src/components/blackmail/blackmail-vault.tsx` | زر «جنائية» لكل دليل + لوحة (بصمة/عهدة/زمن/تصدير/موافقة تسليم) |
| `src/components/ai/ai-threat-intel.tsx` | حقل مؤشر اختياري + لوحة الإثراء الصادقة |
| `src/lib/ai/rate-limit.ts` | نوع `agent` (10/د، 40/س، 120/يوم) |
| `src/lib/ai/metrics.ts` | نوع + تسمية `agent` في مرصد المالك |
| `src/app/api/version/route.ts` + `package.json` + `nav-config` + `app-sidebar` | الإصدار 3.5.0 + changelog |
| `scripts/v345-tests.ts` | توقع الإصدار صار ديناميكياً من package.json (لا تصلّب نسخة) |

## التوافق

- **API:** كل مسارات v3.4.6 بتوقيعاتها السابقة؛ الجديد حقول اختيارية (`indicator`، `indicatorConsent`) وردود موسعة (`indicatorEnrichment`، `privacyLocal` موجود منذ 3.4.6).
- **الواجهة:** تبويب جديد لا يغيّر مسارات ولا هوية — dark/gold كما هي.
- **البيانات:** صفر تحويل لصفوف قائمة؛ الجداول الجديدة تبدأ فارغة.
- **التراجع:** أرشيف v3.4.6 يعمل فوق قاعدة مُرحَّلة كلياً (أعمدة إضافية تُتجاهل، جداول جديدة غير مقروءة) — راجع DEPLOY_ROLLBACK-3.5.0.
