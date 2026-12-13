import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loginEnv, parseBrowserFlag, pickLoginBrowser } from '../src/browser.ts';
import type { Deps } from '../src/browser.ts';

const OPENER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'shell', 'ccx-open-private.sh');

const deps = (def: string | undefined, installed: string[]): Deps => ({
  defaultId: () => def,
  appPath: (bundle) => (installed.includes(bundle) ? `/Applications/${bundle}` : undefined),
});
const ALL = ['Google Chrome.app', 'Microsoft Edge.app', 'Firefox.app', 'Safari.app'];

test('auto prefers the default browser when it can open a private window', () => {
  const c = pickLoginBrowser(undefined, deps('com.microsoft.edgemac', ALL));
  assert.deepEqual([c.kind, c.name, c.flag, c.app], ['chromium', 'Microsoft Edge', '--inprivate', '/Applications/Microsoft Edge.app']);
  assert.equal(pickLoginBrowser('auto', deps('org.mozilla.firefox', ALL)).kind, 'firefox');
});

test('auto falls back to Chrome, Edge, Brave, Firefox when the default cannot (Safari)', () => {
  assert.equal(pickLoginBrowser(undefined, deps('com.apple.safari', ALL)).name, 'Google Chrome');
  assert.equal(pickLoginBrowser(undefined, deps('com.apple.safari', ['Firefox.app', 'Safari.app'])).name, 'Firefox');
  assert.deepEqual(pickLoginBrowser(undefined, deps('com.apple.safari', ['Safari.app'])), { kind: 'none' });
});

test('explicit choices', () => {
  assert.equal(pickLoginBrowser('chrome', deps('com.microsoft.edgemac', ALL)).flag, '--incognito');
  assert.deepEqual(pickLoginBrowser('brave', deps(undefined, ALL)), { kind: 'none', name: 'Brave' });
  assert.deepEqual(pickLoginBrowser('default', deps(undefined, ALL)), { kind: 'default' });
  assert.deepEqual(pickLoginBrowser('NONE', deps(undefined, ALL)), { kind: 'none' });
  assert.throws(() => pickLoginBrowser('opera', deps(undefined, ALL)));
});

test('parseBrowserFlag strips the flag and keeps login args', () => {
  assert.deepEqual(parseBrowserFlag(['--email', 'a@b.c', '--browser', 'chrome', '--sso']), { browser: 'chrome', rest: ['--email', 'a@b.c', '--sso'] });
  assert.deepEqual(parseBrowserFlag(['--browser=none']), { browser: 'none', rest: [] });
  assert.deepEqual(parseBrowserFlag([]), { browser: undefined, rest: [] });
});

test('loginEnv sets BROWSER only when ccx opens the link', () => {
  assert.deepEqual(loginEnv({ kind: 'default' }), {});
  const env = loginEnv({ kind: 'chromium', app: '/Applications/Google Chrome.app', flag: '--incognito' });
  assert.match(env.BROWSER, /open-private\.sh$/);
  assert.deepEqual([env.CCX_LOGIN_KIND, env.CCX_LOGIN_APP, env.CCX_LOGIN_FLAG], ['chromium', '/Applications/Google Chrome.app', '--incognito']);
});

// Runs the real opener the way Claude Code does (<script> <url>), with `open` replaced by a recorder.
function runOpener(env: Record<string, string>, url: string): { out: string; code: number | null } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-open-'));
  const fake = path.join(dir, 'fake-open');
  fs.writeFileSync(fake, '#!/bin/sh\nfor a in "$@"; do printf "[%s]" "$a"; done\n');
  fs.chmodSync(fake, 0o755);
  const r = spawnSync('sh', [OPENER, url], { env: { PATH: process.env.PATH, CCX_OPEN_CMD: fake, ...env }, encoding: 'utf8' });
  return { out: r.stdout, code: r.status };
}

test('opener launches a private Chromium window with the exact URL', () => {
  const url = 'https://claude.com/cai/oauth/authorize?code=true&state=a b';
  const r = runOpener({ CCX_LOGIN_KIND: 'chromium', CCX_LOGIN_APP: '/Applications/Microsoft Edge.app', CCX_LOGIN_FLAG: '--inprivate' }, url);
  assert.equal(r.code, 0);
  assert.equal(r.out, `[-na][/Applications/Microsoft Edge.app][--args][--inprivate][${url}]`);
});

test('opener does nothing for none or a missing URL', () => {
  assert.deepEqual(runOpener({ CCX_LOGIN_KIND: 'none' }, 'https://x'), { out: '', code: 0 });
  assert.deepEqual(runOpener({ CCX_LOGIN_KIND: 'chromium', CCX_LOGIN_APP: '/A.app', CCX_LOGIN_FLAG: '--incognito' }, ''), { out: '', code: 0 });
});
