import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../paths.ts';
import { projectSlug } from '../profiles.ts';
import type { ChatEvent } from './normalize.ts';

// Rebuilds a closed chat from Claude Code's transcript (~/.claude/projects/<slug>/<session>.jsonl,
// shared by every profile). Only conversation lines count; meta, sidechains and bookkeeping are skipped.
export function transcriptPath(folder: string, sessionId: string): string {
  return path.join(paths().claude, 'projects', projectSlug(folder), `${sessionId}.jsonl`);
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
    if ((e.type !== 'user' && e.type !== 'assistant') || e.isMeta || e.isSidechain) continue;
    const c = e.message?.content;
    if (e.type === 'user') {
      if (typeof c === 'string') {
        if (!c.startsWith('<')) out.push({ type: 'user', text: c }); // <command-…>/<local-command-…> are CLI noise
        continue;
      }
      for (const b of Array.isArray(c) ? c : []) {
        if (b?.type === 'tool_result') {
          const content = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x: any) => x?.text ?? '').join('') : '';
          out.push({ type: 'tool_result', id: b.tool_use_id, content, isError: !!b.is_error });
        } else if (b?.type === 'text' && typeof b.text === 'string') {
          if (b.text.startsWith('[Request interrupted')) out.push({ type: 'result', ok: false, interrupted: true });
          else if (!b.text.startsWith('<')) out.push({ type: 'user', text: b.text });
        }
      }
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
    return historyEvents(fs.readFileSync(transcriptPath(folder, sessionId), 'utf8').split('\n'));
  } catch {
    return [];
  }
}
