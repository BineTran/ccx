import fs from 'node:fs';
import path from 'node:path';
import { home, paths } from './paths.ts';
import { MAIN, findProfile, getDefault, writeFileAtomic } from './profiles.ts';
import { bindFolderIn, closestBinding, readBindingsFile, realDir, removeBindingsIn } from './bindings.ts';

// The Claude Code extension launches `<wrapper> <bundled claude> <args...>` when this user setting is set
// (scope "machine", so it cannot be set per workspace; the wrapper picks the account from its cwd instead).
export const SETTING = 'claudeCode.claudeProcessWrapper';
const SPIKE_WRAPPER = path.join('.ccx', 'spike', 'vscode-wrapper.sh');

// VS Code and its forks that can run the same extension: settings folder under
// ~/Library/Application Support and extensions folder under ~.
const EDITORS = [
  { name: 'Code', ext: '.vscode' },
  { name: 'Code - Insiders', ext: '.vscode-insiders' },
  { name: 'Cursor', ext: '.cursor' },
  { name: 'Windsurf', ext: '.windsurf' },
  { name: 'VSCodium', ext: '.vscode-oss' },
];

export interface Editor {
  name: string;
  settings: string;
  hasExtension: boolean;
}

function hasClaudeExtension(dir: string): boolean {
  try {
    return fs.readdirSync(dir).some((d) => d.startsWith('anthropic.claude-code-'));
  } catch {
    return false;
  }
}

export function editors(): Editor[] {
  const base = path.join(home(), 'Library', 'Application Support');
  return EDITORS.filter((e) => fs.existsSync(path.join(base, e.name, 'User'))).map((e) => ({
    name: e.name,
    settings: path.join(base, e.name, 'User', 'settings.json'),
    hasExtension: hasClaudeExtension(path.join(home(), e.ext, 'extensions')),
  }));
}

export function wrapperPath(): string {
  return path.join(paths().ccx, 'vscode-wrapper.sh');
}

function isOurs(value: unknown): boolean {
  return typeof value === 'string' && (value === wrapperPath() || value === path.join(home(), SPIKE_WRAPPER));
}

export type EditorState = 'installed' | 'absent' | 'other' | 'unreadable';

export interface EditorStatus extends Editor {
  state: EditorState;
  value?: string;
}

// Settings files are JSONC; ccx only edits ones that are plain JSON, so comments are never lost.
function readSettings(file: string): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return {};
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return null;
  }
}

export function editorStatus(e: Editor): EditorStatus {
  const s = readSettings(e.settings);
  if (!s) return { ...e, state: 'unreadable' };
  const value = s[SETTING];
  if (value === undefined) return { ...e, state: 'absent' };
  return { ...e, state: isOurs(value) ? 'installed' : 'other', value: String(value) };
}

function backup(e: Editor): string | undefined {
  if (!fs.existsSync(e.settings)) return undefined;
  const dir = path.join(paths().ccx, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
  const file = path.join(dir, `vscode-${e.name.replace(/\s+/g, '-')}-settings-${stamp}.json`);
  fs.copyFileSync(e.settings, file);
  return file;
}

function writeSettings(e: Editor, s: Record<string, unknown>): void {
  const mode = fs.existsSync(e.settings) ? fs.statSync(e.settings).mode & 0o777 : 0o644;
  writeFileAtomic(e.settings, JSON.stringify(s, null, 4) + '\n');
  fs.chmodSync(e.settings, mode);
}

// Copies the wrapper to a stable path (npm does not keep the executable bit on packaged scripts).
export function writeWrapper(source: string): void {
  fs.mkdirSync(paths().ccx, { recursive: true });
  fs.copyFileSync(source, wrapperPath());
  fs.chmodSync(wrapperPath(), 0o755);
}

export function wrapperUpToDate(source: string): boolean {
  try {
    return fs.readFileSync(source).equals(fs.readFileSync(wrapperPath()));
  } catch {
    return false;
  }
}

export interface ChangeResult {
  editor: Editor;
  action: 'set' | 'unchanged' | 'removed' | 'skipped-other' | 'skipped-unreadable' | 'not-set';
  backup?: string;
  value?: string;
}

export function install(e: Editor, force: boolean): ChangeResult {
  const s = readSettings(e.settings);
  if (!s) return { editor: e, action: 'skipped-unreadable' };
  const cur = s[SETTING];
  if (cur === wrapperPath()) return { editor: e, action: 'unchanged' };
  if (cur !== undefined && !isOurs(cur) && !force) return { editor: e, action: 'skipped-other', value: String(cur) };
  const b = backup(e);
  s[SETTING] = wrapperPath();
  writeSettings(e, s);
  return { editor: e, action: 'set', backup: b };
}

export function uninstall(e: Editor): ChangeResult {
  const s = readSettings(e.settings);
  if (!s) return { editor: e, action: 'skipped-unreadable' };
  const cur = s[SETTING];
  if (cur === undefined) return { editor: e, action: 'not-set' };
  if (!isOurs(cur)) return { editor: e, action: 'skipped-other', value: String(cur) };
  const b = backup(e);
  delete s[SETTING];
  writeSettings(e, s);
  return { editor: e, action: 'removed', backup: b };
}

// ---------- folder bindings (~/.ccx/vscode-folders: "<real path>\t<profile>" per line) ----------

function foldersFile(): string {
  return path.join(paths().ccx, 'vscode-folders');
}

export { realDir };

export function readBindings(): Map<string, string> {
  return readBindingsFile(foldersFile());
}

export function bindFolder(dir: string, name: string | null): void {
  bindFolderIn(foldersFile(), dir, name);
}

export function removeBindingsFor(name: string): number {
  return removeBindingsIn(foldersFile(), name);
}

export interface Resolved {
  name: string;
  source: 'folder' | 'default' | 'main';
  folder?: string;
}

// Same rules as shell/ccx-vscode-wrapper.sh: closest bound folder, then the machine default, then main.
export function resolveFolder(dir: string): Resolved {
  const best = closestBinding(foldersFile(), dir, (name) => name === MAIN || !!findProfile(name));
  if (best) return { name: best.name, source: 'folder', folder: best.folder };
  const def = getDefault();
  return def === MAIN ? { name: MAIN, source: 'main' } : { name: def, source: 'default' };
}
