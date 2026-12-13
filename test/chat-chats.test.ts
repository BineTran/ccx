import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Chats, expandFolder } from '../src/chat/chats.ts';
import { readChats } from '../src/chat/store.ts';
import type { ChatEvent } from '../src/chat/normalize.ts';

let home: string;
before(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-chat-')));
  process.env.CCX_HOME = home;
  process.env.CCX_CLAUDE_BIN = path.join(import.meta.dirname, 'fixtures', 'chat', 'fake-claude.mjs');
});

// Collects SSE frames written to a fake response.
function sink() {
  const frames: any[] = [];
  const res: any = { writeHead() {}, write(s: string) { if (s.startsWith('data: ')) frames.push(JSON.parse(s.slice(6))); }, on() {}, end() {} };
  const evs = (id: string): ChatEvent[] => frames.filter((f) => f.chatId === id && f.ev).map((f) => f.ev);
  return { res, frames, evs };
}
const waitFor = async (pred: () => boolean, ms = 5000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timeout: ' + pred.toString());
    await new Promise((r) => setTimeout(r, 20));
  }
};
const text = (evs: ChatEvent[]) => evs.map((e) => (e.type === 'text' ? e.text : '')).join('');

test('send streams, saves session and title; permission deny; interrupt; reload snapshot', async () => {
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home, profile: 'main' });
  chats.send(m.id, 'hello there');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'result'));
  assert.equal(text(s.evs(m.id)), 'echo: hello there');
  assert.deepEqual(s.evs(m.id).filter((e) => e.type === 'status').map((e: any) => e.busy), [true, false]);
  assert.equal(readChats()[0].sessionId, 'sess-1');
  assert.equal(readChats()[0].title, 'hello there');

  chats.send(m.id, 'perm please');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'permission'));
  assert.equal(chats.answer(m.id, 'req-1', false), true);
  assert.equal(chats.answer(m.id, 'req-1', false), false, 'second answer is rejected');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 2);
  assert.ok(s.evs(m.id).some((e) => e.type === 'tool_result' && e.isError));

  chats.send(m.id, 'hang');
  await waitFor(() => text(s.evs(m.id)).endsWith('working'));
  chats.interrupt(m.id);
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 3);
  assert.equal((s.evs(m.id).filter((e) => e.type === 'result').at(-1) as any).interrupted, true);

  // A second tab gets one snapshot with merged text.
  const s2 = sink();
  chats.subscribe(s2.res);
  const snap = s2.frames.find((f) => f.chatId === m.id).snapshot as ChatEvent[];
  assert.equal(snap.filter((e) => e.type === 'user').length, 3);
  assert.ok(snap.some((e) => e.type === 'text' && e.text === 'echo: hello there'));

  // Close, then a new message respawns with --resume <session>.
  chats.close(m.id);
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'exit'));
  chats.send(m.id, 'again');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'init').length === 2);
  assert.equal((s.evs(m.id).filter((e) => e.type === 'init')[1] as any).sessionId, 'sess-1');
  chats.shutdown();
});

test('create validates folder and profile', async () => {
  const chats = new Chats();
  await assert.rejects(() => chats.create({ folder: path.join(home, 'nope'), profile: 'main' }), /không tồn tại/);
  await assert.rejects(() => chats.create({ folder: home, profile: 'ghost' }), /không có profile/);
  assert.equal(expandFolder('~/x'), path.join(os.homedir(), 'x'));
});

test('history: transcript lines become pane events, meta lines skipped', async () => {
  const { historyEvents } = await import('../src/chat/history.ts');
  const evs = historyEvents(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'chat', 'transcript.jsonl'), 'utf8').split('\n'));
  assert.deepEqual(evs.filter((e) => e.type === 'user').map((e: any) => e.text.slice(0, 20)), ['Reply with exactly: ', 'Use the Bash tool to', 'Count from 1 to 300,', 'Reply with exactly: ']);
  assert.equal(evs.filter((e) => e.type === 'result' && e.interrupted).length, 1);
  assert.equal(evs.filter((e) => e.type === 'tool_use').length, evs.filter((e) => e.type === 'tool_result').length);
});

test('open: closed chat loads its transcript into a snapshot', async () => {
  const sess = 'abc-123';
  const folder = fs.mkdtempSync(path.join(home, 'proj-'));
  const tdir = path.join(home, '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(tdir, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, 'fixtures', 'chat', 'transcript.jsonl'), path.join(tdir, `${sess}.jsonl`));
  const a = new Chats();
  const m = await a.create({ folder, profile: 'main' });
  (a as any).metas.find((x: any) => x.id === m.id).sessionId = sess;
  const s = sink();
  a.subscribe(s.res);
  a.open(m.id);
  const snap = s.frames.find((f) => f.chatId === m.id && f.snapshot).snapshot as ChatEvent[];
  assert.equal(snap.filter((e) => e.type === 'user').length, 4);
});

const usage = (name: string, five: number, seven = 10): any => ({ name, state: 'ok', plan: 'max', fiveHour: { pct: five, resetsAt: null, locked: null }, sevenDay: { pct: seven, resetsAt: null, locked: null } });

test('nextAccount: below threshold stays, at threshold moves to lowest, pinned and all-full stay', async () => {
  const { nextAccount } = await import('../src/chat/switch.ts');
  const list = [usage('main', 95), usage('b', 40), usage('c', 10), usage('d', 5, 95)];
  assert.equal(nextAccount({ profile: 'main', pinned: false }, 80, 90, list), undefined);
  assert.equal(nextAccount({ profile: 'main', pinned: false }, 95, 90, list), 'c'); // d skipped: 7-day near cap
  assert.equal(nextAccount({ profile: 'main', pinned: true }, 95, 90, list), undefined);
  assert.equal(nextAccount({ profile: 'main', pinned: false }, 95, 90, [usage('main', 95), usage('b', 92)]), undefined);
});

test('auto chat: picked by autoPick, switches after a turn at the threshold and resumes the session', async () => {
  const { saveRegistry } = await import('../src/profiles.ts');
  saveRegistry({ profiles: { b: { service: null, createdAt: '2026-01-01' } as any } });
  // fake claude reports 20% five-hour use; threshold 15 → the turn ends over it
  const chats = new Chats({ switchAt: 15, usage: async () => [usage('main', 5), usage('b', 10)] });
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home });
  assert.equal(m.profile, 'main');
  assert.equal(m.pinned, false);
  chats.send(m.id, 'one');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'switch'));
  const sw = s.evs(m.id).find((e) => e.type === 'switch') as any;
  assert.deepEqual([sw.from, sw.to, sw.pct], ['main', 'b', 20]);
  assert.equal(readChats().find((c) => c.id === m.id)?.profile, 'b');
  chats.send(m.id, 'two');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'init').length === 2);
  const init = s.evs(m.id).filter((e) => e.type === 'init')[1] as any;
  assert.equal(init.sessionId, 'sess-1'); // spawned with --resume sess-1

  // pinned chat at the threshold: warning, no move
  const p = await chats.create({ folder: home, profile: 'main' });
  chats.send(p.id, 'x');
  await waitFor(() => s.evs(p.id).some((e) => e.type === 'quota_warn'));
  assert.equal(s.evs(p.id).some((e) => e.type === 'switch'), false);
  // unpin re-checks; b's stream already reported 20% (over 15), which beats the endpoint's 10% → nowhere to go
  chats.unpin(p.id);
  await waitFor(() => s.evs(p.id).some((e) => e.type === 'quota_warn' && !!e.noTarget));
  assert.equal(s.evs(p.id).some((e) => e.type === 'switch'), false);
  chats.shutdown();
});

test('switch threshold: saved setting, validated, env value wins', async () => {
  const free = new Chats();
  assert.equal(free.switchAt, 90);
  assert.equal(free.setSwitchAt(70), 70);
  assert.equal(new Chats().switchAt, 70);
  assert.throws(() => free.setSwitchAt(0), /1–100/);
  assert.throws(() => free.setSwitchAt('x'), /1–100/);
  const fixed = new Chats({ switchAt: 50 });
  assert.equal(fixed.switchAt, 50);
  assert.throws(() => fixed.setSwitchAt(60), /CCX_CHAT_SWITCH_AT/);
});
