import { CyberShieldLogo } from "@/components/shield-logo";

export function SiteFooter() {
  return (
    <footer className="mt-auto bg-background/60">
      <div className="gold-hairline" aria-hidden />
      <div className="mx-auto max-w-6xl px-4 py-7">
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/30">
            <CyberShieldLogo className="size-7" />
          </span>
          <div className="text-sm text-muted-foreground">
            <p className="font-semibold text-foreground/85">
              درعك — أداة توعوية لفحص الروابط والأرقام ورسائل النصب
            </p>
            <p className="mx-auto mt-1.5 max-w-xl leading-relaxed">
              النتائج مبنية على تحليل مؤشرات وبلاغات مجتمعية ولا تغني عن الحذر الشخصي.
              لا تشارك رمز التحقق أو بياناتك البنكية مع أي جهة مهما ادّعت.
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
