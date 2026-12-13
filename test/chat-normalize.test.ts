import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { normalize } from '../src/chat/normalize.ts';
import type { ChatEvent } from '../src/chat/normalize.ts';

const load = (name: string): ChatEvent[] =>
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'chat', `${name}.jsonl`), 'utf8').trim().split('\n').flatMap((l) => normalize(JSON.parse(l)));
const text = (evs: ChatEvent[]) => evs.map((e) => (e.type === 'text' ? e.text : '')).join('');
const of = <K extends ChatEvent['type']>(evs: ChatEvent[], k: K) => evs.filter((e): e is Extract<ChatEvent, { type: K }> => e.type === k);

test('stream: text deltas join to the full answer, one init, one ok result', () => {
  const evs = load('1-stream');
  assert.equal(text(evs), Array.from({ length: 40 }, (_, i) => i + 1).join('\n'));
  assert.equal(of(evs, 'init').length, 1);
  assert.deepEqual(of(evs, 'result').map((r) => [r.ok, r.interrupted]), [[true, false]]);
  assert.ok(of(evs, 'quota')[0].fiveHour !== undefined);
});

test('permission: request, tool_use with full input, tool_result', () => {
  for (const kind of ['allow', 'deny']) {
    const evs = load(`3-perm-${kind}`);
    const [p] = of(evs, 'permission');
    assert.equal(p.tool, 'Bash');
    assert.match(JSON.stringify(p.input), new RegExp(`touch probe-${kind}.txt`));
    const [u] = of(evs, 'tool_use');
    assert.match(JSON.stringify(u.input), /touch/);
    const [r] = of(evs, 'tool_result');
    assert.equal(r.id, u.id);
    assert.equal(r.isError, kind === 'deny');
  }
});

test('interrupt: first result is interrupted, not an error; chat continues', () => {
  const rs = of(load('5a-interrupt'), 'result');
  assert.deepEqual(rs.map((r) => [r.interrupted, r.error]), [[true, undefined], [false, undefined]]);
});

test('cross-org resume: informational notice', () => {
  const [n] = of(load('4-resume-cross-work'), 'notice');
  assert.match(n.text, /thinking from another organization/);
});

test('unknown and garbage events are dropped', () => {
  assert.deepEqual(normalize({ type: 'system', subtype: 'hook_started' }), []);
  assert.deepEqual(normalize(null), []);
  assert.deepEqual(normalize({ type: 'whatever' }), []);
});

test('local slash command (/context): the one <synthetic> assistant message becomes text; real assistant text is not repeated', () => {
  const evs = load('6-slash-local');
  assert.match(text(evs), /^## Context Usage/);
  assert.deepEqual(of(evs, 'result').map((r) => r.ok), [true]);
  assert.deepEqual(normalize({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'streamed already' }] } }), []);
});
