import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../paths.ts';

// Claude Code sessions started outside ccx chat (terminal, IDE, desktop). Every profile's `projects`
// is a symlink to ~/.claude/projects, so one folder holds them all. Only the head (cwd, branch, first
// prompt) and the tail (newest title) of each transcript are read; results are cached per file mtime.
export interface CliSession {
  sessionId: string;
  folder: string;
  title: string;
  updatedAt: string;
  branch?: string;
  owner?: string; // accountUuid of the session-owner line: who ran it (mapped to a profile by chats.ts)
  active: boolean; // written in the last 2 minutes: probably still open somewhere
}

interface Info { cwd?: string; branch?: string; title?: string; prompt?: string; owner?: string }
const HEAD = 64 * 1024;
const TAIL = 256 * 1024;
const ACTIVE_MS = 2 * 60 * 1000;
const cache = new Map<string, { mtimeMs: number; size: number; info: Info }>();

function readSlice(fd: number, start: number, len: number): string {
  const buf = Buffer.alloc(len);
  const n = fs.readSync(fd, buf, 0, len, start);
  return buf.subarray(0, n).toString('utf8');
}

// First real prompt of a user line: plain text that is not CLI noise (<command-…>, hooks, interrupts).
function promptOf(e: any): string | undefined {
  if (e.type !== 'user' || e.isMeta || e.isSidechain) return undefined;
  const c = e.message?.content;
  const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b: any) => b?.type === 'text').map((b: any) => b.text) : [];
  return texts.find((t: unknown) => typeof t === 'string' && t.trim() && !t.startsWith('<') && !t.startsWith('[Request interrupted'));
}

const lines = (s: string) => s.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); // cut lines at the edges fail and drop

export function sessionInfo(file: string, size: number): Info {
  const fd = fs.openSync(file, 'r');
  try {
    const info: Info = {};
    for (const e of lines(readSlice(fd, 0, Math.min(HEAD, size)))) {
      if (!info.owner && e.type === 'session-owner' && typeof e.accountUuid === 'string') info.owner = e.accountUuid;
      if (!info.cwd && typeof e.cwd === 'string') info.cwd = e.cwd;
      if (!info.branch && typeof e.gitBranch === 'string' && e.gitBranch && e.gitBranch !== 'HEAD') info.branch = e.gitBranch;
      info.prompt ??= promptOf(e);
    }
    // Titles are rewritten through the file: the newest in the tail wins; custom (/rename) beats AI.
    const titleIn = (text: string) => {
      let custom: string | undefined, ai: string | undefined;
      for (const e of lines(text)) {
        if (e.type === 'custom-title' && typeof e.customTitle === 'string') custom = e.customTitle;
        if (e.type === 'ai-title' && typeof e.aiTitle === 'string') ai = e.aiTitle;
      }
      return custom ?? ai;
    };
    info.title = titleIn(readSlice(fd, Math.max(0, size - TAIL), Math.min(TAIL, size))) ?? (size > TAIL ? titleIn(readSlice(fd, 0, HEAD)) : undefined);
    return info;
  } finally {
    fs.closeSync(fd);
  }
}

export function scanSessions(known: Set<string>, now = Date.now()): CliSession[] {
  const root = path.join(paths().claude, 'projects');
  let dirs: string[] = [];
  try { dirs = fs.readdirSync(root); } catch { return []; }
  const out: CliSession[] = [];
  const folderOk = new Map<string, boolean>();
  for (const d of dirs) {
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(root, d)); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const sessionId = n.slice(0, -6);
      if (known.has(sessionId)) continue;
      const file = path.join(root, d, n);
      let st: fs.Stats;
      try { st = fs.statSync(file); } catch { continue; }
      if (!st.isFile()) continue;
      let c = cache.get(file);
      if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
        try { c = { mtimeMs: st.mtimeMs, size: st.size, info: sessionInfo(file, st.size) }; } catch { continue; }
        cache.set(file, c);
      }
      const { cwd, prompt, title, branch, owner } = c.info;
      if (!cwd || !prompt) continue;
      if (!folderOk.has(cwd)) folderOk.set(cwd, fs.existsSync(cwd) && fs.statSync(cwd).isDirectory());
      if (!folderOk.get(cwd)) continue;
      const t = (title || prompt).trim().replace(/\s+/g, ' ');
      out.push({ sessionId, folder: cwd, title: t.slice(0, title ? 80 : 60) || 'Untitled', updatedAt: st.mtime.toISOString(), ...(branch ? { branch } : {}), ...(owner ? { owner } : {}), active: now - st.mtimeMs < ACTIVE_MS });
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const cacheSize = () => cache.size; // tests
