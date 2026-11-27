import {
  BookOpen,
  KeyRound,
  Landmark,
  Link2Off,
  Megaphone,
  RefreshCcw,
  ShieldCheck,
} from "lucide-react";

const TIPS = [
  {
    icon: KeyRound,
    title: "رمز التحقق سرّك المطلق",
    text: "لا جهة بنكية أو حكومية تطلب رمز OTP عبر مكالمة أو رسالة. من يطلبه منك = نصّاب، حتى لو عرف اسمك ورقمك.",
  },
  {
    icon: Link2Off,
    title: "افحص الرابط قبل النقر",
    text: "مرّر على الرابط لترى وجهته الحقيقية، واحذر النطاقات التي تشبه المواقع الرسمية بحرف واحد مختلف أو امتداد غريب مثل .tk و .xyz.",
  },
  {
    icon: Landmark,
    title: "الجهات لا تستعجل بياناتك",
    text: "«حسابك سيُوقف خلال 24 ساعة» أسلوب ضغط كلاسيكي. تواصل مع الجهة عبر رقمها الرسمي المكتوب على موقعها — لا عبر الرسالة نفسها.",
  },
  {
    icon: RefreshCcw,
    title: "حدّث كلمات مرورك باستمرار",
    text: "استخدم كلمة مرور مختلفة لكل خدمة، وغيّرها فوراً إذا شككت برسالة ما، وفعّل التحقق بخطوتين في الحسابات المهمة.",
  },
  {
    icon: ShieldCheck,
    title: "لا تدفع رسوماً مقدماً",
    text: "«رسوم جمركية» أو «رسوم استرداد» بمبالغ صغيرة مجرد وسيلة لسحب بيانات بطاقتك ثم تفريغها. الشحنات الحقيقية تُدفع داخل التطبيق الرسمي.",
  },
  {
    icon: Megaphone,
    title: "أبلغ وحذّر من حولك",
    text: "كل بلاغ هنا يحمي آلاف المستخدمين. شارك التحذير مع أهلك — خاصة كبار السن، فهم الفئة الأكثر استهدافاً.",
  },
];

export function AwarenessSection() {
  return (
    <section id="tips" className="mx-auto w-full max-w-3xl scroll-mt-24 px-4">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-primary/12 shadow-[0_0_30px_-10px] shadow-primary/50 ring-1 ring-primary/30">
          <BookOpen className="size-6 text-primary" aria-hidden />
        </span>
        <h2 className="text-2xl font-extrabold text-foreground sm:text-3xl">درعك المعرفي</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          ست قواعد ذهبية تجعل منك منيعاً أمام الانتحال وسرقة البيانات
        </p>
      </div>

      {/* قائمة عمودية بفواصل شعرية — صفر بطاقات وصفر شبكات */}
      <div className="rounded-2xl border border-border/70 bg-card/60 px-4 sm:px-5">
        {TIPS.map((tip, i) => (
          <article
            key={tip.title}
            className={`py-5 ${i > 0 ? "border-t border-border/50" : ""}`}
          >
            <div className="flex items-start gap-3.5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-primary/25">
                <tip.icon className="size-5 text-primary" aria-hidden />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-foreground">{tip.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{tip.text}</p>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
