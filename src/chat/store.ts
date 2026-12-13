import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../paths.ts';
import { writeFileAtomic } from '../profiles.ts';

export interface ChatMeta {
  id: string;
  title: string;
  folder: string;
  profile: string;
  pinned: boolean;
  sessionId?: string;
  model?: string; // opus | sonnet | haiku; none = CCX_CHAT_MODEL or claude's default
  allow?: string[]; // "always allow" rules of this chat, see ruleOf() in chats.ts
  createdAt: string;
  updatedAt: string;
}

const file = () => path.join(paths().chat, 'chats.json');

export function readChats(): ChatMeta[] {
  try {
    const list = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function writeChats(list: ChatMeta[]): void {
  fs.mkdirSync(paths().chat, { recursive: true });
  writeFileAtomic(file(), JSON.stringify(list, null, 2) + '\n');
}

export function recentFolders(list: ChatMeta[], n = 8): string[] {
  return [...new Set([...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((c) => c.folder))].slice(0, n);
}

// UI settings that outlive a run (~/.ccx/chat/settings.json).
export interface ChatSettings {
  switchAt?: number; // 5-hour percent at which unpinned chats move to another account
}
const settingsFile = () => path.join(paths().chat, 'settings.json');
export function readSettings(): ChatSettings {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}
export function writeSettings(s: ChatSettings): void {
  writeFileAtomic(settingsFile(), JSON.stringify(s, null, 2) + '\n');
}
