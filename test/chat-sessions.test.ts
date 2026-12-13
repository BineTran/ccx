import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanSessions, cacheSize } from '../src/chat/sessions.ts';
import { capHistory, readHistory } from '../src/chat/history.ts';
import { Chats } from '../src/chat/chats.ts';
import { projectSlug } from '../src/profiles.ts';

let home: string, work: string;
before(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-sess-')));
  process.env.CCX_HOME = home;
  process.env.CCX_CLAUDE_BIN = path.join(import.meta.dirname, 'fixtures', 'chat', 'fake-claude.mjs');
  work = path.join(home, 'work');
  fs.mkdirSync(work);
});

const user = (text: string, cwd: string, extra = {}) => ({ type: 'user', cwd, gitBranch: 'feat/x', message: { role: 'user', content: text }, ...extra });
function transcript(dir: string, id: string, rows: object[], mtime?: Date) {
  const d = path.join(home, '.claude', 'projects', dir);
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, `${id}.jsonl`);
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (mtime) fs.utimesSync(f, mtime, mtime);
  return f;
}

test('scan: titles, cwd/branch, skips known, gone folders, prompt-less files and subdirs; cache by mtime', () => {
  const old = new Date(Date.now() - 3600_000);
  const slug = projectSlug(work);
  transcript(slug, 's-ai', [{ type: 'mode' }, user('<command-name>/clear</command-name>', work), user('fix the login bug', work), { type: 'ai-title', aiTitle: 'Old title' }, { type: 'ai-title', aiTitle: 'Fix login' }], old);
  transcript(slug, 's-custom', [user('hello', work), { type: 'ai-title', aiTitle: 'AI' }, { type: 'custom-title', customTitle: 'Mine' }], old);
  transcript(slug, 's-prompt', [{ type: 'session-owner', accountUuid: 'uuid-1', sessionId: 's-prompt' }, user('just a prompt   with  spaces', work)]);
  transcript(slug, 's-known', [user('known', work)], old);
  transcript(slug, 's-empty', [{ type: 'mode', cwd: work }], old);
  transcript('-gone', 's-gone', [user('hi', path.join(home, 'nope'))], old);
  transcript(path.join(slug, 's-ai', 'subagents'), 'agent-1', [user('sub', work)], old);

  const list = scanSessions(new Set(['s-known']));
  assert.deepEqual(list.map((s) => s.sessionId).sort(), ['s-ai', 's-custom', 's-prompt']);
  assert.equal(list[0].sessionId, 's-prompt', 'newest first');
  const by = Object.fromEntries(list.map((s) => [s.sessionId, s]));
  assert.equal(by['s-ai'].title, 'Fix login');
  assert.equal(by['s-custom'].title, 'Mine');
  assert.equal(by['s-prompt'].title, 'just a prompt with spaces');
  assert.equal(by['s-ai'].folder, work);
  assert.equal(by['s-ai'].branch, 'feat/x');
  assert.equal(by['s-ai'].active, false);
  assert.equal(by['s-prompt'].active, true, 'just written');
  assert.equal(by['s-prompt'].owner, 'uuid-1');
  assert.equal(by['s-ai'].owner, undefined, 'older transcripts have no owner line');

  const n = cacheSize();
  scanSessions(new Set(['s-known']));
  assert.equal(cacheSize(), n, 'unchanged files are not read again');
  transcript(slug, 's-ai', [user('fix the login bug', work), { type: 'custom-title', customTitle: 'Renamed' }]);
  assert.equal(scanSessions(new Set()).find((s) => s.sessionId === 's-ai')!.title, 'Renamed', 'changed file is read again');
});

test('history: slug fallback and cap on long sessions', () => {
  transcript('-some-other-slug', 's-far', [user('where am I', work), { type: 'assistant', message: { content: [{ type: 'text', text: 'here' }] } }]);
  assert.deepEqual(readHistory(work, 's-far'), [{ type: 'user', text: 'where am I' }, { type: 'text', text: 'here' }]);

  const evs = Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? { type: 'user' as const, text: `q${i}` } : { type: 'text' as const, text: `a${i}` }));
  const capped = capHistory(evs, 10);
  assert.equal(capped[0].type, 'notice');
  assert.deepEqual(capped[1], { type: 'user', text: 'q21' }, 'starts at a prompt');
  assert.equal(capped.length, 1 + 9);
  assert.equal(capHistory(evs, 100), evs);
});

test('import: creates an unpinned chat with the session, idempotent, unknown id refused; resume keeps the session', async () => {
  transcript(projectSlug(work), 's-imp', [user('earlier question', work), { type: 'assistant', message: { content: [{ type: 'text', text: 'earlier answer' }] } }, { type: 'ai-title', aiTitle: 'Imported one' }]);
  const chats = new Chats();
  assert.ok(chats.sessions().some((s) => s.sessionId === 's-imp'));
  const a = await chats.importSession('s-imp');
  assert.equal(a.created, true);
  assert.equal(a.chat.sessionId, 's-imp');
  assert.equal(a.chat.pinned, false);
  assert.equal(a.chat.title, 'Imported one');
  assert.equal(a.chat.folder, work);
  const b = await chats.importSession('s-imp');
  assert.equal(b.created, false);
  assert.equal(b.chat.id, a.chat.id);
  assert.ok(!chats.sessions().some((s) => s.sessionId === 's-imp'), 'imported sessions leave the outside list');
  await assert.rejects(chats.importSession('nope'), /no Claude Code session/);

  // History, then a new turn resumes the same session.
  const frames: any[] = [];
  const res: any = { writeHead() {}, write(s: string) { if (s.startsWith('data: ')) frames.push(JSON.parse(s.slice(6))); }, on() {}, end() {} };
  chats.subscribe(res);
  chats.open(a.chat.id);
  assert.deepEqual(frames.at(-1).snapshot.map((e: any) => e.text), ['earlier question', 'earlier answer']);
  chats.send(a.chat.id, 'continue');
  const t0 = Date.now();
  while (!frames.some((f) => f.ev?.type === 'result')) {
    if (Date.now() - t0 > 5000) throw new Error('no result');
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(frames.find((f) => f.ev?.type === 'init').ev.sessionId, 's-imp', 'fake claude got --resume s-imp');
  assert.equal(chats.state().chats.find((c) => c.id === a.chat.id)!.sessionId, 's-imp');
  await chats.shutdown();
});
