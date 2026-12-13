import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPick, isLocked, lockingWindow, parseUsage } from '../src/usage.ts';
import type { Usage } from '../src/usage.ts';
import { planLabel } from '../src/keychain.ts';
import { setLang } from '../src/i18n.ts';

// Shape captured from the real endpoint during the spike (extra internal keys trimmed).
const SAMPLE = {
  five_hour: { utilization: 0, resets_at: null, locked_reason: null },
  seven_day: { utilization: 22, resets_at: '2026-10-29T12:59:59.556078+00:00', locked_reason: null },
  seven_day_opus: null,
  seven_day_sonnet: null,
  iguana_necktie: { utilization: 0, limit_dollars: 100 },
};

test('parseUsage keeps the known windows and ignores the rest', () => {
  const w = parseUsage(SAMPLE);
  assert.deepEqual(w.fiveHour, { pct: 0, resetsAt: null, locked: null });
  assert.deepEqual(w.sevenDay, { pct: 22, resetsAt: '2026-10-29T12:59:59.556078+00:00', locked: null });
  assert.equal(w.opus7d, undefined);
  assert.equal(isLocked(w), false);
});

test('locked when a window is at 100% or has a locked_reason', () => {
  const w = parseUsage({ five_hour: { utilization: 100, resets_at: 'x' }, seven_day: { utilization: 40 } });
  assert.equal(isLocked(w), true);
  setLang('vi');
  assert.equal(lockingWindow(w)?.label, '5 giờ');
  setLang('en');
  assert.equal(lockingWindow(w)?.label, '5-hour');
  const w2 = parseUsage({ five_hour: { utilization: 10 }, seven_day: { utilization: 50, locked_reason: 'weekly' } });
  assert.equal(lockingWindow(w2)?.label, '7-day');
});

const u = (name: string, state: Usage['state'], five: number, seven: number): Usage => ({
  name,
  state,
  plan: 'pro',
  fiveHour: { pct: five, resetsAt: null, locked: null },
  sevenDay: { pct: seven, resetsAt: null, locked: null },
});

test('autoPick takes the lowest 5h usage, skipping locked, stale and near weekly cap', () => {
  const list = [u('main', 'ok', 78, 22), u('work', 'ok', 12, 40), u('team', 'ok', 5, 96), u('x', 'locked', 0, 0), u('y', 'stale', 0, 0)];
  assert.equal(autoPick(list)?.name, 'work');
  assert.equal(autoPick([u('a', 'locked', 0, 0)]), undefined);
});

test('planLabel reads max multiplier from rate limit tier', () => {
  assert.equal(planLabel({ subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' }), 'max 5x');
  assert.equal(planLabel({ subscriptionType: 'pro' }), 'pro');
  assert.equal(planLabel(null), '—');
});
