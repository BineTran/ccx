import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { paths } from './paths.ts';
import { readOAuth, planLabel, KeychainDenied } from './keychain.ts';
import { claudeEnv } from './env.ts';
import { refreshIdentity } from './account.ts';
import { forgetIdentity, writeFileAtomic } from './profiles.ts';
import { t } from './i18n.ts';
import type { Profile } from './profiles.ts';

// Undocumented endpoint used by Claude Code's own /usage. Everything that depends on its shape lives here.
const ENDPOINT = 'https://api.anthropic.com/api/oauth/usage';
const BETA = 'oauth-2025-04-20';
export const CACHE_TTL = 60_000;

export type State = 'ok' | 'locked' | 'stale' | 'relogin' | 'nologin' | 'denied' | 'na';

export interface Win {
  pct: number;
  resetsAt: string | null;
  locked: string | null;
}

export interface Windows {
  fiveHour?: Win;
  sevenDay?: Win;
  opus7d?: Win;
  sonnet7d?: Win;
}

export interface Usage extends Windows {
  name: string;
  state: State;
  plan: string;
  fetchedAt?: number;
  tokenExpiresAt?: number;
  error?: string;
  last?: Windows & { fetchedAt: number };
}

interface CacheEntry extends Windows {
  fetchedAt: number;
}

type Cache = Record<string, CacheEntry>;

function win(x: any): Win | undefined {
  if (!x || typeof x.utilization !== 'number') return undefined;
  return { pct: Math.round(x.utilization), resetsAt: x.resets_at ?? null, locked: x.locked_reason ?? null };
}

export function parseUsage(json: any): Windows {
  return {
    fiveHour: win(json?.five_hour),
    sevenDay: win(json?.seven_day),
    opus7d: win(json?.seven_day_opus),
    sonnet7d: win(json?.seven_day_sonnet),
  };
}

export function isLocked(w: Windows): boolean {
  const all = [w.fiveHour, w.sevenDay, w.opus7d, w.sonnet7d];
  return all.some((x) => x && (x.locked || x.pct >= 100)) || false;
}

// The window that blocks the account, used for the "mở lại" time.
export function lockingWindow(w: Windows): { label: string; win: Win } | undefined {
  if (w.fiveHour && (w.fiveHour.locked || w.fiveHour.pct >= 100)) return { label: t('5 giờ', '5-hour'), win: w.fiveHour };
  if (w.sevenDay && (w.sevenDay.locked || w.sevenDay.pct >= 100)) return { label: t('7 ngày', '7-day'), win: w.sevenDay };
  return undefined;
}

export function readCache(): Cache {
  try {
    return JSON.parse(fs.readFileSync(paths().usageCache, 'utf8'));
  } catch {
    return {};
  }
}

function writeCache(cache: Cache): void {
  writeFileAtomic(paths().usageCache, JSON.stringify(cache) + '\n');
}

// Drops a profile's cached numbers after its login changes, so they are never shown for another account.
export function forgetUsage(name: string): void {
  forgetIdentity(name);
  const cache = readCache();
  if (!(name in cache)) return;
  delete cache[name];
  writeCache(cache);
}

// Usage built from the cache only (no Keychain, no network), for the statusline.
export function cachedUsage(name: string, c: CacheEntry): Usage {
  return fromCache({ name, state: 'ok', plan: '—' }, c);
}

function fromCache(u: Usage, c: CacheEntry): Usage {
  const { fetchedAt, ...w } = c;
  return { ...u, ...w, fetchedAt, state: isLocked(w) ? 'locked' : 'ok' };
}

async function collectOne(p: Profile, cache: Cache, maxAge: number, fetchImpl: typeof fetch): Promise<Usage> {
  const base: Usage = { name: p.name, state: 'nologin', plan: '—' };
  if (!p.service) return base;
  let o;
  try {
    o = readOAuth(p.service);
  } catch (e) {
    return { ...base, state: 'denied', error: e instanceof KeychainDenied ? e.message : String(e) };
  }
  if (!o) return base;

  const now = Date.now();
  const u: Usage = { ...base, plan: planLabel(o), tokenExpiresAt: o.expiresAt, state: 'ok' };
  const cached = cache[p.name];
  await refreshIdentity(p, o, fetchImpl);
  if (o.expiresAt <= now) {
    if (o.refreshTokenExpiresAt && o.refreshTokenExpiresAt <= now) return { ...u, state: 'relogin' };
    return { ...u, state: 'stale', last: cached };
  }
  if (cached && now - cached.fetchedAt < maxAge) return fromCache(u, cached);

  try {
    const res = await fetchImpl(ENDPOINT, {
      headers: { Authorization: `Bearer ${o.accessToken}`, 'anthropic-beta': BETA },
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 401) return { ...u, state: 'stale', last: cached };
    if (!res.ok) return { ...u, state: 'na', error: t(`endpoint trả ${res.status} (API có thể đã đổi)`, `endpoint returned ${res.status} (the API may have changed)`) };
    const entry: CacheEntry = { fetchedAt: now, ...parseUsage(await res.json()) };
    cache[p.name] = entry;
    return fromCache(u, entry);
  } catch (e: any) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return { ...u, state: 'na', error: timeout
        ? t('không kết nối được api.anthropic.com (timeout 5s)', 'cannot reach api.anthropic.com (5s timeout)')
        : t(`lỗi mạng: ${e?.message ?? e}`, `network error: ${e?.message ?? e}`) };
  }
}

export async function collect(profiles: Profile[], opts: { maxAge?: number; fetchImpl?: typeof fetch } = {}): Promise<Usage[]> {
  const cache = readCache();
  const out = await Promise.all(profiles.map((p) => collectOne(p, cache, opts.maxAge ?? CACHE_TTL, opts.fetchImpl ?? fetch)));
  const names = new Set(profiles.map((p) => p.name));
  for (const k of Object.keys(cache)) if (!names.has(k)) delete cache[k];
  writeCache(cache);
  return out;
}

// Lowest 5-hour usage among usable accounts, skipping locked ones and those near the weekly cap.
export function autoPick(list: Usage[]): Usage | undefined {
  return list
    .filter((u) => u.state === 'ok' && (u.sevenDay?.pct ?? 0) < 90)
    .sort((a, b) => (a.fiveHour?.pct ?? 0) - (b.fiveHour?.pct ?? 0) || (a.sevenDay?.pct ?? 0) - (b.sevenDay?.pct ?? 0))[0];
}

export function autoSkipReason(u: Usage): string | undefined {
  if (u.state === 'locked') return t('bỏ qua: đang bị khoá', 'skipped: locked');
  if (u.state !== 'ok') return t(`bỏ qua: ${u.state}`, `skipped: ${u.state}`);
  if ((u.sevenDay?.pct ?? 0) >= 90) return t('bỏ qua: 7 ngày gần chạm giới hạn', 'skipped: close to the 7-day limit');
  return undefined;
}

// ccx never refreshes tokens itself (refresh tokens rotate). It asks Claude Code to do it with a tiny prompt.
export function refreshToken(p: Profile): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('claude', ['-p', 'reply ok', '--model', 'haiku', '--max-turns', '1'], {
      env: claudeEnv(p),
      cwd: os.homedir(),
      stdio: 'ignore',
    });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}
