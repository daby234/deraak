import { Providers } from "@/components/providers";
import { AuthProvider } from "@/components/auth/auth-provider";
import { AppShell } from "@/components/shell/app-shell";
import { SectionView } from "@/components/shell/section-view";
import { AssistantSection } from "@/components/assistant/assistant-section";
import { TrackSection, VaultSection, ToolsLanding } from "@/components/shell/secondary-views";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { SettingsView } from "@/components/settings/settings-view";
import { CheckerTabs } from "@/components/scanner/checker-tabs";
import { AdvancedScanSection } from "@/components/scanner/advanced-scan";
import { SocialVerifySection } from "@/components/social/social-verify";
import { UserSearchSection } from "@/components/social/user-search";
import { ReportsSection } from "@/components/reports/reports-section";
import { VerificationAdmin } from "@/components/admin/verification-admin";
import { PlatformHealth } from "@/components/admin/platform-health";
import { StatsSection } from "@/components/stats/stats-section";
import { AwarenessSection } from "@/components/awareness/awareness-section";
import { BlackmailSection } from "@/components/blackmail/blackmail-section";
import { BlackmailAdminPanel } from "@/components/blackmail/blackmail-admin";
import { CyberAiSection } from "@/components/ai/cyber-ai-section";
import { AuthView } from "@/components/auth/auth-view";
import { SecurityAdminView } from "@/components/admin/security-admin";

/**
 * منصة درعك (CYBER GUARD) — صفحة واحدة متعددة المشاهد يحكمها AppShell:
 * شريط علوي + محتوى عمودي واحد + شريط تنقل سفلي عائم.
 * كل الأقسام مركّبة دائماً والتنقل يبدّل الإظهار فقط — صفر تغيير في أي منطق قائم.
 * الترتيب يعكس التحول: الخدمة الأساسية (المساعد) أولًا ثم المتابعة والخزانة
 * والأدوات والتوعية، والأقسام الإدارية المخفية في نهاية الوثيقة.
 */
export default function Home() {
  return (
    <Providers>
      <AuthProvider>
        <AppShell>
        {/* الرئيسية — العرض الأساسي لمساندة ضحايا الابتزاز */}
        <SectionView view="dashboard" anchorId="top">
          <DashboardView />
        </SectionView>

        {/* أحتاج مساعدة الآن — مساعد درعك المحادثي (الخدمة الأساسية) */}
        <SectionView view="help">
          <AssistantSection />
        </SectionView>

        {/* متابعة بلاغك — بالمرجع ورمز التتبع */}
        <SectionView view="track">
          <TrackSection />
        </SectionView>

        {/* خزانة الأدلة — بمفتاح جهاز المستخدم */}
        <SectionView view="vault">
          <VaultSection />
        </SectionView>

        {/* أدوات الحماية — أرضية التوجيه للأدوات الثانوية */}
        <SectionView view="tools">
          <ToolsLanding />
        </SectionView>

        {/* الفحص السريع */}
        <SectionView view="check">
          <CheckerTabs />
        </SectionView>

        {/* الفحص الشامل للروابط */}
        <SectionView view="advanced">
          <AdvancedScanSection />
        </SectionView>

        {/* فاحص الحسابات الرسمية — محرك أوسرة وورم */}
        <SectionView view="social-verify">
          <SocialVerifySection />
        </SectionView>

        {/* البحث عن حساب رسمي — قاعدة التوثيق */}
        <SectionView view="accounts">
          <UserSearchSection />
        </SectionView>

        {/* البلاغات المجتمعية */}
        <SectionView view="reports">
          <ReportsSection />
        </SectionView>

        {/* مركز العمليات — الإحصائيات */}
        <SectionView view="stats">
          <StatsSection />
        </SectionView>

        {/* التوعية الرقمية */}
        <SectionView view="tips">
          <AwarenessSection />
        </SectionView>

        {/* مركز التقديم التقليدي — المسار الكلاسيكي المحفوظ بروابطه القديمة */}
        <SectionView view="blackmail">
          <BlackmailSection />
        </SectionView>

        {/* CYBER AI — لوحة الذكاء الاصطناعي */}
        <SectionView view="ai">
          <CyberAiSection />
        </SectionView>

        {/* لوحة إدارة التوثيق — للمشرفين بجلتهم الخادمية (الرؤية من /api/me/role) */}
        <SectionView view="admin">
          <VerificationAdmin />
        </SectionView>

        {/* صحة النظام والإحصاءات المجهولة — ضمن لوحة الإدارة نفسها */}
        <SectionView view="admin">
          <PlatformHealth />
        </SectionView>

        {/* لوحة بلاغات الابتزاز — وحدة إدارية خاصة بجلتهم الخادمية (الرؤية من الخادم) */}
        <SectionView view="abuse-admin">
          <BlackmailAdminPanel />
        </SectionView>

        {/* لوحة الأمن والإشراف v3.3 — محمية بالأدوار خادمياً (admin/moderator) */}
        <SectionView view="security-admin">
          <SecurityAdminView />
        </SectionView>

        {/* الدخول والحساب — اختياري كلياً: دخول/تسجيل/استعادة/اعتذار */}
        <SectionView view="auth">
          <AuthView />
        </SectionView>

        {/* الإعدادات والملف الشخصي */}
        <SectionView view="settings">
          <SettingsView />
        </SectionView>
        </AppShell>
      </AuthProvider>
    </Providers>
  );
}
