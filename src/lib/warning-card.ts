/**
 * مولد بطاقات التحذير القابلة للمشاركة — In-App Risk Share Cards
 * ----------------------------------------------------------------
 * رسم Canvas خالص بلا أي اعتماديات خارجية: خطوط الصفحة نفسها (Cairo)،
 * شعار درعك الرسمي، نص عربي RTL بتشكيل المتصفح الأصلي — الناتج PNG
 * بدقة مضاعفة (2160×2700) جاهز للتحميل والمشاركة في أي تطبيق.
 *
 * لا تُختلق أي بيانات: كل ما يظهر على البطاقة يأتي من تقرير الفحص الفعلي.
 */

export interface WarningCardData {
  /** نوع العنصر بالعربية — رابط / رقم هاتف / رسالة */
  kindLabel: string;
  /** العنصر المفحوص كما أدخله المستخدم (رابط/رقم/نص الرسالة المختصر) */
  value: string;
  /** الحكم النهائي بالعربية — مثل «خطر» */
  verdictLabel: string;
  /** رمز الحكم — مثل 🚨 */
  verdictEmoji: string;
  /** لون الحكم hex — مثل #e5484d */
  hex: string;
  /** درجة الخطر 0-100 */
  score: number;
  /** أبرز أسباب الاشتباه (حتى 3) */
  reasons: string[];
  /** التوصية النهائية (سطر يُلَفّ تلقائياً) */
  advice?: string;
  /** وقت الفحص — الافتراضي الآن */
  scannedAt?: Date;
}

// ---------- ثوابت التصميم ----------
const W = 1080;
const H = 1350;
const PAD = 64;
const SCALE = 2;

const BG_TOP = "#121722";
const BG_BOTTOM = "#090b10";
const TEXT = "#f1f1f1";
const MUTED = "#9299a6";
const TRACK = "rgba(146,153,166,0.18)";
const TEAL = "#c9a34a"; // لون درعك الأساسي — الذهب الخامس في هوية BLACK & GOLD

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** لَفّ نص عربي بالكلمات حسب العرض المتاح */
function wrapWords(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.length && lines.join(" ").length < text.replace(/\s+/g, " ").length) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "…");
  }
  return lines;
}

/** لَفّ نص LTR (روابط/أرقام) بالأحرف — الروابط لا تحوي مسافات */
function wrapChars(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const ch of text) {
    if (ctx.measureText(line + ch).width <= maxWidth) {
      line += ch;
    } else {
      lines.push(line);
      line = ch;
      if (lines.length === maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && lines.join("").length < text.length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…";
  }
  return lines;
}

/** عائلة خط الصفحة نفسها (Cairo عبر next/font) — Canvas يقبله كما هو */
function fontOf(weight: number, size: number, mono = false): string {
  const fam = mono
    ? 'ui-monospace, SFMono-Regular, Menlo, monospace'
    : getComputedStyle(document.body).fontFamily || "Cairo, sans-serif";
  return `${weight} ${size}px ${fam}`;
}

function loadLogo(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.complete && img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = "/icons/icon-512.png";
  });
}

/**
 * توليد بطاقة التحذير — يعيد PNG كـ Blob جاهزاً للتحميل أو المشاركة.
 * يعمل في المتصفح فقط (يستخدم خطوط وخط الصفحة المحملة).
 */
export async function generateWarningCard(data: WarningCardData): Promise<Blob> {
  // اكتمال تحميل الخطوط أولاً حتى لا تُرسَم البطاقة بخط احتياطي
  try { await document.fonts.ready; } catch { /* المتصفح القديم يكمل بالاحتياطي */ }

  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("تعذر إنشاء لوحة الرسم");
  ctx.scale(SCALE, SCALE);

  const color = data.hex || "#e5484d";
  const date = data.scannedAt ?? new Date();

  // ---------- الخلفية ----------
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, BG_TOP);
  bg.addColorStop(1, BG_BOTTOM);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // توهج علوي خافت بلون الحكم
  const glow = ctx.createRadialGradient(W / 2, 260, 40, W / 2, 260, 520);
  glow.addColorStop(0, hexToRgba(color, 0.14));
  glow.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, 620);

  // شريط الحكم في الأعلى
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, 10);
  // إطار خارجي خافت
  ctx.strokeStyle = hexToRgba(color, 0.45);
  ctx.lineWidth = 3;
  roundRectPath(ctx, 8, 8, W - 16, H - 16, 28);
  ctx.stroke();

  // ---------- الترويسة: الشعار + اسم المنصة ----------
  const logo = await loadLogo();
  const logoSize = 76;
  const logoX = W - PAD - logoSize;
  const logoY = 56;
  if (logo) {
    ctx.save();
    roundRectPath(ctx, logoX, logoY, logoSize, logoSize, 18);
    ctx.clip();
    ctx.drawImage(logo, logoX, logoY, logoSize, logoSize);
    ctx.restore();
  } else {
    // احتياط: درع مرسوم يدوياً — لا يظهر إلا إذا فشل تحميل الأيقونة
    ctx.font = `${logoSize - 14}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText("🛡️", logoX + logoSize, logoY + 4);
  }
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = TEXT;
  ctx.font = fontOf(800, 40);
  ctx.fillText("درعك", logoX - 22, logoY + 38);
  ctx.fillStyle = MUTED;
  ctx.font = fontOf(400, 21);
  ctx.fillText("منصة الحماية المجتمعية من النصب والتصيّد", logoX - 22, logoY + 72);

  // خط فاصل
  ctx.strokeStyle = "rgba(159,181,175,0.16)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, 172);
  ctx.lineTo(W - PAD, 172);
  ctx.stroke();

  // ---------- الحكم النهائي ----------
  ctx.fillStyle = MUTED;
  ctx.font = fontOf(400, 26);
  ctx.fillText("الحكم النهائي", W - PAD, 222);

  ctx.fillStyle = color;
  ctx.font = fontOf(900, 88);
  ctx.fillText(`${data.verdictLabel} — احذر`, W - PAD, 318);

  // رمز الحكم على الطرف الأيسر بموازنة الحكم
  ctx.font = '96px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
  ctx.textAlign = "left";
  ctx.direction = "ltr";
  ctx.fillText(data.verdictEmoji, PAD + 4, 322);

  // ---------- درجة الخطر ----------
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.fillStyle = MUTED;
  ctx.font = fontOf(400, 26);
  ctx.fillText("درجة الخطر", W - PAD, 396);

  const scoreText = String(Math.max(0, Math.min(100, Math.round(data.score))));
  ctx.fillStyle = color;
  ctx.font = fontOf(900, 92);
  ctx.fillText(scoreText, W - PAD, 486);
  const scoreW = ctx.measureText(scoreText).width;
  ctx.fillStyle = MUTED;
  ctx.font = fontOf(700, 30);
  ctx.fillText("/100", W - PAD - scoreW - 10, 486);

  // شريط الدرجة — يمتلئ من اليمين (RTL)
  const barY = 514;
  const barH = 20;
  const barW = W - PAD * 2;
  ctx.fillStyle = TRACK;
  roundRectPath(ctx, PAD, barY, barW, barH, barH / 2);
  ctx.fill();
  const pct = Math.max(0, Math.min(100, data.score)) / 100;
  const fillW = Math.max(barH, barW * pct);
  const barFill = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
  barFill.addColorStop(0, hexToRgba(color, 0.75));
  barFill.addColorStop(1, color);
  ctx.fillStyle = barFill;
  roundRectPath(ctx, W - PAD - fillW, barY, fillW, barH, barH / 2);
  ctx.fill();

  // ---------- العنصر المفحوص ----------
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.fillStyle = MUTED;
  ctx.font = fontOf(400, 24);
  ctx.fillText(`العنصر المفحوص — ${data.kindLabel}`, W - PAD, 600);

  ctx.fillStyle = TEXT;
  ctx.font = fontOf(600, 28, true);
  // الروابط والأرقام: لَفّ بالأحرف واتجاه LTR — الرسائل النصية العربية: لَفّ بالكلمات واتجاه RTL
  const isTextValue = /\s/.test((data.value || "").trim());
  const wrapValue = isTextValue ? wrapWords : wrapChars;
  const valueLines = wrapValue(ctx, data.value || "—", W - PAD * 2, 2);
  if (isTextValue) {
    ctx.direction = "rtl";
    ctx.textAlign = "right";
    valueLines.forEach((l, i) => ctx.fillText(l, W - PAD, 642 + i * 40));
  } else {
    ctx.direction = "ltr";
    ctx.textAlign = "left";
    valueLines.forEach((l, i) => ctx.fillText(l, PAD, 642 + i * 40));
  }

  // ---------- أبرز الأسباب ----------
  const reasons = (data.reasons ?? []).filter(Boolean).slice(0, 3);
  let y = 726;
  if (reasons.length) {
    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillStyle = TEXT;
    ctx.font = fontOf(800, 30);
    ctx.fillText(`أبرز الأسباب (${reasons.length})`, W - PAD, y);
    y += 52;
    ctx.font = fontOf(400, 27);
    const reasonMaxW = W - PAD * 2 - 34;
    for (const r of reasons) {
      const lines = wrapWords(ctx, r, reasonMaxW, 2);
      // نقطة ملونة على الطرف الأيمن
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(W - PAD - 9, y - 10, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = TEXT;
      for (const l of lines) {
        ctx.fillText(l, W - PAD - 34, y);
        y += 40;
      }
      y += 14;
    }
  }

  // ---------- لوحة التوصية ----------
  if (data.advice && y < H - 300) {
    y = Math.max(y + 14, H - 392);
    const panelH = 190;
    const panelW = W - PAD * 2;
    ctx.fillStyle = hexToRgba(color, 0.09);
    roundRectPath(ctx, PAD, y, panelW, panelH, 20);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(color, 0.4);
    ctx.lineWidth = 2;
    roundRectPath(ctx, PAD, y, panelW, panelH, 20);
    ctx.stroke();

    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillStyle = TEAL;
    ctx.font = fontOf(800, 26);
    ctx.fillText("💡 ماذا تفعل الآن؟", W - PAD - 26, y + 46);
    ctx.fillStyle = TEXT;
    ctx.font = fontOf(400, 25);
    const adviceLines = wrapWords(ctx, data.advice, panelW - 52, 3);
    adviceLines.forEach((l, i) => ctx.fillText(l, W - PAD - 26, y + 88 + i * 38));
    y += panelH;
  }

  // ---------- التذييل ----------
  ctx.strokeStyle = "rgba(159,181,175,0.16)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, H - 128);
  ctx.lineTo(W - PAD, H - 128);
  ctx.stroke();

  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.fillStyle = TEAL;
  ctx.font = fontOf(700, 24);
  ctx.fillText("فحص آلي بواسطة منصة درعك 🛡️", W - PAD, H - 84);
  ctx.fillStyle = MUTED;
  ctx.font = fontOf(400, 21);
  ctx.fillText("التحذير نتيجة فحص لحظي — وليس ضماناً مطلقاً", W - PAD, H - 48);

  ctx.textAlign = "left";
  ctx.direction = "ltr";
  try {
    const dateText = `فُحص بتاريخ ${new Intl.DateTimeFormat("ar", { dateStyle: "medium" }).format(date)}`;
    ctx.fillText(dateText, PAD, H - 60);
  } catch { /* بلا تاريخ عند عدم توفر التنسيق */ }

  // ---------- التصدير ----------
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("فشل تصدير الصورة"))), "image/png", 0.95);
  });
  return blob;
}
