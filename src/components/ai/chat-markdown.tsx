"use client";

import Markdown from "react-markdown";

/** Only explicit web links are clickable. No images, HTML, script URLs or
 * relative links that could navigate an authenticated application action. */
export function safeChatUrl(url: string): string {
  if (!/^https?:\/\//i.test(url) || /[\u0000-\u0020\u007f]/.test(url)) return "";
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return "";
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : "";
  } catch { return ""; }
}

export function ChatMarkdown({ content }: { content: string }) {
  return (
    <div className="min-w-0 break-words text-sm leading-7 [overflow-wrap:anywhere]" dir="auto">
      <Markdown
        skipHtml
        disallowedElements={["img"]}
        urlTransform={safeChatUrl}
        components={{
          a: ({ children, href }) => href
            ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-cyan-300 underline decoration-cyan-300/50 underline-offset-4">{children}</a>
            : <span>{children}</span>,
          p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
          ul: ({ children }) => <ul className="my-3 list-disc space-y-1 ps-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 ps-5">{children}</ol>,
          li: ({ children }) => <li className="ps-1">{children}</li>,
          h1: ({ children }) => <h3 className="mb-2 mt-4 text-lg font-bold text-cyan-100">{children}</h3>,
          h2: ({ children }) => <h3 className="mb-2 mt-4 text-base font-bold text-cyan-100">{children}</h3>,
          h3: ({ children }) => <h4 className="mb-2 mt-3 font-bold text-cyan-100">{children}</h4>,
          blockquote: ({ children }) => <blockquote className="my-3 border-s-2 border-cyan-400/50 bg-cyan-400/5 ps-3 text-muted-foreground">{children}</blockquote>,
          pre: ({ children }) => <pre dir="ltr" className="my-3 max-w-full overflow-x-auto rounded-xl border border-border bg-background/80 p-3 text-left text-xs leading-6">{children}</pre>,
          code: ({ children, className }) => <code dir="ltr" className={`${className ?? ""} rounded bg-background/50 px-1 font-mono text-[0.9em]`}>{children}</code>,
          hr: () => <hr className="my-4 border-border" />,
        }}
      >{content}</Markdown>
    </div>
  );
}
