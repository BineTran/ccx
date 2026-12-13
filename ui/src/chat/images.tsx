import { useRef, useState } from "react"
import { I } from "./icons"
import { useOverlay } from "./overlay"

// Images pasted into a composer (⌘V): thumbnails above the text with a remove button, sent with the
// next message as `images` ({ mediaType, data } base64). Limits match the server (src/chat/chats.ts parseImages).
export interface Pasted { mediaType: string; data: string; url: string }
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"]
const MAX_IMAGES = 5
const MAX_B64 = 5 * 1024 * 1024
const MAX_EDGE = 1568 // Claude scales larger images down to this anyway; doing it here keeps the request small

const dataUrl = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(f) })

// PNG and JPEG above MAX_EDGE are scaled down (same type; JPEG at 0.9). GIF and WebP are sent as they are.
async function prepare(f: File): Promise<Pasted> {
  let url = await dataUrl(f)
  if (f.type === "image/png" || f.type === "image/jpeg") {
    const bmp = await createImageBitmap(f)
    const k = MAX_EDGE / Math.max(bmp.width, bmp.height)
    if (k < 1) {
      const c = document.createElement("canvas")
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
      c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height)
      url = c.toDataURL(f.type, 0.9)
    }
    bmp.close()
  }
  return { mediaType: f.type, data: url.slice(url.indexOf(",") + 1), url }
}

export function useImages() {
  const { toast } = useOverlay()
  const [images, setImagesRaw] = useState<Pasted[]>([])
  const cur = useRef<Pasted[]>([]) // latest list, so two quick pastes both count toward the limit
  const set = (l: Pasted[]) => { cur.current = l; setImagesRaw(l) }

  const add = async (files: File[]) => {
    const room = MAX_IMAGES - cur.current.length
    if (files.length > room) toast(`Up to ${MAX_IMAGES} images per message.`)
    const ready: Pasted[] = []
    for (const f of files.slice(0, Math.max(0, room))) {
      try {
        const p = await prepare(f)
        if (p.data.length > MAX_B64) toast("Image is larger than 5 MB, skipped.")
        else ready.push(p)
      } catch { toast("Could not read the pasted image.") }
    }
    if (ready.length) set([...cur.current, ...ready].slice(0, MAX_IMAGES))
  }
  // Only images are taken over; pasting text keeps the browser's default.
  const onPaste = (e: React.ClipboardEvent) => {
    const files = [...e.clipboardData.files].filter((f) => TYPES.includes(f.type))
    if (!files.length) return
    e.preventDefault()
    void add(files)
  }
  const remove = (i: number) => set(cur.current.filter((_, j) => j !== i))
  const clear = () => set([])
  const payload = () => cur.current.map(({ mediaType, data }) => ({ mediaType, data }))
  const strip = images.length > 0 && (
    <div className="att-strip" data-testid="attachments">
      {images.map((im, i) => (
        <span className="att" key={`${i}-${im.data.length}`}>
          <img src={im.url} alt={`Pasted image ${i + 1}`} />
          <button type="button" aria-label={`Remove image ${i + 1}`} title="Remove" data-testid="att-remove" onClick={() => remove(i)}>{I.x}</button>
        </span>
      ))}
    </div>
  )
  return { images, onPaste, clear, payload, strip }
}
