import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getIP } from "@/lib/auth/ip";
import { sameOriginOk } from "@/lib/auth/session";
import { readBoundedJson, RequestBodyError } from "@/lib/security/request-body";
import { CHAT_CONSENT_VERSION, CHAT_LIMITS, ChatInputError, prepareChatHistory } from "@/lib/ai/chat-contract";
import { AssistantProviderError, getAssistantConfig, openAssistantStream } from "@/lib/ai/assistant-provider";
import { checkAssistantBudget, claimAssistantSlot } from "@/lib/ai/assistant-limits";
import { recordAiCall, recordAiReject } from "@/lib/ai/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inputSchema = z.object({
  messages: z.unknown(),
  consent: z.literal(true),
  consentVersion: z.literal(CHAT_CONSENT_VERSION),
}).strict();

/** Actual model conversation. No local rules impersonate model responses.
 * No transcripts are stored or logged; only aggregate outcome counters exist. */
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  const bad = (error: string, code: string, status: number, retryAfterSec?: number) => NextResponse.json(
    { error, code, requestId, ...(retryAfterSec ? { retryAfterSec } : {}) },
    { status, headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      ...(retryAfterSec ? { "Retry-After": String(retryAfterSec) } : {}),
    } },
  );
  const failed = (error: unknown) => {
    if (error instanceof AssistantProviderError) return bad(error.message, error.code, error.status, error.retryAfterSec);
    return bad("تعذر تشغيل المساعد مؤقتًا. أعد المحاولة لاحقًا.", "assistant_unavailable", 503);
  };

  if (!sameOriginOk(request, { allowMissingOrigin: true })) {
    void request.body?.cancel().catch(() => undefined);
    return bad("مصدر الطلب غير مسموح.", "invalid_origin", 403);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    void request.body?.cancel().catch(() => undefined);
    return bad("أرسل السؤال بصيغة JSON.", "invalid_content_type", 415);
  }

  let input: unknown;
  try { input = await readBoundedJson(request, CHAT_LIMITS.requestBytes); }
  catch (error) {
    recordAiReject("chat", "validation");
    return bad(error instanceof RequestBodyError ? error.message : "الطلب غير صالح.", "invalid_request",
      error instanceof RequestBodyError ? error.status : 400);
  }
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    recordAiReject("chat", "validation");
    return bad("راجع السؤال ووافق على معالجة المحادثة لدى مزود المساعد قبل الإرسال.", "invalid_request", 400);
  }
  let prepared: ReturnType<typeof prepareChatHistory>;
  try { prepared = prepareChatHistory(parsed.data.messages); }
  catch (error) {
    recordAiReject("chat", "validation");
    return bad(error instanceof ChatInputError ? error.message : "المحادثة غير صالحة.", "invalid_history", 400);
  }
  if (!getAssistantConfig().configured) {
    recordAiReject("chat", "disabled");
    return bad("المساعد غير مفعّل بعد. يحتاج مسؤول المنصة إلى إكمال إعداد الخدمة.", "not_configured", 503);
  }

  const rate = await checkAssistantBudget(getIP(request));
  if (!rate.allowed) {
    recordAiReject("chat", "rate-limit");
    return bad(
      rate.unavailable ? "المساعد متوقف مؤقتًا؛ تعذر التحقق من حدود الاستخدام." : "بلغت المحادثة حد الاستخدام المتاح. انتظر ثم أعد المحاولة.",
      rate.unavailable ? "limiter_unavailable" : "rate_limit",
      rate.unavailable ? 503 : 429,
      rate.retryAfterSec ?? 60,
    );
  }
  const release = claimAssistantSlot();
  if (!release) return bad("المساعد مشغول الآن. أعد المحاولة بعد قليل.", "busy", 503, 10);

  let connection: Awaited<ReturnType<typeof openAssistantStream>>;
  try { connection = await openAssistantStream(prepared.messages, { signal: request.signal }); }
  catch (error) {
    release();
    recordAiReject("chat", "external-failed");
    return failed(error);
  }

  const encoder = new TextEncoder();
  let closed = false;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    connection.cancel();
    release();
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: string, data: unknown) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n")); }
        catch { closed = true; cleanup(); }
      };
      const heartbeat = setInterval(() => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(": keep-alive\n\n")); }
        catch { closed = true; cleanup(); }
      }, 10_000);
      emit("meta", {
        provider: "groq", model: connection.model, requestId,
        contextTrimmed: prepared.contextTrimmed, redacted: prepared.redacted,
      });
      void (async () => {
        let completed = false;
        try {
          for await (const event of connection.events) {
            if (closed) break;
            if (event.type === "delta") emit("delta", { text: event.text });
            else {
              completed = true;
              emit("done", { finishReason: event.finishReason, requestId });
              recordAiCall("chat", { mode: "ai" });
              break;
            }
          }
          if (!closed && !completed) throw new AssistantProviderError("انقطع الرد قبل اكتماله. يمكنك إعادة المحاولة.", "incomplete_stream", 502);
        } catch (error) {
          if (!closed) {
            const failure = error instanceof AssistantProviderError ? error :
              new AssistantProviderError("انقطع اتصال المساعد. يمكنك إعادة المحاولة.", "incomplete_stream", 502);
            emit("error", {
              error: failure.message, code: failure.code, requestId,
              ...(failure.retryAfterSec ? { retryAfterSec: failure.retryAfterSec } : {}),
            });
            if (failure.code !== "cancelled") recordAiReject("chat", "external-failed");
          }
        } finally {
          clearInterval(heartbeat);
          if (!closed) {
            closed = true;
            try { controller.close(); } catch { /* The browser may have disconnected. */ }
          }
          cleanup();
        }
      })();
    },
    cancel() { closed = true; cleanup(); },
  });
  return new Response(body, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0, no-transform",
    "X-Accel-Buffering": "no",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  } });
}
