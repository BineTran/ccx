import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import { normalize } from './normalize.ts';
import type { ChatEvent } from './normalize.ts';

// One `claude -p` process in stream-json mode. Ported from spike/chat/probe.ts (all 5 spike steps passed).
export interface ProcOpts {
  cwd: string;
  env: NodeJS.ProcessEnv;
  resume?: string;
  model?: string;
  bin?: string;
  onEvent: (e: ChatEvent) => void;
}

export function claudeArgs(o: { resume?: string; model?: string }): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--permission-mode', 'default',
    '--permission-prompts', 'host',
    '--permission-prompt-tool', 'stdio',
    ...(o.model ? ['--model', o.model] : []),
    ...(o.resume ? ['--resume', o.resume] : []),
  ];
}

export class ChatProc {
  private proc: ChildProcessWithoutNullStreams;
  private pending = new Map<string, unknown>(); // permission requestId → tool input
  private stderr = '';
  private seq = 0;
  exited = false;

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
    this.proc.on('close', (code) => {
      this.exited = true;
      o.onEvent({ type: 'exit', code, stderr: code ? this.stderr.trim() || undefined : undefined });
    });
  }

  private write(obj: unknown): void {
    if (!this.exited) this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  send(text: string): void {
    this.write({ type: 'user', message: { role: 'user', content: text } });
  }

  interrupt(): void {
    this.write({ type: 'control_request', request_id: `int-${++this.seq}`, request: { subtype: 'interrupt' } });
  }

  // false when the request is unknown (already answered, or from an earlier process).
  answer(requestId: string, allow: boolean): boolean {
    if (!this.pending.has(requestId)) return false;
    const input = this.pending.get(requestId);
    this.pending.delete(requestId);
    this.write({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: requestId,
        response: allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Người dùng từ chối trong ccx chat' },
      },
    });
    return true;
  }

  // Close stdin (claude saves the transcript and exits); SIGINT if it lingers.
  close(signal = false): void {
    if (this.exited) return;
    if (signal) this.proc.kill('SIGINT');
    else {
      this.proc.stdin.end();
      setTimeout(() => !this.exited && this.proc.kill('SIGINT'), 10_000).unref();
    }
  }
}
