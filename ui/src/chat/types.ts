export type { ChatEvent } from "../../../src/chat/normalize.ts"

export interface ProfileInfo { name: string; email: string | null; isMain: boolean }
export interface ChatInfo extends ChatMetaLite { live: boolean; busy: boolean }
interface ChatMetaLite { id: string; title: string; folder: string; profile: string; pinned: boolean; model?: string; effort?: string; mode?: string; sessionId?: string; updatedAt: string; branch?: string }
// A Claude Code session started outside ccx chat (GET /api/sessions); opening it imports it.
export interface CliSession { sessionId: string; folder: string; title: string; updatedAt: string; branch?: string; profile?: string; active: boolean }
export interface UsageRow { name: string; state: string; fiveHour?: number; sevenDay?: number; resetsAt: string | null }
export interface UsageInfo { switchAt: number; switchAtFixed?: boolean; usage: UsageRow[] }
export interface AppState { profiles: ProfileInfo[]; defaultProfile: string; chats: ChatInfo[]; recentFolders: string[]; cwd?: string }
