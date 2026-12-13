import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bar, fmtDur, fmtReset, setColor, statusline, usageTable, visibleLength } from '../src/format.ts';
import { detectLang, setLang } from '../src/i18n.ts';
import type { Usage } from '../src/usage.ts';

setColor(false);

test('language follows CCX_LANG, then LANG', () => {
  assert.equal(detectLang({ LANG: 'vi_VN.UTF-8' }), 'vi');
  assert.equal(detectLang({ LANG: 'en_US.UTF-8' }), 'en');
  assert.equal(detectLang({}), 'en');
  assert.equal(detectLang({ LANG: 'vi_VN.UTF-8', CCX_LANG: 'en' }), 'en');
  assert.equal(detectLang({ LANG: 'en_US.UTF-8', CCX_LANG: 'vi' }), 'vi');
});

test('bar fills proportionally', () => {
  assert.equal(bar(0), '░░░░░░░░░░');
  assert.equal(bar(78), '████████░░');
  assert.equal(bar(100, 4), '████');
});

const now = new Date(2026, 9, 23, 10, 0);

test('fmtReset in both languages', () => {
  const today = new Date(2026, 9, 23, 14, 20).toISOString();
  const tomorrow = new Date(2026, 9, 24, 4, 20).toISOString();
  const later = new Date(2026, 9, 29, 19, 59, 59, 600).toISOString();
  setLang('vi');
  assert.deepEqual([today, tomorrow, later, null].map((x) => fmtReset(x, now)), ['14:20', 'mai 04:20', 'T5 29/10', '—']);
  setLang('en');
  assert.deepEqual([today, tomorrow, later, null].map((x) => fmtReset(x, now)), ['14:20', 'tmr 04:20', 'Thu 29 Oct', '—']);
});

test('fmtDur in both languages', () => {
  const values = [5 * 60_000, 72 * 60_000, 7 * 3600_000, 72 * 3600_000];
  setLang('vi');
  assert.deepEqual(values.map(fmtDur), ['5 phút', '1 giờ 12 phút', '7 giờ', '3 ngày']);
  setLang('en');
  assert.deepEqual(values.map(fmtDur), ['5 min', '1 h 12 min', '7 h', '3 days']);
});

const ok: Usage = {
  name: 'work',
  state: 'ok',
  plan: 'max 5x',
  fiveHour: { pct: 12, resetsAt: new Date(2026, 9, 23, 16, 5).toISOString(), locked: null },
  sevenDay: { pct: 40, resetsAt: new Date(2026, 9, 25, 9, 0).toISOString(), locked: null },
  opus7d: { pct: 18, resetsAt: null, locked: null },
};

for (const l of ['vi', 'en'] as const) {
  test(`usage table columns line up with the header (${l})`, () => {
    setLang(l);
    const [header, row1, row2] = usageTable([ok, { ...ok, name: 'main', opus7d: undefined }], { def: 'main', tab: 'work' }, now).split('\n');
    const five = l === 'vi' ? '5 GIỜ' : '5 HOURS';
    const seven = l === 'vi' ? '7 NGÀY' : '7 DAYS';
    assert.equal(header.indexOf(five), row1.indexOf('█'));
    assert.equal(header.indexOf(seven), row1.indexOf('████░'));
    assert.equal(visibleLength(row1.slice(0, header.indexOf('OPUS'))), header.indexOf('OPUS'));
    assert.match(row1, /^ ● work/);
    assert.match(row2, /^★  main/);
  });
}

test('statusline states', () => {
  const stale: Usage = { ...ok, state: 'stale', last: { fetchedAt: 0, fiveHour: ok.fiveHour } };
  const hot = { ...ok, fiveHour: { pct: 93, resetsAt: null, locked: null } };
  setLang('vi');
  assert.equal(statusline(ok, 'work', undefined, now), 'work · 5h 12% · 7d 40% · ↻ 16:05');
  assert.equal(statusline(hot, 'work', { ...ok, name: 'main' }, now), 'work · 5h 93% · 7d 40% · ccx use --auto → main');
  assert.equal(statusline(stale, 'team', undefined, now), 'team · stale · số cũ 5h 12% · ccx refresh team');
  setLang('en');
  assert.equal(statusline(stale, 'team', undefined, now), 'team · stale · last 5h 12% · ccx refresh team');
});
