import fs from 'node:fs';
import path from 'node:path';
import { paths } from './paths.ts';
import { MAIN_SERVICE } from './keychain.ts';

export const MAIN = 'main';

// Items symlinked from ~/.claude into every profile, so all accounts share memory, settings and tooling.
export const SHARED_ITEMS = [
  'settings.json',
  'CLAUDE.md',
  'skills',
  'plugins',
  'agents',
  'commands',
  'output-styles',
  'projects',
  'plans',
];

export interface Profile {
  name: string;
  dir: string;
  configFile: string;
  service: string | null;
  isMain: boolean;
}

interface RegistryEntry {
  service: string | null;
  createdAt: string;
}

interface Registry {
  profiles: Record<string, RegistryEntry>;
}

export function loadRegistry(): Registry {
  try {
    const raw = JSON.parse(fs.readFileSync(paths().registry, 'utf8'));
    return { profiles: raw.profiles ?? {} };
  } catch {
    return { profiles: {} };
  }
}

export function saveRegistry(reg: Registry): void {
  writeFileAtomic(paths().registry, JSON.stringify(reg, null, 2) + '\n');
}

export function writeFileAtomic(file: string, data: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function mainProfile(): Profile {
  const p = paths();
  return { name: MAIN, dir: p.claude, configFile: p.mainConfig, service: MAIN_SERVICE, isMain: true };
}

export function profileDir(name: string): string {
  return path.join(paths().profiles, name);
}

function toProfile(name: string, entry: RegistryEntry): Profile {
  const dir = profileDir(name);
  return { name, dir, configFile: path.join(dir, '.claude.json'), service: entry.service, isMain: false };
}

export function listProfiles(): Profile[] {
  const reg = loadRegistry();
  const names = Object.keys(reg.profiles).sort();
  return [mainProfile(), ...names.map((n) => toProfile(n, reg.profiles[n]))];
}

export function findProfile(name: string): Profile | undefined {
  return listProfiles().find((p) => p.name === name);
}

export function registerProfile(name: string, service: string | null): void {
  const reg = loadRegistry();
  const prev = reg.profiles[name];
  reg.profiles[name] = { service, createdAt: prev?.createdAt ?? new Date().toISOString() };
  saveRegistry(reg);
}

export function unregisterProfile(name: string): void {
  const reg = loadRegistry();
  delete reg.profiles[name];
  saveRegistry(reg);
}

export function getDefault(): string {
  try {
    const name = fs.readFileSync(paths().current, 'utf8').trim();
    if (name && findProfile(name)) return name;
  } catch {}
  return MAIN;
}

export function setDefault(name: string): void {
  writeFileAtomic(paths().current, name + '\n');
}

// Profile pinned to the current terminal tab by the `cx` shell function.
export function tabProfile(): string | undefined {
  const name = process.env.CCX_PROFILE;
  return name && findProfile(name) ? name : undefined;
}

export function activeProfile(): string {
  return tabProfile() ?? getDefault();
}

function real(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

export function profileForConfigDir(dir: string | undefined): string | undefined {
  if (!dir) return MAIN;
  const target = real(dir);
  return listProfiles().find((p) => real(p.dir) === target)?.name;
}

export function isValidName(name: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,31}$/i.test(name);
}

export function suggest(name: string, names: string[]): string | undefined {
  let best: string | undefined;
  let bestDist = 3;
  for (const n of names) {
    const dist = levenshtein(name.toLowerCase(), n.toLowerCase());
    if (dist < bestDist) {
      best = n;
      bestDist = dist;
    }
  }
  return best;
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

export interface Account {
  email?: string;
  org?: string;
  uuid?: string;
}

export interface SameAccount {
  email: string;
  names: string[];
}

// Who a profile's Keychain token really belongs to, as reported by Anthropic. ~/.claude.json cannot be
// trusted for this: the desktop app rewrites its oauthAccount with the account it is signed in to.
export interface IdentityEntry {
  email: string;
  uuid?: string;
  org?: string;
  tokenExpiresAt: number;
}

export function readIdentities(): Record<string, IdentityEntry> {
  try {
    return JSON.parse(fs.readFileSync(paths().accounts, 'utf8'));
  } catch {
    return {};
  }
}

export function saveIdentity(name: string, entry: IdentityEntry): void {
  writeFileAtomic(paths().accounts, JSON.stringify({ ...readIdentities(), [name]: entry }, null, 2) + '\n');
}

export function forgetIdentity(name: string): void {
  const all = readIdentities();
  if (!(name in all)) return;
  delete all[name];
  writeFileAtomic(paths().accounts, JSON.stringify(all, null, 2) + '\n');
}

// Name of the profile that already holds this account (matched by uuid, else email), if any.
export function duplicateOf(id: { email?: string; uuid?: string }, others: { name: string; email?: string; uuid?: string }[]): string | undefined {
  return others.find((o) => (id.uuid && o.uuid ? id.uuid === o.uuid : !!id.email && o.email?.toLowerCase() === id.email.toLowerCase()))?.name;
}

// Profiles logged in to the same Claude account share its quota, so switching between them gains nothing.
export function sameAccountGroups(items: { name: string; email?: string; uuid?: string }[]): SameAccount[] {
  const by = new Map<string, SameAccount>();
  for (const i of items) {
    if (!i.email || i.email === '—') continue;
    const key = i.uuid || i.email.toLowerCase();
    const g = by.get(key) ?? { email: i.email, names: [] };
    g.names.push(i.name);
    by.set(key, g);
  }
  return [...by.values()].filter((g) => g.names.length > 1);
}

export function profilesWithEmail(email: string, except?: string): Profile[] {
  return listProfiles().filter((p) => p.name !== except && readAccount(p).email === email);
}

export function readAccount(p: Profile): Account {
  const known = readIdentities()[p.name];
  if (known) return { email: known.email, org: known.org, uuid: known.uuid };
  try {
    const cfg = JSON.parse(fs.readFileSync(p.configFile, 'utf8'));
    const oa = cfg.oauthAccount ?? {};
    return { email: oa.emailAddress, org: oa.organizationName, uuid: oa.accountUuid };
  } catch {
    return {};
  }
}

// ---------- shared symlinks ----------

export type LinkState = 'ok' | 'missing' | 'wrong' | 'real' | 'no-source';

export function linkState(dir: string, item: string): LinkState {
  const source = path.join(paths().claude, item);
  const target = path.join(dir, item);
  let st: fs.Stats;
  try {
    st = fs.lstatSync(target);
  } catch {
    return fs.existsSync(source) ? 'missing' : 'no-source';
  }
  if (!st.isSymbolicLink()) return 'real';
  const dest = path.resolve(dir, fs.readlinkSync(target));
  if (dest !== source) return 'wrong';
  return fs.existsSync(source) ? 'ok' : 'wrong';
}

export interface LinkResult {
  linked: string[];
  real: string[];
}

// Creates missing links and repairs wrong ones. Real files/dirs are reported, never touched here.
export function linkShared(dir: string): LinkResult {
  const res: LinkResult = { linked: [], real: [] };
  for (const item of SHARED_ITEMS) {
    const state = linkState(dir, item);
    const source = path.join(paths().claude, item);
    const target = path.join(dir, item);
    if (state === 'real') res.real.push(item);
    if (state === 'missing' || (state === 'wrong' && fs.existsSync(source))) {
      fs.rmSync(target, { force: true });
      fs.symlinkSync(source, target);
    }
    if (linkState(dir, item) === 'ok') res.linked.push(item);
  }
  return res;
}

export interface MergeResult {
  moved: number;
  same: number;
  conflicts: { from: string; to: string }[];
}

// Name used when a profile's copy differs from the shared copy: memory.md -> memory.from-work.md
export function conflictName(rel: string, profile: string): string {
  const ext = path.extname(rel);
  const base = ext ? rel.slice(0, -ext.length) : rel;
  return `${base}.from-${profile}${ext}`;
}

function sameFile(a: string, b: string): boolean {
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    if (sa.size !== sb.size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

function walkFiles(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = path.join(rel, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(root, r));
    else out.push(r);
  }
  return out;
}

// Moves a profile's real file/dir into the shared ~/.claude copy, keeping both versions on conflict,
// then replaces it with a symlink.
export function mergeIntoShared(profile: string, dir: string, item: string): MergeResult {
  const src = path.join(dir, item);
  const shared = path.join(paths().claude, item);
  const res: MergeResult = { moved: 0, same: 0, conflicts: [] };
  const st = fs.lstatSync(src);

  const moveOne = (from: string, to: string, rel: string) => {
    if (!fs.existsSync(to)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      res.moved++;
    } else if (sameFile(from, to)) {
      fs.rmSync(from);
      res.same++;
    } else {
      let alt = conflictName(rel, profile);
      for (let i = 2; fs.existsSync(path.join(path.dirname(to), path.basename(alt))); i++) {
        alt = conflictName(rel, `${profile}-${i}`);
      }
      const altPath = path.join(path.dirname(to), path.basename(alt));
      fs.renameSync(from, altPath);
      res.conflicts.push({ from: rel, to: alt });
    }
  };

  if (st.isDirectory()) {
    fs.mkdirSync(shared, { recursive: true });
    for (const rel of walkFiles(src)) moveOne(path.join(src, rel), path.join(shared, rel), path.join(item, rel));
    fs.rmSync(src, { recursive: true, force: true });
  } else {
    moveOne(src, shared, item);
  }
  fs.symlinkSync(shared, src);
  return res;
}

// Claude Code stores per-project data under projects/<cwd with non-alphanumerics replaced by "-">.
export function projectSlug(dir: string): string {
  return dir.replace(/[^a-zA-Z0-9]/g, '-');
}
