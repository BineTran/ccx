import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bindGhFolder, installShims, resolveGh, saveGhAccounts, setGhDefault, shimPath } from '../src/github.ts';
import type { GhAccount } from '../src/github.ts';
import { paths } from '../src/paths.ts';

let home: string;
let fakeBin: string;
let repo: string;

const acct = (login: string, owners: string[], extra: Partial<GhAccount> = {}): GhAccount => ({
  login, host: 'github.com', authorName: login, authorEmail: `${login}@x.dev`, owners, createdAt: '2026-01-01', ...extra,
});

function sh(file: string, body: string): void {
  fs.writeFileSync(file, '#!/bin/sh\n' + body);
  fs.chmodSync(file, 0o755);
}

function gitRepo(dir: string, url: string): string {
  fs.mkdirSync(dir, { recursive: true });
  spawnSync('git', ['init', '-q', dir]);
  spawnSync('git', ['-C', dir, 'remote', 'add', 'origin', url]);
  return fs.realpathSync(dir);
}

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-gh-')));
  process.env.CCX_HOME = home;
  delete process.env.CCX_GITHUB;
  fakeBin = path.join(home, 'fakebin');
  fs.mkdirSync(fakeBin);
  // Fake gh: prints its env and args, `auth token -u X` → tok-X.
  sh(path.join(fakeBin, 'gh'), `if [ "$1 $2" = "auth token" ]; then while [ $# -gt 0 ]; do [ "$1" = -u ] && echo "tok-$2"; shift; done; exit 0; fi
echo "GH_TOKEN=$GH_TOKEN ARGS=$*"\n`);
  repo = gitRepo(path.join(home, 'src', 'acme-repo'), 'git@github.com-work:Acme/app.git');
});

// Drop the machine's own ccx shims from PATH: with HOME moved, the test shim would pick the real
// ~/.ccx/bin/git as "real git", which picks itself again → endless fork chain.
const hostPath = (process.env.PATH ?? '').split(':').filter((d) => !/\/\.ccx\/bin\/?$/.test(d)).join(':');
const env = (extra: Record<string, string> = {}) => ({ ...process.env, HOME: home, PATH: `${path.join(home, '.ccx', 'bin')}:${fakeBin}:${hostPath}`, ...extra });

test('nothing configured: no account, no files created', () => {
  assert.equal(resolveGh(repo, env()), undefined);
  assert.equal(fs.existsSync(paths().github), false);
  assert.equal(fs.existsSync(paths().bin), false);
});

test('resolution order: tab > folder > remote owner > default', () => {
  saveGhAccounts({ work: acct('w', ['acme']), bine: acct('b', ['bine']), other: acct('o', []) });
  setGhDefault('other');
  assert.deepEqual(resolveGh(home, env()), { name: 'other', login: 'o', source: 'default', folder: undefined, owner: undefined });
  assert.equal(resolveGh(repo, env())?.source, 'remote');
  assert.equal(resolveGh(repo, env())?.owner, 'acme');
  bindGhFolder(path.join(home, 'src'), 'bine');
  assert.equal(resolveGh(repo, env())?.name, 'bine');
  assert.equal(resolveGh(repo, env())?.source, 'folder');
  assert.equal(resolveGh(repo, env({ CCX_GITHUB: 'other' }))?.source, 'tab');
  // invalid pin falls through
  assert.equal(resolveGh(repo, env({ CCX_GITHUB: 'nope' }))?.name, 'bine');
});

test('owner shared by two accounts is ambiguous and skipped', () => {
  saveGhAccounts({ a: acct('a', ['acme']), b: acct('b', ['acme']) });
  assert.equal(resolveGh(repo, env()), undefined);
});

test('git shim sets author and credential helper; no account → untouched', () => {
  saveGhAccounts({ work: acct('w', ['acme']) });
  installShims();
  const ident = spawnSync(shimPath('git'), ['var', 'GIT_AUTHOR_IDENT'], { cwd: repo, env: env(), encoding: 'utf8' });
  assert.match(ident.stdout, /^w <w@x\.dev>/);
  const helper = spawnSync(shimPath('git'), ['config', '--get-all', 'credential.https://github.com.helper'], { cwd: repo, env: env(), encoding: 'utf8' });
  assert.match(helper.stdout, /git-credential-ccx/);
  const plain = spawnSync(shimPath('git'), ['var', 'GIT_AUTHOR_IDENT'], { cwd: home, env: env({ GIT_AUTHOR_NAME: 'Plain', GIT_AUTHOR_EMAIL: 'p@p' }), encoding: 'utf8' });
  assert.match(plain.stdout, /^Plain <p@p>/);
});

test('credential helper returns the account token', () => {
  saveGhAccounts({ work: acct('w', ['acme']) });
  installShims();
  const r = spawnSync(shimPath('git'), ['credential', 'fill'], { cwd: repo, env: env({ GIT_TERMINAL_PROMPT: '0' }), input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  assert.match(r.stdout, /username=w/);
  assert.match(r.stdout, /password=tok-w/);
});

test('gh shim sets GH_TOKEN except for gh auth and caller tokens', () => {
  saveGhAccounts({ work: acct('w', ['acme']) });
  installShims();
  const run = (args: string[], extra = {}) => spawnSync(shimPath('gh'), args, { cwd: repo, env: env(extra), encoding: 'utf8' }).stdout;
  assert.match(run(['api', 'user']), /GH_TOKEN=tok-w ARGS=api user/);
  assert.match(run(['auth', 'status']), /GH_TOKEN= ARGS=auth status/);
  assert.match(run(['api', 'user'], { GH_TOKEN: 'mine' }), /GH_TOKEN=mine/);
});
