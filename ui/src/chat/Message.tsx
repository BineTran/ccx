import { isValidElement, memo, useState } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkBreaks from "remark-breaks"
import { I } from "./icons"
import type { Item } from "./store"
import { useAcct } from "./prefs"

// Message list: user bubble `.u`, one `.a` block per turn (thinking, permission, one-line `.tool-call-card`,
// markdown `.md` with `.code-block` fences, diff lines colored), and `.mdiv` / `.card-s` lines between turns.

type Asst = Extract<Item, { kind: "assistant" }>
type Tool = Extract<Item, { kind: "tool" }>
type Perm = Extract<Item, { kind: "permission" }>
// o.mode: mode to continue in after approving a plan; o.message: why a plan goes back.
export type Answer = (requestId: string, allow: boolean, always?: boolean, o?: { mode?: string; message?: string }) => void

// Permission modes, in Claude Code's Shift+Tab order.
export const MODES = [
  ["default", "Ask before edits", "Claude asks before each edit and command"],
  ["acceptEdits", "Auto-accept edits", "File edits run without asking; commands still ask"],
  ["plan", "Plan mode", "Claude reads and plans only, then asks you to approve the plan"],
] as const
export const modeName = (m?: string) => MODES.find((x) => x[0] === m)?.[1] ?? m ?? ""

// Fenced code: header with the file (a diff's "+++ b/…" line) and language; diff lines colored.
function CodeBlock({ children }: { children?: React.ReactNode }) {
  const code = isValidElement<{ className?: string; children?: React.ReactNode }>(children) ? children.props : undefined
  if (!code) return <pre>{children}</pre>
  const lang = /language-(\S+)/.exec(code.className ?? "")?.[1]
  const text = String(code.children ?? "").replace(/\n$/, "")
  const diff = lang === "diff" || lang === "patch"
  const file = diff ? text.match(/^\+\+\+ (?:b\/)?(.+)$/m)?.[1] : undefined
  const cls = (l: string) => (l.startsWith("+") && !l.startsWith("+++") ? "diff-add" : l.startsWith("-") && !l.startsWith("---") ? "diff-del" : undefined)
  return (
    <div className="code-block" data-testid="code-block">
      <div className="code-block-header"><span>{file ?? lang ?? "code"}</span>{file && <span>{lang}</span>}</div>
      <pre><code>{diff ? text.split("\n").map((l, i) => <span key={i} className={cls(l)}>{l}{"\n"}</span>) : text}</code></pre>
    </div>
  )
}
const Md = memo(({ text }: { text: string }) => <Markdown remarkPlugins={[remarkGfm, remarkBreaks]} components={{ pre: CodeBlock }}>{text}</Markdown>)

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
    for (const k of ["command", "planFilePath", "file_path", "path", "pattern", "url", "query", "description"]) if (typeof o[k] === "string") return o[k] as string
  }
  return JSON.stringify(input)
}
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s)

const CAP = 40
// One line per tool call (status, tool, target, duration); click shows the output.
function TermCard({ it, live }: { it: Tool; live: boolean }) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const cmd = summary(it.input)
  const [cls, icon, txt] = it.result === undefined
    ? live ? ["run-c", I.spin, "running"] : ["err-c", I.x, "stopped"]
    : it.isError ? ["err-c", I.x, "error"] : ["ok-c", I.check, "done"]
  const ms = it.start !== undefined && it.end !== undefined ? it.end - it.start : undefined
  const lines = (it.result ?? "").split("\n")
  const shown = all ? lines : lines.slice(0, CAP)
  return (
    <div data-testid="tool">
      <button type="button" className="tool-call-card" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tool-call-left"><span className={`ic ${cls}`} title={txt}>{icon}</span><b>{it.name}</b><span className="cmd">{cmd}</span></span>
        <span className="tool-call-right">{ms !== undefined ? (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`) : txt}<span className="chev">{I.chev}</span></span>
      </button>
      {open && (
        <pre className="tool-out">
          <span className="d">{it.name === "Bash" ? `$ ${cmd}` : cmd}</span>
          {it.result !== undefined ? "\n" + shown.join("\n") : "\n(no output yet)"}
          {lines.length > CAP && !all && <>{"\n"}<button type="button" className="btn sm" onClick={() => setAll(true)}>Show all ({lines.length} lines)</button></>}
        </pre>
      )}
    </div>
  )
}

// ExitPlanMode: the plan, then approve (optionally switching to auto-accept edits) or send it back with notes.
function PlanCard({ it, live, onAnswer }: { it: Perm; live: boolean; onAnswer: Answer }) {
  const [notes, setNotes] = useState<string | null>(null)
  const plan = String((it.input as { plan?: unknown })?.plan ?? "")
  const open = it.answer === undefined && live
  const [cls, txt] = open ? ["run", "Claude's plan is ready"]
    : it.answer === undefined ? ["", "Plan not answered: the turn was stopped"]
    : it.answer ? ["ok", "Plan approved"] : ["warn", "Sent back to keep planning"]
  return (
    <div className={`card-s ${cls} plan-card`} data-testid="plan">
      <div className="h">{I.check}{txt}</div>
      <div className="md plan-md"><Md text={plan} /></div>
      {open && notes === null && (
        <div className="btns">
          <button type="button" className="btn sm primary" data-testid="plan-accept-edits" onClick={() => onAnswer(it.requestId, true, false, { mode: "acceptEdits" })}>Approve + auto-accept edits</button>
          <button type="button" className="btn sm" data-testid="plan-approve" onClick={() => onAnswer(it.requestId, true)}>Approve</button>
          <button type="button" className="btn sm ghost" data-testid="plan-keep" onClick={() => setNotes("")}>Keep planning</button>
        </div>
      )}
      {open && notes !== null && (
        <form className="plan-notes" onSubmit={(e) => { e.preventDefault(); onAnswer(it.requestId, false, false, { message: notes.trim() || "Keep planning: the plan is not approved yet." }) }}>
          <textarea autoFocus rows={2} data-testid="plan-notes" aria-label="What to change in the plan" placeholder="What should change in the plan? (optional)" value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } else if (e.key === "Escape") { e.stopPropagation(); setNotes(null) } }} />
          <div className="btns">
            <button type="submit" className="btn sm primary" data-testid="plan-send-back">Send back</button>
            <button type="button" className="btn sm ghost" onClick={() => setNotes(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  )
}

function PermCard({ it, live, onAnswer }: { it: Perm; live: boolean; onAnswer: Answer }) {
  if (it.tool === "ExitPlanMode" && !it.auto) return <PlanCard it={it} live={live} onAnswer={onAnswer} />
  const bash = it.tool === "Bash"
  const cmd = summary(it.input)
  if (it.auto && it.always === "plan file") return <div className="autoline" data-testid="permission">{I.check}Plan file written · <code>{cut(cmd, 60)}</code></div>
  if (it.auto) return <div className="autoline" data-testid="permission">{I.check}Auto-allowed by rule <code>{it.always ?? it.rule}</code> in this chat</div>
  if (it.answer === undefined && live) return (
    <div className="card-s warn" data-testid="permission">
      <div className="h">{I.warn}{bash ? "Claude wants to run a Bash command" : `Claude wants to use ${it.tool}`}</div>
      {it.description && <div className="txt">{it.description}</div>}
      <pre>{bash ? `$ ${cmd}` : cmd}</pre>
      <div className="btns">
        <button type="button" className="btn sm primary" data-testid="allow" onClick={() => onAnswer(it.requestId, true)}>Allow</button>
        {it.rule && <button type="button" className="btn sm" data-testid="always" onClick={() => onAnswer(it.requestId, true, true)}>Always allow “{it.rule}” in this chat</button>}
        <button type="button" className="btn sm ghost" data-testid="deny" onClick={() => onAnswer(it.requestId, false)}>Deny</button>
      </div>
    </div>
  )
  const [cls, icon, txt] = it.answer === undefined ? ["", I.x, "Cancelled: the turn was stopped"]
    : it.answer ? ["ok-c", I.check, it.always ? `Allowed; “${it.always}” is now auto-allowed in this chat` : "Allowed"]
    : ["err-c", I.x, "Denied"]
  return <div className={`decided ${cls}`} data-testid="permission">{icon}{txt} · <code>{cut(cmd, 48)}</code></div>
}

function Think({ a, live }: { a: Asst; live: boolean }) {
  const [open, setOpen] = useState(false)
  if (!a.thinking) return null
  if (live && !a.text) return <button type="button" className="think">{I.spin}Thinking…</button>
  const secs = a.thinkStart !== undefined && a.thinkEnd !== undefined ? ` ${Math.max(1, Math.round((a.thinkEnd - a.thinkStart) / 1000))}s` : ""
  return (
    <>
      <button type="button" className={`think${open ? " open" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}><span className="chev">{I.chev}</span>Thought{secs ? ` for${secs}` : ""}</button>
      {open && <div className="think-body">{a.thinking}</div>}
    </>
  )
}


interface ListProps { items: Item[]; busy: boolean; profile?: string; model?: string; pinned?: boolean; onAnswer: Answer; onToAuto: () => void }

// Splits items into turns: user / model / switch / warn / error lines stand alone, the rest join the current `.a` block.
export function Messages({ items, busy, profile, model, pinned, onAnswer, onToAuto }: ListProps) {
  const acct = useAcct()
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
        <div className="meta"><span className="brand-logo sm" aria-hidden="true">cx</span><span>ccx · profile <span className="acct">{acct(first?.profile ?? profile)}</span></span><span className="mdl">· {modelName(first?.model ?? model)}</span></div>
        {b.parts.map((p, i) => {
          if (p.kind === "assistant") {
            const streaming = live && i === b.parts.length - 1
            return [
              <Think key={`t${i}`} a={p} live={streaming} />,
              p.text ? <div key={`m${i}`} className="md"><Md text={p.text} />{streaming && <span className="caret" />}</div> : null,
            ]
          }
          if (p.kind === "tool") return p.name === "ExitPlanMode" ? null : <TermCard key={i} it={p} live={live} />
          if (p.kind === "permission") return <PermCard key={i} it={p} live={live} onAnswer={onAnswer} />
          if (p.kind === "end") return <div key={i} className="note" data-testid="msg-end">Stopped as requested. The session is kept; send a message to continue.</div>
          if (p.kind === "notice") return <div key={i} className="note">{p.text}</div>
          return null
        })}
      </div>,
    )
  }
  items.forEach((it, i) => {
    const alone = it.kind === "user" || it.kind === "model" || it.kind === "effort" || it.kind === "mode" || it.kind === "switch" || it.kind === "warn" || (it.kind === "end" && !it.interrupted)
    if (!alone) { if (!block) block = { key: i, parts: [] }; block.parts.push(it); return }
    flush(false)
    out.push(<Line key={i} it={it} pinned={pinned} busy={busy} onToAuto={onToAuto} />)
  })
  flush(true)
  return <>{out}</>
}

function Line({ it, pinned, busy, onToAuto }: { it: Item; pinned?: boolean; busy: boolean; onToAuto: () => void }) {
  const acct = useAcct()
  switch (it.kind) {
    case "user": return (
      <div className="u-row" data-testid="msg-user"><div className="u">
        {it.images?.length ? <div className="u-imgs">{it.images.map((src, i) => <img key={i} src={src} alt={`Image ${i + 1}`} data-testid="msg-image" />)}</div> : null}
        {it.text && <p style={{ whiteSpace: "pre-wrap" }}>{it.text}</p>}
      </div></div>
    )
    case "model": return <div className="mdiv" data-testid="msg-model"><span>{I.cpu}Switched to {modelName(it.model)} from this turn · same session</span></div>
    case "effort": return <div className="mdiv" data-testid="msg-effort"><span>{I.cpu}Effort {it.effort ?? "default"} from this turn · same session</span></div>
    case "mode": return <div className="mdiv" data-testid="msg-mode"><span>{I.cpu}{modeName(it.mode)} from here</span></div>
    case "switch": return (
      <div className="card-s run banner" data-testid="msg-switch">
        <div className="h">{I.swap}{it.reason === "pin" ? "Profile pinned" : "Account switched automatically"}</div>
        <div className="txt">{it.reason === "pin"
          ? <>Pinned to <b>{acct(it.to)}</b>. From the next turn this chat runs on that account, same session.</>
          : <>Moved from <b>{acct(it.from)}</b> to <b>{acct(it.to)}</b>{it.pct !== undefined && <> because {acct(it.from)} used {it.pct}% of its 5-hour quota</>}. Same session: Claude rereads the history; earlier thinking does not carry over.</>}</div>
      </div>
    )
    case "warn": return (
      <div className={`card-s ${it.noTarget ? "err" : "warn"} banner`} data-testid="msg-warn">
        <div className="h">{I.warn}{acct(it.profile)} used {it.pct}% of its 5-hour quota</div>
        <div className="txt">{it.noTarget ? "No account under the threshold to switch to." : "This pane is pinned, so ccx does not switch past the threshold."}</div>
        {pinned && !it.noTarget && !busy && <div className="btns"><button type="button" className="btn sm" data-testid="unpin" onClick={onToAuto}>{I.auto}Switch to Auto</button></div>}
      </div>
    )
    case "end": return (
      <div className="card-s err banner" data-testid="msg-end"><div className="h">{I.warn}This turn could not run</div><div className="txt" style={{ whiteSpace: "pre-wrap" }}>{it.error}</div></div>
    )
    default: return null
  }
}
