import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react"
import { api } from "@/lib/api"

// The composer's "/" menu (chat pane and new-chat pane). Names come from claude's init in the folder
// (GET /api/commands?folder=, the last chat there), so skills such as /hrf-review show only where they
// exist. Terminal-only commands are left out.
export interface Commands { commands: string[]; skills: string[]; terminal: string[]; ccx: string[] }
export interface SlashItem { name: string; kind: "ccx" | "skill" | "command"; desc?: string }

const CCX_DESC: Record<string, string> = {
  plan: "Plan mode on/off · /plan <task> plans that task",
  model: "Model for the next turn: opus, sonnet, haiku",
  effort: "Reasoning effort: default, low … max",
}

function useCommands(folder: string, sessionId?: string): Commands | null {
  const [c, setC] = useState<Commands | null>(null)
  // Again after each new session: the first init in a folder brings its list.
  useEffect(() => { api<Commands>(`/api/commands?folder=${encodeURIComponent(folder)}`).then(setC, () => {}) }, [folder, sessionId])
  return c
}

// Text typed so far when the draft is only "/name" (no space yet); otherwise no menu.
export const slashQuery = (draft: string) => /^\/([\w:.-]*)$/.exec(draft)?.[1]

export function slashItems(c: Commands | null, q: string, max = 12): SlashItem[] {
  const ccx = c?.ccx ?? ["plan", "model", "effort"]
  const skip = new Set([...ccx, ...(c?.terminal ?? [])])
  const skills = new Set(c?.skills ?? [])
  const all: SlashItem[] = [
    ...ccx.map((name) => ({ name, kind: "ccx" as const, desc: CCX_DESC[name] })),
    ...(c?.commands ?? []).filter((n) => !skip.has(n) && !n.startsWith("_")).map((name) => ({ name, kind: skills.has(name) ? ("skill" as const) : ("command" as const) })),
  ]
  const s = q.toLowerCase()
  return [...all.filter((i) => i.name.toLowerCase().startsWith(s)), ...all.filter((i) => !i.name.toLowerCase().startsWith(s) && i.name.toLowerCase().includes(s))].slice(0, max)
}

// Menu + key handling for a composer. onKeyDown returns true when it used the key.
export function useSlash(o: { folder: string; sessionId?: string; draft: string; setDraft: (v: string) => void }): { menu: ReactNode; onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean } {
  const cmds = useCommands(o.folder, o.sessionId)
  const [sel, setSel] = useState(0)
  const [hideFor, setHideFor] = useState<string | null>(null) // Esc closes the menu for this draft
  const q = slashQuery(o.draft)
  const items = q !== undefined && hideFor !== o.draft ? slashItems(cmds, q) : []
  useEffect(() => setSel(0), [q])
  const cur = Math.min(sel, items.length - 1)
  const pick = (it: SlashItem) => o.setDraft(`/${it.name} `)
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!items.length || e.nativeEvent.isComposing) return false
    const it = items[cur]
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setSel((cur + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length)
    else if (e.key === "Tab" && !e.shiftKey) pick(it)
    else if (e.key === "Escape") { e.stopPropagation(); setHideFor(o.draft) }
    // Enter completes; on a full name ("/context") it sends, like Claude Code.
    else if (e.key === "Enter" && !e.shiftKey && o.draft !== `/${it.name}`) pick(it)
    else return false
    e.preventDefault()
    return true
  }
  return { menu: items.length ? <SlashMenu items={items} sel={cur} onPick={pick} onHover={setSel} /> : null, onKeyDown }
}

function SlashMenu({ items, sel, onPick, onHover }: { items: SlashItem[]; sel: number; onPick: (i: SlashItem) => void; onHover: (n: number) => void }) {
  return (
    <div className="slash-menu" role="listbox" data-testid="slash-menu">
      {items.map((it, n) => (
        <button key={it.name} type="button" role="option" aria-selected={n === sel} className={`slash-row${n === sel ? " on" : ""}`} data-testid="slash-opt"
          onMouseDown={(e) => { e.preventDefault(); onPick(it) }} onMouseEnter={() => onHover(n)}>
          <span className="mono">/{it.name}</span>
          <span className={`slash-kind ${it.kind}`}>{it.kind}</span>
          {it.desc && <span className="desc">{it.desc}</span>}
        </button>
      ))}
    </div>
  )
}
