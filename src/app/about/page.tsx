import type { Metadata } from "next";
import Link from "next/link";
import { PublicSiteLayout } from "@/components/public/public-site-layout";

export const metadata: Metadata = {
  title: "عن DERAAK | درعك — مساندة ضد الابتزاز والتهديد الإلكتروني",
  description: "التعريف الرسمي بمنصة درعك DERAAK، وخدمات المساندة الرقمية، وطريقة التواصل وسياسة الخصوصية.",
  alternates: { canonical: "https://deraak-production.up.railway.app/about" },
};

const services = [
  {
    title: "مساعد إرشادي",
    description: "خطوات عملية أولية للتعامل مع الابتزاز أو التهديد، مع التركيز على السلامة وتقليل الضرر.",
  },
  {
    title: "تجهيز البلاغ ومتابعته",
    description: "تنظيم تفاصيل الحالة ومتابعتها داخل المنصة بحسب الأدوات والصلاحيات المتاحة.",
  },
  {
    title: "العناية بالأدلة الرقمية",
    description: "إرشادات وأدوات لحفظ المعلومات والأدلة الرقمية ومراجعتها بطريقة أكثر أمانًا.",
  },
];

export default function AboutPage() {
  return (
    <PublicSiteLayout>
      <div className="max-w-3xl">
        <p className="mb-4 inline-flex rounded-full border border-[#00D4D8]/35 bg-[#00D4D8]/10 px-4 py-2 text-sm font-bold text-[#00D4D8]">
          مساندة رقمية بخصوصية ومسؤولية
        </p>
        <h1 className="text-4xl font-black leading-[1.4] tracking-tight text-white sm:text-5xl">
          درعك <span className="text-[#00D4D8]" dir="ltr">DERAAK</span>
        </h1>
        <p className="mt-5 text-lg leading-9 text-slate-300">
          درعك منصة رقمية عربية تهدف إلى مساندة الأشخاص الذين يتعرضون للابتزاز والتهديد الإلكتروني.
          تساعدك على فهم الخيارات الآمنة وتنظيم المعلومات والتعامل مع الموقف دون لوم أو وعود غير واقعية.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/" className="rounded-2xl bg-[#00D4D8] px-6 py-3 font-extrabold text-[#050B18] transition-opacity hover:opacity-90">
            الدخول إلى درعك
          </Link>
          <Link href="/privacy" className="rounded-2xl border border-white/20 px-6 py-3 font-bold text-white hover:border-[#00D4D8]/70">
            قراءة سياسة الخصوصية
          </Link>
        </div>
      </div>

      <section aria-labelledby="services-title" className="mt-16">
        <h2 id="services-title" className="text-2xl font-extrabold text-white">ما الذي تقدمه المنصة؟</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {services.map((service) => (
            <article key={service.title} className="rounded-3xl border border-[#00D4D8]/15 bg-[#0D192B] p-6">
              <h3 className="text-lg font-extrabold text-[#00D4D8]">{service.title}</h3>
              <p className="mt-3 text-sm leading-7 text-slate-300">{service.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="mt-12 rounded-3xl border border-white/10 bg-[#0D192B] p-6 sm:p-8" aria-labelledby="safety-title">
        <h2 id="safety-title" className="text-xl font-extrabold text-white">الأمان أولًا</h2>
        <p className="mt-3 leading-8 text-slate-300">
          لا ترسل كلمات المرور أو رموز التحقق لأي شخص. إذا كان هناك خطر مباشر عليك، تواصل فورًا مع
          جهة طوارئ أو شخص موثوق في منطقتك. درعك ليس جهة إنفاذ قانون ولا يضمن إزالة محتوى
          من الإنترنت أو اتخاذ إجراءات قانونية نيابة عنك.
        </p>
      </section>

      <section className="mt-12 max-w-3xl" aria-labelledby="contact-title">
        <h2 id="contact-title" className="text-xl font-extrabold text-white">الشفافية والتواصل</h2>
        <p className="mt-3 leading-8 text-slate-300">
          استخدام خدمات المنصة يتطلب إنشاء حساب أو تسجيل الدخول، لكن هذه الصفحة
          وصفحة <Link href="/privacy" className="font-bold text-[#00D4D8] underline underline-offset-4">سياسة الخصوصية</Link> متاحتان دون حساب.
          للاستفسارات المتعلقة بالخصوصية أو المساندة، تواصل عبر{" "}
          <a href="mailto:alfkhmdaby@gmail.com" dir="ltr" className="font-bold text-[#00D4D8] underline underline-offset-4">
            alfkhmdaby@gmail.com
          </a>.
        </p>
      </section>
    </PublicSiteLayout>
  );
}
