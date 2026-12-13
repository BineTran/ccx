import { readOAuth } from './keychain.ts';
import type { OAuth } from './keychain.ts';
import { readIdentities, saveIdentity } from './profiles.ts';
import type { IdentityEntry, Profile } from './profiles.ts';

// Same undocumented family as the usage endpoint; everything that depends on its shape lives here.
const ENDPOINT = 'https://api.anthropic.com/api/oauth/profile';
const BETA = 'oauth-2025-04-20';

export interface Identity {
  email: string;
  uuid?: string;
  org?: string;
}

export function parseIdentity(json: any): Identity | null {
  const email = json?.account?.email;
  if (typeof email !== 'string' || !email) return null;
  return { email, uuid: json.account.uuid ?? undefined, org: json.organization?.name ?? undefined };
}

export async function fetchIdentity(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<Identity | null> {
  try {
    const res = await fetchImpl(ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}`, 'anthropic-beta': BETA },
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? parseIdentity(await res.json()) : null;
  } catch {
    return null;
  }
}

export function identityStale(known: IdentityEntry | undefined, o: Pick<OAuth, 'expiresAt'>): boolean {
  return !known || known.tokenExpiresAt !== o.expiresAt;
}

// Looks the account up again only when the token changed since the last lookup (a new login or a refresh).
export async function refreshIdentity(p: Profile, o: OAuth | null, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!o || o.expiresAt <= Date.now() || !identityStale(readIdentities()[p.name], o)) return;
  const id = await fetchIdentity(o.accessToken, fetchImpl);
  if (id) saveIdentity(p.name, { ...id, tokenExpiresAt: o.expiresAt });
}

export async function refreshIdentityOf(p: Profile): Promise<void> {
  try {
    await refreshIdentity(p, p.service ? readOAuth(p.service) : null);
  } catch {}
}
