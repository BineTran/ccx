import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addServers, planMcpSync, readMcp, removeServer } from '../src/mcp.ts';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-mcp-'));
});

function config(name: string, json: object) {
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(json, null, 2));
  return { name, file };
}

const clickup = { type: 'http', url: 'https://mcp.clickup.com/mcp' };
const browser = { type: 'stdio', command: 'npx', args: ['browseros'] };

test('sync plan adds each server to the profiles that lack it', () => {
  const main = readMcp(config('main', { mcpServers: { browser } }));
  const work = readMcp(config('work', { mcpServers: { clickup } }));
  const bare = readMcp(config('bare', { numStartups: 3 }));
  const plan = planMcpSync([main, work, bare]);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.adds, [
    { name: 'main', servers: ['clickup'] },
    { name: 'work', servers: ['browser'] },
    { name: 'bare', servers: ['browser', 'clickup'] },
  ]);
});

test('same name with different config is a conflict and never copied', () => {
  const a = readMcp(config('a', { mcpServers: { clickup } }));
  const b = readMcp(config('b', { mcpServers: { clickup: { ...clickup, url: 'https://other' } } }));
  const c = readMcp(config('c', {}));
  const plan = planMcpSync([a, b, c]);
  assert.deepEqual(plan.conflicts, [{ server: 'clickup', profiles: ['a', 'b'] }]);
  assert.deepEqual(plan.adds, []);
});

test('identical configs in several profiles are not a conflict', () => {
  const plan = planMcpSync([readMcp(config('a', { mcpServers: { clickup } })), readMcp(config('b', { mcpServers: { clickup: { ...clickup } } }))]);
  assert.deepEqual(plan, { merged: { clickup }, adds: [], conflicts: [] });
});

test('local-scope servers are reported, not synced', () => {
  const a = readMcp(config('a', { projects: { '/repo': { mcpServers: { notion: {} } }, '/other': {} } }));
  const b = readMcp(config('b', {}));
  assert.deepEqual(a.local, { '/repo': ['notion'] });
  assert.deepEqual(planMcpSync([a, b]).adds, []);
});

test('unreadable file is never written', () => {
  const broken = { name: 'broken', file: path.join(dir, 'broken.json') };
  fs.writeFileSync(broken.file, '{ not json');
  const plan = planMcpSync([readMcp(broken), readMcp(config('ok', { mcpServers: { clickup } }))]);
  assert.deepEqual(plan.adds, []);
  assert.throws(() => addServers(broken.file, { clickup }));
  assert.equal(fs.readFileSync(broken.file, 'utf8'), '{ not json');
});

test('addServers touches only mcpServers and keeps the rest of the file', () => {
  const side = config('p', { oauthAccount: { emailAddress: 'x@y' }, projects: { '/r': { allowedTools: [] } }, mcpServers: { browser } });
  addServers(side.file, { clickup });
  const json = JSON.parse(fs.readFileSync(side.file, 'utf8'));
  assert.deepEqual(json, { oauthAccount: { emailAddress: 'x@y' }, projects: { '/r': { allowedTools: [] } }, mcpServers: { browser, clickup } });
  assert.equal(fs.statSync(side.file).mode & 0o777, 0o600);
});

test('removeServer removes one server and reports whether it was there', () => {
  const side = config('p', { mcpServers: { browser, clickup } });
  assert.equal(removeServer(side.file, 'clickup'), true);
  assert.equal(removeServer(side.file, 'clickup'), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(side.file, 'utf8')).mcpServers, { browser });
});
