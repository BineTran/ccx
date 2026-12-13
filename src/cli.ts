#!/usr/bin/env node
import {
  CliError,
  cmdAdd,
  cmdCx,
  cmdDoctor,
  cmdHelp,
  cmdInit,
  cmdList,
  cmdLogin,
  cmdLogout,
  cmdMemory,
  cmdRefresh,
  cmdRemove,
  cmdRun,
  cmdStatusline,
  cmdTab,
  cmdUsage,
  cmdUninstall,
  cmdUse,
  cmdVscode,
} from './commands.ts';
import { GithubError, cmdGithub } from './commands-github.ts';
import { McpError, cmdMcp } from './commands-mcp.ts';
import { cmdChat } from './commands-chat.ts';
import { FAIL } from './format.ts';
import { t } from './i18n.ts';

const COMMANDS: Record<string, (args: string[]) => number | Promise<number>> = {
  list: cmdList,
  ls: cmdList,
  add: cmdAdd,
  login: cmdLogin,
  logout: cmdLogout,
  uninstall: cmdUninstall,
  remove: cmdRemove,
  rm: cmdRemove,
  use: cmdUse,
  run: cmdRun,
  tab: cmdTab,
  usage: cmdUsage,
  refresh: cmdRefresh,
  statusline: cmdStatusline,
  memory: cmdMemory,
  doctor: cmdDoctor,
  mcp: cmdMcp,
  chat: cmdChat,
  init: cmdInit,
  vscode: cmdVscode,
  '_cx': cmdCx,
  help: cmdHelp,
  '--help': cmdHelp,
  '-h': cmdHelp,
};

// Platform → account: `ccx <platform> <cmd> ...`. A command without a platform is a Claude command,
// exactly as before platforms existed (`ccx add work` = `ccx claude add work`).
const PLATFORMS: Record<string, (args: string[]) => number | Promise<number>> = {
  claude: ([cmd = 'list', ...args]) => runClaude(cmd, args),
  github: cmdGithub,
};

function runClaude(cmd: string, args: string[]): number | Promise<number> {
  const run = COMMANDS[cmd];
  if (!run) throw new CliError(t(`Không có lệnh "${cmd}". Xem: ccx help`, `Unknown command "${cmd}". See: ccx help`));
  return run(args);
}

async function main(): Promise<number> {
  const [cmd = 'list', ...args] = process.argv.slice(2);
  const run = PLATFORMS[cmd] ?? COMMANDS[cmd];
  if (!run) throw new CliError(t(`Không có lệnh "${cmd}". Xem: ccx help`, `Unknown command "${cmd}". See: ccx help`));
  if (process.platform !== 'darwin' && !['help', '--help', '-h', 'init'].includes(cmd)) {
    throw new CliError(
      t(
        'ccx hiện chỉ hỗ trợ macOS (đọc login từ Keychain).\n  Linux lưu login ở ~/.claude/.credentials.json — chưa hỗ trợ trong bản đầu.',
        'ccx currently supports macOS only (logins are read from the Keychain).\n  Linux keeps logins in ~/.claude/.credentials.json — not supported yet.',
      ),
    );
  }
  return run(args);
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(`${FAIL()} ${e instanceof CliError || e instanceof GithubError || e instanceof McpError ? e.message : (e?.stack ?? e)}`);
    process.exitCode = 1;
  });
