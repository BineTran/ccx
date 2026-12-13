import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Chats, expandFolder, parseImages } from '../src/chat/chats.ts';
import { historyEvents } from '../src/chat/history.ts';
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

test('model: change when idle (next spawn has --model, same session), 409 when busy, bad value 400', async () => {
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home, profile: 'main', model: 'haiku' });
  await assert.rejects(() => chats.create({ folder: home, profile: 'main', model: 'gpt' }), /model phải là/);
  chats.send(m.id, 'one');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'result'));
  assert.equal((s.evs(m.id).find((e) => e.type === 'init') as any).model, 'haiku');
  assert.equal((s.evs(m.id).find((e) => e.type === 'init') as any).profile, 'main');

  chats.send(m.id, 'hang');
  await waitFor(() => text(s.evs(m.id)).endsWith('working'));
  assert.throws(() => chats.setModel(m.id, 'sonnet'), (e: any) => e.status === 409);
  chats.interrupt(m.id);
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 2);

  assert.throws(() => chats.setModel(m.id, 'gpt'), /model phải là/);
  chats.setModel(m.id, 'sonnet');
  assert.deepEqual(s.evs(m.id).at(-1), { type: 'model', model: 'sonnet' });
  assert.equal(readChats().find((c) => c.id === m.id)?.model, 'sonnet');
  chats.send(m.id, 'two');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'init').length === 2);
  const init = s.evs(m.id).filter((e) => e.type === 'init')[1] as any;
  assert.deepEqual([init.model, init.sessionId], ['sonnet', 'sess-1']);
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 3);
  assert.equal(text(s.evs(m.id)).endsWith('echo: two'), true, 'old process exit did not break the new one');
  chats.shutdown();
});

test('effort: create with effort, change when idle (next spawn has --effort, same session), default clears, bad value rejected', async () => {
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  await assert.rejects(() => chats.create({ folder: home, profile: 'main', effort: 'huge' }), /effort phải là/);
  const m = await chats.create({ folder: home, profile: 'main', effort: 'high' });
  assert.equal(chats.state().chats.find((c) => c.id === m.id)?.effort, 'high');
  chats.send(m.id, 'effort? one');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'result'));
  assert.match(text(s.evs(m.id)), /\[effort=high\]/);

  assert.throws(() => chats.setEffort(m.id, 'huge'), /effort phải là/);
  chats.setEffort(m.id, 'low');
  assert.deepEqual(s.evs(m.id).at(-1), { type: 'effort', effort: 'low' });
  assert.equal(readChats().find((c) => c.id === m.id)?.effort, 'low');
  chats.send(m.id, 'effort? two');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 2);
  assert.match(text(s.evs(m.id)), /\[effort=low\] effort\? two$/);
  const init = s.evs(m.id).filter((e) => e.type === 'init')[1] as any;
  assert.equal(init.sessionId, 'sess-1', 'same session after the restart');

  chats.setEffort(m.id, 'default');
  assert.deepEqual(s.evs(m.id).at(-1), { type: 'effort', effort: null });
  assert.equal(readChats().find((c) => c.id === m.id)?.effort, undefined);
  chats.send(m.id, 'effort? three');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 3);
  assert.match(text(s.evs(m.id)), /\[effort=none\] effort\? three$/);
  chats.shutdown();
});

test('profile: pin to another account switches with reason pin; auto unpins; title trims to 80', async () => {
  const { saveRegistry } = await import('../src/profiles.ts');
  saveRegistry({ profiles: { b: { service: null, createdAt: '2026-01-01' } as any } });
  const chats = new Chats({ usage: async () => [usage('main', 5), usage('b', 10)] });
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home });
  assert.equal(m.pinned, false);
  chats.setProfile(m.id, 'b');
  assert.deepEqual(s.evs(m.id).at(-1), { type: 'switch', from: 'main', to: 'b', reason: 'pin' });
  assert.deepEqual([readChats().find((c) => c.id === m.id)?.profile, readChats().find((c) => c.id === m.id)?.pinned], ['b', true]);
  assert.throws(() => chats.setProfile(m.id, 'ghost'), /không có profile/);
  chats.setProfile(m.id, 'auto');
  assert.equal(readChats().find((c) => c.id === m.id)?.pinned, false);

  assert.equal(chats.setTitle(m.id, '  a  b ' + 'x'.repeat(100)), ('a b ' + 'x'.repeat(100)).slice(0, 80));
  assert.throws(() => chats.setTitle(m.id, '   '), /trống/);
  chats.shutdown();
});

test('always allow: saves the rule, auto-answers the same command, still asks for others and chained commands', async () => {
  const { ruleOf } = await import('../src/chat/chats.ts');
  assert.equal(ruleOf('Bash', { command: 'git commit -m x' }), 'Bash: git commit');
  assert.equal(ruleOf('Bash', { command: 'git commit -m x && rm -rf ~' }), undefined);
  assert.equal(ruleOf('Edit', { file_path: 'a' }), 'Edit');

  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home, profile: 'main' });
  const perms = () => s.evs(m.id).filter((e) => e.type === 'permission') as any[];
  const answered = () => s.evs(m.id).filter((e) => e.type === 'permission_answered') as any[];
  const results = () => s.evs(m.id).filter((e) => e.type === 'result').length;

  chats.send(m.id, 'perm git commit -m one');
  await waitFor(() => perms().length === 1);
  assert.equal(perms()[0].rule, 'Bash: git commit');
  assert.equal(chats.answer(m.id, perms()[0].requestId, true, true), true);
  assert.deepEqual(answered()[0], { type: 'permission_answered', requestId: perms()[0].requestId, allow: true, rule: 'Bash: git commit' });
  assert.deepEqual(readChats().find((c) => c.id === m.id)?.allow, ['Bash: git commit']);
  await waitFor(() => results() === 1);

  chats.send(m.id, 'perm git commit -m two');
  await waitFor(() => results() === 2);
  assert.deepEqual(answered()[1], { type: 'permission_answered', requestId: perms()[1].requestId, allow: true, rule: 'Bash: git commit', auto: true });

  chats.send(m.id, 'perm git push');
  await waitFor(() => perms().length === 3);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(answered().length, 2, 'other command is asked');
  chats.answer(m.id, perms()[2].requestId, false);
  await waitFor(() => results() === 3);

  chats.send(m.id, 'perm git commit -m x; rm y');
  await waitFor(() => perms().length === 4);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(perms()[3].rule, undefined);
  assert.equal(answered().length, 3, 'chained command is asked');
  chats.shutdown();
});

test('think and tool keywords stream thinking and a Read tool', async () => {
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home, profile: 'main' });
  chats.send(m.id, 'think tool');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'result'));
  const types = s.evs(m.id).map((e) => e.type);
  assert.ok(types.indexOf('thinking') < types.indexOf('tool_use') && types.indexOf('tool_use') < types.indexOf('tool_result'));
  chats.shutdown();
});

test('history: a local slash command shows as the typed command and its output', async () => {
  const { historyEvents, slashCommand } = await import('../src/chat/history.ts');
  const evs = historyEvents(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'chat', '6-slash-transcript.jsonl'), 'utf8').split('\n'));
  assert.deepEqual(evs.map((e) => e.type), ['user', 'text']);
  assert.equal((evs[0] as any).text, '/context');
  assert.match((evs[1] as any).text, /^## Context Usage/);
  assert.equal(slashCommand('<command-message>hrf-review</command-message>\n<command-name>/hrf-review</command-name>\n<command-args>--plan x</command-args>'), '/hrf-review --plan x');
  assert.equal(slashCommand('<local-command-caveat>x</local-command-caveat>'), undefined);
});

test('ccxCommand + isPlanFile: only /plan /model /effort are ccx commands; only .md under <config>/plans is a plan file', async () => {
  const { ccxCommand, isPlanFile } = await import('../src/chat/chats.ts');
  assert.deepEqual(ccxCommand('/plan'), { cmd: 'plan', arg: '' });
  assert.deepEqual(ccxCommand('  /plan add a login page\nwith tests '), { cmd: 'plan', arg: 'add a login page\nwith tests' });
  assert.deepEqual(ccxCommand('/model sonnet'), { cmd: 'model', arg: 'sonnet' });
  assert.equal(ccxCommand('/planner'), undefined);
  assert.equal(ccxCommand('/context'), undefined);
  assert.equal(ccxCommand('please /plan this'), undefined);
  const dir = '/u/.ccx/profiles/b';
  assert.equal(isPlanFile('Write', { file_path: `${dir}/plans/p.md` }, dir), true);
  assert.equal(isPlanFile('Edit', { file_path: `${dir}/plans/p.md` }, dir), true);
  assert.equal(isPlanFile('Write', { file_path: `${dir}/plans/../settings.json` }, dir), false);
  assert.equal(isPlanFile('Write', { file_path: `${dir}/plans/p.sh` }, dir), false);
  assert.equal(isPlanFile('Write', { file_path: `${dir}/plansx/p.md` }, dir), false);
  assert.equal(isPlanFile('Bash', { command: `echo > ${dir}/plans/p.md` }, dir), false);
  assert.equal(isPlanFile('Write', { file_path: 'plans/p.md' }, dir), false);
});

test('plan mode: /plan toggles and reaches a live process, saved for the next spawn, ExitPlanMode approve / keep planning, plan file auto-allowed', async () => {
  const { saveRegistry } = await import('../src/profiles.ts');
  saveRegistry({ profiles: { b: { service: null, createdAt: '2026-01-01' } as any } });
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home, profile: 'b' });
  const modes = () => s.evs(m.id).filter((e) => e.type === 'mode').map((e: any) => e.mode);
  chats.send(m.id, 'mode?');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'result'));
  assert.ok(text(s.evs(m.id)).includes('[mode=default]'));

  // bare /plan: no message to claude, mode switched live (claude confirms with a status event)
  chats.send(m.id, '/plan');
  assert.equal(readChats().find((c) => c.id === m.id)?.mode, 'plan');
  await waitFor(() => modes().filter((x) => x === 'plan').length === 2);
  chats.send(m.id, 'mode? again');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 2);
  assert.ok(text(s.evs(m.id)).includes('[mode=plan]'));
  assert.deepEqual(s.evs(m.id).filter((e) => e.type === 'user').map((e: any) => e.text), ['mode?', 'mode? again'], '/plan itself is not sent to claude');

  // the plan file write is answered by ccx; another file still asks
  chats.send(m.id, 'planwrite');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'permission_answered'));
  const ans = s.evs(m.id).find((e) => e.type === 'permission_answered') as any;
  assert.deepEqual([ans.allow, ans.auto, ans.rule], [true, true, 'plan file']);
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 3);

  // keep planning: deny with feedback, mode stays plan
  chats.send(m.id, 'exitplan');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'permission').length === 2);
  let req = (s.evs(m.id).filter((e) => e.type === 'permission').at(-1) as any);
  assert.deepEqual([req.tool, req.input.plan.startsWith('# Plan')], ['ExitPlanMode', true]);
  assert.throws(() => chats.answer(m.id, req.requestId, true, false, { mode: 'yolo' }), /mode phải là/);
  chats.answer(m.id, req.requestId, false, false, { message: 'also handle errors' });
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 4);
  assert.ok(text(s.evs(m.id)).endsWith('revising: also handle errors'));
  assert.equal(readChats().find((c) => c.id === m.id)?.mode, 'plan');

  // approve + auto-accept edits: claude reports the new mode, ccx saves it
  chats.send(m.id, 'exitplan');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'permission').length === 3);
  req = s.evs(m.id).filter((e) => e.type === 'permission').at(-1) as any;
  chats.answer(m.id, req.requestId, true, false, { mode: 'acceptEdits' });
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 5);
  assert.ok(text(s.evs(m.id)).endsWith('approved, now acceptEdits'));
  assert.equal(modes().at(-1), 'acceptEdits');
  assert.equal(readChats().find((c) => c.id === m.id)?.mode, 'acceptEdits');

  // plain approve: claude goes back to default by itself → saved mode cleared
  chats.setMode(m.id, 'plan');
  chats.send(m.id, 'exitplan');
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'permission').length === 4);
  req = s.evs(m.id).filter((e) => e.type === 'permission').at(-1) as any;
  chats.answer(m.id, req.requestId, true);
  await waitFor(() => s.evs(m.id).filter((e) => e.type === 'result').length === 6);
  assert.equal(readChats().find((c) => c.id === m.id)?.mode, undefined);

  // next spawn starts in the saved mode; /plan <text> sets plan and sends the text
  assert.throws(() => chats.setMode(m.id, 'bypassPermissions'), /mode phải là/);
  chats.shutdown();
  const chats2 = new Chats();
  const s2 = sink();
  chats2.subscribe(s2.res);
  chats2.send(m.id, '/plan mode? third');
  await waitFor(() => s2.evs(m.id).some((e) => e.type === 'result'));
  const init = s2.evs(m.id).find((e) => e.type === 'init') as any;
  assert.ok(text(s2.evs(m.id)).includes('[mode=plan] mode? third'));
  assert.equal(init.sessionId, 'sess-1');
  chats2.shutdown();
});

test('/model and /effort typed in the composer change the chat; bare shows the options', async () => {
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home, profile: 'main' });
  chats.send(m.id, '/model sonnet');
  chats.send(m.id, '/effort high');
  assert.deepEqual([readChats().find((c) => c.id === m.id)?.model, readChats().find((c) => c.id === m.id)?.effort], ['sonnet', 'high']);
  chats.send(m.id, '/effort');
  assert.match((s.evs(m.id).at(-1) as any).text, /^\/effort high · options: default, low/);
  assert.throws(() => chats.send(m.id, '/model gpt'), /model phải là/);
  chats.shutdown();
});

test('slash commands: per-folder list from claude init (saved, not sent to the UI), terminal-only commands answered by ccx', async () => {
  const folder = fs.mkdtempSync(path.join(home, 'slash-'));
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder, profile: 'main' });
  // before any chat in the folder started: ccx commands and the known terminal-only ones
  assert.deepEqual(chats.commands(folder), { commands: [], skills: [], terminal: ['doctor', 'color', 'focus', 'reload-plugins', 'send-to-project'], ccx: ['plan', 'model', 'effort'] });
  chats.send(m.id, '/doctor');
  assert.match((s.evs(m.id).at(-1) as any).text, /^\/doctor chỉ chạy trong terminal claude/);
  assert.equal(s.evs(m.id).some((e) => e.type === 'user'), false, 'not sent to claude');

  chats.send(m.id, '/fake-skill go');
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'result'));
  assert.equal('slash' in (s.evs(m.id).find((e) => e.type === 'init') as any), false);
  const c = chats.commands(folder);
  assert.deepEqual([c.commands, c.skills], [['fake-skill', 'context', 'compact', 'doctor', 'clear'], ['fake-skill']]);
  assert.ok(c.terminal.includes('clear'), "claude's terminal list is added");
  chats.send(m.id, '/clear');
  assert.match((s.evs(m.id).at(-1) as any).text, /^\/clear chỉ chạy/);

  // another chat in the same folder, new server: list known from the saved file
  chats.shutdown();
  const chats2 = new Chats();
  assert.deepEqual(chats2.commands(folder).skills, ['fake-skill']);
  assert.deepEqual(chats2.commands(fs.mkdtempSync(path.join(home, 'slash-'))).skills, [], 'skills are per folder');
  chats2.shutdown();
});

// 1×1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('pasted images: sent as image blocks, shown on the user event, validated', async () => {
  const chats = new Chats();
  const s = sink();
  chats.subscribe(s.res);
  const m = await chats.create({ folder: home, profile: 'main' });
  chats.send(m.id, 'what is this', parseImages([{ mediaType: 'image/png', data: PNG }]));
  await waitFor(() => s.evs(m.id).some((e) => e.type === 'result'));
  assert.equal(text(s.evs(m.id)), 'echo: what is this [images=1]');
  const u = s.evs(m.id).find((e) => e.type === 'user') as any;
  assert.deepEqual(u.images, [`data:image/png;base64,${PNG}`]);

  // Images alone are a message; the title falls back to "Image"; "/plan" with an image is a prompt, not a command.
  const m2 = await chats.create({ folder: home, profile: 'main' });
  chats.send(m2.id, '', parseImages([{ mediaType: 'image/png', data: PNG }, { mediaType: 'image/jpeg', data: PNG }]));
  await waitFor(() => s.evs(m2.id).some((e) => e.type === 'result'));
  assert.equal(text(s.evs(m2.id)), 'echo:  [images=2]');
  assert.equal(readChats().find((c) => c.id === m2.id)?.title, 'Image');
  chats.send(m2.id, '/plan look', parseImages([{ mediaType: 'image/png', data: PNG }]));
  await waitFor(() => s.evs(m2.id).filter((e) => e.type === 'result').length === 2);
  assert.ok(text(s.evs(m2.id)).endsWith('/plan look [images=1]'));

  // Text only stays a plain string (fake echoes no image count).
  chats.send(m2.id, 'plain');
  await waitFor(() => s.evs(m2.id).filter((e) => e.type === 'result').length === 3);
  assert.ok(text(s.evs(m2.id)).endsWith('echo: plain'));

  assert.throws(() => chats.send(m2.id, '  '), /trống/);
  assert.deepEqual(parseImages(undefined), []);
  assert.throws(() => parseImages({}), /mảng/);
  assert.throws(() => parseImages([{ mediaType: 'image/svg+xml', data: PNG }]), /ảnh phải là/);
  assert.throws(() => parseImages([{ mediaType: 'image/png', data: 'not base64!' }]), /base64/);
  assert.throws(() => parseImages(Array(6).fill({ mediaType: 'image/png', data: PNG })), /tối đa 5/);
  chats.shutdown();
});

test('history: image blocks of a prompt land on its user event', () => {
  const line = (content: unknown) => JSON.stringify({ type: 'user', message: { role: 'user', content } });
  const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } };
  const evs = historyEvents([line([img, { type: 'text', text: 'see this' }]), line([img])]);
  assert.deepEqual(evs, [
    { type: 'user', text: 'see this', images: [`data:image/png;base64,${PNG}`] },
    { type: 'user', text: '', images: [`data:image/png;base64,${PNG}`] },
  ]);
});
