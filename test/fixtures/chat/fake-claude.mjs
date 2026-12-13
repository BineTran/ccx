#!/usr/bin/env node
// Minimal stand-in for `claude -p --input-format stream-json`: echoes, asks permission for "perm", honours interrupt.
import readline from 'node:readline';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sid = process.argv.includes('--resume') ? process.argv[process.argv.indexOf('--resume') + 1] : 'sess-1';
out({ type: 'system', subtype: 'init', session_id: sid, model: 'fake', cwd: process.cwd(), args: process.argv.slice(2) });
let waiting = null;
const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
const result = (extra = {}) => out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', ...extra });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'user') {
    const text = m.message.content;
    if (text.includes('perm')) {
      out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'touch x' } }] } });
      out({ type: 'control_request', request_id: 'req-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'touch x' } } });
      waiting = 'perm';
    } else if (text.includes('hang')) {
      delta('working');
      waiting = 'hang';
    } else {
      delta('echo: ');
      delta(text);
      out({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.2 }, seven_day: { utilization: 0.5 } } } });
      result();
    }
  } else if (m.type === 'control_response' && waiting === 'perm') {
    const allow = m.response.response.behavior === 'allow';
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: allow ? 'ok' : 'denied', is_error: !allow }] } });
    delta(allow ? 'done' : 'blocked');
    result();
    waiting = null;
  } else if (m.type === 'control_request' && m.request.subtype === 'interrupt' && waiting === 'hang') {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' });
    waiting = null;
  }
});
