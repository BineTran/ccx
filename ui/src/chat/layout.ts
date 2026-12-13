// Split tree, same shape as the prototype: a leaf is one pane, a split holds two children.
export type Node =
  | { t: "l"; id: string; chatId: string | null }
  | { t: "s"; id: string; dir: "h" | "v"; r?: number; a: Node; b: Node } // r = size of a, in percent

export const MAX_PANES = 8
let n = 0
const uid = () => `${Date.now().toString(36)}-${(n++).toString(36)}`
export const leaf = (chatId: string | null = null): Node => ({ t: "l", id: uid(), chatId })

export function leaves(t: Node): Extract<Node, { t: "l" }>[] {
  return t.t === "l" ? [t] : [...leaves(t.a), ...leaves(t.b)]
}

function map(t: Node, f: (l: Extract<Node, { t: "l" }>) => Node): Node {
  return t.t === "l" ? f(t) : { ...t, a: map(t.a, f), b: map(t.b, f) }
}

// Returns the new tree and the new leaf's id (null when the pane limit is reached).
export function split(t: Node, leafId: string, dir: "h" | "v"): [Node, string | null] {
  if (leaves(t).length >= MAX_PANES) return [t, null]
  const fresh = leaf()
  return [map(t, (l) => (l.id === leafId ? { t: "s", id: uid(), dir, a: l, b: fresh } : l)), fresh.id]
}

export function close(t: Node, leafId: string): Node {
  if (t.t === "l") return t
  if (t.a.t === "l" && t.a.id === leafId) return t.b
  if (t.b.t === "l" && t.b.id === leafId) return t.a
  return { ...t, a: close(t.a, leafId), b: close(t.b, leafId) }
}

export const setChat = (t: Node, leafId: string, chatId: string | null) => map(t, (l) => (l.id === leafId ? { ...l, chatId } : l))

export function setRatio(t: Node, splitId: string, r: number): Node {
  if (t.t === "l") return t
  if (t.id === splitId) return { ...t, r }
  return { ...t, a: setRatio(t.a, splitId, r), b: setRatio(t.b, splitId, r) }
}
