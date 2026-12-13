import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import { normalize } from './normalize.ts';
import type { ChatEvent } from './normalize.ts';

// A pasted image as claude's stream-json input takes it (base64 without the data: prefix).
export interface ChatImage { mediaType: string; data: string }

// One `claude -p` process in stream-json mode. Ported from spike/chat/probe.ts (all 5 spike steps passed).
export interface ProcOpts {
  cwd: string;
  env: NodeJS.ProcessEnv;
  resume?: string;
  model?: string;
  effort?: string;
  mode?: string; // --permission-mode; none = default
  bin?: string;
  onEvent: (e: ChatEvent) => void;
}

export function claudeArgs(o: { resume?: string; model?: string; effort?: string; mode?: string }): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--permission-mode', o.mode ?? 'default',
    '--permission-prompts', 'host',
    '--permission-prompt-tool', 'stdio',
    ...(o.model ? ['--model', o.model] : []),
    ...(o.effort ? ['--effort', o.effort] : []),
    ...(o.resume ? ['--resume', o.resume] : []),
  ];
}

export class ChatProc {
  private proc: ChildProcessWithoutNullStreams;
  private pending = new Map<string, unknown>(); // permission requestId → tool input
  private stderr = '';
  private seq = 0;
  exited = false;
  private done!: Promise<void>;

  constructor(o: ProcOpts) {
    this.proc = spawn(o.bin ?? process.env.CCX_CLAUDE_BIN ?? 'claude', claudeArgs(o), { cwd: o.cwd, env: o.env });
    this.proc.stderr.on('data', (d) => (this.stderr = (this.stderr + String(d)).slice(-4000)));
    this.proc.stdin.on('error', () => {}); // EPIPE after exit is reported through 'exit'
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let raw: any;
      try {
        raw = JSON.parse(line);
      } catch {
        return;
      }
      for (const e of normalize(raw)) {
        if (e.type === 'permission') this.pending.set(e.requestId, e.input);
        o.onEvent(e);
      }
    });
    this.proc.on('error', (err) => {
      this.stderr += String(err);
    });
    let finish!: () => void;
    this.done = new Promise<void>((r) => (finish = r));
    this.proc.on('close', (code) => {
      this.exited = true;
      finish();
      o.onEvent({ type: 'exit', code, stderr: code ? this.stderr.trim() || undefined : undefined });
    });
  }

  private write(obj: unknown): void {
    if (!this.exited) this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  // Without images the content stays a plain string (unchanged); with images it is image blocks, then the text.
  send(text: string, images: ChatImage[] = []): void {
    const content = images.length
      ? [...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } })), ...(text.trim() ? [{ type: 'text', text }] : [])]
      : text;
    this.write({ type: 'user', message: { role: 'user', content } });
  }

  interrupt(): void {
    this.write({ type: 'control_request', request_id: `int-${++this.seq}`, request: { subtype: 'interrupt' } });
  }

  // Permission mode of the running process, no restart (plan / acceptEdits / default).
  setMode(mode: string): void {
    this.write({ type: 'control_request', request_id: `mode-${++this.seq}`, request: { subtype: 'set_permission_mode', mode } });
  }

  // false when the request is unknown (already answered, or from an earlier process).
  // mode: with allow, the session continues in that permission mode (ExitPlanMode "approve + auto-accept edits").
  // message: with deny, what Claude reads (ExitPlanMode "keep planning" feedback).
  answer(requestId: string, allow: boolean, o: { mode?: string; message?: string } = {}): boolean {
    if (!this.pending.has(requestId)) return false;
    const input = this.pending.get(requestId);
    this.pending.delete(requestId);
    const ok = { behavior: 'allow', updatedInput: input, ...(o.mode ? { updatedPermissions: [{ type: 'setMode', mode: o.mode, destination: 'session' }] } : {}) };
    this.write({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: requestId,
        response: allow ? ok : { behavior: 'deny', message: o.message || 'Người dùng từ chối trong ccx chat' },
      },
    });
    return true;
  }

  // Close stdin (claude saves the transcript and exits). Shutting down also sends SIGINT: an idle
  // claude may treat SIGINT as "stop the turn" and stay up, so SIGTERM follows if it lingers.
  // Resolves when the process is gone.
  close(shutdown = false): Promise<void> {
    if (this.exited) return Promise.resolve();
    this.proc.stdin.end();
    if (shutdown) this.proc.kill('SIGINT');
    const later = (ms: number, sig: NodeJS.Signals) => setTimeout(() => !this.exited && this.proc.kill(sig), ms).unref();
    later(shutdown ? 3_000 : 10_000, shutdown ? 'SIGTERM' : 'SIGINT');
    if (!shutdown) later(20_000, 'SIGTERM');
    return this.done;
  }
}
