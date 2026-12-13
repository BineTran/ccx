import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react"

// Popover menu and toast, same DOM and behaviour as prototype v6: one menu at a time, placed at a
// point and kept on screen, first item focused, arrow keys move, Esc / outside click / resize close.
export type MenuRow =
  | "-"
  | { header: string }
  | { label: string; icon?: React.ReactNode; kbd?: string; disabled?: boolean; checked?: boolean; extra?: React.ReactNode; testid?: string; onSelect: () => void }

interface Overlay { menu: (rows: MenuRow[], x: number, y: number) => void; toast: (msg: string) => void }
const Ctx = createContext<Overlay>({ menu: () => {}, toast: () => {} })
export const useOverlay = () => useContext(Ctx)

export function OverlayProvider({ children }: { children: React.ReactNode }) {
  const [pop, setPop] = useState<{ rows: MenuRow[]; x: number; y: number } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const el = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const close = useCallback(() => setPop(null), [])
  const menu = useCallback((rows: MenuRow[], x: number, y: number) => setPop((p) => (p ? null : { rows, x, y })), [])
  const toast = useCallback((m: string) => { setMsg(m); clearTimeout(timer.current); timer.current = setTimeout(() => setMsg(null), 2800) }, [])

  useLayoutEffect(() => {
    const d = el.current
    if (!pop || !d) return
    d.style.left = Math.max(8, Math.min(pop.x, window.innerWidth - d.offsetWidth - 8)) + "px"
    d.style.top = Math.max(8, Math.min(pop.y, window.innerHeight - d.offsetHeight - 8)) + "px"
    d.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true })
  }, [pop])
  useEffect(() => {
    if (!pop) return
    const down = (e: PointerEvent) => { if (!el.current?.contains(e.target as Node) && !(e.target as Element).closest?.("[data-pop-trigger]")) close() }
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close() } }
    window.addEventListener("pointerdown", down, true)
    window.addEventListener("keydown", key, true)
    window.addEventListener("resize", close)
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key, true); window.removeEventListener("resize", close) }
  }, [pop, close])

  const arrows = (e: React.KeyboardEvent) => {
    const btns = [...(el.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])]
    const i = btns.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === "ArrowDown") { e.preventDefault(); btns[(i + 1) % btns.length]?.focus() }
    else if (e.key === "ArrowUp") { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length]?.focus() }
  }

  return (
    <Ctx.Provider value={{ menu, toast }}>
      {children}
      {pop && (
        <div ref={el} className="pop" role="menu" onKeyDown={arrows} style={{ left: pop.x, top: pop.y }}>
          {pop.rows.map((r, i) => {
            if (r === "-") return <hr key={i} />
            if ("header" in r) return <div key={i} className="lbl">{r.header}</div>
            return (
              <button key={i} type="button" role={r.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={r.checked} disabled={r.disabled}
                data-testid={r.testid} onClick={() => { close(); r.onSelect() }}>
                {r.icon}<span>{r.label}</span>{r.extra}
                {r.checked === undefined ? <kbd>{r.kbd ?? ""}</kbd> : r.checked ? <CheckIcon /> : <span style={{ width: 14, flex: "none" }} />}
              </button>
            )
          })}
        </div>
      )}
      {msg && <div className="toast" role="status">{msg}</div>}
    </Ctx.Provider>
  )
}

const CheckIcon = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
