import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './profiles.ts';

// Folder → account bindings, one "<real path>\t<account>" per line. Claude (VS Code) and GitHub each
// keep their own file; the shell scripts read the same format.

export function realDir(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
}

export function readBindingsFile(file: string): Map<string, string> {
  const map = new Map<string, string>();
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const [dir, name] = line.split('\t');
      if (dir && name) map.set(dir, name.trim());
    }
  } catch {}
  return map;
}

function writeBindingsFile(file: string, map: Map<string, string>): void {
  const lines = [...map].sort(([a], [b]) => a.localeCompare(b)).map(([d, n]) => `${d}\t${n}\n`);
  writeFileAtomic(file, lines.join(''));
}

export function bindFolderIn(file: string, dir: string, name: string | null): void {
  const map = readBindingsFile(file);
  const key = realDir(dir);
  if (name) map.set(key, name);
  else map.delete(key);
  writeBindingsFile(file, map);
}

export function removeBindingsIn(file: string, name: string): number {
  const map = readBindingsFile(file);
  let n = 0;
  for (const [dir, bound] of map) if (bound === name && map.delete(dir)) n++;
  if (n) writeBindingsFile(file, map);
  return n;
}

// Closest bound folder containing dir whose account is still valid.
export function closestBinding(file: string, dir: string, valid: (name: string) => boolean): { folder: string; name: string } | undefined {
  const here = realDir(dir);
  let best: { folder: string; name: string } | undefined;
  for (const [folder, name] of readBindingsFile(file)) {
    const inside = here === folder || here.startsWith(folder.endsWith('/') ? folder : folder + '/');
    if (inside && (!best || folder.length > best.folder.length) && valid(name)) best = { folder, name };
  }
  return best;
}
