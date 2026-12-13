import { memo, useState } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkBreaks from "remark-breaks"
import { I } from "./icons"
import { useProfileLabel } from "./prefs"
import type { Item } from "./store"

// Message list in the DOM of prototype v6: user bubble `.u`, one `.a` block per turn
// (thinking, permission, tool `.term`, markdown `.md`), and `.mdiv` / `.card-s` lines between turns.

type Asst = Extract<Item, { kind: "assistant" }>
type Tool = Extract<Item, { kind: "tool" }>
type Perm = Extract<Item, { kind: "permission" }>
export type Answer = (requestId: string, allow: boolean, always?: boolean) => void

const Md = memo(({ text }: { text: string }) => <Markdown remarkPlugins={[remarkGfm, remarkBreaks]}>{text}</Markdown>)

// "claude-sonnet-5-5" / "sonnet" -> "Sonnet 5.5" / "Sonnet".
export const modelName = (m?: string) => {
  if (!m) return ""
  const k = ["opus", "sonnet", "haiku"].find((x) => m.toLowerCase().includes(x))
  if (!k) return m
  const v = m.match(/(\d+)[-.](\d+)/)
  return k[0].toUpperCase() + k.slice(1) + (v ? ` ${v[1]}.${v[2]}` : "")
}

function summary(input: unknown): string {
  if (input && typeof input === "object") {
    const o = input as Record<string, unknown>
    for (const k of ["command", "file_path", "path", "pattern", "url", "query", "description"]) if (typeof o[k] === "string") return o[k] as string
  }
  return JSON.stringify(input)
}
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s)

const CAP = 40
function TermCard({ it, live }: { it: Tool; live: boolean }) {
  const [all, setAll] = useState(false)
  const cmd = summary(it.input)
  const [cls, icon, txt] = it.result === undefined
    ? live ? ["run-c", I.spin, "đang chạy"] : ["err-c", I.x, "đã dừng"]
    : it.isError ? ["err-c", I.x, "lỗi"] : ["ok-c", I.check, "xong"]
  const lines = (it.result ?? "").split("\n")
  const shown = all ? lines : lines.slice(0, CAP)
  return (
    <div className="term" data-testid="tool">
      <div className="th">{I.term}<b>{it.name}</b><code>{cmd}</code><span className={`s ${cls}`}>{icon} {txt}</span></div>
      <pre style={all ? { maxHeight: "none" } : undefined}>
        <span className="d">{it.name === "Bash" ? `$ ${cmd}` : cmd}</span>
        {it.result !== undefined && "\n" + shown.join("\n")}
        {lines.length > CAP && !all && <>{"\n"}<button type="button" className="btn sm" onClick={() => setAll(true)}>Xem hết ({lines.length} dòng)</button></>}
      </pre>
    </div>
  )
}

function PermCard({ it, live, onAnswer }: { it: Perm; live: boolean; onAnswer: Answer }) {
  const bash = it.tool === "Bash"
  const cmd = summary(it.input)
  if (it.auto) return <div className="autoline" data-testid="permission">{I.check}Tự cho phép theo luật <code>{it.always ?? it.rule}</code> trong chat này</div>
  if (it.answer === undefined && live) return (
    <div className="card-s warn" data-testid="permission">
      <div className="h">{I.warn}{bash ? "Claude muốn chạy lệnh Bash" : `Claude xin dùng ${it.tool}`}</div>
      {it.description && <div className="txt">{it.description}</div>}
      <pre>{bash ? `$ ${cmd}` : cmd}</pre>
      <div className="btns">
        <button type="button" className="btn sm primary" data-testid="allow" onClick={() => onAnswer(it.requestId, true)}>Cho phép</button>
        {it.rule && <button type="button" className="btn sm" data-testid="always" onClick={() => onAnswer(it.requestId, true, true)}>Luôn cho phép “{it.rule}” trong chat này</button>}
        <button type="button" className="btn sm ghost" data-testid="deny" onClick={() => onAnswer(it.requestId, false)}>Từ chối</button>
      </div>
    </div>
  )
  const [cls, icon, txt] = it.answer === undefined ? ["", I.x, "Đã huỷ vì lượt bị dừng"]
    : it.answer ? ["ok-c", I.check, it.always ? `Đã cho phép, từ giờ tự cho phép “${it.always}” trong chat này` : "Đã cho phép"]
    : ["err-c", I.x, "Đã từ chối"]
  return <div className={`decided ${cls}`} data-testid="permission">{icon}{txt} · <code>{cut(cmd, 48)}</code></div>
}

function Think({ a, live }: { a: Asst; live: boolean }) {
  const [open, setOpen] = useState(false)
  if (!a.thinking) return null
  if (live && !a.text) return <button type="button" className="think">{I.spin}Đang nghĩ…</button>
  const secs = a.thinkStart !== undefined && a.thinkEnd !== undefined ? ` ${Math.max(1, Math.round((a.thinkEnd - a.thinkStart) / 1000))}s` : ""
  return (
    <>
      <button type="button" className={`think${open ? " open" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}><span className="chev">{I.chev}</span>Đã nghĩ{secs}</button>
      {open && <div className="think-body">{a.thinking}</div>}
    </>
  )
}

const Spark = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" /></svg>

interface ListProps { items: Item[]; busy: boolean; profile?: string; model?: string; pinned?: boolean; onAnswer: Answer; onToAuto: () => void }

// Splits items into turns: user / model / switch / warn / error lines stand alone, the rest join the current `.a` block.
export function Messages({ items, busy, profile, model, pinned, onAnswer, onToAuto }: ListProps) {
  const label = useProfileLabel()
  const out: React.ReactNode[] = []
  let block: { key: number; parts: Item[] } | null = null
  const flush = (lastBlock: boolean) => {
    if (!block) return
    const b: { key: number; parts: Item[] } = block
    block = null
    const first = b.parts.find((p): p is Asst => p.kind === "assistant")
    const live = busy && lastBlock
    out.push(
      <div className="a" key={b.key} data-testid="msg-assistant">
        <div className="meta"><span className="cl"><Spark /></span>Claude · <span className="tag">{label(first?.profile ?? profile ?? "")}</span> · {modelName(first?.model ?? model)}</div>
        {b.parts.map((p, i) => {
          if (p.kind === "assistant") {
            const streaming = live && i === b.parts.length - 1
            return [
              <Think key={`t${i}`} a={p} live={streaming} />,
              p.text ? <div key={`m${i}`} className="md"><Md text={p.text} />{streaming && <span className="caret" />}</div> : null,
            ]
          }
          if (p.kind === "tool") return <TermCard key={i} it={p} live={live} />
          if (p.kind === "permission") return <PermCard key={i} it={p} live={live} onAnswer={onAnswer} />
          if (p.kind === "end") return <div key={i} className="note" data-testid="msg-end">Đã dừng theo yêu cầu. Session giữ nguyên, nhắn tiếp để làm tiếp.</div>
          if (p.kind === "notice") return <div key={i} className="note">{p.text}</div>
          return null
        })}
      </div>,
    )
  }
  items.forEach((it, i) => {
    const alone = it.kind === "user" || it.kind === "model" || it.kind === "switch" || it.kind === "warn" || (it.kind === "end" && !it.interrupted)
    if (!alone) { if (!block) block = { key: i, parts: [] }; block.parts.push(it); return }
    flush(false)
    out.push(<Line key={i} it={it} pinned={pinned} busy={busy} onToAuto={onToAuto} />)
  })
  flush(true)
  return <>{out}</>
}

function Line({ it, pinned, busy, onToAuto }: { it: Item; pinned?: boolean; busy: boolean; onToAuto: () => void }) {
  const label = useProfileLabel()
  switch (it.kind) {
    case "user": return <div className="u-row" data-testid="msg-user"><div className="u"><p style={{ whiteSpace: "pre-wrap" }}>{it.text}</p></div></div>
    case "model": return <div className="mdiv" data-testid="msg-model"><span>{I.cpu}Đổi sang {modelName(it.model)} từ lượt này · cùng session</span></div>
    case "switch": return (
      <div className="card-s run banner" data-testid="msg-switch">
        <div className="h">{I.swap}{it.reason === "pin" ? "Đã ghim profile" : "Đã tự chuyển account"}</div>
        <div className="txt">{it.reason === "pin"
          ? <>Ghim sang <b>{label(it.to)}</b>. Từ lượt kế tiếp chạy trên account này, cùng session.</>
          : <>Chuyển từ <b>{label(it.from)}</b> sang <b>{label(it.to)}</b>{it.pct !== undefined && <> vì {label(it.from)} đã dùng {it.pct}% quota 5 giờ</>}. Cùng session, Claude đọc lại lịch sử, thinking cũ không mang sang.</>}</div>
      </div>
    )
    case "warn": return (
      <div className={`card-s ${it.noTarget ? "err" : "warn"} banner`} data-testid="msg-warn">
        <div className="h">{I.warn}{label(it.profile)} đã dùng {it.pct}% quota 5 giờ</div>
        <div className="txt">{it.noTarget ? "Không còn account nào dưới ngưỡng để chuyển." : "Pane này ghim nên ccx không tự chuyển khi qua ngưỡng."}</div>
        {pinned && !it.noTarget && !busy && <div className="btns"><button type="button" className="btn sm" data-testid="unpin" onClick={onToAuto}>{I.auto}Chuyển sang tự động</button></div>}
      </div>
    )
    case "end": return (
      <div className="card-s err banner" data-testid="msg-end"><div className="h">{I.warn}Không chạy được lượt này</div><div className="txt" style={{ whiteSpace: "pre-wrap" }}>{it.error}</div></div>
    )
    default: return null
  }
}
