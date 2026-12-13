import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reduce, type PaneState } from '../ui/src/chat/store.ts';
import { statusOf } from '../ui/src/chat/status.ts';
import type { ChatEvent } from '../src/chat/normalize.ts';

const run = (evs: ChatEvent[], now?: number) => evs.reduce<PaneState>((s, e) => reduce(s, e, now), { items: [], busy: false });

test('status follows the turn: thinking, tool, waiting, streaming, done', () => {
  let s = run([{ type: 'status', busy: true }, { type: 'user', text: 'hi' }]);
  assert.equal(statusOf(s), 'thinking');
  s = reduce(s, { type: 'tool_use', id: 't1', name: 'Read', input: {} });
  assert.equal(statusOf(s), 'tool');
  s = reduce(s, { type: 'permission', requestId: 'r1', tool: 'Bash', input: {} });
  assert.equal(statusOf(s), 'waiting');
  s = reduce(s, { type: 'permission_answered', requestId: 'r1', allow: true });
  s = reduce(s, { type: 'tool_result', id: 't1', content: 'x', isError: false });
  s = reduce(s, { type: 'text', text: 'ok' });
  assert.equal(statusOf(s), 'streaming');
  s = reduce(reduce(s, { type: 'result', ok: true, interrupted: false, durationMs: 1234 }), { type: 'status', busy: false });
  assert.equal(statusOf(s), 'done');
  assert.equal(s.durationMs, 1234);
});

test('status: stopped, blocked, idle', () => {
  assert.equal(statusOf(run([])), 'idle');
  assert.equal(statusOf(run([{ type: 'user', text: 'a' }, { type: 'result', ok: false, interrupted: true }])), 'stopped');
  assert.equal(statusOf(run([{ type: 'user', text: 'a' }, { type: 'exit', code: 1, stderr: 'boom' }])), 'blocked');
  assert.equal(statusOf(run([{ type: 'quota_warn', profile: 'a', pct: 90, noTarget: true }])), 'blocked');
});

test('assistant carries profile and model of the latest init; thinking time only when live', () => {
  const evs: ChatEvent[] = [{ type: 'init', sessionId: 's', model: 'haiku', profile: 'work' }, { type: 'thinking', text: 'h' }, { type: 'text', text: 'x' }];
  const live = evs.reduce<PaneState>((s, e, i) => reduce(s, e, 1000 * (i + 1)), { items: [], busy: false });
  assert.deepEqual(live.items[0], { kind: 'assistant', text: 'x', thinking: 'h', profile: 'work', model: 'haiku', thinkStart: 2000, thinkEnd: 3000 });
  const hist = run(evs);
  assert.equal((hist.items[0] as { thinkStart?: number }).thinkStart, undefined);
});

test('model divider: a second pick before the next turn replaces the first', () => {
  const s = run([{ type: 'user', text: 'a' }, { type: 'model', model: 'opus' }, { type: 'model', model: 'haiku' }]);
  assert.deepEqual(s.items.at(-1), { kind: 'model', model: 'haiku' });
  assert.equal(s.items.length, 2);
});
