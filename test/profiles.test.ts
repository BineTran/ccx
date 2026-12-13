import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  activeProfile,
  conflictName,
  getDefault,
  linkShared,
  linkState,
  listProfiles,
  mergeIntoShared,
  profileDir,
  profileForConfigDir,
  projectSlug,
  registerProfile,
  setDefault,
  suggest,
} from '../src/profiles.ts';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-test-'));
  process.env.CCX_HOME = home;
  delete process.env.CCX_PROFILE;
  fs.mkdirSync(path.join(home, '.claude', 'projects', '-p', 'memory'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{}');
  fs.writeFileSync(path.join(home, '.claude', 'projects', '-p', 'memory', 'MEMORY.md'), '- [a](a.md)\n');
  fs.writeFileSync(path.join(home, '.claude', 'projects', '-p', 'memory', 'a.md'), 'shared A');
});

test('main is always first and default when nothing is set', () => {
  registerProfile('work', 'svc-work');
  assert.deepEqual(listProfiles().map((p) => p.name), ['main', 'work']);
  assert.equal(getDefault(), 'main');
});

test('tab pin wins over machine default, unknown values fall back', () => {
  registerProfile('work', null);
  registerProfile('team', null);
  setDefault('team');
  assert.equal(activeProfile(), 'team');
  process.env.CCX_PROFILE = 'work';
  assert.equal(activeProfile(), 'work');
  process.env.CCX_PROFILE = 'gone';
  assert.equal(activeProfile(), 'team');
  setDefault('gone');
  assert.equal(getDefault(), 'main');
});

test('linkShared links only items that exist in ~/.claude', () => {
  const dir = profileDir('work');
  fs.mkdirSync(dir, { recursive: true });
  const res = linkShared(dir);
  assert.deepEqual(res.linked.sort(), ['projects', 'settings.json', 'skills']);
  assert.equal(linkState(dir, 'projects'), 'ok');
  assert.equal(linkState(dir, 'CLAUDE.md'), 'no-source');
  assert.equal(fs.readFileSync(path.join(dir, 'projects', '-p', 'memory', 'a.md'), 'utf8'), 'shared A');
});

test('real projects dir is merged into shared memory, conflicts keep both copies', () => {
  const dir = profileDir('work');
  const own = path.join(dir, 'projects', '-p', 'memory');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, 'a.md'), 'work A');
  fs.writeFileSync(path.join(own, 'b.md'), 'work B');
  fs.writeFileSync(path.join(own, 'MEMORY.md'), '- [a](a.md)\n');

  assert.deepEqual(linkShared(dir).real, ['projects']);
  const res = mergeIntoShared('work', dir, 'projects');

  const shared = path.join(home, '.claude', 'projects', '-p', 'memory');
  assert.equal(res.moved, 1);
  assert.equal(res.same, 1);
  assert.deepEqual(res.conflicts, [{ from: 'projects/-p/memory/a.md', to: 'projects/-p/memory/a.from-work.md' }]);
  assert.equal(fs.readFileSync(path.join(shared, 'a.md'), 'utf8'), 'shared A');
  assert.equal(fs.readFileSync(path.join(shared, 'a.from-work.md'), 'utf8'), 'work A');
  assert.equal(fs.readFileSync(path.join(shared, 'b.md'), 'utf8'), 'work B');
  assert.equal(linkState(dir, 'projects'), 'ok');
});

test('conflictName inserts the profile before the extension', () => {
  assert.equal(conflictName('x/deploy-flow.md', 'work'), 'x/deploy-flow.from-work.md');
  assert.equal(conflictName('CLAUDE.md', 'team'), 'CLAUDE.from-team.md');
  assert.equal(conflictName('notes', 'work'), 'notes.from-work');
});

test('profileForConfigDir maps env values back to profile names', () => {
  registerProfile('work', null);
  fs.mkdirSync(profileDir('work'), { recursive: true });
  assert.equal(profileForConfigDir(undefined), 'main');
  assert.equal(profileForConfigDir(profileDir('work')), 'work');
  assert.equal(profileForConfigDir('/nowhere'), undefined);
});

test('suggest finds close names only', () => {
  assert.equal(suggest('wrok', ['main', 'work', 'team']), 'work');
  assert.equal(suggest('zzzzzz', ['main', 'work']), undefined);
});

test('projectSlug matches Claude Code project folder naming', () => {
  assert.equal(projectSlug('/Users/me/work/sub-repo'), '-Users-me-work-sub-repo');
  assert.equal(projectSlug('/Users/me/my_app.v2'), '-Users-me-my-app-v2');
});
