import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { home, paths } from './paths.ts';

// Claude Code opens the sign-in link with `$BROWSER <url>` when BROWSER is set (seen in 2.1.236),
// otherwise `open <url>`. ccx points BROWSER at its own opener so the link lands in a private window.

export type Kind = 'chromium' | 'firefox' | 'none' | 'default';

export interface BrowserChoice {
  kind: Kind;
  id?: string;
  name?: string;
  app?: string;
  flag?: string;
  window?: string;
}

interface Known {
  id: string;
  key: string;
  name: string;
  app: string;
  kind: 'chromium' | 'firefox';
  flag?: string;
  window: string;
}

const KNOWN: Known[] = [
  { id: 'com.google.chrome', key: 'chrome', name: 'Google Chrome', app: 'Google Chrome.app', kind: 'chromium', flag: '--incognito', window: 'Incognito' },
  { id: 'com.microsoft.edgemac', key: 'edge', name: 'Microsoft Edge', app: 'Microsoft Edge.app', kind: 'chromium', flag: '--inprivate', window: 'InPrivate' },
  { id: 'com.brave.browser', key: 'brave', name: 'Brave', app: 'Brave Browser.app', kind: 'chromium', flag: '--incognito', window: 'Private' },
  { id: 'org.mozilla.firefox', key: 'firefox', name: 'Firefox', app: 'Firefox.app', kind: 'firefox', window: 'Private Window' },
];

export const BROWSER_VALUES = ['auto', ...KNOWN.map((k) => k.key), 'default', 'none'];

export interface Deps {
  defaultId: () => string | undefined;
  appPath: (bundle: string) => string | undefined;
}

// Bundle id of the browser that handles https links.
export function defaultBrowserId(): string | undefined {
  const plist = path.join(home(), 'Library', 'Preferences', 'com.apple.LaunchServices', 'com.apple.launchservices.secure.plist');
  const r = spawnSync('plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' });
  try {
    const handlers: any[] = JSON.parse(r.stdout).LSHandlers ?? [];
    return handlers.find((h) => h.LSHandlerURLScheme === 'https')?.LSHandlerRoleAll?.toLowerCase();
  } catch {
    return undefined;
  }
}

function findApp(bundle: string): string | undefined {
  for (const dir of ['/Applications', path.join(home(), 'Applications')]) {
    const p = path.join(dir, bundle);
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const realDeps: Deps = { defaultId: defaultBrowserId, appPath: findApp };

function choose(k: Known, app: string): BrowserChoice {
  return { kind: k.kind, id: k.id, name: k.name, app, flag: k.flag, window: k.window };
}

// auto: the default browser if it can open a private window from the command line,
// otherwise the first installed of Chrome, Edge, Brave, Firefox; nothing usable → none.
export function pickLoginBrowser(pref: string | undefined, deps: Deps = realDeps): BrowserChoice {
  const want = (pref || 'auto').toLowerCase();
  if (want === 'default') return { kind: 'default' };
  if (want === 'none') return { kind: 'none' };
  if (want !== 'auto') {
    const k = KNOWN.find((x) => x.key === want);
    if (!k) throw new Error(`unknown browser "${pref}" (${BROWSER_VALUES.join(', ')})`);
    const app = deps.appPath(k.app);
    return app ? choose(k, app) : { kind: 'none', name: k.name };
  }
  const def = deps.defaultId();
  const order = [...KNOWN.filter((k) => k.id === def), ...KNOWN.filter((k) => k.id !== def)];
  for (const k of order) {
    const app = deps.appPath(k.app);
    if (app) return choose(k, app);
  }
  return { kind: 'none' };
}

// Removes `--browser x` / `--browser=x` from args meant for `claude auth login`.
export function parseBrowserFlag(args: string[]): { browser?: string; rest: string[] } {
  const rest: string[] = [];
  let browser: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--browser') browser = args[++i];
    else if (a.startsWith('--browser=')) browser = a.slice('--browser='.length);
    else rest.push(a);
  }
  return { browser, rest };
}

export function openerPath(): string {
  return path.join(paths().ccx, 'open-private.sh');
}

// Copies the opener to a stable path with the executable bit (npm does not keep it on packaged scripts).
export function writeOpener(source: string): void {
  fs.mkdirSync(paths().ccx, { recursive: true });
  fs.copyFileSync(source, openerPath());
  fs.chmodSync(openerPath(), 0o755);
}

// Env added to `claude auth login`; empty for "default" so Claude Code opens the normal browser.
export function loginEnv(choice: BrowserChoice): Record<string, string> {
  if (choice.kind === 'default') return {};
  return {
    BROWSER: openerPath(),
    CCX_LOGIN_KIND: choice.kind,
    CCX_LOGIN_APP: choice.app ?? '',
    CCX_LOGIN_FLAG: choice.flag ?? '',
  };
}
