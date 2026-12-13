import { spawnSync } from 'node:child_process';

// Claude Code keeps OAuth credentials in the macOS login keychain. The default config dir uses this
// service name; every other CLAUDE_CONFIG_DIR gets "-" + sha256(absolute dir)[:8] (seen in 2.1.236).
// That formula is internal, so ccx records the service it sees appear after login instead of computing it.
export const MAIN_SERVICE = 'Claude Code-credentials';

export class KeychainDenied extends Error {}

export interface OAuth {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  refreshTokenExpiresAt?: number;
  scopes?: string[];
  subscriptionType?: string;
  rateLimitTier?: string;
}

export function listServices(): string[] {
  const r = spawnSync('security', ['dump-keychain'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const found = new Set<string>();
  for (const m of (r.stdout ?? '').matchAll(/"svce"<blob>="(Claude Code-credentials[^"]*)"/g)) found.add(m[1]);
  return [...found].sort();
}

// Returns null when the entry does not exist. Tokens stay in memory and are never printed.
export function readOAuth(service: string): OAuth | null {
  const r = spawnSync('security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8' });
  if (r.status === 44) return null;
  if (r.status !== 0) throw new KeychainDenied((r.stderr ?? '').trim() || `security exit ${r.status}`);
  try {
    return JSON.parse(r.stdout).claudeAiOauth ?? null;
  } catch {
    return null;
  }
}

export function deleteService(service: string): boolean {
  return spawnSync('security', ['delete-generic-password', '-s', service], { stdio: 'ignore' }).status === 0;
}

export function planLabel(o: Pick<OAuth, 'subscriptionType' | 'rateLimitTier'> | null | undefined): string {
  if (!o?.subscriptionType) return '—';
  const tier = o.rateLimitTier ?? '';
  const mult = tier.match(/(\d+)x/);
  return o.subscriptionType === 'max' && mult ? `max ${mult[1]}x` : o.subscriptionType;
}

export interface RawLogin {
  account: string;
  blob: string;
}

// Exact Keychain item, so a login can be put back after a rejected replacement. The blob is held in
// memory only; writing it back passes it to `security` as an argument.
export function readRaw(service: string): RawLogin | null {
  const meta = spawnSync('security', ['find-generic-password', '-s', service], { encoding: 'utf8' });
  const blob = spawnSync('security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8' });
  if (meta.status !== 0 || blob.status !== 0) return null;
  const account = meta.stdout.match(/"acct"<blob>="([^"]*)"/)?.[1];
  return account === undefined ? null : { account, blob: blob.stdout.replace(/\n$/, '') };
}

export function writeRaw(service: string, raw: RawLogin): boolean {
  return spawnSync('security', ['add-generic-password', '-U', '-a', raw.account, '-s', service, '-w', raw.blob], { stdio: 'ignore' }).status === 0;
}
