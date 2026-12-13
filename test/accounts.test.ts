import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { duplicateOf, forgetIdentity, listProfiles, profileDir, profilesWithEmail, readAccount, registerProfile, sameAccountGroups, saveIdentity, setDefault } from '../src/profiles.ts';
import { fetchIdentity, identityStale } from '../src/account.ts';
import { SETTING, bindFolder, readBindings, removeBindingsFor, wrapperPath } from '../src/vscode.ts';
import { forgetUsage, readCache } from '../src/usage.ts';
import { setLang } from '../src/i18n.ts';
import { setColor } from '../src/format.ts';
import { cmdUninstall } from '../src/commands.ts';

setColor(false);
setLang('en');

let home: string;

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}

function addProfile(name: string, email: string): void {
  registerProfile(name, null);
  writeJson(path.join(profileDir(name), '.claude.json'), { oauthAccount: { emailAddress: email } });
}

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-acc-')));
  process.env.CCX_HOME = home;
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  writeJson(path.join(home, '.claude.json'), { oauthAccount: { emailAddress: 'me@example.com' } });
});

test('profilesWithEmail finds other profiles on the same account', () => {
  addProfile('work', 'me@example.com');
  addProfile('team', 'team@example.com');
  assert.deepEqual(profilesWithEmail('me@example.com', 'work').map((p) => p.name), ['main']);
  assert.deepEqual(profilesWithEmail('me@example.com').map((p) => p.name), ['main', 'work']);
  assert.deepEqual(profilesWithEmail('nobody@example.com'), []);
});

test('sameAccountGroups groups profiles on one account, ignoring case and missing emails', () => {
  const groups = sameAccountGroups([
    { name: 'main', email: 'A@example.com' },
    { name: 'bien', email: 'a@example.com' },
    { name: 'work', email: 'b@example.com' },
    { name: 'x', email: '—' },
    { name: 'y', email: '—' },
    { name: 'z' },
  ]);
  assert.deepEqual(groups, [{ email: 'A@example.com', names: ['main', 'bien'] }]);
  assert.deepEqual(sameAccountGroups([{ name: 'main', email: 'a@x' }]), []);
});

test('removeBindingsFor drops only that profile’s folders', () => {
  addProfile('work', 'w@example.com');
  addProfile('team', 't@example.com');
  for (const d of ['a', 'b', 'c']) fs.mkdirSync(path.join(home, d));
  bindFolder(path.join(home, 'a'), 'work');
  bindFolder(path.join(home, 'b'), 'team');
  bindFolder(path.join(home, 'c'), 'work');
  assert.equal(removeBindingsFor('work'), 2);
  assert.deepEqual([...readBindings().values()], ['team']);
  assert.equal(removeBindingsFor('work'), 0);
});

test('forgetUsage removes one cached profile', () => {
  writeJson(path.join(home, '.ccx', 'usage-cache.json'), { main: { fetchedAt: 1 }, work: { fetchedAt: 2 } });
  forgetUsage('work');
  assert.deepEqual(Object.keys(readCache()), ['main']);
});

test('uninstall removes profiles, VS Code setting and ~/.ccx, keeps ~/.claude and merges split memory', async () => {
  addProfile('work', 'w@example.com');
  setDefault('work');
  // A profile whose memory was never linked: it must end up in ~/.claude, not be deleted.
  const own = path.join(profileDir('work'), 'projects', '-p', 'memory');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, 'note.md'), 'only in work');
  const settings = path.join(home, 'Library', 'Application Support', 'Code', 'User', 'settings.json');
  writeJson(settings, { 'editor.fontSize': 14, [SETTING]: wrapperPath() });
  fs.writeFileSync(path.join(home, '.zshrc'), 'export A=1\neval "$(ccx init zsh)"\n');

  assert.equal(await cmdUninstall(['--yes']), 0);

  assert.equal(fs.existsSync(path.join(home, '.ccx')), false);
  assert.deepEqual(listProfiles().map((p) => p.name), ['main']);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), { 'editor.fontSize': 14 });
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'projects', '-p', 'memory', 'note.md'), 'utf8'), 'only in work');
  assert.ok(fs.existsSync(path.join(home, '.claude.json')));
  // Dotfiles are only reported, never edited.
  assert.match(fs.readFileSync(path.join(home, '.zshrc'), 'utf8'), /ccx init zsh/);
});

test('readAccount prefers the looked-up identity over ~/.claude.json', () => {
  const main = listProfiles()[0];
  assert.equal(readAccount(main).email, 'me@example.com');
  saveIdentity('main', { email: 'real@corp.com', uuid: 'u1', tokenExpiresAt: 1 });
  assert.equal(readAccount(main).email, 'real@corp.com');
  forgetIdentity('main');
  assert.equal(readAccount(main).email, 'me@example.com');
});

test('identityStale only when the token changed', () => {
  assert.equal(identityStale(undefined, { expiresAt: 5 }), true);
  assert.equal(identityStale({ email: 'a', tokenExpiresAt: 5 }, { expiresAt: 5 }), false);
  assert.equal(identityStale({ email: 'a', tokenExpiresAt: 5 }, { expiresAt: 6 }), true);
});

test('fetchIdentity parses the profile endpoint and tolerates failures', async () => {
  const ok = (async () => new Response(JSON.stringify({ account: { email: 'a@b.com', uuid: 'u' }, organization: { name: 'Org' } }))) as typeof fetch;
  assert.deepEqual(await fetchIdentity('t', ok), { email: 'a@b.com', uuid: 'u', org: 'Org' });
  assert.equal(await fetchIdentity('t', (async () => new Response('', { status: 401 })) as typeof fetch), null);
  assert.equal(await fetchIdentity('t', (async () => { throw new Error('down'); }) as typeof fetch), null);
});

test('duplicateOf matches by uuid, falling back to email', () => {
  const others = [{ name: 'work', email: 'Me@Example.com', uuid: 'u1' }, { name: 'bien', email: 'b@x.com' }];
  assert.equal(duplicateOf({ email: 'other@x.com', uuid: 'u1' }, others), 'work');
  assert.equal(duplicateOf({ email: 'me@example.com', uuid: 'u2' }, others), undefined);
  assert.equal(duplicateOf({ email: 'B@x.com' }, others), 'bien');
  assert.equal(duplicateOf({ email: 'new@x.com' }, others), undefined);
});

test('sameAccountGroups uses uuid when present', () => {
  assert.equal(sameAccountGroups([{ name: 'a', email: 'x@y.com', uuid: '1' }, { name: 'b', email: 'x@y.com', uuid: '2' }]).length, 0);
  assert.equal(sameAccountGroups([{ name: 'a', email: 'x@y.com', uuid: '1' }, { name: 'b', email: 'z@y.com', uuid: '1' }]).length, 1);
});
