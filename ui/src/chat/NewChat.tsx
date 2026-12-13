import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { post } from "@/lib/api"
import { useProfileLabel } from "./prefs"
import type { AppState, ChatInfo } from "./types"

export function NewChat({ state, onCreated }: { state: AppState; onCreated: (c: ChatInfo) => void }) {
  const label = useProfileLabel()
  const [folder, setFolder] = useState(state.recentFolders[0] ?? "")
  const [profile, setProfile] = useState("auto")
  const [error, setError] = useState<string | null>(null)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    post<ChatInfo>("/api/chats", { folder, profile }).then((c) => onCreated({ ...c, live: false, busy: false }), (err) => setError(String(err.message ?? err)))
  }
  return (
    <form onSubmit={submit} className="mx-auto flex w-full max-w-md flex-col gap-3 p-6 text-sm" data-testid="new-chat">
      <h2 className="font-heading text-base font-medium">Chat mới</h2>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">Thư mục</span>
        <Input data-testid="folder" list="recent-folders" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="~/work/du-an" required />
        <datalist id="recent-folders">{state.recentFolders.map((f) => <option key={f} value={f} />)}</datalist>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">Profile</span>
        <select data-testid="profile" value={profile} onChange={(e) => setProfile(e.target.value)}
          className="h-8 rounded-md border bg-background px-2">
          <option value="auto">Tự động: account còn nhiều quota nhất, tự chuyển khi gần hết</option>
          {state.profiles.map((p) => <option key={p.name} value={p.name}>{label(p.name)}{p.email && label(p.name) === p.name ? ` · ${p.email}` : ""}</option>)}
        </select>
      </label>
      {error && <p className="text-destructive">{error}</p>}
      <Button type="submit" data-testid="create">Bắt đầu</Button>
    </form>
  )
}
