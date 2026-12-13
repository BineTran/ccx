import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptions } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { home, paths } from './paths.ts';
import { writeFileAtomic } from './profiles.ts';
import { bindFolderIn, readBindingsFile, removeBindingsIn } from './bindings.ts';

// GitHub platform. Logins live in gh's own store (gh supports many accounts per host); ccx only keeps
// which gh login each named account is, the commit author and the owners it answers for. The git/gh
// shims in ~/.ccx/bin pick the account on every call (shell/ccx-gh-resolve.sh).

export const DEFAULT_HOST = 'github.com';
export const SHELL_DIR = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'shell');
export const RESOLVE_SCRIPT = path.join(SHELL_DIR, 'ccx-gh-resolve.sh');

// Source file in shell/ → name in ~/.ccx/bin.
const SHIMS: [string, string][] = [
  ['ccx-gh-resolve.sh', 'ccx-gh-resolve.sh'],
  ['ccx-git', 'git'],
  ['ccx-gh', 'gh'],
  ['ccx-git-credential', 'git-credential-ccx'],
];

export interface GhAccount {
  login: string;
  host: string;
  authorName: string;
  authorEmail: string;
  sshKey?: string;
  owners: string[];
  createdAt: string;
}

export type GhAccounts = Record<string, GhAccount>;

export function loadGhAccounts(): GhAccounts {
  try {
    return JSON.parse(fs.readFileSync(paths().githubAccounts, 'utf8')).accounts ?? {};
  } catch {
    return {};
  }
}

const field = (s: string | undefined) => (s ? s.replace(/[\t\n]/g, ' ') : '-');

// accounts.json is the source of truth; accounts.tsv is the flat copy the shell scripts read.
export function tsvOf(all: GhAccounts): string {
  return Object.entries(all)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, a]) =>
      [name, a.login, a.host, field(a.authorName), field(a.authorEmail), field(a.sshKey), a.owners.map((o) => o.toLowerCase()).join(',') || '-'].join('\t') + '\n',
    )
    .join('');
}

export function saveGhAccounts(all: GhAccounts): void {
  writeFileAtomic(paths().githubAccounts, JSON.stringify({ accounts: all }, null, 2) + '\n');
  writeFileAtomic(paths().githubTsv, tsvOf(all));
}

export function getGhDefault(): string | undefined {
  try {
    const name = fs.readFileSync(paths().githubCurrent, 'utf8').trim();
    return name && loadGhAccounts()[name] ? name : undefined;
  } catch {
    return undefined;
  }
}

export function setGhDefault(name: string | null): void {
  if (name) writeFileAtomic(paths().githubCurrent, name + '\n');
  else fs.rmSync(paths().githubCurrent, { force: true });
}

export function ghTabAccount(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const name = env.CCX_GITHUB;
  return name && loadGhAccounts()[name] ? name : undefined;
}

export const readGhBindings = () => readBindingsFile(paths().githubFolders);
export const bindGhFolder = (dir: string, name: string | null) => bindFolderIn(paths().githubFolders, dir, name);
export const removeGhBindingsFor = (name: string) => removeBindingsIn(paths().githubFolders, name);

export function normalizeOwners(owners: string[]): string[] {
  return [...new Set(owners.map((o) => o.trim().toLowerCase()).filter(Boolean))].sort();
}

// ---------- resolution (runs the same shell code as the shims, so both always agree) ----------

export type GhSource = 'tab' | 'folder' | 'remote' | 'default';

export interface GhResolved {
  name: string;
  login: string;
  source: GhSource;
  folder?: string;
  owner?: string;
}

export function resolveGh(dir: string, env: NodeJS.ProcessEnv = process.env): GhResolved | undefined {
  const script = '. "$1"; ccx_gh_resolve; printf "%s\\t%s\\t%s\\t%s\\t%s\\n" "$CCX_GH_NAME" "$CCX_GH_LOGIN" "$CCX_GH_SOURCE" "$CCX_GH_FOLDER" "$CCX_GH_OWNER"';
  const r = spawnSync('sh', ['-c', script, 'sh', RESOLVE_SCRIPT], { cwd: dir, env: { ...env, HOME: home() }, encoding: 'utf8' });
  const [name, login, source, folder, owner] = (r.stdout ?? '').replace(/\n$/, '').split('\t');
  if (!name || !login) return undefined;
  return { name, login, source: source as GhSource, folder: folder || undefined, owner: owner || undefined };
}

// ---------- shims ----------

export function shimPath(name = 'git'): string {
  return path.join(paths().bin, name);
}

export function installShims(): void {
  fs.mkdirSync(paths().bin, { recursive: true });
  for (const [src, dest] of SHIMS) {
    const to = path.join(paths().bin, dest);
    fs.copyFileSync(path.join(SHELL_DIR, src), to);
    fs.chmodSync(to, 0o755);
  }
}

export function shimsUpToDate(): boolean {
  return SHIMS.every(([src, dest]) => {
    try {
      return fs.readFileSync(path.join(SHELL_DIR, src)).equals(fs.readFileSync(path.join(paths().bin, dest)));
    } catch {
      return false;
    }
  });
}

export function removeShims(): void {
  for (const [, dest] of SHIMS) fs.rmSync(path.join(paths().bin, dest), { force: true });
  try {
    fs.rmdirSync(paths().bin);
  } catch {}
}

// ---------- gh ----------

// The real gh: first on PATH that is not our shim, so ccx itself never runs through account switching.
export function realBin(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const shimDir = paths().bin;
  for (const dir of (env.PATH ?? '').split(':')) {
    if (!dir || path.resolve(dir) === shimDir) continue;
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      }
    } catch {}
  }
  return undefined;
}

export function gh(args: string[], opts: SpawnSyncOptions = {}) {
  const bin = realBin('gh');
  if (!bin) return { status: 127, stdout: '', stderr: 'gh not found' };
  const env = { ...process.env, ...(opts.env ?? {}) };
  if (!opts.env?.GH_TOKEN) {
    delete env.GH_TOKEN;
    delete env.GITHUB_TOKEN;
  }
  const r = spawnSync(bin, args, { encoding: 'utf8', ...opts, env });
  return { status: r.status ?? 1, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') };
}

export function ghVersion(): string | undefined {
  return gh(['--version']).stdout.match(/gh version (\d+\.\d+\.\d+)/)?.[1];
}

export function versionAtLeast(v: string, min: string): boolean {
  const a = v.split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

export interface GhLogins {
  active?: string;
  logins: string[];
}

export function ghLogins(host = DEFAULT_HOST): GhLogins {
  const r = gh(['auth', 'status', '--json', 'hosts', '--hostname', host]);
  try {
    const list: { login: string; active: boolean }[] = JSON.parse(r.stdout).hosts?.[host] ?? [];
    return { active: list.find((x) => x.active)?.login, logins: list.map((x) => x.login).filter(Boolean) };
  } catch {
    return { logins: [] };
  }
}

export function ghToken(login: string, host = DEFAULT_HOST): string | undefined {
  const r = gh(['auth', 'token', '--hostname', host, '--user', login]);
  const token = r.stdout.trim();
  return r.status === 0 && token ? token : undefined;
}

export interface GhUser {
  login: string;
  id: number;
  name?: string;
  email?: string;
}

export function ghUser(token: string, host = DEFAULT_HOST): GhUser | undefined {
  const r = gh(['api', '--hostname', host, 'user'], { env: { GH_TOKEN: token } });
  try {
    const u = JSON.parse(r.stdout);
    return u?.login ? { login: u.login, id: u.id, name: u.name || undefined, email: u.email || undefined } : undefined;
  } catch {
    return undefined;
  }
}

export function ghOrgs(token: string, host = DEFAULT_HOST): string[] {
  const r = gh(['api', '--hostname', host, '--paginate', 'user/orgs', '--jq', '.[].login'], { env: { GH_TOKEN: token } });
  return r.status === 0 ? r.stdout.split('\n').map((s) => s.trim()).filter(Boolean) : [];
}

export function noreplyEmail(u: Pick<GhUser, 'id' | 'login'>): string {
  return `${u.id}+${u.login}@users.noreply.github.com`;
}
