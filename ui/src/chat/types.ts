export type { ChatEvent } from "../../../src/chat/normalize.ts"

export interface ProfileInfo { name: string; email: string | null; isMain: boolean }
export interface ChatInfo extends ChatMetaLite { live: boolean; busy: boolean }
interface ChatMetaLite { id: string; title: string; folder: string; profile: string; pinned: boolean; sessionId?: string; updatedAt: string }
export interface AppState { profiles: ProfileInfo[]; defaultProfile: string; chats: ChatInfo[]; recentFolders: string[] }
