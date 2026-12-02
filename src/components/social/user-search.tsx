"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BadgeCheck,
  ExternalLink,
  Info,
  Loader2,
  MessageSquareText,
  Search,
  UserSearch as UserSearchIcon,
} from "lucide-react";
import {
  PLATFORM_META,
  officialProfileUrl,
  type SocialPlatform,
  type VerifiedAccountPublic,
} from "@/lib/social-verification";
import "./message-analyzer.css";
import "./user-search.css";

/**
 * «البحث عن حساب» — من كود المستخدم المرسل (صفحة البحث عن الحساب):
 *  - حقل إدخال يُركَّز تلقائياً عند تحميل الصفحة (searchInput.focus)
 *  - تأخير بحث قصير (800ms في الأصل → 600ms debounce هنا)
 *  - وُجد الحساب → بطاقة user-card (صورة حقيقية مستضافة محلياً، اسم، معرّف، إحصاءات)
 *  - لم يوجد → «❌ لم يتم العثور على حساب باسم ...»
 *
 * الفرق عن الكود الأصلي:
 *  - القائمة الحقيقية من قاعدة بيانات درعك (VerifiedAccount) عبر
 *    GET /api/verified-accounts بدل مصفوفة وهمية داخل الكود
 *  - إحصاءات البطاقة بيانات حقيقية (المنصة، المصدر، تاريخ الإدراج) بدل
 *    أعداد متابعين وهمية — درعك لا يخترع أرقاماً
 *  - تحويل القالب الحرفي (innerHTML + template literals) إلى React آمن
 */

/** توحيد الإدخال: إزالة @ والزائد وتحويل لحروف صغيرة */
function normalize(v: string): string {
  return v.trim().replace(/^@+/, "").toLowerCase();
}

/** أسماء سريعة للتجربة — من الحسابات المسجلة فعلاً في القاعدة */
const TRY_CHIPS = ["nasa", "cristiano", "netflix", "nike", "mrbeast", "natgeo", "google"];

/**
 * صورة الحساب الرمزية الحقيقية — ميزة «إظهار الصور» من الكود الأصلي (img 80px).
 * الأولوية:
 *  1. صورة مستضافة محلياً في /avatars (حمّلناها مسبقاً عبر unavatar للـ 14 حساباً)
 *  2. unavatar.io وقت التشغيل (للحسابات الجديدة غير إنستقرام — إنستقرام أصبح مدفوعاً EPRO)
 *  3. إيموجي المنصة — احتياط دائم عند فشل الجلب
 */
function avatarUrl(platform: SocialPlatform, username: string): string {
  return `https://unavatar.io/${platform}/${encodeURIComponent(username)}?fallback=false`;
}

function AccountCard({ account }: { account: VerifiedAccountPublic }) {
  const meta = PLATFORM_META[account.platform as SocialPlatform];
  // مراحل الصورة الرمزية: 0 محلي → 1 unavatar (لغير إنستقرام) → 2 إيموجي المنصة
  const [avatarStage, setAvatarStage] = useState(0);
  const runtimeAvatar: string | undefined =
    account.platform !== "instagram"
      ? avatarUrl(account.platform as SocialPlatform, account.username)
      : undefined;
  const added = account.createdAt
    ? new Date(account.createdAt).toLocaleDateString("ar")
    : "—";

  return (
    <div className="user-card success">
      <span className="user-avatar">
        <span className="user-avatar-fallback" aria-hidden>
          {meta.emoji}
        </span>
        {avatarStage < 2 && (
          <img
            src={
              avatarStage === 0
                ? `/avatars/${account.platform}/${account.username}.jpg`
                : runtimeAvatar
            }
            alt={`صورة الحساب ${account.displayName ?? account.username}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="user-avatar-img"
            onError={() =>
              setAvatarStage((s) => (s === 0 && runtimeAvatar ? 1 : 2))
            }
          />
        )}
      </span>

      <div className="user-info">
        <p className="user-name">{account.displayName ?? account.username}</p>
        <p className="user-handle">@{account.username}</p>

        <div className="user-stats">
          <div className="stat-item">
            <span className="stat-label">المنصة</span>
            <span className="stat-value">
              {meta.emoji} {meta.label}
            </span>
          </div>
          <div className="stat-item">
            <span className="stat-label">المصدر</span>
            <span className="stat-value">{account.source}</span>
          </div>
          <div className="stat-item">
            <span className="stat-label">مُدرج في القاعدة</span>
            <span className="stat-value">{added}</span>
          </div>
        </div>
      </div>

      <span className="verified-badge shrink-0">
        <BadgeCheck className="size-3.5" aria-hidden />
        ✓ مُدرج كمرجع في دليل درعك
      </span>
    </div>
  );
}

export function UserSearchSection() {
  const [raw, setRaw] = useState("");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // تركيز حقل الإدخال عند تحميل الصفحة — من الكود الأصلي
  // مع preventScroll حتى لا تقفز الصفحة للقسم تلقائياً عند الفتح
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // تأخير البحث — بديل مؤقت setTimeout(800) في الكود الأصلي
  useEffect(() => {
    const t = setTimeout(() => setQuery(normalize(raw)), 600);
    return () => clearTimeout(t);
  }, [raw]);

  const { data, isLoading, isError, refetch } = useQuery<{
    accounts: VerifiedAccountPublic[];
    total: number;
    verifiedDatabaseAvailable: boolean;
    directoryOnly: boolean;
    note: string;
  }>({
    queryKey: ["verified-accounts"],
    queryFn: async () => {
      const res = await fetch("/api/verified-accounts");
      if (!res.ok) throw new Error("تعذر جلب دليل الحسابات");
      return res.json();
    },
    staleTime: 60_000,
  });

  const { exact, fuzzy } = useMemo(() => {
    const accounts = data?.accounts ?? [];
    if (!query) return { exact: [], fuzzy: [] };
    const exact = accounts.filter((a) => a.username.toLowerCase() === query);
    if (exact.length > 0) return { exact, fuzzy: [] };
    const fuzzy = accounts
      .filter(
        (a) =>
          a.username.toLowerCase().includes(query) ||
          (a.displayName ?? "").toLowerCase().includes(query)
      )
      .slice(0, 6);
    return { exact: [], fuzzy };
  }, [data, query]);

  const typing = raw.trim().length > 0 && normalize(raw) !== query;
  const hasQuery = query.length > 0;
  const foundAny = exact.length > 0 || fuzzy.length > 0;

  return (
    <section id="accounts" className="mx-auto w-full max-w-4xl scroll-mt-24 px-4">
      {/* الترويسة */}
      <div className="mb-5 text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/15 ring-1 ring-primary/30">
          <UserSearchIcon className="size-7 text-primary" aria-hidden />
        </span>
        <h2 className="mt-3 text-2xl font-black text-foreground sm:text-3xl">
          البحث في دليل الحسابات
        </h2>
        <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          وصلك اسم حساب يدّعي أنه رسمي؟ اكتبه هنا — إن كان ضمن قاعدة الحسابات
          المُدرجة في دليل درعك ستظهر بطاقته، وإلا فستحصل على
          تنبيه للتحقق من المنصة. الإدراج في الدليل لا يعني التوثيق المباشر.
        </p>
      </div>

      {/* بطاقة الإدخال */}
      <div className="rounded-xl border border-border bg-card p-4 sm:p-6">
        <label htmlFor="account-search-input" className="sr-only">
          ابحث باسم الحساب
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute start-3.5 top-1/2 size-4.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            ref={inputRef}
            id="account-search-input"
            type="text"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="اكتب اسم الحساب أو @معرّفه… مثال: cristiano"
            dir="ltr"
            className="h-12 w-full rounded-xl border border-border bg-background/60 text-start text-sm font-bold text-foreground outline-none transition-colors placeholder:font-normal placeholder:text-muted-foreground focus:border-primary/50 ps-11 pe-4"
            autoComplete="off"
            spellCheck={false}
          />
        </div>

        {/* شرائح تجربة سريعة — من الحسابات المسجلة فعلاً */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-muted-foreground">جرّب:</span>
          {TRY_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setRaw(chip)}
              className="rounded-full border border-primary/30 bg-primary/10 px-3 py-0.5 text-xs font-bold text-primary transition-colors hover:bg-primary/20"
            >
              @{chip}
            </button>
          ))}
        </div>
      </div>

      {/* منطقة النتائج — resultContainer في الكود الأصلي */}
      <div className="mt-4" aria-live="polite">
        {/* أول تحميل لقائمة الحسابات */}
        {isError && (
          <div role="alert" className="rounded-lg border border-amber-500/30 p-4 text-sm text-amber-400">
            <p>تعذر تحميل دليل الحسابات؛ لا يمكن الجزم بحالة الحساب.</p>
            <button type="button" onClick={() => void refetch()} className="mt-2 rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-bold">إعادة المحاولة</button>
          </div>
        )}
        {!isError && data?.directoryOnly && (
          <p role="status" className="mb-3 rounded-lg border border-amber-500/30 p-3 text-xs leading-relaxed text-amber-300">
            دليل الحسابات المرجعي متاح، لكن قاعدة الحسابات الداخلية غير متاحة مؤقتاً. لا يمكن إثبات توثيق أي حساب من هذه النتائج.
          </p>
        )}
        {isLoading && (
          <div className="flex items-center justify-center gap-2 py-6 text-sm font-bold text-primary">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            جاري تحميل دليل الحسابات...
          </div>
        )}

        {/* تأخير البحث الجاري — «جاري التحقق من المصدر...» بنفس روح الأصل */}
        {!isLoading && !isError && typing && (
          <div className="flex items-center justify-center gap-2 py-6 text-sm font-bold text-primary">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            جاري البحث في القاعدة...
          </div>
        )}

        {/* نتيجة: تطابق تام */}
        {!isLoading && !isError && !typing && exact.length > 0 && (
          <div className="space-y-3">
            {exact.map((a) => (
              <AccountCard key={`${a.platform}-${a.username}`} account={a} />
            ))}
            <ProfileLinkRow account={exact[0]} />
          </div>
        )}

        {/* نتيجة: تطابق جزئي — هل تقصد؟ */}
        {!isLoading && !isError && !typing && exact.length === 0 && fuzzy.length > 0 && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-foreground">
              🔎 لم نجد تطابقاً تاماً باسم «@{query}» — هل تقصد أحد هذه؟
            </p>
            {fuzzy.map((a) => (
              <AccountCard key={`${a.platform}-${a.username}`} account={a} />
            ))}
          </div>
        )}

        {/* رسالة عدم العثور — من الكود الأصلي مع تعليل حقيقي */}
        {!isLoading && !isError && !typing && hasQuery && !foundAny && (
          <div className="no-result">
            <p className="no-result-title">
              لم نجد حساباً في الدليل بالاسم «
              <span dir="ltr" className="inline-block font-extrabold">
                @{query}
              </span>
              »
            </p>
            <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-start">
              <p className="flex items-start gap-2 text-xs font-bold leading-relaxed text-amber-400">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                عدم وجوده في قاعدة درعك لا يعني بالضرورة أن الحساب غير موجود —
                قد يكون حقيقياً وغير مُدرج بعد، وقد يكون انتحالاً. تحرَّ الشارة
                الزرقاء داخل التطبيق الرسمي نفسه قبل أي تعامل.
              </p>
              <a
                href="#social-verify"
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-extrabold text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary"
              >
                <MessageSquareText className="size-3.5" aria-hidden />
                أو الصق رسالة تحتوي هذا الحساب في «فاحص الحسابات الرسمية»
              </a>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              جرّب تهجئة أخرى — أو جرّب أحد الحسابات المرجعية أعلاه.
            </p>
          </div>
        )}

        {/* الحالة الفارغة */}
        {!isLoading && !isError && !typing && !hasQuery && (
          <p className="py-4 text-center text-sm text-muted-foreground">
            اكتب اسم حساب في الحقل أعلاه — القاعدة تضم{" "}
            <span className="font-extrabold text-foreground">
              {data?.total ?? "…"}
            </span>{" "}
            حساباً مرجعياً؛ إدراج الحساب لا يعني توثيقه أو ضمان سلامته.
          </p>
        )}
      </div>
    </section>
  );
}

/** رابط زيارة الملف الرسمي — للحسابات المسجلة (كلها حقيقية ومعروفة) */
function ProfileLinkRow({ account }: { account: VerifiedAccountPublic }) {
  const href = officialProfileUrl(account.platform as SocialPlatform, account.username);
  const meta = PLATFORM_META[account.platform as SocialPlatform];
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-card/70 px-4 py-2.5 text-xs font-bold text-primary/80 underline decoration-primary/30 underline-offset-2 transition-colors hover:text-primary"
    >
      <ExternalLink className="size-3.5" aria-hidden />
      فتح الملف على {meta.label} @{account.username}
    </a>
  );
}
