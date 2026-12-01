"use client";

/**
 * خزانة الأدلة الرقمية — خاصة بجهاز صاحب المفتاح.
 * - الرفع والعرض والحذف كلها بمفتاح 256 بت لا يغادر المتصفح إلا للتحقق الفوري.
 * - لا عناوين عامة للملفات: المحتوى يُجلب كـ Blob بجلسة مفتاح صالحة فقط.
 * - حالات: تحميل أولي، فارغة، خطأ، رفع جارٍ، حذف بتأكيد، معاينة آمنة.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Fingerprint,
  Download,
  Eye,
  FileText,
  FileType2,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { EVIDENCE_CATEGORIES, VAULT_MAX_FILE_BYTES } from "@/lib/blackmail/constants";
import { exportVaultKey, getVaultKey, importVaultKey, isVaultKeyPersisted, maskKey, regenerateVaultKey, subscribeVaultKey } from "@/lib/blackmail/vault-key";

export interface EvidenceItem {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  linkUrl: string | null;
  note: string | null;
  reportRef: string | null;
  uploadedAt: string;
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} ميجابايت`;
}

function arDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function typeIcon(mimeType: string) {
  if (!mimeType) return FileType2;
  if (mimeType.startsWith("image/")) return ImageIcon;
  if (mimeType === "text/x-link") return Link2;
  if (mimeType === "application/pdf" || mimeType.includes("word") || mimeType === "text/plain") return FileText;
  return FileType2;
}

export function BlackmailVault() {
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ item: EvidenceItem; url: string; kind: "image" | "pdf" | "link" | "text" | "download"; text?: string } | null>(null);
  const [mask, setMask] = useState("");
  const [persistentKey, setPersistentKey] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [importValue, setImportValue] = useState("");
  const keyEpoch = useRef(0);
  const listRequest = useRef(0);
  const listController = useRef<AbortController | null>(null);
  const previewRequest = useRef(0);
  const forensicRequest = useRef(0);

  // نموذج الرفع
  const [category, setCategory] = useState<string>("");
  const [note, setNote] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    const requestId = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    setLoading(true);
    setLoadError(null);
    try {
      const key = getVaultKey();
      setMask(maskKey(key));
      setPersistentKey(isVaultKeyPersisted());
      const res = await fetch("/api/blackmail/evidence", { headers: { "x-vault-key": key }, cache: "no-store", signal: controller.signal });
      const data = await res.json();
      if (requestId !== listRequest.current || key !== getVaultKey()) return;
      if (!res.ok) {
        setLoadError(data.error ?? "تعذر فتح الخزانة");
        return;
      }
      setItems(data.items ?? []);
    } catch (error) {
      if (requestId === listRequest.current) setLoadError(error instanceof Error && error.message.includes("HTTPS") ? error.message : "تعذر فتح الخزانة — تحقق من الاتصال وأعد المحاولة");
    } finally {
      window.clearTimeout(timeout);
      if (listController.current === controller) listController.current = null;
      if (requestId === listRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => { void load(); }, 0);
    return () => {
      window.clearTimeout(initialLoad);
      listRequest.current += 1;
      listController.current?.abort();
      listController.current = null;
    };
  }, [load]);

  // إلغاء رابط المعاينة عند الإغلاق
  const closePreview = useCallback(() => {
    previewRequest.current += 1;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  }, []);

  useEffect(() => () => {
    previewRequest.current += 1;
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
  }, []);

  async function openPreview(item: EvidenceItem) {
    closePreview();
    const requestId = ++previewRequest.current;
    const epoch = keyEpoch.current;
    try {
      if (item.mimeType === "text/x-link" && item.linkUrl) {
        setPreview({ item, url: item.linkUrl, kind: "link" });
        return;
      }
      if (!/^(image\/(jpeg|png|gif|webp)|application\/pdf|text\/plain)$/.test(item.mimeType)) {
        setPreview({ item, url: "", kind: "download" });
        return;
      }
      const res = await fetch(`/api/blackmail/evidence/${item.id}`, { headers: { "x-vault-key": getVaultKey() }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error("preview-unavailable");
      const blob = await res.blob();
      if (requestId !== previewRequest.current || epoch !== keyEpoch.current) return;
      if (item.mimeType === "text/plain") {
        const text = await blob.slice(0, 256 * 1024).text();
        if (requestId !== previewRequest.current || epoch !== keyEpoch.current) return;
        setPreview({ item, url: "", kind: "text", text });
        return;
      }
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setPreview({ item, url, kind: item.mimeType === "application/pdf" ? "pdf" : "image" });
    } catch {
      if (requestId === previewRequest.current && epoch === keyEpoch.current) toast.error("تعذر فتح الدليل — أعد المحاولة أو حمّله");
    }
  }

  // v3.5.0 — لوحة الجنائية الرقمية لكل دليل: بصمة + عهدة + زمن + تصدير منقّى
  const [forensics, setForensics] = useState<{
    evidenceId: string;
    evidence: { fileName: string; sha256: string | null; sha256Note: string; meta: Record<string, unknown> | null; metaWarning: string };
    custody: Array<{ action: string; reason: string | null; at: number }>;
    timeline: Array<{ id: string; label: string; at: number; source: string; verified: boolean; documented: { receivedAt: number; sha256: string | null } | null }>;
    localOcr: { available: boolean; note: string };
  } | null>(null);
  const [tlLabel, setTlLabel] = useState("");
  const [tlDate, setTlDate] = useState("");
  const [handoffReason, setHandoffReason] = useState("");
  const [handoffConsent, setHandoffConsent] = useState(false);
  const [busyForensics, setBusyForensics] = useState(false);

  useEffect(() => subscribeVaultKey(() => {
    keyEpoch.current += 1;
    listRequest.current += 1;
    forensicRequest.current += 1;
    closePreview();
    setForensics(null);
    setBusyForensics(false);
    setBusyId(null);
    setUploading(false);
    setTlLabel("");
    setTlDate("");
    setHandoffReason("");
    setHandoffConsent(false);
    setItems([]);
    setNote("");
    setLinkUrl("");
    setCategory("");
    void load();
  }), [closePreview, load]);

  useEffect(() => () => {
    keyEpoch.current += 1;
    listRequest.current += 1;
    forensicRequest.current += 1;
  }, []);

  async function openForensics(item: EvidenceItem) {
    if (item.mimeType === "text/x-link") return;
    const requestId = ++forensicRequest.current;
    const epoch = keyEpoch.current;
    setBusyForensics(true);
    setForensics(null);
    setHandoffReason("");
    setHandoffConsent(false);
    setTlLabel("");
    setTlDate("");
    try {
      const res = await fetch(`/api/blackmail/evidence/${item.id}/forensics`, { headers: { "x-vault-key": getVaultKey() }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error("forensics-unavailable");
      const data = await res.json();
      if (requestId !== forensicRequest.current || epoch !== keyEpoch.current) return;
      setForensics({ ...data, evidenceId: item.id });
    } catch {
      if (requestId === forensicRequest.current && epoch === keyEpoch.current) toast.error("تعذر جلب الملف الجنائي — أعد المحاولة");
    } finally {
      if (requestId === forensicRequest.current && epoch === keyEpoch.current) setBusyForensics(false);
    }
  }

  async function addTimelineEvent() {
    if (!forensics || busyForensics) return;
    const id = forensics.evidenceId;
    const epoch = keyEpoch.current;
    const requestId = forensicRequest.current;
    if (!tlLabel.trim() || !tlDate) {
      toast.error("اكتب وصف الحدث واختر تاريخه");
      return;
    }
    try {
      const res = await fetch("/api/blackmail/timeline", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-vault-key": getVaultKey() },
        body: JSON.stringify({ label: tlLabel.trim(), occurredAt: new Date(tlDate).toISOString(), evidenceId: id }),
      });
      const d = await res.json();
      if (epoch !== keyEpoch.current || requestId !== forensicRequest.current) return;
      if (!res.ok) {
        toast.error(d.error ?? "تعذر حفظ الحدث");
        return;
      }
      toast.success("حدث مُسجل — تاريخ الحادثة يبقى ادعاءً؛ ما يوثَّق بالبصمة هو استلام الدليل ووقته");
      setTlLabel("");
      await openForensics({ id } as EvidenceItem);
    } catch {
      toast.error("تعذر حفظ الحدث");
    }
  }

  async function exportEvidence(kind: "victim-summary" | "handoff") {
    const id = forensics?.evidenceId;
    if (!id || busyForensics) return;
    const epoch = keyEpoch.current;
    if (kind === "handoff" && (!handoffConsent || handoffReason.trim().length < 10)) {
      toast.error("التسليم يتطلب موافقة صريحة + سبباً من 10 أحرف على الأقل");
      return;
    }
    try {
      const res = await fetch(`/api/blackmail/evidence/${id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-vault-key": getVaultKey() },
        body: JSON.stringify({ purpose: kind, consent: kind === "handoff" ? handoffConsent : true, reason: kind === "handoff" ? handoffReason.trim() : "" }),
      });
      if (!res.ok) {
        const d = await res.json();
        toast.error(d.error ?? "تعذر التصدير");
        return;
      }
      const text = await res.text();
      if (epoch !== keyEpoch.current) return;
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = kind === "handoff" ? "deraak-handoff.json" : "deraak-summary.json";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(kind === "handoff" ? "حزمة التسليم جاهزة — سُجلت في سلسلة العهدة" : "الملخص المنقّى جاهز — المعرفات مقنّعة");
    } catch {
      toast.error("تعذر التصدير");
    }
  }

  async function download(item: EvidenceItem) {
    const epoch = keyEpoch.current;
    try {
      const res = await fetch(`/api/blackmail/evidence/${item.id}`, { headers: { "x-vault-key": getVaultKey() }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
      if (!res.ok) {
        toast.error("تعذر التحميل");
        return;
      }
      const blob = await res.blob();
      if (epoch !== keyEpoch.current) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("تعذر التحميل — أعد المحاولة");
    }
  }

  async function remove(item: EvidenceItem) {
    const epoch = keyEpoch.current;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/blackmail/evidence/${item.id}`, {
        method: "DELETE",
        headers: { "x-vault-key": getVaultKey() },
        signal: AbortSignal.timeout(30_000),
      });
      const data = await res.json();
      if (epoch !== keyEpoch.current) return;
      if (!res.ok) {
        toast.error(data.error ?? "تعذر الحذف");
        return;
      }
      listRequest.current += 1;
      setLoading(false);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      closePreview();
      forensicRequest.current += 1;
      setForensics(null);
      setBusyForensics(false);
      setHandoffConsent(false);
      toast.success("حُذف الدليل نهائياً من الخزانة");
    } catch {
      toast.error("تعذر الحذف — أعد المحاولة");
    } finally {
      if (epoch === keyEpoch.current) setBusyId(null);
    }
  }

  async function upload(body: FormData, expectedEpoch = keyEpoch.current) {
    if (expectedEpoch !== keyEpoch.current) return;
    setUploading(true);
    try {
      const res = await fetch("/api/blackmail/evidence", {
        method: "POST",
        headers: { "x-vault-key": getVaultKey() },
        body,
        signal: AbortSignal.timeout(30_000),
      });
      const data = await res.json();
      if (expectedEpoch !== keyEpoch.current) return;
      if (!res.ok) {
        toast.error(data.error ?? "فشل الرفع");
        return;
      }
      // أُضيف الدليل إلى أعلى القائمة إن كانت بياناته كاملة — وإلا نُعيد قراءة الخزانة (حماية من استجابة ناقصة)
      const it = data.item as EvidenceItem | undefined;
      if (it?.id && typeof it.mimeType === "string") {
        listRequest.current += 1;
        setLoading(false);
        setItems((prev) => [it, ...prev]);
      } else {
        void load();
      }
      toast.success("أُضيف الدليل إلى خزانتك 🔒");
      setNote("");
      setLinkUrl("");
      setCategory("");
    } catch {
      toast.error("فشل الرفع — تحقق من الشبكة");
    } finally {
      if (expectedEpoch === keyEpoch.current) setUploading(false);
    }
  }

  async function onFiles(list: FileList | null) {
    if (!list?.length || uploading) return;
    const epoch = keyEpoch.current;
    for (const f of Array.from(list)) {
      if (epoch !== keyEpoch.current) break;
      if (f.size > VAULT_MAX_FILE_BYTES) {
        toast.error(`«${f.name}» أكبر من 5 ميجابايت`);
        continue;
      }
      const fd = new FormData();
      fd.append("file", f);
      fd.append("category", category || "أخرى");
      if (note.trim()) fd.append("note", note.trim());
      await upload(fd, epoch);
    }
    if (fileInput.current) fileInput.current.value = "";
  }

  function backupKey() {
    try {
      const url = URL.createObjectURL(new Blob([exportVaultKey()], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "deraak-vault-key.json";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("احفظ نسخة المفتاح في مكان خاص — من يملكها يستطيع فتح خزانتك");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ المفتاح");
    }
  }

  function restoreKey() {
    try {
      importVaultKey(importValue);
      setImportValue("");
      setImportOpen(false);
      toast.success("تم استيراد المفتاح — جارٍ فتح خزانته");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "المفتاح غير صالح");
    }
  }

  function regenerate() {
    try {
      regenerateVaultKey();
      toast.info("فُتحت خزانة جديدة — الأدلة القديمة تبقى متاحة فقط بنسخة مفتاحها السابق");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر توليد المفتاح");
    }
  }

  return (
    <div className="space-y-4">
      {/* ترويسة الحماية + مفتاح الجهاز */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/30 bg-violet-500/5 p-4">
        <div className="flex items-start gap-3">
          <Lock className="mt-0.5 size-5 shrink-0 text-violet-300" aria-hidden />
          <div>
            <p className="text-sm font-extrabold text-foreground">خزانة خاصة بمفتاح جهازك</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              لا عناوين عامة للملفات إطلاقاً — المحتوى لا يُفتح إلا بجلسة تحمل مفتاح هذا الجهاز
              <span className="mx-2 font-mono text-[11px] text-violet-300/80" dir="ltr">{mask || "…"}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={backupKey} className="gap-2"><Download className="size-4" aria-hidden />حفظ نسخة المفتاح</Button>
          <Button variant="outline" size="sm" onClick={() => setImportOpen(true)} disabled={uploading || !!busyId} className="gap-2"><KeyRound className="size-4" aria-hidden />استيراد مفتاح</Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" className="gap-2" disabled={uploading || !!busyId}>
                <RefreshCw className="size-4" aria-hidden />
                توليد مفتاح جديد
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent dir="rtl">
              <AlertDialogHeader>
                <AlertDialogTitle className="flex items-center gap-2">
                  <KeyRound className="size-5 text-red-400" aria-hidden />
                  توليد مفتاح جديد للخزانة؟
                </AlertDialogTitle>
                <AlertDialogDescription>
                  احفظ نسخة المفتاح الحالي أولاً إذا أردت العودة إلى أدلتك. هذا الإجراء يفتح خزانة جديدة ولا يحذف الملفات القديمة من الخادم.
                  لا يمكن فتح الخزانة القديمة بعد التبديل بدون نسخة مفتاحها.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="flex-row-reverse gap-2">
                <AlertDialogAction className="bg-red-500/80 font-bold text-white hover:bg-red-500" onClick={regenerate}>
                  نعم — توليد مفتاح جديد
                </AlertDialogAction>
                <AlertDialogCancel>تراجع</AlertDialogCancel>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
      {!persistentKey && (
        <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          المتصفح يمنع حفظ المفتاح. سيبقى صالحاً خلال هذه الصفحة فقط؛ احفظ نسخة المفتاح قبل إغلاق الصفحة أو إعادة تحميلها، ثم استوردها لاستعادة الوصول.
        </p>
      )}
      <p className="text-xs text-muted-foreground">نسخة المفتاح تمنح الوصول إلى الأدلة؛ احتفظ بها في مكان خاص. حفظ النسخة لا يشاركها مع أي جهة.</p>
      <Dialog open={importOpen} onOpenChange={(open) => { setImportOpen(open); if (!open) setImportValue(""); }}>
        <DialogContent dir="rtl">
          <DialogHeader><DialogTitle>استيراد مفتاح الخزانة</DialogTitle><DialogDescription>احفظ مفتاح الخزانة الحالية أولاً. الاستيراد يبدّل الخزانة المفتوحة ولا يحذف ملفات أي خزانة.</DialogDescription></DialogHeader>
          <Label htmlFor="vault-import-file">ملف المفتاح المحفوظ</Label>
          <Input id="vault-import-file" type="file" accept=".json,.txt" onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (file.size > 2048) { toast.error("ملف المفتاح غير صالح"); return; }
            try { setImportValue(await file.text()); } catch { toast.error("تعذر قراءة ملف المفتاح"); }
          }} />
          <Label htmlFor="vault-import-key">أو ألصق المفتاح السري</Label>
          <Input id="vault-import-key" type="password" value={importValue} onChange={(event) => setImportValue(event.target.value)} maxLength={2048} autoComplete="off" dir="ltr" />
          <Button onClick={restoreKey} disabled={!importValue.trim()}>فتح الخزانة بهذا المفتاح</Button>
        </DialogContent>
      </Dialog>

      {/* نموذج الإضافة */}
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <p className="text-sm font-extrabold text-foreground">إضافة دليل جديد</p>
        <div className="mt-3 space-y-4">
          <div>
            <Label htmlFor="ab-ev-category" className="text-sm font-bold">تصنيف الدليل</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="ab-ev-category" className="mt-1.5" aria-label="تصنيف الدليل">
                <SelectValue placeholder="اختر التصنيف…" />
              </SelectTrigger>
              <SelectContent>
                {EVIDENCE_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="ab-ev-note" className="text-sm font-bold">
              ملاحظة <span className="text-muted-foreground">(اختياري — مثل «محادثة تهديد يوم 12»)</span>
            </Label>
            <Input id="ab-ev-note" value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} className="mt-1.5" dir="auto" />
          </div>
        </div>

        <div className="mt-4 space-y-3">
          <div className="rounded-lg border border-dashed border-border bg-background/40 p-3">
            <p className="text-xs font-bold text-muted-foreground">رفع ملف — لقطة شاشة، صورة، PDF، مستند (حتى 5MB)</p>
            <label
              htmlFor="ab-ev-files"
              className="mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-background/50 px-3 py-2.5 text-xs font-extrabold text-foreground transition-colors hover:border-violet-500/40"
            >
              {uploading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
              اختيار ملفات
            </label>
            <input ref={fileInput} id="ab-ev-files" type="file" multiple accept="image/*,.pdf,.txt,.doc,.docx" className="sr-only" disabled={uploading} onChange={(e) => void onFiles(e.target.files)} aria-label="اختيار ملفات لأدلة الخزانة" />
          </div>
          <div className="rounded-lg border border-dashed border-border bg-background/40 p-3">
            <p className="text-xs font-bold text-muted-foreground">تسجيل رابط — منشور، ملف، حساب</p>
            <div className="mt-2 flex gap-2">
              <Input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://…"
                className="text-xs"
                dir="ltr"
                aria-label="رابط الدليل"
              />
              <Button
                type="button"
                size="sm"
                disabled={uploading || !linkUrl.trim() || !/^https?:\/\//.test(linkUrl.trim())}
                onClick={() => {
                  const fd = new FormData();
                  fd.append("linkUrl", linkUrl.trim());
                  fd.append("category", "رابط");
                  if (note.trim()) fd.append("note", note.trim());
                  void upload(fd);
                }}
                className="shrink-0 gap-1.5 bg-violet-500/80 font-extrabold text-white hover:bg-violet-500"
              >
                <Link2 className="size-4" aria-hidden />
                تسجيل
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* القائمة */}
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-extrabold text-foreground">
            أدلة محفوظة <span className="text-muted-foreground">({items.length})</span>
          </p>
          <Button variant="ghost" size="sm" onClick={() => void load()} className="gap-1.5 text-xs" aria-label="تحديث القائمة">
            <RefreshCw className="size-3.5" aria-hidden />
            تحديث
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-3 py-10 text-muted-foreground" role="status" aria-live="polite">
            <Loader2 className="size-5 animate-spin text-violet-300" aria-hidden />
            <span className="text-sm font-bold">جارٍ فتح الخزانة…</span>
          </div>
        ) : loadError ? (
          <div role="alert" className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-300">
            {loadError}
          </div>
        ) : items.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-border bg-background/40 px-4 py-10 text-center">
            <Lock className="mx-auto size-8 text-muted-foreground/50" aria-hidden />
            <p className="mt-3 text-sm font-bold text-foreground">خزانتك فارغة — وهذا طبيعي تماماً</p>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
              أضف لقطات الشاشة التي تُظهر اسم الحساب والتاريخ والرسائل كاملة، وصدّر المحادثات إن دعم تطبيقك ذلك.
              لا تعِدّل الملفات الأصلية ولا تقتص منها — الأدلة الكاملة أقوى.
            </p>
          </div>
        ) : (
          <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto pr-1 [scrollbar-width:thin]" aria-label="قائمة الأدلة">
            {items.map((item) => {
              const Icon = typeIcon(item.mimeType);
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/50 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 ring-1 ring-violet-500/25">
                      <Icon className="size-4.5 text-violet-300" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-foreground" dir="auto">
                        {item.mimeType === "text/x-link" ? item.linkUrl : item.fileName}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                        <Badge variant="outline" className="px-1.5 py-0 text-[10px]">{item.category}</Badge>
                        {item.sizeBytes > 0 && <span>{fmtSize(item.sizeBytes)}</span>}
                        <span>{arDate(item.uploadedAt)}</span>
                        {item.reportRef && <span className="font-mono" dir="ltr">↳ {item.reportRef}</span>}
                        {item.note && <span className="truncate">— {item.note}</span>}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.mimeType !== "text/x-link" && (
                      <Button variant="ghost" size="sm" onClick={() => void openForensics(item)} disabled={busyForensics} className="gap-1.5 px-2 text-xs text-amber-300 hover:bg-amber-500/10" aria-label={`الملف الجنائي لـ ${item.fileName}`}>
                        <Fingerprint className="size-3.5" aria-hidden />
                        جنائية
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => void openPreview(item)} className="gap-1.5 px-2 text-xs" aria-label={`معاينة ${item.fileName}`}>
                      <Eye className="size-3.5" aria-hidden />
                      معاينة
                    </Button>
                    {item.mimeType !== "text/x-link" && (
                      <Button variant="ghost" size="sm" onClick={() => void download(item)} className="gap-1.5 px-2 text-xs" aria-label={`تحميل ${item.fileName}`}>
                        <Download className="size-3.5" aria-hidden />
                        تحميل
                      </Button>
                    )}
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="sm" className="gap-1.5 px-2 text-xs text-red-400 hover:bg-red-500/10 hover:text-red-300" disabled={busyId === item.id} aria-label={`حذف ${item.fileName}`}>
                          {busyId === item.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Trash2 className="size-3.5" aria-hidden />}
                          حذف
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent dir="rtl">
                        <AlertDialogHeader>
                          <AlertDialogTitle>حذف هذا الدليل نهائياً؟</AlertDialogTitle>
                          <AlertDialogDescription>
                            «{item.fileName}» سيُحذف من قاعدة المنصة بلا رجعة. تأكد أولاً أن لديك نسخة أخرى إذا كان الدليل مهماً لحالتك.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter className="flex-row-reverse gap-2">
                          <AlertDialogAction className="bg-red-500/80 font-bold text-white hover:bg-red-500" onClick={() => void remove(item)}>
                            حذف نهائي
                          </AlertDialogAction>
                          <AlertDialogCancel>تراجع</AlertDialogCancel>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
          {forensics && (
            <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4" aria-label="الملف الجنائي للدليل">
              <div className="flex items-center justify-between">
                <h4 className="flex items-center gap-2 text-sm font-black text-foreground">
                  <Fingerprint className="size-4 text-amber-300" aria-hidden />
                  الملف الجنائي — {forensics.evidence.fileName}
                </h4>
                <button type="button" onClick={() => { forensicRequest.current += 1; setForensics(null); setBusyForensics(false); setHandoffConsent(false); }} className="text-xs font-bold text-muted-foreground hover:text-foreground">إغلاق</button>
              </div>

              <p className="mt-2 break-all rounded-lg bg-background/50 px-2 py-1.5 font-mono text-[11px] text-amber-200" dir="ltr">
                {forensics.evidence.sha256 ?? "بصمة غير محسوبة وقت الاستلام (دليل سابق)"}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">{forensics.evidence.sha256Note} — {forensics.evidence.metaWarning}</p>

              {forensics.evidence.meta && (
                <p className="mt-1 text-[11px] text-muted-foreground" dir="ltr">
                  metadata: {Object.entries(forensics.evidence.meta).map(([k, v]) => `${k}=${String(v)}`).join(" · ")}
                </p>
              )}

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <h5 className="text-xs font-black text-foreground">سلسلة العهدة</h5>
                  <ul className="mt-1 space-y-1 text-[11px] text-muted-foreground">
                    {forensics.custody.map((c, i) => (
                      <li key={i}>
                        <span className="font-mono text-amber-200" dir="ltr">{c.action}</span> — {new Date(c.at).toLocaleString("ar")}{c.reason ? ` — ${c.reason}` : ""}
                      </li>
                    ))}
                    {forensics.custody.length === 0 && <li>لا أحداث بعد</li>}
                  </ul>
                </div>
                <div>
                  <h5 className="text-xs font-black text-foreground">الخط الزمني — الموثق والادعاء مميزان</h5>
                  <ul className="mt-1 space-y-1 text-[11px] text-muted-foreground">
                    {forensics.timeline.map((t) => (
                      <li key={t.id}>
                        <span className={t.verified ? "font-bold text-emerald-300" : "text-muted-foreground"}>
                          {t.verified
                            ? `✓ مقيد بدليل — الاستلام الموثق بالبصمة${t.documented ? `: ${new Date(t.documented.receivedAt).toLocaleString("ar")}${t.documented.sha256 ? ` • ${t.documented.sha256.slice(0, 12)}…` : ""}` : ""} — وتاريخ الحادثة أدناه ادعاء:`
                            : "ادعاء غير موثق:"}
                        </span>{" "}
                        {t.label} — {new Date(t.at).toLocaleString("ar")}
                      </li>
                    ))}
                    {forensics.timeline.length === 0 && <li>لا أحداث بعد</li>}
                  </ul>
                  <div className="mt-2 flex gap-1.5">
                    <Input value={tlLabel} onChange={(e) => setTlLabel(e.target.value)} placeholder="وصف الحدث (مثال: وصلني التهديد)" className="h-8 text-xs" maxLength={200} aria-label="وصف الحدث" />
                    <Input type="datetime-local" value={tlDate} onChange={(e) => setTlDate(e.target.value)} className="h-8 w-44 text-xs" aria-label="تاريخ الحدث" />
                    <Button size="sm" variant="outline" onClick={() => void addTimelineEvent()} className="h-8 shrink-0 text-xs">أضف</Button>
                  </div>
                </div>
              </div>

              <div className="mt-3 rounded-lg border border-border/60 bg-background/40 p-3">
                <p className="text-[11px] text-muted-foreground">{forensics.localOcr.note}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => void exportEvidence("victim-summary")} className="text-xs">تصدير ملخص منقّى (للمشاركة)</Button>
                </div>
                <div className="mt-2 rounded-lg border border-red-500/25 bg-red-500/5 p-2.5">
                  <p className="text-[11px] font-bold text-red-300">تسليم مقيد لجهة تحقيق مصرحة — بموافقة صريحة + سبب موثق، ويُسجل في العهدة. لا إرسال تلقائي لأي جهة.</p>
                  <Input value={handoffReason} onChange={(e) => setHandoffReason(e.target.value)} placeholder="سبب التسليم (لمن ولماذا) — 10 أحرف على الأقل" className="mt-1.5 h-8 text-xs" maxLength={300} aria-label="سبب التسليم" />
                  <label className="mt-1.5 flex items-center gap-2 text-[11px] font-bold text-foreground">
                    <input type="checkbox" checked={handoffConsent} onChange={(e) => setHandoffConsent(e.target.checked)} className="size-3.5 accent-amber-400" />
                    أوافق على إعداد حزمة تسليم مقيدة بمحتوى هذا الدليل وسلسلة عهدته
                  </label>
                  <Button size="sm" variant="destructive" onClick={() => void exportEvidence("handoff")} className="mt-1.5 h-8 text-xs">إعداد حزمة التسليم</Button>
                </div>
              </div>
            </div>
          )}
      </div>

      {/* المعاينة الآمنة */}
      <Dialog open={preview !== null} onOpenChange={(o) => !o && closePreview()}>
        <DialogContent dir="rtl" className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Eye className="size-5 text-violet-300" aria-hidden />
              معاينة الدليل — خاصة بك فقط
            </DialogTitle>
            <DialogDescription className="text-xs">
              المحتوى مُجلَّب بجلسة مفتاحك ولا يوجد له عنوان عام قابل للمشاركة.
            </DialogDescription>
          </DialogHeader>
          {preview?.kind === "image" && (
            <img src={preview.url} alt={`معاينة ${preview.item.fileName}`} className="max-h-[55vh] w-full rounded-lg border border-border object-contain" />
          )}
          {preview?.kind === "text" && (
            <div><p className="mb-2 text-xs text-muted-foreground">معاينة نصية لأول 256 كيلوبايت؛ لتحميل الملف كاملاً استخدم زر التحميل.</p><pre dir="auto" className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 text-xs">{preview.text}</pre></div>
          )}
          {preview?.kind === "download" && (
            <div className="space-y-3"><p className="text-sm text-muted-foreground">هذا النوع لا يدعم المعاينة داخل المتصفح. يمكنك تحميل الملف وفتحه بالتطبيق المناسب.</p><Button onClick={() => void download(preview.item)} className="gap-2"><Download className="size-4" aria-hidden />تحميل {preview.item.fileName}</Button></div>
          )}
          {preview?.kind === "pdf" && (
            <iframe src={preview.url} title={`معاينة ${preview.item.fileName}`} className="h-[55vh] w-full rounded-lg border border-border" />
          )}
          {preview?.kind === "link" && (
            <div className="rounded-lg border border-border bg-background/50 p-4">
              <p className="text-xs font-bold text-muted-foreground">رابط الدليل:</p>
              <p className="mt-1 break-all font-mono text-xs text-foreground" dir="ltr">{preview.url}</p>
              <a
                href={preview.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-extrabold text-violet-300 hover:underline"
              >
                <Link2 className="size-3.5" aria-hidden />
                فتح الرابط في تبويب جديد (على مسؤوليتك — لا تتفاعل مع المُبتزّ)
              </a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
