import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { profileDir, registerProfile, setDefault } from '../src/profiles.ts';
import { SETTING, bindFolder, editorStatus, editors, install, resolveFolder, uninstall, wrapperPath, writeWrapper } from '../src/vscode.ts';

const WRAPPER_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'shell', 'ccx-vscode-wrapper.sh');

let home: string;
let settings: string;

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-vscode-')));
  process.env.CCX_HOME = home;
  settings = path.join(home, 'Library', 'Application Support', 'Code', 'User', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ 'editor.fontSize': 14 }));
  fs.mkdirSync(path.join(home, '.vscode', 'extensions', 'anthropic.claude-code-2.1.309-darwin-arm64'), { recursive: true });
  fs.mkdirSync(path.join(home, 'Library', 'Application Support', 'Cursor', 'User'), { recursive: true });
  for (const n of ['work', 'team']) {
    registerProfile(n, null);
    fs.mkdirSync(profileDir(n), { recursive: true });
  }
});

const readSettings = () => JSON.parse(fs.readFileSync(settings, 'utf8'));

test('install sets the wrapper, keeps other settings, backs up; uninstall removes only our key', () => {
  const [code, cursor] = editors();
  assert.deepEqual([code.name, code.hasExtension, cursor.name, cursor.hasExtension], ['Code', true, 'Cursor', false]);
  const r = install(code, false);
  assert.equal(r.action, 'set');
  assert.ok(r.backup && fs.existsSync(r.backup));
  assert.deepEqual(readSettings(), { 'editor.fontSize': 14, [SETTING]: wrapperPath() });
  assert.equal(editorStatus(code).state, 'installed');
  assert.equal(install(code, false).action, 'unchanged');
  assert.equal(uninstall(code).action, 'removed');
  assert.deepEqual(readSettings(), { 'editor.fontSize': 14 });
});

test('another wrapper is left alone unless --force; JSONC is never rewritten', () => {
  const [code] = editors();
  fs.writeFileSync(settings, JSON.stringify({ [SETTING]: '/opt/other-wrapper' }));
  assert.equal(install(code, false).action, 'skipped-other');
  assert.equal(uninstall(code).action, 'skipped-other');
  assert.equal(install(code, true).action, 'set');

  const jsonc = '{\n  // my comment\n  "a": 1\n}\n';
  fs.writeFileSync(settings, jsonc);
  assert.equal(install(code, false).action, 'skipped-unreadable');
  assert.equal(fs.readFileSync(settings, 'utf8'), jsonc);
});

test('the spike wrapper counts as ours and gets replaced', () => {
  const [code] = editors();
  fs.writeFileSync(settings, JSON.stringify({ [SETTING]: path.join(home, '.ccx', 'spike', 'vscode-wrapper.sh') }));
  assert.equal(editorStatus(code).state, 'installed');
  assert.equal(install(code, false).action, 'set');
  assert.equal(readSettings()[SETTING], wrapperPath());
});

// Runs the real shell wrapper the way the extension does and reports the CLAUDE_CONFIG_DIR it sets.
function runWrapper(cwd: string): string {
  const r = spawnSync('sh', [wrapperPath(), 'sh', '-c', 'printf %s "${CLAUDE_CONFIG_DIR-<unset>}"'], {
    cwd,
    env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: '/should/be/replaced' },
    encoding: 'utf8',
  });
  return r.stdout;
}

test('folder binding: closest folder wins, then default, then main — shell and node agree', () => {
  writeWrapper(WRAPPER_SRC);
  const proj = path.join(home, 'code', 'api');
  const sub = path.join(proj, 'src', 'deep');
  const other = path.join(home, 'code', 'web');
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(other, { recursive: true });

  assert.equal(runWrapper(proj), '<unset>');
  assert.deepEqual(resolveFolder(proj), { name: 'main', source: 'main' });

  setDefault('team');
  assert.equal(runWrapper(other), profileDir('team'));
  assert.equal(resolveFolder(other).source, 'default');

  bindFolder(path.join(home, 'code'), 'main');
  bindFolder(proj, 'work');
  assert.equal(runWrapper(sub), profileDir('work'));
  assert.deepEqual(resolveFolder(sub), { name: 'work', source: 'folder', folder: proj });
  assert.equal(runWrapper(other), '<unset>');
  assert.equal(resolveFolder(other).name, 'main');

  // A binding to a removed profile is ignored and the next rule applies.
  bindFolder(proj, 'gone');
  assert.equal(runWrapper(sub), '<unset>');
  assert.equal(resolveFolder(sub).name, 'main');

  // A folder whose name only shares a prefix is not inside the bound folder.
  bindFolder(proj, 'work');
  const sibling = path.join(home, 'code', 'api-v2');
  fs.mkdirSync(sibling);
  assert.equal(runWrapper(sibling), '<unset>');
  assert.equal(resolveFolder(sibling).name, 'main');
});

test('wrapper passes arguments through unchanged', () => {
  writeWrapper(WRAPPER_SRC);
  const r = spawnSync('sh', [wrapperPath(), 'printf', '%s|', 'a b', '--flag=x', ''], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  assert.equal(r.stdout, 'a b|--flag=x||');
});
