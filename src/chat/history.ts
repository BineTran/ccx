import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../paths.ts';
import { projectSlug } from '../profiles.ts';
import type { ChatEvent } from './normalize.ts';

// Rebuilds a closed chat from Claude Code's transcript (~/.claude/projects/<slug>/<session>.jsonl,
// shared by every profile). Only conversation lines count; meta, sidechains and bookkeeping are skipped.
export function transcriptPath(folder: string, sessionId: string): string {
  const root = path.join(paths().claude, 'projects');
  const p = path.join(root, projectSlug(folder), `${sessionId}.jsonl`);
  if (fs.existsSync(p)) return p;
  // Claude stores some folders (long paths) under another slug: find the session file anywhere.
  try {
    for (const d of fs.readdirSync(root)) {
      const q = path.join(root, d, `${sessionId}.jsonl`);
      if (fs.existsSync(q)) return q;
    }
  } catch { /* no projects dir */ }
  return p;
}

// A long session keeps only its last events, so the page stays fast; a notice says what was left out.
export const HISTORY_MAX = 2000;
export function capHistory(evs: ChatEvent[], max = HISTORY_MAX): ChatEvent[] {
  if (evs.length <= max) return evs;
  let from = evs.length - max;
  while (from < evs.length && evs[from].type !== 'user') from++; // start at a prompt, not mid-turn
  if (from === evs.length) from = evs.length - max;
  return [{ type: 'notice', text: `${from} earlier events of this long session are not shown` }, ...evs.slice(from)];
}

// "<command-name>/context</command-name>…<command-args>x</command-args>" → "/context x" (what the user typed).
export function slashCommand(c: string): string | undefined {
  if (!c.startsWith('<command-')) return undefined; // skills may put <command-message> first
  const name = c.match(/<command-name>(\/[^<]+)<\/command-name>/)?.[1];
  if (!name) return undefined;
  const args = c.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]?.trim();
  return args ? `${name} ${args}` : name;
}

export function historyEvents(lines: string[]): ChatEvent[] {
  const out: ChatEvent[] = [];
  for (const line of lines) {
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.isMeta || e.isSidechain) continue;
    // A local slash command's output: system/local_command with <local-command-stdout>…</local-command-stdout>.
    if (e.type === 'system' && e.subtype === 'local_command' && typeof e.content === 'string') {
      const t = e.content.match(/<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/)?.[1]?.trim();
      if (t) out.push({ type: 'text', text: t });
      continue;
    }
    if (e.type !== 'user' && e.type !== 'assistant') continue;
    const c = e.message?.content;
    if (e.type === 'user') {
      if (typeof c === 'string') {
        const cmd = slashCommand(c);
        if (cmd) out.push({ type: 'user', text: cmd });
        else if (!c.startsWith('<')) out.push({ type: 'user', text: c }); // other <…> lines are CLI noise
        continue;
      }
      // Pasted images (base64 image blocks) go on the prompt's bubble; images alone still make one.
      const images = (Array.isArray(c) ? c : [])
        .filter((b: any) => b?.type === 'image' && b.source?.type === 'base64' && b.source.data)
        .map((b: any) => `data:${b.source.media_type};base64,${b.source.data}`);
      let shown = false;
      for (const b of Array.isArray(c) ? c : []) {
        if (b?.type === 'tool_result') {
          const content = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x: any) => x?.text ?? '').join('') : '';
          out.push({ type: 'tool_result', id: b.tool_use_id, content, isError: !!b.is_error });
        } else if (b?.type === 'text' && typeof b.text === 'string') {
          if (b.text.startsWith('[Request interrupted')) out.push({ type: 'result', ok: false, interrupted: true });
          else if (!b.text.startsWith('<')) {
            out.push(images.length && !shown ? { type: 'user', text: b.text, images } : { type: 'user', text: b.text });
            shown = true;
          }
        }
      }
      if (images.length && !shown) out.push({ type: 'user', text: '', images });
      continue;
    }
    for (const b of Array.isArray(c) ? c : []) {
      if (b?.type === 'text' && b.text) out.push({ type: 'text', text: b.text });
      else if (b?.type === 'thinking' && b.thinking) out.push({ type: 'thinking', text: b.thinking });
      else if (b?.type === 'tool_use') out.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input });
    }
  }
  return out;
}

export function readHistory(folder: string, sessionId: string): ChatEvent[] {
  try {
    return capHistory(historyEvents(fs.readFileSync(transcriptPath(folder, sessionId), 'utf8').split('\n')));
  } catch {
    return [];
  }
}
