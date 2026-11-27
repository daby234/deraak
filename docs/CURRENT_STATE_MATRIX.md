# CURRENT_STATE_MATRIX — درعك 3.6.0 (فحص فعلي 2026-11-24)

**المنهجية:** كل صف من الشيفرة الحية + تشغيل اختبار موثق — فصل بين «المصدر موجود» و«التحقق التشغيلي».
**التقسيم:** WORKING_TESTED (مصدر + اختبار حي أخضر) / PRESENT (مصدر، تغطية جزئية) / PARTIAL / MISSING / BLOCKED (حاجز خارجي موثق).

## 1) مسار الضحية (الأولوية الأولى في المخطط)
| القدرة | الحالة | الملفات | التحقق التشغيلي |
|---|---|---|---|
| مساندة طارئة بلا حساب (تعمل حتى مع تعطل AI/DB الجزئي) | WORKING_TESTED | `api/blackmail/assistance`, صفحات عامة | v346 (حجب NAT + تعطل) |
| مساعد موجّه خطوة بخطوة + جمع موافقات منفصلة | WORKING_TESTED | `assistant-section.tsx`, `api/ai/guide`, `api/blackmail/report` (source=assistant) | v343 + v346 موافقات |
| بلاغ موجّه + رموز تتبع/حذف PIN6 + منع ازدواج الإرسال | WORKING_TESTED | `api/blackmail/report` + dedupe v3.5.1 | v344 73 + v351 16/16 |
| قفل الحذف عند بدء المعالجة الرسمية | WORKING_TESTED | `authorityProcessingStartedAt` + مسار الجهة | v344 |
| تتبع عام + حذف بالـPIN عبر الأجهزة | WORKING_TESTED | `api/blackmail/{track,manage}` | v344 |
| إخفاء معاينات حساسة (نص حساس في إشعارات/عناوين) | PRESENT | عناوين الصفحات ثابتة بلا محتوى بلاغات | تفتيش يدوي — بلا اختبار آلي مخصص |
| زر «خروج سريع» بحدوده الصادقة | MISSING | — | مخطط G4/v3.8.0 — غير مبني |
| مسودة بلاغ مشفرة محلياً | MISSING | — | مخطط G4/v3.8.0 — غير مبني |

## 2) الذكاء المساعد
| القدرة | الحالة | الملفات | التحقق |
|---|---|---|---|
| فحص رسالة/رابط/رقم محلي + كاشف تهديد | WORKING_TESTED | `scanner.ts` (معايرة 3.5.1: استدعاء 100%/FP 0% على مجموعة 34 مجمّدة), `api/check`, `api/ai/detect` | v340 + مرجع 3.5.1 |
| حالات المحركات بصدق (configured/responding/degraded/unavailable) | WORKING_TESTED | `lib/ai/status.ts`, `api/ai/status` | فحص يدوي + عقود v343 |
| تحليل نص/صورة/ملف بموافقة منفصلة لكل غرض + وضع محلي موسوم | WORKING_TESTED | `api/ai/{blackmail,file-scan,analysis,...}`, `lib/ai/file-validate` | v343 + v346 |
| وكيل سيبراني + جنائية + استخبارات صادقة | WORKING_TESTED | `lib/ai/cyber-agent.ts`, `lib/blackmail/forensics.ts`, `lib/ai/intel-enrich.ts` | v350 99/99 |
| مرجع كمي للمسار الخارجي AI (FP/FN قبل/بعد) | BLOCKED | يحتاج ميزانية + مجموعة معتمدة من المالك | NOT RUN موثق |
| ملف حالة موحد (ادعاءات/أدلة/عدم يقين) | PARTIAL | القواعد الموحدة في نماذج JSON + مؤشرات عدم يقين في المحركات | بدون واجهة ملف-حالة موحدة (G4) |

## 3) الأدلة الرقمية
| القدرة | الحالة | الملفات | التحقق |
|---|---|---|---|
| تشفير AES-256-GCM بنسخة مفتاح + ترحيل تراثي بلا مساس البايتات | WORKING_TESTED | `lib/blackmail/evidence-crypto.ts` | v346 (ترحيل/تدوير/عبث) + استعادة بايت-ببايت |
| بصمة SHA-256 + نوع ملف متحقق (magic bytes) + حدود حجم | WORKING_TESTED | `lib/ai/file-validate.ts`, vault | v343/v346 |
| سلسلة حيازة + عهدة + زمن + تصدير (v3.5.0) | WORKING_TESTED | `lib/blackmail/forensics.ts` | v350 |
| سجل وصول/تصدير لكل حدث | WORKING_TESTED | `EvidenceCustodyEvent` | v350 |
| حجب معاينة نشطة (لا كود/روابط من المرفقات) | WORKING_TESTED | عرض ملفات عبر blob آمن + ترويسات تنزيل | v343 |
| تمييز «من الضحية/آلي/مؤكد بالمراجعة» | PARTIAL | مصدر الملف في القاعدة | بلا تمييز واجهة صريح لكل صف (G4) |

## 4) المختبر الأخلاقي المقيّد (G2 — هذه الدورة)
| القدرة | الحالة | الملفات | التحقق |
|---|---|---|---|
| إثبات ملكية TXT/well-known (تحدي ساعتين، تفويض 24س يُعاد فحصه لكل مهمة) | WORKING_TESTED | `lib/lab/lab.ts`, `api/lab/domain` | v360 حي + v343 |
| درع SSRF كامل: بروتوكول/منافذ/حجب خاصة+metadata/حل مزدوج ضد rebinding/توجيه يدوي متحقق | WORKING_TESTED | `lib/ai/ssrf.ts` | v360 وحدات + v343/v346 |
| قتل-مفتاح إداري + بوابة LAB_ACTIVE_SCAN الافتراضية المغلقة | WORKING_TESTED | `lab.ts` + `ssrf.ts` | v360 حي (503/503) |
| حصة موارد لكل نطاق 6/ساعة fail-closed (v3.6.0) | WORKING_TESTED | `requireDomainQuota` | v360 حي (6 ثم 429 عبر آيبيهات مختلفة) |
| فحص ترويسات بقواعد محلية موسومة + قراءة خبير بموافقة منفصلة | WORKING_TESTED | `api/lab/inspect` | v343 + تفتيش هذه الدورة |
| security.txt probe + سلسلة توجيه صادقة (v3.6.0) | WORKING_TESTED (كود) | `inspect` | مسار الرفض حي؛ المسار الناجح الخارجي NOT RUN (لا نطاق مصرح به في staging) |
| مسح نشط خارجي فعلي | BLOCKED | — | يتطلب LAB_ACTIVE_SCAN=1 بعد إثبات عزل الشبكة الصادر في نشر الإنتاج — وثيق بصدق |
| مراجعة كود ساكن مملوك + AI مراجع | WORKING_TESTED | `api/lab` (static review) | v343 |

## 5) الإدارة والفريق والجهات
| القدرة | الحالة | التحقق |
|---|---|---|
| دخول مالك سري (5 نقرات) + بوابة كلمة مرور خادمية + جلسات | WORKING_TESTED | v345 86 |
| فريق + MFA + دعوات targetUserId + إبطال | WORKING_TESTED | v345 |
| أدوار admin/moderator/authority مفصولة + كشف IP الموثق | WORKING_TESTED | v344/v345 |
| مرصد AI + أحداث المختبر + أعلام degraded صادقة (v3.5.1) | WORKING_TESTED | v351 |
| لوحة SOC موحدة (G3/v3.7.0) + مهام وإسناد + SLA | MISSING | مخطط G3 — غير مبني |
| سجل تدقيق append-only شامل | PARTIAL | `LabEvent` + أحداث المالك موجودة؛ سجل حوكمة موحد لكل الأفعال الحساسة = G5 |

## 6) العمليات والبنية
| القدرة | الحالة | التحقق |
|---|---|---|
| حدود مشتركة ذرية fail-closed + 429/503 صادقة | WORKING_TESTED | v344/v346 |
| نسخ احتياطي + استعادة بايت-ببايت + ترحيلات إضافية آمنة | WORKING_TESTED | استعادة CK1 + ترحيلات v3.4.6/3.5.1/3.6.0 |
| فصل بيئات + مفاتيح منفصلة | WORKING_TESTED | staging/scratch + deploy.env |
| مراقبة/مقاييس بلا PII | PARTIAL | `lib/ai/metrics.ts` (عدادات بلا نصوص)؛ uptime/latency خارجي = G5 |
| CI آلي (audit/secret-scan/E2E مجدولة) | MISSING | G5 — السكربتات موجودة لكن لا مسار CI |
| PostgreSQL / تعدد عمليات | BLOCKED (قرار) | SQLite أحادي كافٍ حالياً — أي ترحيل قرار مالك موثق (G5) |

## 7) الجاهزية (G6/v4.0.0)
| القدرة | الحالة |
|---|---|
| وثائق خصوصية عربية بسيطة + شكاوى واستئناف | PARTIAL (استئناف الحظر موجود؛ وثائق خصوصية منشورة = G6) |
| اختبارات استخدام متطوعين + إطلاق تجريبي مراقب | MISSING (G6) |
| مراجعة أمنية مستقلة | MISSING (G6 — مطلوبة قبل الاستخدام الواقعي) |
