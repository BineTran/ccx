import { useRef } from "react"
import type { Node } from "./layout"

const clamp = (r: number) => Math.min(85, Math.max(15, r))

// Two cells and a divider, same DOM as prototype v6 (.split/.cell/.divider). r = size of a, in percent.
// Drag with the pointer, or focus the divider and use the arrow keys (5% steps). Off on phones (≤700px).
export function Split({ node, onRatio, children }: { node: Extract<Node, { t: "s" }>; onRatio: (r: number) => void; children: [React.ReactNode, React.ReactNode] }) {
  const box = useRef<HTMLDivElement>(null)
  const r = node.r ?? 50
  const row = node.dir === "h"
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (window.innerWidth <= 700 || !box.current) return
    e.preventDefault()
    const d = e.currentTarget
    const b = box.current.getBoundingClientRect()
    d.setPointerCapture(e.pointerId)
    d.classList.add("drag")
    const move = (ev: PointerEvent) => onRatio(clamp(Math.round((row ? (ev.clientX - b.left) / b.width : (ev.clientY - b.top) / b.height) * 1000) / 10))
    const up = () => { d.classList.remove("drag"); d.removeEventListener("pointermove", move); d.removeEventListener("pointerup", up) }
    d.addEventListener("pointermove", move)
    d.addEventListener("pointerup", up)
  }
  const key = (e: React.KeyboardEvent) => {
    const step = ({ ArrowLeft: -5, ArrowUp: -5, ArrowRight: 5, ArrowDown: 5 } as Record<string, number>)[e.key]
    if (step) { e.preventDefault(); onRatio(clamp(r + step)) }
  }
  return (
    <div ref={box} className={row ? "split" : "split col"}>
      <div className="cell" style={{ flexGrow: r }}>{children[0]}</div>
      <div className="divider" tabIndex={0} role="separator" aria-label="Kéo để đổi kích thước pane" aria-valuenow={r}
        onPointerDown={down} onKeyDown={key} />
      <div className="cell" style={{ flexGrow: 100 - r }}>{children[1]}</div>
    </div>
  )
}
