import { useProfileLabel } from "./prefs"
import { memo, useState } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkBreaks from "remark-breaks"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { Item } from "./store"

const md = "prose-chat text-sm leading-relaxed [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_code]:font-mono [&_code]:text-[0.85em] [&_p]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:underline [&_table]:text-xs [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2"

const Md = memo(({ text }: { text: string }) => <div className={md}><Markdown remarkPlugins={[remarkGfm, remarkBreaks]}>{text}</Markdown></div>)

function inputSummary(input: unknown): string {
  if (input && typeof input === "object") {
    const o = input as Record<string, unknown>
    for (const k of ["command", "file_path", "path", "pattern", "url", "query", "description"]) if (typeof o[k] === "string") return o[k] as string
  }
  return JSON.stringify(input)
}

function Tool({ it }: { it: Extract<Item, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false)
  const state = it.result === undefined ? "đang chạy" : it.isError ? "lỗi" : "xong"
  return (
    <div data-testid="tool" className="rounded-md border bg-card text-xs">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left">
        <span className="font-medium">{it.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">{inputSummary(it.input)}</span>
        <span className={cn("shrink-0", it.isError ? "text-destructive" : "text-muted-foreground")}>{state}</span>
      </button>
      {open && (
        <div className="border-t px-3 py-2 font-mono whitespace-pre-wrap break-all">
          <div className="text-muted-foreground">{JSON.stringify(it.input, null, 2)}</div>
          {it.result !== undefined && <div className="mt-2 max-h-64 overflow-auto">{it.result}</div>}
        </div>
      )}
    </div>
  )
}

function Permission({ it, onAnswer }: { it: Extract<Item, { kind: "permission" }>; onAnswer: (id: string, allow: boolean) => void }) {
  return (
    <div data-testid="permission" className="rounded-md border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
      <div className="font-medium">Claude xin dùng {it.tool}</div>
      {it.description && <div className="text-muted-foreground">{it.description}</div>}
      <pre className="my-2 overflow-x-auto rounded bg-muted p-2 font-mono text-xs">{inputSummary(it.input)}</pre>
      {it.answer === undefined ? (
        <div className="flex gap-2">
          <Button size="sm" onClick={() => onAnswer(it.requestId, true)}>Cho phép</Button>
          <Button size="sm" variant="outline" onClick={() => onAnswer(it.requestId, false)}>Từ chối</Button>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">{it.answer ? "Đã cho phép" : "Đã từ chối"}</div>
      )}
    </div>
  )
}

export function Message({ it, onAnswer, pinned, onUnpin }: { it: Item; onAnswer: (id: string, allow: boolean) => void; pinned?: boolean; onUnpin?: () => void }) {
  const label = useProfileLabel()
  switch (it.kind) {
    case "user":
      return <div data-testid="msg-user" className="ml-auto max-w-[85%] rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap">{it.text}</div>
    case "assistant":
      return (
        <div data-testid="msg-assistant" className="flex flex-col gap-1">
          {it.thinking && <details className="text-xs text-muted-foreground"><summary>Suy nghĩ</summary><div className="whitespace-pre-wrap">{it.thinking}</div></details>}
          {it.text && <Md text={it.text} />}
        </div>
      )
    case "tool": return <Tool it={it} />
    case "permission": return <Permission it={it} onAnswer={onAnswer} />
    case "switch":
      return (
        <div data-testid="msg-switch" className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          <span className="text-center">Tiếp tục trên profile <b className="text-foreground">{label(it.to)}</b> · {label(it.from)} đã dùng {it.pct}% quota 5 giờ · thinking cũ không mang sang</span>
          <span className="h-px flex-1 bg-border" />
        </div>
      )
    case "warn":
      return (
        <div data-testid="msg-warn" className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <span>{label(it.profile)} đã dùng {it.pct}% quota 5 giờ. {it.noTarget ? "Không còn account nào dưới ngưỡng để chuyển." : "Chat đang ghim profile nên không tự chuyển."}</span>
          {pinned && onUnpin && !it.noTarget && <Button size="xs" variant="outline" data-testid="unpin" onClick={onUnpin}>Chuyển sang tự động</Button>}
        </div>
      )
    case "notice": return <div className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground whitespace-pre-wrap">{it.text}</div>
    case "end":
      return <div data-testid="msg-end" className={cn("text-xs", it.error ? "text-destructive" : "text-muted-foreground")}>{it.interrupted ? "Đã dừng." : it.error}</div>
  }
}
