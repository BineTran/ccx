#!/usr/bin/env node
// Minimal stand-in for `claude -p --input-format stream-json`. Keywords in the message:
//   perm [cmd]  asks permission for Bash (command "cmd", default "touch x")
//   hang        streams then waits for an interrupt
//   think       streams a thinking block first
//   tool        runs a Read tool (tool_use + tool_result) first
//   effort?     echo starts with [effort=<--effort or none>]
//   diff        echo ends with a ```diff code block
//   mode?       echo starts with [mode=<current permission mode>]
//   exitplan    calls ExitPlanMode (asks permission); approved → mode from updatedPermissions or default
//   planwrite   asks permission to Write <CLAUDE_CONFIG_DIR>/plans/fake-plan.md
// Anything else echoes. The init event reports --model and --permission-mode when given;
// a set_permission_mode control_request answers with a status event, as claude does.
import readline from 'node:readline';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const sid = arg('--resume') ?? 'sess-1';
let mode = arg('--permission-mode') ?? 'default';
out({ type: 'system', subtype: 'init', session_id: sid, model: arg('--model') ?? 'fake', cwd: process.cwd(), permissionMode: mode, slash_commands: ['fake-skill', 'context', 'compact', 'doctor', 'clear'], skills: ['fake-skill'], terminal_slash_commands: ['doctor', 'clear'], args: process.argv.slice(2) });
let waiting = null;
let n = 0;
const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
const result = (extra = {}) => out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', duration_ms: 1234, ...extra });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'user') {
    // Content is a string, or (pasted images) image blocks then a text block: echo the text and the image count.
    const c = m.message.content;
    const images = Array.isArray(c) ? c.filter((x) => x.type === 'image' && x.source?.type === 'base64' && x.source.data).length : 0;
    const text = Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('') + ` [images=${images}]` : c;
    if (text.includes('think')) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Considering the request.' } } });
    if (text.includes('tool')) {
      out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'read1', name: 'Read', input: { file_path: 'README.md' } }] } });
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read1', content: '# readme\nline 2' }] } });
    }
    const ask = (tool, input, kind) => {
      n++;
      out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `tu${n}`, name: tool, input }] } });
      out({ type: 'control_request', request_id: `req-${n}`, request: { subtype: 'can_use_tool', tool_name: tool, input } });
      waiting = kind;
    };
    if (text.includes('exitplan')) ask('ExitPlanMode', { plan: '# Plan\n1. Change x\n2. Test y' }, 'exitplan');
    else if (text.includes('planwrite')) ask('Write', { file_path: `${process.env.CLAUDE_CONFIG_DIR ?? '/nonexistent'}/plans/fake-plan.md`, content: '# Plan' }, 'perm');
    else if (text.includes('perm')) ask('Bash', { command: text.match(/perm (.+)$/)?.[1] ?? 'touch x' }, 'perm');
    else if (text.includes('hang')) {
      delta('working');
      waiting = 'hang';
    } else {
      delta('echo: ');
      if (text.includes('mode?')) delta(`[mode=${mode}] `);
      if (text.includes('effort?')) delta(`[effort=${arg('--effort') ?? 'none'}] `);
      delta(text);
      if (text.includes('diff')) delta('\n\n```diff\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,3 +1,3 @@\n const a = 1\n-const b = 2\n+const b = 3\n```\n');
      out({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.2 }, seven_day: { utilization: 0.5 } } } });
      result();
    }
  } else if (m.type === 'control_response' && waiting === 'exitplan') {
    const r = m.response.response;
    if (r.behavior === 'allow') {
      mode = r.updatedPermissions?.find((u) => u.type === 'setMode')?.mode ?? 'default';
      out({ type: 'system', subtype: 'status', status: null, permissionMode: mode });
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `tu${n}`, content: 'approved' }] } });
      delta(`approved, now ${mode}`);
    } else {
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `tu${n}`, content: r.message, is_error: true }] } });
      delta(`revising: ${r.message}`);
    }
    result();
    waiting = null;
  } else if (m.type === 'control_request' && m.request.subtype === 'set_permission_mode') {
    mode = m.request.mode;
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { mode } } });
    out({ type: 'system', subtype: 'status', status: null, permissionMode: mode });
  } else if (m.type === 'control_response' && waiting === 'perm') {
    const allow = m.response.response.behavior === 'allow';
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `tu${n}`, content: allow ? 'ok' : 'denied', is_error: !allow }] } });
    delta(allow ? 'done' : 'blocked');
    result();
    waiting = null;
  } else if (m.type === 'control_request' && m.request.subtype === 'interrupt' && waiting === 'hang') {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' });
    waiting = null;
  }
});
