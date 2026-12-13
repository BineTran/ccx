import os from 'node:os';
import path from 'node:path';

// CCX_HOME lets tests run against a temporary home directory.
export function home(): string {
  return process.env.CCX_HOME || os.homedir();
}

export function paths() {
  const h = home();
  const ccx = path.join(h, '.ccx');
  return {
    home: h,
    claude: path.join(h, '.claude'),
    mainConfig: path.join(h, '.claude.json'),
    ccx,
    profiles: path.join(ccx, 'profiles'),
    registry: path.join(ccx, 'profiles.json'),
    current: path.join(ccx, 'current'),
    usageCache: path.join(ccx, 'usage-cache.json'),
    accounts: path.join(ccx, 'accounts.json'),
    usageLock: path.join(ccx, 'usage.lock'),
    // GitHub platform (created only by `ccx github ...`).
    bin: path.join(ccx, 'bin'),
    github: path.join(ccx, 'github'),
    githubAccounts: path.join(ccx, 'github', 'accounts.json'),
    githubTsv: path.join(ccx, 'github', 'accounts.tsv'),
    githubCurrent: path.join(ccx, 'github', 'current'),
    githubFolders: path.join(ccx, 'github', 'folders'),
    // Chat UI (created only by `ccx chat`).
    chat: path.join(ccx, 'chat'),
  };
}

export function tildify(p: string): string {
  const h = home();
  return p === h ? '~' : p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p;
}
