/** Limits are applied to incoming bytes before JSON or multipart parsing. */
export class RequestBodyError extends Error {
  constructor(message: string, public readonly status: 400 | 408 | 413) {
    super(message);
    this.name = "RequestBodyError";
  }
}

type ReadOptions = { timeoutMs?: number };

export async function readBoundedBody(
  request: Request,
  maxBytes: number,
  { timeoutMs = 15_000 }: ReadOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error("Invalid request byte limit");
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length))) {
      void request.body?.cancel().catch(() => undefined);
      throw new RequestBodyError("حجم الطلب غير صالح", 400);
    }
    if (Number(length) > maxBytes) {
      void request.body?.cancel().catch(() => undefined);
      throw new RequestBodyError("حجم الطلب أكبر من الحد المسموح", 413);
    }
  }
  if (request.signal.aborted) throw new RequestBodyError("توقف استقبال الطلب", 408);
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  let total = 0;
  const chunks: Uint8Array[] = [];
  let rejectStopped!: (error: RequestBodyError) => void;
  const stopped = new Promise<never>((_, reject) => { rejectStopped = reject; });
  const stop = () => {
    const error = new RequestBodyError("انتهت مهلة استقبال الطلب", 408);
    rejectStopped(error);
    void reader.cancel(error).catch(() => undefined);
  };
  request.signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, timeoutMs);
  try {
    while (true) {
      const { value, done } = await Promise.race([reader.read(), stopped]);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new RequestBodyError("حجم الطلب أكبر من الحد المسموح", 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } catch (error) {
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError("تعذر قراءة الطلب", 400);
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", stop);
    try { reader.releaseLock(); } catch { /* A cancelled pending read owns the lock until it settles. */ }
  }
}

export async function readBoundedJson<T = unknown>(request: Request, maxBytes: number, options?: ReadOptions): Promise<T> {
  const bytes = await readBoundedBody(request, maxBytes, options);
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as T; }
  catch { throw new RequestBodyError("صيغة JSON غير صالحة", 400); }
}

export async function readBoundedFormData(request: Request, maxBytes: number, options?: ReadOptions): Promise<FormData> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    void request.body?.cancel().catch(() => undefined);
    throw new RequestBodyError("صيغة رفع الملفات غير صالحة", 400);
  }
  const bytes = await readBoundedBody(request, maxBytes, options);
  try { return await new Response(bytes, { headers: { "Content-Type": contentType } }).formData(); }
  catch { throw new RequestBodyError("تعذر قراءة بيانات الرفع", 400); }
}
