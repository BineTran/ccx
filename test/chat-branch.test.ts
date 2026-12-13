import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Chats } from '../src/chat/chats.ts';
import { gitBranch } from '../src/chat/store.ts';

let tmp: string;
before(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-branch-')));
  process.env.CCX_HOME = path.join(tmp, 'home');
  process.env.CCX_CLAUDE_BIN = path.join(import.meta.dirname, 'fixtures', 'chat', 'fake-claude.mjs');
});

// A fake repo: only .git/HEAD, which is all gitBranch reads.
function repo(name: string, head: string): string {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), head + '\n');
  return dir;
}

test('gitBranch: branch, subfolder, worktree, detached, no repo', () => {
  const r = repo('normal', 'ref: refs/heads/feat/roster');
  assert.equal(gitBranch(r), 'feat/roster');

  const sub = path.join(r, 'src', 'deep');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(gitBranch(sub), 'feat/roster', 'walks up to the repo root');

  const wtGit = path.join(r, '.git', 'worktrees', 'wt');
  fs.mkdirSync(wtGit, { recursive: true });
  fs.writeFileSync(path.join(wtGit, 'HEAD'), 'ref: refs/heads/fix/x\n');
  const wt = path.join(tmp, 'wt');
  fs.mkdirSync(wt);
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${wtGit}\n`);
  assert.equal(gitBranch(wt), 'fix/x', 'follows the worktree gitdir file');

  assert.equal(gitBranch(repo('detached', '0123456789abcdef0123456789abcdef01234567')), '0123456');

  const plain = path.join(tmp, 'plain');
  fs.mkdirSync(plain);
  assert.equal(gitBranch(plain), undefined);
  assert.equal(gitBranch(path.join(tmp, 'missing')), undefined);
});

test('state() adds the branch of each chat folder', async () => {
  const r = repo('stated', 'ref: refs/heads/main');
  const chats = new Chats();
  const m = await chats.create({ folder: r, profile: 'main' });
  const c = chats.state().chats.find((x) => x.id === m.id);
  assert.equal(c?.branch, 'main');
});
