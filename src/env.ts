import type { Profile } from './profiles.ts';

// Env the desktop app's Code tab injects to pin its own account; a child `claude` must not inherit them.
const DESKTOP_VARS = [
  'CLAUDE_CODE_ACCOUNT_UUID',
  'CLAUDE_CODE_ORGANIZATION_UUID',
  'CLAUDE_CODE_USER_EMAIL',
  'CLAUDE_CODE_OAUTH_SCOPES',
  'CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDECODE',
  'ANTHROPIC_BASE_URL',
];

export function insideDesktop(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop';
}

export function strippedDesktopVars(env: NodeJS.ProcessEnv = process.env): string[] {
  return insideDesktop(env) ? DESKTOP_VARS.filter((v) => v in env) : [];
}

export function claudeEnv(p: Profile, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const v of strippedDesktopVars(base)) delete env[v];
  delete env.CLAUDE_CONFIG_DIR;
  if (!p.isMain) env.CLAUDE_CONFIG_DIR = p.dir;
  return env;
}
