import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { guard, json, startServer } from '../src/chat/server.ts';

const T = 'tok';
const h = (extra: Record<string, string> = {}) => ({ host: '127.0.0.1:9', ...extra });

test('guard: host, origin, token', () => {
  assert.equal(guard({ url: '/api/state', headers: h({ 'x-ccx-token': T }) }, 9, T), 0);
  assert.equal(guard({ url: '/api/state', headers: h() }, 9, T), 401);
  assert.equal(guard({ url: '/api/state', headers: h({ 'x-ccx-token': 'bad' }) }, 9, T), 401);
  assert.equal(guard({ url: '/api/state?t=tok', headers: h() }, 9, T), 0);
  assert.equal(guard({ url: '/api/state', headers: { host: 'evil.com:9', 'x-ccx-token': T } }, 9, T), 403);
  assert.equal(guard({ url: '/api/state', headers: h({ origin: 'http://evil.com', 'x-ccx-token': T }) }, 9, T), 403);
  assert.equal(guard({ url: '/api/state', headers: h({ origin: 'http://localhost:5173', 'x-ccx-token': T }) }, 9, T, ['http://localhost:5173']), 0);
  assert.equal(guard({ url: '/', headers: h() }, 9, T), 0);
});

test('server: static files, api, traversal', async () => {
  const ui = fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-ui-'));
  fs.writeFileSync(path.join(ui, 'index.html'), '<p>app</p>');
  const srv = await startServer({ uiDir: ui, token: T, api: (req, res) => (req.path === '/api/ping' ? json(res, 200, { ok: 1 }) : undefined) });
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    assert.equal(await (await fetch(base + '/')).text(), '<p>app</p>');
    assert.equal(await (await fetch(base + '/some/route')).text(), '<p>app</p>');
    assert.equal((await fetch(base + '/api/ping')).status, 401);
    assert.deepEqual(await (await fetch(base + '/api/ping', { headers: { 'x-ccx-token': T } })).json(), { ok: 1 });
    assert.equal((await fetch(base + '/api/nope', { headers: { 'x-ccx-token': T } })).status, 404);
    assert.notEqual(await (await fetch(base + '/..%2f..%2fetc%2fpasswd')).text(), fs.readFileSync('/etc/passwd', 'utf8'));
    assert.match(srv.url, /#t=tok$/);
  } finally {
    await srv.close();
  }
});
