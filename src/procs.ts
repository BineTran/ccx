import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { profileForConfigDir } from './profiles.ts';

// Counts running Claude Code sessions per profile ("desktop" for the desktop app's Code tab).
// Reads each claude process's start environment with `ps -E`; values stay in memory.
export function runningSessions(): Record<string, number> {
  const ps = spawnSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' });
  const rows = (ps.stdout ?? '')
    .split('\n')
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ pid: m[1], ppid: m[2], comm: m[3] }));
  const claude = new Set(rows.filter((r) => path.basename(r.comm) === 'claude').map((r) => r.pid));
  const roots = rows.filter((r) => claude.has(r.pid) && !claude.has(r.ppid)).map((r) => r.pid);
  if (!roots.length) return {};

  const env = spawnSync('ps', ['-E', '-o', 'pid=,command=', '-p', roots.join(',')], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const counts: Record<string, number> = {};
  for (const line of (env.stdout ?? '').split('\n')) {
    if (!line.trim()) continue;
    const entry = line.match(/ CLAUDE_CODE_ENTRYPOINT=(\S+)/)?.[1];
    const dir = line.match(/ CLAUDE_CONFIG_DIR=(\S+)/)?.[1];
    const name = entry === 'claude-desktop' ? 'desktop' : (profileForConfigDir(dir) ?? 'khác');
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}
