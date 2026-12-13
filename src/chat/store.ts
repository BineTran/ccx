import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../paths.ts';
import { writeFileAtomic } from '../profiles.ts';
import type { SlashCommands } from './normalize.ts';

export interface ChatMeta {
  id: string;
  title: string;
  folder: string;
  profile: string;
  pinned: boolean;
  sessionId?: string;
  model?: string; // opus | sonnet | haiku; none = CCX_CHAT_MODEL or claude's default
  effort?: string; // low | medium | high | xhigh | max; none = the model's default
  mode?: string; // plan | acceptEdits; none = default permission mode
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
// Last slash command list claude reported per folder (skills differ per folder), for the composer's "/" menu.
const commandsFile = () => path.join(paths().chat, 'commands.json');
export function readCommands(): Record<string, SlashCommands> {
  try {
    const o = JSON.parse(fs.readFileSync(commandsFile(), 'utf8'));
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}
export function writeCommands(o: Record<string, SlashCommands>): void {
  fs.mkdirSync(paths().chat, { recursive: true });
  writeFileAtomic(commandsFile(), JSON.stringify(o, null, 2) + '\n');
}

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

// Current git branch of a folder, read from .git files (no `git` process). Walks up to the repo root;
// follows a worktree's `gitdir:` file; detached HEAD gives the short sha; no repo gives undefined.
export function gitBranch(folder: string): string | undefined {
  for (let dir = path.resolve(folder); ; dir = path.dirname(dir)) {
    const dotGit = path.join(dir, '.git');
    let st: fs.Stats | undefined;
    try { st = fs.statSync(dotGit); } catch { /* keep walking */ }
    if (st) {
      try {
        let gitDir = dotGit;
        if (st.isFile()) {
          const m = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/m);
          if (!m) return undefined;
          gitDir = path.resolve(dir, m[1].trim());
        }
        const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
        const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
        if (ref) return ref[1];
        return /^[0-9a-f]{7,}$/i.test(head) ? head.slice(0, 7) : undefined;
      } catch {
        return undefined;
      }
    }
    if (path.dirname(dir) === dir) return undefined;
  }
}
