# ARCHITECTURE — v3.5.0 (GATE 1: الذكاء السيبراني الاحترافي)

تُكمل بنية v3.4.6 (بوابة الموافقة، التنقية، التشفير، الحدود المشتركة) — لا استبدال ولا تجاوز لها.

## 1) الوكيل السيبراني الدفاعي

```
المستخدم (حوار محلي في المكوّن — لا تخزين خادمي)
   │ POST /api/ai/cyber-agent {messages[], consent, engine}
   ▼
checkAiRateShared("agent") ── خلايا مشتركة + ميزانية يومية (v3.4.3/v3.4.6)
   ▼
src/lib/ai/cyber-agent.ts
   ├─ classifyLocal: معجم عربي متعدد اللهجات (فصحى/خليجي/مصري/مغربي) → 7 فئات + ثقة نوعية
   ├─ extractIocs: url/domain/email/phone/hash — الأرقام مقنّعة، الروابط تُطبَّع
   │   (النطاق + مسار مقصوص، الاستعلام/الرموز تُسقط — لا رمز جلسة ضحية في أي مخرج)
   ├─ RECOMMENDED[type]: خطوات سلامة مرتبة (لا دفع، حفظ أدلة، تأمين، إبلاغ رسمي)
   ├─ nextQuestion: سؤال واحد بالدور — سؤال الحالة أولاً ثم عامة بالتناوب، توقف عند 6 أدوار
   └─ consent=true → chatJsonE ببرومبت نظام مقسّى ضد الحقن (النص بيانات حصراً)
        + تحقق مخططي صارم: أي رد خارج (type/confidence/urgency المسموحة) يُسقط كلياً
        ويُستبدل بالمحلي الصادق — فشل المزود = external-failed metric + محلي
```

**الحدود الأخلاقية المعمرة بالكود:** لا استهداف أشخاص، لا اتصال بالمُبتزّ، لا تنفيذ أوامر، لا إثبات وقائع من مخرجات النموذج (كل استنتاج مبدئي موسوم)، الوقائع من نص المستخدم حصراً.

## 2) الجنائية الرقمية — خزنة الأدلة

```
رفع (v3.4.6: تشفير AES-256-GCM + magic bytes)
   └─ v3.5.0: computeSha256(الأصل) + extractSafeMetadata (ترويسة حصراً)
        → أعمدة EvidenceFile.sha256 / metaJson + حدث EvidenceCustodyEvent(intake)
GET  /evidence/[id]           → فك بعد التخويل + custody(view)
GET  /evidence/[id]/forensics → بصمة + ميتاداتا + عهدة + زمن + حالة OCR الصادقة
POST /blackmail/timeline      → حدث صاحب الخزانة (ادعاء غير موثق) أو مرتبط بدليل (موثق)
POST /evidence/[id]/export    → victim-summary (معرفات مقنّعة، دائماً متاح)
                              → handoff (موافقة صريحة + سبب ≥10 + custody export-handoff)
DELETE /evidence/[id]         → custody(delete) قبل الزوال — التدقيق يبقى بعد الصف
```

**حدود موثقة:** البصمة سلامة المادة لا أصالة المصدر؛ الميتاداتا قابلة للنزع/التزوير (تحذير مدمج في كل عرض)؛ أدلة ما قبل v3.5.0 بلا بصمة تُعرض «غير محسوب وقت الاستلام» ولا تُخترع لها؛ OCR المحلي غير متوفر في بيئة النشر — القراءة البصرية عبر مسار الرؤية الخارجي بموافقة حصراً؛ التصدير استجابة للمالك حصراً — لا إحالة تلقائية لأي جهة.

## 3) الإثراء الاستخباري

```
sanitizeForEnrichment: url→domain حصراً · phone/message/email → منع مطلق
                        ip → v4 أو IPv6 بفوارز فعالة (سلسلة أرقام ليست عنواناً)
enrichIndicator: بلا مزود مهيأ → unavailable (لا آمن ولا خبيث أبداً)
                 مزود مهيأ بلا موافقة → skipped-consent (لا إرسال)
                 استعلام فاشل → not-checked «غير مُتحقق»
                 نجاح → verdict + provider + observedAt + source
ذاكرة عامة: Map ≤500، TTL لكل مزود (VT 30د/APDB 60د)، مفاتيح provider:kind:indicator
             — بلا ربط مستخدم وبلا محتوى استعلام
```

المزودون المهيأون حالياً: **ولا واحد** (VIRUSTOTAL_API_KEY / ABUSEIPDB_API_KEY غائبان) — الحالة المعلنة في كل رد: unavailable مع سبب ومسار التهيئة. شيفرة الاستعلام مكتوبة ومستعدة (مضيف API ثابت، مهلة 8 ثوان، مفتاح من البيئة حصراً) ولا تُنفذ بلا مفاتيح.

## 4) تدفق البيانات والخصوصية

| البيان | المكان | الاحتفاظ | الوصول |
|---|---|---|---|
| حوار الوكيل | **لا شيء خادمياً** — حالة المكوّن فقط | ينزول بتحديث الصفحة | صاحبه حصراً |
| شجرة IOC | استجابة الحصر — غير مخزنة | — | — |
| sha256 + metaJson | EvidenceFile | مع الدليل | مفتاح الخزانة |
| سلسلة العهدة | EvidenceCustodyEvent | دائم (تدقيق) | مفتاح الخزانة |
| الخط الزمني | ForensicTimelineEvent | دائم | مفتاح الخزانة |
| تصدير | استجابة فقط — بلا تخزين | — | صاحب المفتاح |
| إثراء مؤشر | ذاكرة العملية (TTL) | ≤30 دقيقة | لا أحد — بلا ربط |

## 5) الوحدات الجديدة/المعدلة

| ملف | الدور |
|---|---|
| `src/lib/ai/cyber-agent.ts` (جديد) | التصنيف + IOC + الخط المنظم + الإثراء المقيد |
| `src/lib/blackmail/forensics.ts` (جديد) | البصمة + الميتاداتا + العهدة + تنقية التصدير |
| `src/lib/ai/intel-enrich.ts` (جديد) | التعقيم + المزودون الصادقون + الذاكرة العامة |
| `src/app/api/ai/cyber-agent/route.ts` (جديد) | المسار — حد agent مشترك |
| `src/app/api/blackmail/evidence/[id]/forensics/route.ts` (جديد) | الملف الجنائي |
| `src/app/api/blackmail/timeline/route.ts` (جديد) | الخط الزمني GET/POST |
| `src/app/api/blackmail/evidence/[id]/export/route.ts` (جديد) | التصديران بموافقة |
| `prisma/migrations/20261124140000_forensics_v350` (جديد) | إضافي بالكامل |
| evidence routes + threat-intel route (معدلة) | ربط العهدة + كتلة الإثراء |
| `cyber-agent.tsx` + `cyber-ai-section` + `ai-dashboard` + `blackmail-vault` + `ai-threat-intel` (معدلة) | واجهات RTL بلا تغيير الهوية |
