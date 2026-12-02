import { CyberShieldLogo } from "@/components/shield-logo";
import Link from "next/link";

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
              درعك — منصة مساندة ضحايا الابتزاز والتهديد الإلكتروني
            </p>
            <p className="mx-auto mt-1.5 max-w-xl leading-relaxed">
              المساندة والإرشاد وحفظ الأدلة داخل المنصة. درعك ليس جهة طوارئ رسمية.
              لا تشارك رمز التحقق أو بياناتك البنكية مع أي جهة مهما ادّعت.
            </p>
          </div>
          <nav aria-label="معلومات المنصة" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <Link href="/about" className="hover:text-primary">عن درعك</Link>
            <Link href="/privacy" className="hover:text-primary">سياسة الخصوصية</Link>
            <a href="mailto:alfkhmdaby@gmail.com" className="hover:text-primary">تواصل معنا</a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
